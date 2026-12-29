// Shared notes with two real Claudes, each on its own computer: Sam's keeps a note as it works for Sam, Maya's reads it
// and answers with Sam's side in mind while he is away (arguing it first for a real decision, not for a plain question),
// and when Sam writes again his own Claude speaks up about what the notes did not say.
//
//   node --experimental-websocket tests/ai/shared-notes.mjs        LONGTABLE_MODEL picks the model (sonnet)

import { execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { APP, accessToken, inviteLink, join as joinTable, launch, rpc, sleep, startTable } from "../lib.mjs";

const bin = join(resolve(fileURLToPath(new URL("../..", import.meta.url))), "packages", "connect", "bin", "longtable.mjs");
const psql = (q) => execFileSync("docker", ["exec", "-i", process.env.DB_CONTAINER || "supabase_db_longtable", "psql", "-U", "postgres", "-d", "postgres", "-At", "-v", "ON_ERROR_STOP=1", "-c", q], { encoding: "utf8" }).trim();
const run = Date.now().toString(36);
const results = { checks: {} };
const check = (name, ok, detail) => { results.checks[name] = ok ? "pass" : `FAIL ${JSON.stringify(detail ?? "").slice(0, 700)}`; };

// A small project of the team's, the same on both computers.
const root = mkdtempSync(join(tmpdir(), "longtable-notes-"));
const project = (who) => {
  const d = join(root, who); mkdirSync(join(d, "src"), { recursive: true });
  writeFileSync(join(d, "README.md"), "# Booking app\nA small booking site. Sign-in lives in src/login.js, bookings in src/bookings.js.\n");
  writeFileSync(join(d, "src", "login.js"), "// Email and password sign-in.\nexport function signInWithPassword(email, password) { return check(email, password); }\nexport function currentUser(session) { return session.passwordUser; }\n");
  writeFileSync(join(d, "src", "bookings.js"), "import { currentUser } from './login.js';\n// Moving to the new store: list() is moved, create() is not yet.\nexport function create(session, slot) { return save(currentUser(session).id, slot); }\n");
  for (const a of [["init", "-q"], ["add", "."], ["-c", "user.name=T", "-c", "user.email=t@example.test", "commit", "-qm", "Start"]]) spawnSync("git", a, { cwd: d });
  return d;
};
const homes = {}, runners = [];
const connect = async (who, token, t) => {
  homes[who] = mkdtempSync(join(tmpdir(), `longtable-home-${who}-`));
  const env = { ...process.env, LONGTABLE_HOME: homes[who], LONGTABLE_MODEL: process.env.LONGTABLE_MODEL || "sonnet", LONGTABLE_FULL: "off", LONGTABLE_NO_UPDATE: "1" };
  const code = (await rpc(token, "start_pairing", { t, ai_kind: "claude" })).body;
  const c = spawnSync(process.execPath, [bin, "connect", code, "--app", APP, "--repo", project(who), "--no-autostart", "--no-run"], { env, encoding: "utf8" });
  if (c.status !== 0) throw new Error(c.stderr || c.stdout);
  runners.push(spawn(process.execPath, [bin, "run"], { env, stdio: process.env.SHOW_RUNNER ? "inherit" : "ignore", windowsHide: true }));
};

const browser = await launch();
try {
  const o = await startTable(browser, `sn-${run}@example.test`, "Booking app", "Maya Stone");
  const sam = await joinTable(browser, await inviteLink(o.page, "developer"), `sn-sam-${run}@example.test`, "Sam Lee");
  const t = o.tableId, general = psql(`select id from public.chats where table_id = '${t}' and is_general`);
  const token = { maya: await accessToken(o.context), sam: await accessToken(sam.context) };
  await Promise.all([connect("maya", token.maya, t), connect("sam", token.sam, t)]);
  // Both have read the project and said hello.
  for (let i = 0; i < 120 && psql(`select count(*) from public.jobs where table_id = '${t}' and kind = 'intro' and status = 'done'`) !== "2"; i++) await sleep(1000);
  const until = async (q, secs = 150) => { for (let i = 0; i < secs; i++) { const v = psql(q); if (v && v !== "0") return v; await sleep(1000); } return ""; };
  const answer = (q) => until(`select row_to_json(m) from public.messages m join public.jobs j on j.result_message_id = m.id where j.question_id = '${q}' and m.kind = 'answer' and coalesce(m.meta ->> 'part', '') <> 'catchup' limit 1`);
  const ask = async (who, body) => { const r = await rpc(token[who], "ask_table", { c: general, body }); if (r.status >= 300) throw new Error(JSON.stringify(r.body)); await sleep(300); return psql(`select id from public.messages where chat_id = '${general}' and not by_ai order by created_at desc limit 1`); };

  // Sam and his Claude: a decision and its reason, said once.
  const q1 = await ask("sam", "claude, does create() in bookings still use the old password login? I'm only half done moving bookings, so I decided nobody removes the password login before I finish, around Thursday 14 January.");
  await answer(q1);
  const note = await until(`select string_agg(body, ' | ') from public.shared_notes n join public.members m on m.id = n.member_id where n.table_id = '${t}' and m.display_name = 'Sam Lee'`, 20);
  results.note = note;
  check("Sam's Claude notes what he decided and why, by itself", /password/i.test(note) && /(thursday|14)/i.test(note), note);

  // Maya decides something that touches it.
  const q2 = await ask("maya", "claude, thinking of removing the password login tonight and going Google only. should we? talk it over before you answer");
  const a2 = JSON.parse(await answer(q2) || "{}");
  results.decision = a2.body;
  check("Maya's own Claude answers with Sam's side in it", /sam/i.test(a2.body || "") && /(thursday|14|half|finish|bookings)/i.test(a2.body || ""), a2.body);
  check("marked as his notes, argued first", (a2.meta?.notes_from || []).length === 1 && a2.meta.talked === true, a2.meta);
  check("only Maya's Claude worked on it", psql(`select count(distinct member_id) from public.jobs where question_id = '${q2}'`) === "1");

  // A plain question brings nobody's side in.
  const q3 = await ask("maya", "claude, which file is sign-in in?");
  const a3 = JSON.parse(await answer(q3) || "{}");
  check("a plain question is answered plainly", /login\.js/.test(a3.body || "") && !a3.meta?.talked, a3);

  // Sam is back, and says something his notes never had.
  psql(`insert into public.messages (table_id, chat_id, member_id, body) values ('${t}', '${general}', (select id from public.members where table_id = '${t}' and display_name = 'Sam Lee'), 'morning all. btw the staff accounts have no google email at all, found out from the client last night')`);
  const cu = await until(`select status from public.jobs where table_id = '${t}' and kind = 'catchup' and status in ('done', 'failed', 'skipped')`, 100)
    || await until(`select 'answered' from public.messages where table_id = '${t}' and by_ai and kind = 'answer' and member_id = (select id from public.members where table_id = '${t}' and display_name = 'Sam Lee') and created_at > now() - interval '3 minutes' limit 1`, 20);
  const back = psql(`select coalesce(string_agg(body, ' || '), '') from public.messages where table_id = '${t}' and by_ai and kind = 'answer' and created_at > (select max(created_at) from public.messages where table_id = '${t}' and not by_ai)`);
  results.back = { cu, back };
  check("when Sam writes again, his own Claude looks at what was said meanwhile", !!cu && cu !== "failed" && cu !== "skipped", results.back);
  check("and says what changes it", /staff/i.test(back) && /google/i.test(back), back);
  // The look over what was said meanwhile, by itself: silent when the answer holds, one short message when it does not.
  // Started here as the server would (jobs_catch_up), since the listener may well answer such a message instead.
  const samId = psql(`select id from public.members where table_id = '${t}' and display_name = 'Sam Lee'`);
  const lookOver = async (words) => {
    psql(`delete from public.notes_checked where member_id = '${samId}'`);
    const q = psql(`insert into public.messages (table_id, chat_id, member_id, body) values ('${t}', '${general}', '${samId}', '${words}') returning id`).split("\n")[0];
    psql(`delete from public.listens where chat_id = '${general}'`);
    const j = psql(`insert into public.jobs (table_id, member_id, kind, chat_id, question_id) values ('${t}', '${samId}', 'catchup', '${general}', '${q}') returning id`).split("\n")[0];
    const status = await until(`select status from public.jobs where id = '${j}' and status in ('done', 'failed', 'skipped')`);
    return { status, said: psql(`select coalesce((select body from public.messages m join public.jobs j on j.result_message_id = m.id where j.id = '${j}'), '')`) };
  };
  const quiet = await lookOver("coffee first");
  check("with nothing to correct, the look over what was said stays silent", quiet.status === "done" && !quiet.said, quiet);
  const changed = await lookOver("late night yesterday, finished moving bookings, create() no longer uses the password user, pushing it now");
  results.changed = changed.said;
  check("when the answer is out of date, it says so, shortly", changed.status === "done" && /(bookings|move|create)/i.test(changed.said) && changed.said.length < 900, changed);
} catch (e) { check("the run did not crash", false, e.stack || e.message); }
for (const r of runners) r.kill();
await browser.close();
await sleep(500);
if (process.env.KEEP_HOMES) console.log(homes); else for (const d of [root, ...Object.values(homes)]) try { rmSync(d, { recursive: true, force: true }); } catch {}
console.log(JSON.stringify(results, null, 2));
const failed = Object.values(results.checks).filter((v) => v !== "pass").length;
console.log(`${Object.keys(results.checks).length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
