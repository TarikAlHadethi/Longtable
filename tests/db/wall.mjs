// The wall, at its edges: what is left behind when a seat is taken away, and what one client's side may carry of
// another's. A removed person can do nothing more, a removed test client leaves nothing for real clients to read,
// one client's words never ride into another client's assistant, and what a client said to an assistant of their
// own stays out of the team's. Fake connections hold each step still: no AI is asked anything.
//
//   node --experimental-websocket tests/db/wall.mjs

import { execFileSync } from "node:child_process";
import { accessToken, API, inviteLink, join as joinTable, KEY, launch, rest, rpc, sleep, startTable } from "../lib.mjs";

const run = Date.now().toString(36);
const results = {};
const check = (name, ok, detail) => { results[name] = ok ? "pass" : `FAIL ${JSON.stringify(detail ?? "")}`.slice(0, 700); };
const sql = (q) => execFileSync("docker", ["exec", "-i", process.env.DB_CONTAINER || "supabase_db_longtable", "psql", "-U", "postgres", "-d", "postgres", "-At", "-c", q], { encoding: "utf8" }).trim();
const anon = async (fn, args) => { const r = await fetch(`${API}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: KEY, "Content-Type": "application/json" }, body: JSON.stringify(args) }); return { status: r.status, body: await r.json().catch(() => null) }; };

const browser = await launch();
try {
  const owner = await startTable(browser, `owner-${run}@example.test`, "Booking app", "Maya");
  const table = owner.tableId;
  const sam = await joinTable(browser, await inviteLink(owner.page, "developer"), `sam-${run}@example.test`, "Sam");
  const lee = await joinTable(browser, await inviteLink(owner.page, "developer"), `lee-${run}@example.test`, "Lee");
  const elena = await joinTable(browser, await inviteLink(owner.page, "client"), `elena-${run}@example.test`, "Elena Ruiz");
  const priya = await joinTable(browser, await inviteLink(owner.page, "client"), `priya-${run}@example.test`, "Priya Shah");
  const tokens = { Maya: await accessToken(owner.context), Sam: await accessToken(sam.context), Lee: await accessToken(lee.context), Elena: await accessToken(elena.context), Priya: await accessToken(priya.context) };
  const members = (await rest(tokens.Maya, `members?select=id,display_name&table_id=eq.${table}`)).body;
  const id = (name) => members.find((m) => m.display_name.startsWith(name)).id;
  const chat = (await rest(tokens.Maya, `chats?select=id&table_id=eq.${table}`)).body[0].id;
  const device = {};
  const pair = async (name) => {
    const code = (await rpc(tokens[name], "start_pairing", { t: table, ai_kind: "claude" })).body;
    device[name] = (await anon("pair_connection", { code, device_label: "wall" })).body.token;
    sql(`update public.jobs set status = 'skipped' where table_id = '${table}' and kind = 'intro'`);
  };
  const pulse = setInterval(() => { for (const d of Object.values(device)) anon("runner_hello", { token: d }); }, 8000);
  const take = async (name, lane) => { for (let i = 0; i < 40; i++) { const j = (await anon("runner_claim", { token: device[name], lane })).body; if (j?.job_id) return j; await sleep(500); } return null; };
  const fin = (name, job, answer, info) => anon("runner_finish", { token: device[name], job: job.job_id, answer, info });

  // ---- a test client that is taken off leaves nothing behind for real clients
  await rpc(tokens.Maya, "add_test_client", { t: table });
  const asked = await rpc(tokens.Maya, "client_say", { t: table, body: "Trying it out: could the title be bigger?" });
  // With no team AI on, the words reach the team as a request at once and wait for an AI (17 Oct 2026): the request
  // is the one made from that line.
  const request = asked.body?.request ?? (asked.body?.line ? sql(`select request_id from public.client_lines where id = '${asked.body.line}'`) || null : null);
  const decision = (await rpc(tokens.Maya, "create_decision", { c: chat, title: "A bigger title", context: "", origin: "test", affects_client: true, request,
    options: [{ label: "Yes", client_words: "We will make the title bigger.", recommended: true }, { label: "No", client_words: "The title stays as it is." }] })).body;
  // A second decision about the same request, already made and told, as the scheduler would have left it.
  const told = (await rpc(tokens.Maya, "create_decision", { c: chat, title: "A bigger title, sooner", context: "", origin: "test", affects_client: true, request,
    options: [{ label: "This week", client_words: "It will be bigger this week.", recommended: true }, { label: "Later", client_words: "It will be bigger later." }] })).body;
  sql(`update public.decisions set status = 'decided', chosen = 1, decided_at = now(), deliver_after = now(), delivered_at = now() where id = '${told}'`);
  const before = (await rest(tokens.Elena, `client_updates?select=body&table_id=eq.${table}`)).body;
  await rpc(tokens.Maya, "remove_test_client", { t: table });
  const after = (await rest(tokens.Elena, `client_updates?select=body&table_id=eq.${table}`)).body;
  check("a real client reads nothing that was said to the test client, before it is taken off or after", !!request && !!decision && before.length === 0 && after.length === 0, { asked: asked.body, decision, before, after });
  const open = sql(`select count(*) from public.decisions where table_id = '${table}' and affects_client and status = 'open'`);
  check("and no decision about the test client's request is left waiting to be told to every client", open === "0", open);
  const kept = sql(`select affects_client from public.decisions where id = '${told}'`);
  check("a decision the test client was already told still reads as told on the team's card", kept === "t", { told, kept });

  // ---- a person taken off the table can do nothing more
  const code = (await rpc(tokens.Lee, "start_pairing", { t: table, ai_kind: "claude" })).body;
  await rpc(tokens.Maya, "remove_member", { m: id("Lee") });
  const late = await anon("pair_connection", { code, device_label: "late" });
  check("a connect code made before someone was taken off no longer connects anything", late.status >= 400 && !late.body?.token, { status: late.status, token: !!late.body?.token });
  // Each of the three things that keep them out, on its own. Taking them off spends the codes they had not used.
  const unspent = sql(`select count(*) from public.pairings where member_id = '${id("Lee")}' and used_at is null`);
  check("taking someone off spends the connect codes they had not used", unspent === "0", unspent);
  // A code that is still good on paper, put there after they were taken off, so only pairing itself can refuse it.
  const fresh = `WALL${run.toUpperCase()}`;
  sql(`insert into public.pairings (table_id, member_id, kind, code_hash) values ('${table}', '${id("Lee")}', 'claude', encode(extensions.digest('${fresh}', 'sha256'), 'hex'))`);
  const paired = await anon("pair_connection", { code: fresh, device_label: "late" });
  check("pairing refuses a good code whose person is no longer at the table", paired.status >= 400 && !paired.body?.token && /not valid any more/.test(JSON.stringify(paired.body)), { status: paired.status, body: paired.body });
  // And a connection that is still live on paper, so only the look-up every connection call makes can refuse it.
  const ghost = `ghost-${run}`;
  sql(`insert into public.connections (table_id, member_id, kind, token_hash, label, last_seen) values ('${table}', '${id("Lee")}', 'claude', encode(extensions.digest('${ghost}', 'sha256'), 'hex'), 'ghost', now())`);
  const hello = await anon("runner_hello", { token: ghost });
  const claim = await anon("runner_claim", { token: ghost, lane: "light" });
  check("a live connection whose person is gone is refused whatever it asks", hello.status >= 400 && claim.status >= 400 && /connection was removed/.test(JSON.stringify(hello.body)), { hello, claim });

  // ---- what a client said to an assistant of their own is not handed to the team's
  await pair("Elena");
  await anon("runner_hello", { token: device.Elena });
  const own = await rpc(tokens.Elena, "client_say", { t: table, body: "Between us: the budget is the thing I worry about." });
  const hers = await take("Elena", "light");
  await fin("Elena", hers, "Understood, that stays with me.", { pass_on: false });
  const conn = sql(`select id from public.connections where member_id = '${id("Elena")}' and revoked_at is null`);
  await rpc(tokens.Elena, "disconnect", { conn });
  delete device.Elena;
  await pair("Sam");
  await anon("runner_hello", { token: device.Sam });
  await rpc(tokens.Elena, "client_say", { t: table, body: "Where are we on the booking page?" });
  const forTeam = (await rest(tokens.Maya, `requests?select=body&table_id=eq.${table}&member_id=eq.${id("Elena")}`)).body;
  const toSam = (await anon("runner_claim", { token: device.Sam, lane: "light" })).body;
  check("what a client said to an assistant of their own stays theirs: the team gets only what came after, and no team AI is started", !!own.body?.line && !!hers
    && forTeam.length === 1 && /booking page/.test(forTeam[0].body) && !toSam?.job_id, { forTeam, toSam });

  // ---- one client's words do not ride into another client's assistant
  const taskId = sql(`insert into public.tasks (table_id, chat_id, member_id, title, branch, status, reference) values ('${table}', '${chat}', '${id("Maya")}',
    'From Priya: make the price list private to me', 'longtable/from-priya-${run}', 'done', '{"client":"Priya Shah","words":"make the price list private to me","branch":"longtable/sandbox-priya-${run}"}') returning id`).split("\n")[0];
  // Priya's own copy is where that work came from: the work keeps its branch.
  sql(`insert into public.sandboxes (table_id, member_id, mode, branch) values ('${table}', '${id("Priya")}', 'chat', 'longtable/sandbox-priya-${run}')`);
  sql(`insert into public.tasks (table_id, chat_id, member_id, title, branch, status) values ('${table}', '${chat}', '${id("Maya")}', 'Faster search', 'longtable/faster-search-${run}', 'done')`);
  await pair("Elena");
  await anon("runner_hello", { token: device.Elena });
  await rpc(tokens.Elena, "client_say", { t: table, body: "What has been finished lately?" });
  const desk2 = await take("Elena", "light");
  const titles = (desk2?.work || []).map((w) => w.title);
  check("a client hears what the team finished, but never work that came from another client's own words", !!taskId && titles.includes("Faster search") && !titles.some((x) => /Priya|price list/.test(x)), titles);
  await fin("Elena", desk2, "Search is faster now.", { pass_on: false });
  await pair("Priya");
  await anon("runner_hello", { token: device.Priya });
  await rpc(tokens.Priya, "client_say", { t: table, body: "What has been finished lately?" });
  const desk3 = await take("Priya", "light");
  const hers3 = (desk3?.work || []).map((w) => w.title);
  check("and the client that work came from does still hear of it", desk3?.me === "Priya Shah" && hers3.includes("Faster search") && hers3.some((x) => /price list/.test(x)), { me: desk3?.me, titles: hers3 });
  await fin("Priya", desk3, "Your price list change is done.", { pass_on: false });

  // ---- a message with something attached counts toward the hourly limit like any other
  sql(`insert into public.client_lines (table_id, member_id, who, body, by_table) select '${table}', '${id("Elena")}', 'client', 'x', true from generate_series(1, 60)`);
  const path = `${table}/${id("Elena")}/${crypto.randomUUID()}-note.txt`;
  const headers = { apikey: KEY, Authorization: `Bearer ${tokens.Elena}` };
  const up = await fetch(`${API}/storage/v1/object/attachments/${path}`, { method: "POST", headers: { ...headers, "Content-Type": "text/plain" }, body: "a note" });
  const signed = await (await fetch(`${API}/storage/v1/object/sign/attachments/${path}`, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ expiresIn: 3600 }) })).json();
  const words = await rpc(tokens.Elena, "client_say", { t: table, body: "one more" });
  const withFile = await rpc(tokens.Elena, "client_say", { t: table, body: "", files: [{ path, name: "note.txt", mime: "text/plain", url: `${API}/storage/v1${signed.signedURL}` }] });
  check("past the hourly limit a message with an attachment is refused like one without", up.ok && !!signed.signedURL && words.status >= 400 && withFile.status >= 400 && /a lot of requests/.test(JSON.stringify(withFile.body)), { up: up.status, words: words.status, withFile: withFile.status, body: withFile.body });

  // ---- a client taken off the table cannot ask
  await rpc(tokens.Maya, "remove_member", { m: id("Priya") });
  const gone = { ask: await rpc(tokens.Priya, "client_ask", { t: table, body: "Still here" }), say: await rpc(tokens.Priya, "client_say", { t: table, body: "Still here" }) };
  const fromPriya = (await rest(tokens.Maya, `requests?select=id&table_id=eq.${table}&member_id=eq.${id("Priya")}`)).body;
  check("a client taken off the table cannot put a request in front of the team", gone.ask.status >= 400 && gone.say.status >= 400 && fromPriya.length === 0, { ask: gone.ask.status, say: gone.say.status, requests: fromPriya.length });
  clearInterval(pulse);
} catch (e) {
  check("the run did not crash", false, e.stack || String(e));
} finally {
  await browser.close();
}
console.log(JSON.stringify(results, null, 2));
process.exit(Object.values(results).some((v) => v !== "pass") ? 1 : 0);
