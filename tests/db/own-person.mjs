// An AI works only for its own person, whatever asks: a message starts its writer's AI and nobody else's, a client's
// words start no team member's AI, a teammate's AI off means nobody steps in, and the database refuses any job that
// would set one person's AI on another's request. Fake connections, no AI.
//
//   node --experimental-websocket tests/db/own-person.mjs

import { execFileSync } from "node:child_process";
import { API, APP, KEY, accessToken, inviteLink, join, launch, rpc, startTable, sleep } from "../lib.mjs";

const psql = (q) => execFileSync("docker", ["exec", "-i", process.env.DB_CONTAINER || "supabase_db_longtable", "psql", "-U", "postgres", "-d", "postgres", "-At", "-v", "ON_ERROR_STOP=1", "-c", q], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const refused = (q) => { try { psql(q); return ""; } catch (e) { return String(e.stderr); } };
const anon = async (fn, args) => { const r = await fetch(`${API}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: KEY, "Content-Type": "application/json" }, body: JSON.stringify(args) }); return { status: r.status, body: await r.json().catch(() => null) }; };
const run = Date.now().toString(36);
const results = {};
const check = (name, ok, detail) => { results[name] = ok ? "pass" : `FAIL ${JSON.stringify(detail ?? "").slice(0, 300)}`; };
const browser = await launch();
try {
  const o = await startTable(browser, `own-${run}@example.test`, "Fernhill Dental", "Maya Stone");
  const sam = await join(browser, await inviteLink(o.page, "developer"), `own-sam-${run}@example.test`, "Sam Lee");
  const elena = await join(browser, await inviteLink(o.page, "client"), `own-elena-${run}@example.test`, "Elena Ruiz");
  const t = o.tableId;
  const token = { maya: await accessToken(o.context), sam: await accessToken(sam.context), elena: await accessToken(elena.context) };
  const device = {};
  for (const who of ["maya", "sam"]) {
    const code = (await rpc(token[who], "start_pairing", { t, ai_kind: "claude" })).body;
    device[who] = (await anon("pair_connection", { code, device_label: who })).body.token;
  }
  const id = (name) => psql(`select id from public.members where table_id = '${t}' and display_name = '${name}'`);
  const maya = id("Maya Stone"), samId = id("Sam Lee"), elenaId = id("Elena Ruiz");
  const general = psql(`select id from public.chats where table_id = '${t}' and is_general`);
  const clear = () => psql(`update public.jobs set status = 'skipped' where table_id = '${t}' and status in ('queued', 'running', 'waiting')`);
  const on = (...who) => { psql(`update public.connections set last_seen = now() - interval '1 hour' where table_id = '${t}'`); for (const w of who) psql(`update public.connections set last_seen = now() where table_id = '${t}' and member_id = '${w}'`); };
  const say = (who, body) => psql(`insert into public.messages (table_id, chat_id, member_id, body) values ('${t}', '${general}', '${who}', '${body}') returning id`).split("\n")[0];
  const jobs = (since) => psql(`select coalesce(string_agg(distinct kind || ':' || member_id, ','), '') from public.jobs where table_id = '${t}' and created_at >= '${since}' and kind <> 'intro'`);
  const now = () => psql("select clock_timestamp()");
  const waitJobs = async (since, tries = 16) => { for (let i = 0; i < tries; i++) { await sleep(500); const j = jobs(since); if (j) return j; } return ""; };
  clear();

  on(maya, samId);
  let at = now();
  await say(samId, "claude, what does the booking page do?");
  let j = await waitJobs(at);
  await sleep(1500); j = jobs(at);
  check("a message starts only its writer's own AI, with everyone's on", !!j && !j.includes(maya) && j.includes(samId), j);

  clear(); on(maya); at = now();
  await say(samId, "claude, what does the booking page do?");
  await sleep(5000);
  check("with the writer's AI off, nobody else's steps in", jobs(at) === "", jobs(at));

  clear(); on(maya, samId); at = now();
  const asked = await rpc(token.sam, "ask_table", { c: general, body: "Add a cancel button" });
  j = jobs(at);
  check("asking outright gives the work to the asker's own AI only", asked.status === 200 && !!j && !j.includes(maya), { asked, j });

  clear(); at = now();
  const said = await rpc(token.elena, "client_say", { t, body: "Where are we on reminders?" });
  await sleep(5000);
  check("a client's words start no one's AI", said.status === 200 && jobs(at) === "", { said, jobs: jobs(at) });
  check("they reach the team's chat", psql(`select count(*) from public.messages where table_id = '${t}' and kind = 'client' and member_id = '${elenaId}'`) === "1");

  const message = say(samId, "just a note");
  const forced = ["answer", "look", "work", "view", "review", "plan", "combine", "listen"].filter((kind) => !/only for its own person/.test(refused(`insert into public.jobs (table_id, member_id, kind, chat_id, question_id) values ('${t}', '${maya}', '${kind}', '${general}', '${message}')`)));
  check("the database refuses every kind of job on someone else's request", forced.length === 0, forced);
  check("and moving one's job to another person's AI", /only for its own person/.test(refused(`insert into public.jobs (table_id, member_id, kind, chat_id, question_id) values ('${t}', '${samId}', 'look', '${general}', '${message}'); update public.jobs set member_id = '${maya}' where question_id = '${message}' and kind = 'look'`)));

  // A client's copy: built by the Claude of the team member who asks for it.
  psql(`insert into public.sandboxes (table_id, member_id, mode, branch) values ('${t}', '${elenaId}', 'sandbox', 'longtable/sandbox-elena-12345678') on conflict (member_id) do update set mode = 'sandbox'`);
  psql(`insert into public.table_code (table_id, repo_url) values ('${t}', 'https://github.com/fernhill/site') on conflict (table_id) do update set repo_url = excluded.repo_url`);
  psql(`update public.connections set use_repo = 'https://github.com/fernhill/site' where table_id = '${t}'`);
  clear(); on(maya, samId); at = now();
  await rpc(token.elena, "client_say", { t, body: "Make the header green" });
  await sleep(500);
  // Sam's own note from before may be heard by Sam's own AI at the same moment.
  const butSams = (list) => list.split(",").filter((x) => x && x !== `listen:${samId}`).join(",");
  j = butSams(jobs(at));
  check("with a copy too, a client's words start no one's AI", j === "", j);
  const req = psql(`select id from public.requests where member_id = '${elenaId}' order by created_at desc limit 1`);
  check("a client cannot start it", (await rpc(token.elena, "build_in_copy", { req })).status >= 400);
  check("nor a developer without the Clients switch", (await rpc(token.sam, "build_in_copy", { req })).status >= 400);
  await o.page.reload();
  await o.page.locator('[data-testid="build-in-copy"]').last().click({ timeout: 15000 });
  j = butSams(await waitJobs(at));
  check("the owner's button builds it with the owner's own Claude", j === `sandbox:${maya}`, j);
  check("the same request is not built twice", (await rpc(token.maya, "build_in_copy", { req })).status >= 400);

  // The table's card names the AI that answers whoever is looking: their own.
  clear(); on(maya, samId);
  psql(`update public.connections set model_choice = 'claude-sonnet-5-5' where table_id = '${t}' and member_id = '${samId}'`);
  const card = async (page) => {
    await page.goto(`${APP}/t/${t}`);
    return (await page.locator("[data-testid=table-home] [data-testid=table-model]").textContent({ timeout: 15000 })).trim();
  };
  const cards = { maya: await card(o.page), sam: await card(sam.page) };
  check("the table's card names each viewer's own AI and model", /^Claude Opus/.test(cards.maya) && /^Claude Sonnet/.test(cards.sam), cards);
  on(samId);
  await o.page.goto(`${APP}/t/${t}`);
  await o.page.waitForSelector("[data-testid=table-home]");
  check("with yours off it only counts the ones on", (await o.page.locator("[data-testid=table-model]").count()) === 0 && /1 AI on/.test(await o.page.textContent("[data-testid=table-home]")));
} catch (e) { check("the run did not crash", false, e.stack || e.message); }
await browser.close();
console.log(JSON.stringify({ checks: results }, null, 2));
const failed = Object.values(results).filter((v) => v !== "pass").length;
console.log(`${Object.keys(results).length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
