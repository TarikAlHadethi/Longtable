// Shared notes: an AI keeps short project notes as it works for its own person, its teammates' AIs are handed them, an
// answer says whose it used, and when that person writes again their own AI looks over the answers given meanwhile.
// Nothing from a private or No AI chat becomes a note, a client reads none of it, and one switch ends it. Fake
// connections, no AI.
//
//   node --experimental-websocket tests/db/shared-notes.mjs

import { execFileSync } from "node:child_process";
import { API, APP, KEY, accessToken, inviteLink, join, launch, rest, rpc, sleep, startTable } from "../lib.mjs";

const psql = (q) => execFileSync("docker", ["exec", "-i", process.env.DB_CONTAINER || "supabase_db_longtable", "psql", "-U", "postgres", "-d", "postgres", "-At", "-v", "ON_ERROR_STOP=1", "-c", q], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const anon = async (fn, args) => { const r = await fetch(`${API}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: KEY, "Content-Type": "application/json" }, body: JSON.stringify(args) }); return { status: r.status, body: await r.json().catch(() => null) }; };
const run = Date.now().toString(36);
const results = {};
const check = (name, ok, detail) => { results[name] = ok ? "pass" : `FAIL ${JSON.stringify(detail ?? "").slice(0, 400)}`; };
const browser = await launch();
try {
  const o = await startTable(browser, `notes-${run}@example.test`, "Fernhill Dental", "Maya Stone");
  const sam = await join(browser, await inviteLink(o.page, "developer"), `notes-sam-${run}@example.test`, "Sam Lee");
  const elena = await join(browser, await inviteLink(o.page, "client"), `notes-elena-${run}@example.test`, "Elena Ruiz");
  const t = o.tableId;
  const token = { maya: await accessToken(o.context), sam: await accessToken(sam.context), elena: await accessToken(elena.context) };
  const device = {};
  for (const who of ["maya", "sam"]) {
    const code = (await rpc(token[who], "start_pairing", { t, ai_kind: "claude" })).body;
    device[who] = (await anon("pair_connection", { code, device_label: who })).body.token;
  }
  const id = (name) => psql(`select id from public.members where table_id = '${t}' and display_name = '${name}'`);
  const maya = id("Maya Stone"), samId = id("Sam Lee");
  const general = psql(`select id from public.chats where table_id = '${t}' and is_general`);
  const clear = () => psql(`update public.jobs set status = 'skipped' where table_id = '${t}' and status in ('queued', 'running', 'waiting')`);
  const seen = (v = "0.1.103") => psql(`update public.connections set last_seen = now(), limits = coalesce(limits, '{}'::jsonb) || '{"version":"${v}"}' where table_id = '${t}'`);
  const say = (who, body, chat = general) => psql(`insert into public.messages (table_id, chat_id, member_id, body) values ('${t}', '${chat}', '${who}', '${body}') returning id`).split("\n")[0];
  // One running job of a person's own, on a message they wrote, whatever the timers do meanwhile.
  const runJob = (who, body, kind = "look", chat = general) => {
    const q = say(who, body, chat);
    psql(`delete from public.listens where chat_id = '${chat}'`);
    return psql(`insert into public.jobs (table_id, member_id, kind, chat_id, question_id, status, started_at, lease_until) values ('${t}', '${who}', '${kind}', '${chat}', '${q}', 'running', now(), now() + interval '10 minutes') returning id`).split("\n")[0];
  };
  const notesOf = (who) => psql(`select coalesce(string_agg(body, '|' order by created_at), '') from public.shared_notes where member_id = '${who}'`);
  clear(); seen();

  // Sam's AI, at work for Sam, notes what others would get wrong without it.
  let job = runJob(samId, "bookings is half moved, leave the old login alone until thursday");
  check("another person's connection cannot write notes on it", (await anon("runner_notes", { token: device.maya, job, add_: ["Maya wrote this about Sam"] })).body === 0 && notesOf(samId) === "");
  const key = "sk-ant-api03-" + "x".repeat(60);
  const wrote = await anon("runner_notes", { token: device.sam, job, add_: ["Sam is moving bookings and it still needs the old login until Thursday.", `The key is ${key}`, "Sam is moving bookings and it still needs the old login until Thursday.", "a fourth line is one too many"] });
  check("Sam's AI adds lines, each once, at most three at a time", wrote.body === 2 && !notesOf(samId).includes("fourth"), { wrote, notes: notesOf(samId) });
  check("a key in a note is hidden", !notesOf(samId).includes("x".repeat(30)));
  await anon("runner_finish", { token: device.sam, job, answer: "Noted.", info: { read: "main" } });

  // Said to a person, with no AI asked: Sam's own AI still notes it, once its listening is over.
  job = runJob(samId, "maya the staff import is tested, it passed", "listen");
  await anon("runner_finish", { token: device.sam, job, answer: "", info: { act: "silent" } });
  const mineOnly = (await anon("runner_teammates", { token: device.sam, job })).body;
  check("after listening, its own notes are handed over and nobody else's", mineOnly?.keeps === true && mineOnly.mine.length >= 1 && mineOnly.others.length === 0, mineOnly);
  await anon("runner_notes", { token: device.sam, job, add_: ["Sam tested the staff import and it passed."] });
  check("what people say to each other becomes a note", notesOf(samId).includes("staff import"), notesOf(samId));
  check("another person's connection cannot note it", (await anon("runner_notes", { token: device.maya, job, add_: ["Not about Maya at all"] })).body === 0);
  psql(`update public.jobs set finished_at = now() - interval '6 minutes' where id = '${job}'`);
  check("nor can it later on", (await anon("runner_notes", { token: device.sam, job, add_: ["Much too late for this"] })).body === 0);
  psql(`delete from public.shared_notes where member_id = '${samId}' and body like '%staff import%'`);

  // Maya asks while Sam is away: her own AI is handed his notes.
  job = runJob(maya, "should we switch the login to google only tonight?");
  const handed = (await anon("runner_teammates", { token: device.maya, job })).body;
  check("a teammate's AI is handed them, by name and date", handed?.others?.length === 1 && handed.others[0].name === "Sam Lee" && /old login/.test(handed.others[0].notes[0].body) && !!handed.others[0].notes[0].at, handed);
  check("only for its own person's job", (await anon("runner_teammates", { token: device.sam, job })).body === null);
  await anon("runner_notes", { token: device.maya, job, used: [samId, maya], talked: true });
  await anon("runner_finish", { token: device.maya, job, answer: "Not tonight: bookings still needs the old login.", info: { read: "main", model: "claude-sonnet-5-6" } });
  const meta = JSON.parse(psql(`select meta from public.messages where table_id = '${t}' and body like 'Not tonight%'`));
  check("the answer says whose notes it used, never its own", JSON.stringify(meta.notes_from) === JSON.stringify([samId]) && meta.talked === true, meta);
  await o.page.goto(`${APP}/t/${t}?c=general`);
  const line = await o.page.locator("[data-testid=how-line]").last().textContent({ timeout: 15000 });
  check("and the line over it reads so", /talked it over with Sam's notes/.test(line), line);

  // Sam writes again, wanting nothing: his own AI looks the answer over.
  const catchups = () => psql(`select count(*) from public.jobs where table_id = '${t}' and kind = 'catchup'`);
  const heard = async (act) => {
    const j = runJob(samId, `morning ${act}`, "listen");
    await anon("runner_finish", { token: device.sam, job: j, answer: "", info: { act } });
    return j;
  };
  seen("0.1.102"); await heard("silent");
  check("an older connection is never given work it does not know", catchups() === "0");
  seen(); await heard("silent");
  const cu = psql(`select id || ' ' || member_id from public.jobs where table_id = '${t}' and kind = 'catchup' and status = 'queued'`).split(" ");
  check("Sam writing again starts his own AI on what was said meanwhile", cu[1] === samId, cu);
  const asked = psql(`select question_id from public.jobs where id = '${cu[0]}'`);
  check("which does not stop him editing his message", psql(`update public.jobs set status = 'running', started_at = now(), lease_until = now() + interval '5 minutes' where id = '${cu[0]}'; select public.ai_started_on('${asked}')`).endsWith("f"));
  const away = (await anon("runner_teammates", { token: device.sam, job: cu[0] })).body?.away;
  check("it is handed the answer and what was asked", away?.length === 1 && /Not tonight/.test(away[0].body) && /google only/.test(away[0].asked), away);
  await anon("runner_notes", { token: device.sam, job: cu[0] });
  const count = () => psql(`select count(*) from public.messages where table_id = '${t}'`);
  const before = count();
  const quiet = await anon("runner_caught_up", { token: device.sam, job: cu[0], words: " " });
  check("with nothing wrong it says nothing", quiet.status === 200 && count() === before && psql(`select status from public.jobs where id = '${cu[0]}'`) === "done", quiet);
  await heard("silent");
  check("and does not look at the same answer twice", catchups() === "1", catchups());

  // A second answer on his notes, and this time something was wrong.
  job = runJob(maya, "and friday?");
  await anon("runner_notes", { token: device.maya, job, used: [samId] });
  await anon("runner_finish", { token: device.maya, job, answer: "Friday is fine.", info: { read: "main" } });
  await heard("silent");
  const cu2 = psql(`select id from public.jobs where table_id = '${t}' and kind = 'catchup' and status = 'queued'`);
  psql(`update public.jobs set status = 'running', started_at = now(), lease_until = now() + interval '5 minutes' where id = '${cu2}'`);
  check("nobody else's connection can speak through it", (await anon("runner_caught_up", { token: device.maya, job: cu2, words: "hi" })).status >= 400);
  await anon("runner_caught_up", { token: device.sam, job: cu2, words: "Staff accounts have no Google emails, so Friday breaks them.", info: { read: "main", model: "claude-sonnet-5-6" } });
  await o.page.waitForSelector("text=Staff accounts have no Google emails", { timeout: 15000 });
  const spoke = await o.page.locator("[data-ai='true']", { hasText: "Staff accounts" }).last().textContent();
  check("what it says shows in the chat as Sam's Claude", /Sam Lee's Claude looked over what was said meanwhile/.test(spoke), spoke);

  // Dropping lines, and only one's own.
  const mine = psql(`select id from public.shared_notes where member_id = '${samId}' order by created_at limit 1`);
  job = runJob(maya, "x y z");
  await anon("runner_notes", { token: device.maya, job, drop_: [mine] });
  check("an AI cannot drop someone else's note", psql(`select count(*) from public.shared_notes where id = '${mine}'`) === "1");
  job = runJob(samId, "bookings is done");
  await anon("runner_notes", { token: device.sam, job, add_: ["Bookings is fully moved; the old login is no longer needed."], drop_: [mine] });
  check("its own line goes when it is no longer true", !/still needs the old login/.test(notesOf(samId)) && /fully moved/.test(notesOf(samId)), notesOf(samId));

  // Private and No AI chats.
  const room = psql(`insert into public.chats (table_id, name, created_by, private, set_up) values ('${t}', 'Quiet', '${samId}', true, true) returning id`).split("\n")[0];
  psql(`insert into public.chat_people (chat_id, member_id) values ('${room}', '${samId}') on conflict do nothing`);
  job = runJob(samId, "between us", "look", room);
  const held = (await anon("runner_teammates", { token: device.sam, job })).body;
  const kept = notesOf(samId);
  await anon("runner_notes", { token: device.sam, job, add_: ["Sam said something in a private room."] });
  check("nothing said in a private chat becomes a note", held?.keeps === false && notesOf(samId) === kept, held);

  // Who may read, and the switch.
  const direct = await rest(token.sam, "shared_notes?select=body");
  check("nobody reads the notes straight from the table", direct.status >= 400 || direct.body?.length === 0, direct);
  check("a client reads none", !(await rpc(token.elena, "notes_shared_by", { m: samId })).body);
  check("the team can see what an AI shared", (await rpc(token.maya, "notes_shared_by", { m: samId })).body?.notes?.length > 0);
  await sam.page.goto(`${APP}/t/${t}`);
  await sam.page.click("[data-testid=table-home] [data-person='Sam Lee'] [data-seat-ai=claude]");
  await sam.page.waitForSelector("[data-testid=ai-window]");
  check("his window lists them", await sam.page.waitForSelector("[data-testid=shared-notes]", { timeout: 8000 }).then(() => true, () => false));
  if (process.env.SHOT) { await sam.page.click("[data-testid=shared-notes] summary"); await sleep(1200); await sam.page.screenshot({ path: process.env.SHOT }); }
  await sam.page.click("[data-testid=opt-share-notes]");
  await sleep(1200);
  check("off: his notes are gone", notesOf(samId) === "" && psql(`select share_notes from public.members where id = '${samId}'`) === "f", notesOf(samId));
  job = runJob(samId, "another decision");
  await anon("runner_notes", { token: device.sam, job, add_: ["This should never be kept."] });
  check("and no new ones are kept", notesOf(samId) === "");
  job = runJob(maya, "what about sam?");
  check("nor handed to anyone", (await anon("runner_teammates", { token: device.maya, job })).body?.others?.length === 0);
} catch (e) { check("the run did not crash", false, e.stack || e.message); }
await browser.close();
console.log(JSON.stringify({ checks: results }, null, 2));
const failed = Object.values(results).filter((v) => v !== "pass").length;
console.log(`${Object.keys(results).length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
