// A chat carries on its own work, and finished work can be kept into the project. A new task in a chat starts from
// that chat's latest work that changed something and is not kept yet, so a follow-up never loses what was just made;
// "Keep it" (or the table, by itself) queues a keep job for a connection that knows how (0.1.74 on), which reports
// kept, or a clash said once in the chat. Played with a stand-in connection; no real AI.
//
//   node tests/db/carry-on.mjs

import { execFileSync } from "node:child_process";
import { accessToken, API, KEY, launch, rpc, startTable } from "../lib.mjs";

const run = Date.now().toString(36);
const results = { checks: {} };
const check = (name, ok, detail) => { results.checks[name] = ok ? "pass" : `FAIL ${JSON.stringify(detail ?? "").slice(0, 400)}`; };
const sql = (q) => execFileSync("docker", ["exec", "-i", process.env.DB_CONTAINER || "supabase_db_longtable", "psql", "-U", "postgres", "-d", "postgres", "-At", "-c", q], { encoding: "utf8" }).trim().split(/\r?\n/)[0];
const anon = async (fn, args) => {
  const res = await fetch(`${API}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: KEY, "Content-Type": "application/json" }, body: JSON.stringify(args) });
  const text = await res.text();
  try { return { status: res.status, body: JSON.parse(text) }; } catch { return { status: res.status, body: text }; }
};

const browser = await launch();
try {
  const owner = await startTable(browser, `carry-${run}@example.test`, "Carry on", "Maya");
  const table = owner.tableId;
  const token = await accessToken(owner.context);
  const maya = sql(`select id from public.members where table_id = '${table}' and role = 'owner'`);
  const general = sql(`select id from public.chats where table_id = '${table}' and is_general`);
  const code = (await rpc(token, "start_pairing", { t: table, ai_kind: "claude" })).body;
  const device = (await anon("pair_connection", { code, device_label: "carry" })).body.token;
  sql(`update public.jobs set status = 'skipped' where table_id = '${table}' and kind = 'intro'`);
  const say = (words) => sql(`insert into public.messages (table_id, chat_id, member_id, body) values ('${table}', '${general}', '${maya}', '${words}') returning id`);
  const round = (q, title) => sql(`select public.start_round('${table}', '${general}', '${q}', '${maya}', null, '${title}') ->> 'message_id'`);
  const taskOf = (title) => sql(`select id from public.tasks where table_id = '${table}' and title = '${title}'`);
  const finishWork = (task, changed) => sql(`update public.jobs set status = 'done', finished_at = now(), outcome = '{"changed": ${changed}}' where task_id = '${task}' and kind in ('work', 'answer'); update public.tasks set status = 'done', finished_at = now(), result = 'changed 1 file on x @ abc1234' where id = '${task}'`);
  const report = (version) => anon("runner_report", { token: device, limits: { ai: "claude", version } });

  // ---- carrying on
  round(say("make a cheat sheet of chapter 3"), "Cheat sheet");
  const first = taskOf("Cheat sheet");
  check("the chat's first task starts from the default branch", sql(`select coalesce(base_branch, '-') from public.tasks where id = '${first}'`) === "-");
  finishWork(first, true);
  const lookQ = say("what does the sheet cover");
  sql(`insert into public.jobs (table_id, chat_id, member_id, kind, question_id) values ('${table}', '${general}', '${maya}', 'look', '${lookQ}')`);
  const lookClaim = (await anon("runner_claim", { token: device, lane: "light" })).body;
  check("a question in the chat is told the chat's latest work, to read it", lookClaim?.kind === "look" && lookClaim.chat_branch === sql(`select branch from public.tasks where id = '${first}'`), lookClaim && { kind: lookClaim.kind, chat_branch: lookClaim.chat_branch });
  sql(`update public.jobs set status = 'skipped' where table_id = '${table}' and status in ('queued', 'running', 'waiting')`);
  round(say("why is there so much empty space"), "Less empty space");
  const second = taskOf("Less empty space");
  const firstBranch = sql(`select branch from public.tasks where id = '${first}'`);
  check("a new task in the same chat starts from the chat's latest work", sql(`select base_branch from public.tasks where id = '${second}'`) === firstBranch);
  const claim = (await anon("runner_claim", { token: device, lane: "heavy" })).body;
  check("the work's job is told where to start from", claim?.base_branch === firstBranch && claim?.task_title === "Less empty space", claim && { base: claim.base_branch, task: claim.task_title });
  sql(`update public.jobs set status = 'skipped' where table_id = '${table}' and status in ('queued', 'running', 'waiting')`);
  finishWork(second, false);
  round(say("now add the formulas page"), "Formulas page");
  check("work that changed nothing is passed over: the next starts from the latest that did", sql(`select base_branch from public.tasks where id = '${taskOf("Formulas page")}'`) === firstBranch);
  sql(`update public.jobs set status = 'skipped' where table_id = '${table}' and status in ('queued', 'running', 'waiting')`);

  // ---- keeping: a table with no repository keeps by itself, but only through a connection that knows how
  check("a table with no repository of its own keeps finished work by itself", sql(`select public.keeps_work('${table}')`) === "t");
  const third = taskOf("Formulas page");
  sql(`update public.tasks set status = 'working' where id = '${third}'`);
  await report("0.1.73");
  const oldJob = sql(`insert into public.jobs (table_id, chat_id, member_id, kind, task_id, status, outcome, asked_by) values ('${table}', '${general}', '${maya}', 'answer', '${third}', 'running', '{"changed": true}', '${maya}') returning id`);
  sql(`update public.jobs set connection_id = (select id from public.connections where table_id = '${table}' and revoked_at is null limit 1), attempts = 1, lease_until = now() + interval '5 minutes' where id = '${oldJob}'`);
  await anon("runner_finish", { token: device, job: oldJob, answer: "Done.", info: { read: "changed 1 file on x @ abc1234", changed: true } });
  check("an older connection is never asked to keep", sql(`select coalesce(kept, '-') from public.tasks where id = '${third}'`) === "-" && sql(`select count(*) from public.jobs where task_id = '${third}' and kind = 'keep'`) === "0");
  const off = await rpc(token, "keep_task", { task: third });
  check("Keep it with your own Claude off or too old says to turn it on, since it goes with your own sign-in", off.status >= 400 && /turn your Claude on/.test(JSON.stringify(off.body)), off.body);
  const huge = await anon("runner_report", { token: device, limits: { ai: "claude", version: "99999999999.1.1" } });
  check("a version too big to compare breaks nothing for anyone", sql(`select public.version_at_least('99999999999.1.1', array[0,1,74])`) === "f", huge);

  await report("0.1.74");
  const kj = (await rpc(token, "keep_task", { task: third })).body;
  check("Keep it queues a keep job and marks the task as being kept", typeof kj === "string" && sql(`select kept from public.tasks where id = '${third}'`) === "keeping", kj);
  const again = await rpc(token, "keep_task", { task: third });
  check("pressed twice, it is not queued twice", sql(`select count(*) from public.jobs where task_id = '${third}' and kind = 'keep'`) === "1", again);
  const kc = (await anon("runner_claim", { token: device, lane: "light" })).body;
  check("the keep job carries only what git needs, and the commit the task finished at", kc?.kind === "keep" && kc.branch && kc.title === "Formulas page" && kc.who === "Maya" && kc.at === "abc1234" && kc.chosen === false && !("history" in kc), kc);
  await anon("runner_finish", { token: device, job: kc.job_id, answer: "", info: { kept: true, into: "main @ abc1234" } });
  check("kept: the task says where", sql(`select kept || ' ' || kept_note from public.tasks where id = '${third}'`) === "kept main @ abc1234");
  round(say("one more change"), "One more");
  check("work that is kept is the project's now: the next task starts from the default branch again", sql(`select coalesce(base_branch, '-') from public.tasks where id = '${taskOf("One more")}'`) === "-");
  sql(`update public.jobs set status = 'skipped' where table_id = '${table}' and status in ('queued', 'running', 'waiting')`);

  // ---- kept by itself: queued on the computer that did the work, with nobody named; "not now" leaves Keep it
  const autoQ = say("tighten the footer");
  round(autoQ, "Footer");
  const footer = taskOf("Footer");
  const fj = sql(`select id from public.jobs where task_id = '${footer}' and kind in ('work', 'answer') limit 1`);
  sql(`update public.jobs set connection_id = (select id from public.connections where table_id = '${table}' and revoked_at is null limit 1), status = 'running', attempts = 1, lease_until = now() + interval '5 minutes' where id = '${fj}'`);
  await anon("runner_finish", { token: device, job: fj, answer: "Done.", info: { read: "changed 1 file on x @ def5678", changed: true } });
  const ak = (await anon("runner_claim", { token: device, lane: "light" })).body;
  check("finished work at a table with no repository is kept by itself, by the computer that did it, with nobody named", ak?.kind === "keep" && ak.title === "Footer" && ak.who === null, ak && { kind: ak.kind, title: ak.title, who: ak.who });
  await anon("runner_finish", { token: device, job: ak.job_id, answer: "", info: { kept: false, waiting: true, into: "main" } });
  check("kept by itself but not now: left with Keep it under it, nothing said", sql(`select coalesce(kept, '-') from public.tasks where id = '${footer}'`) === "-"
    && sql(`select count(*) from public.messages where chat_id = '${general}' and meta ->> 'part' = 'keep'`) === "0");
  sql(`update public.jobs set status = 'skipped' where table_id = '${table}' and status in ('queued', 'running', 'waiting')`);

  // ---- a clash is said once in the chat, and can be tried again
  const fourth = taskOf("One more");
  finishWork(fourth, true);
  await rpc(token, "keep_task", { task: fourth });
  const kc2 = (await anon("runner_claim", { token: device, lane: "light" })).body;
  await anon("runner_finish", { token: device, job: kc2.job_id, answer: "\"One more\" could not be kept into main by itself: it and main both changed `sheet.html`.", info: { kept: false, clash: true, into: "main" } });
  check("a clash marks the task and is said once in the chat", sql(`select kept from public.tasks where id = '${fourth}'`) === "clash"
    && sql(`select count(*) from public.messages where chat_id = '${general}' and meta ->> 'part' = 'keep'`) === "1");
  const retry = (await rpc(token, "keep_task", { task: fourth })).body;
  check("after a clash it can be tried again", typeof retry === "string" && sql(`select kept from public.tasks where id = '${fourth}'`) === "keeping", retry);

  // ---- the setting, and who may keep
  const set = await rpc(token, "set_keep_work", { t: table, mode: "ask" });
  check("the table can be set to keep only when asked", set.status < 300 && sql(`select public.keeps_work('${table}')`) === "f", set);
  const bad = await rpc(token, "set_keep_work", { t: table, mode: "always" });
  check("only auto or ask", bad.status >= 400);
  sql(`update public.tasks set kept = null where id = '${fourth}'; update public.jobs set status = 'skipped' where task_id = '${fourth}' and kind = 'keep'`);
  const outsider = await startTable(browser, `carry-out-${run}@example.test`, "Elsewhere", "Sam");
  const theirs = await rpc(await accessToken(outsider.context), "keep_task", { task: fourth });
  check("nobody from another table can keep it", theirs.status >= 400, theirs);
  const stranger = await anon("keep_task", { task: fourth });
  check("nor anyone signed out", stranger.status >= 400, stranger);
} finally {
  await browser.close();
}
const failed = Object.entries(results.checks).filter(([, v]) => v !== "pass");
for (const [k, v] of Object.entries(results.checks)) console.log(`${v === "pass" ? "pass" : "FAIL"}  ${k}${v === "pass" ? "" : `  ${v.slice(5)}`}`);
console.log(failed.length ? `\n${failed.length} failed` : "\nall passed");
process.exit(failed.length ? 1 : 0);
