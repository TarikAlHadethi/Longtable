// Scheduled and repeating requests (18 Dec 2026, item 16 of his list of what Claude Code has and Longtable lacks):
// "/schedule every day at 9am check the build" opens a window filled in from the words; saving keeps it; when it comes
// due it is asked as its person in that chat, marked Scheduled, and the table's AIs take it like any request. Only while
// their own Claude is on: off, it waits, and the run that follows says it ran late. A repeating one moves to its next
// time; a once one goes. Only its person sees, pauses or deletes it; a client cannot schedule.
//
//   node --experimental-websocket tests/db/schedules.mjs

import { execFileSync } from "node:child_process";
import { accessToken, inviteLink, join, launch, rpc, sleep, startTable } from "../lib.mjs";

const run = Date.now().toString(36);
const results = { checks: {} };
const check = (name, ok, detail) => { results.checks[name] = ok ? "pass" : `FAIL ${JSON.stringify(detail ?? "").slice(0, 400)}`; };
const sql = (q) => execFileSync("docker", ["exec", "-i", process.env.DB_CONTAINER || "supabase_db_longtable", "psql", "-U", "postgres", "-d", "postgres", "-At", "-c", q], { encoding: "utf8" }).trim().split(/\r?\n/)[0];
const until = async (fn, ms = 12000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(300); } return v; };

const browser = await launch();
try {
  const owner = await startTable(browser, `sched-${run}@example.test`, "Schedules", "Maya Stone");
  const T = owner.tableId;
  const sam = await join(browser, await inviteLink(owner.page, "developer"), `sched-sam-${run}@example.test`, "Sam Reed");
  const elena = await join(browser, await inviteLink(owner.page, "client"), `sched-elena-${run}@example.test`, "Elena Park");
  const p = owner.page;
  await p.goto(`${p.url().split("?")[0]}?c=general`);
  const maya = sql(`select id from public.members where table_id = '${T}' and display_name = 'Maya Stone'`);
  const chat = sql(`select id from public.chats where table_id = '${T}' and is_general`);
  // Her own Claude, on.
  sql(`insert into public.connections (table_id, member_id, kind, token_hash, label, last_seen) values ('${T}', '${maya}', 'claude', encode(extensions.digest('sched-${run}', 'sha256'), 'hex'), 'mine', now())`);
  const box = p.locator("textarea").first();

  // The window, filled in from the words.
  await box.fill("/schedule every weekday at 9am check the build and tell me what broke");
  await box.press("Enter");
  const win = p.locator("[data-testid=schedule-window]");
  await win.waitFor({ timeout: 8000 });
  check("/schedule opens the window with the words read", (await win.locator("[data-testid=schedule-words]").inputValue()) === "check the build and tell me what broke" && (await win.locator("[data-testid=schedule-time]").inputValue()) === "09:00", await win.locator("[data-testid=schedule-words]").inputValue());
  check("nothing was sent to the chat", sql(`select count(*) from public.messages where chat_id = '${chat}' and body like '%check the build%'`) === "0");
  await win.locator("[data-testid=schedule-save]").click();
  await until(() => win.locator("[data-testid=schedule-row]").count());
  check("saved, it is listed with when it runs", /Every weekday at 9:00 am/.test(await win.locator("[data-testid=schedule-row]").first().innerText()));
  const s1 = sql(`select id from public.schedules where member_id = '${maya}' and repeat = 'weekdays'`);
  check("kept with her time zone and a next time ahead", !!s1 && sql(`select next_at > now() and tz <> '' from public.schedules where id = '${s1}'`) === "t");

  // Only its person.
  const samToken = await accessToken(sam.context);
  const theirs = await rpc(samToken, "my_schedules", { t: T });
  check("a teammate does not see it", Array.isArray(theirs.body) && theirs.body.length === 0, theirs);
  const del = await rpc(samToken, "delete_schedule", { s: s1 });
  check("a teammate cannot delete it", del.status >= 400 && sql(`select count(*) from public.schedules where id = '${s1}'`) === "1", del);
  const cl = await rpc(await accessToken(elena.context), "add_schedule", { c: chat, words: "do it", rep: "daily", at_time: "09:00", tz: "UTC" });
  check("a client cannot schedule", cl.status >= 400, cl);
  check("nobody reads the table directly", (await rpc(samToken, "fire_schedules", {})).status >= 400);

  // Pause and resume.
  await win.locator("[data-testid=schedule-pause]").click();
  await until(async () => sql(`select paused from public.schedules where id = '${s1}'`) === "t");
  check("Pause holds it", sql(`select paused from public.schedules where id = '${s1}'`) === "t" && /paused/.test(await win.locator("[data-testid=schedule-row]").first().innerText()));
  await win.locator("[data-testid=schedule-pause]").click();
  await until(async () => sql(`select paused from public.schedules where id = '${s1}'`) === "f");
  check("Resume picks the next time from now", sql(`select not paused and next_at > now() from public.schedules where id = '${s1}'`) === "t");
  await p.keyboard.press("Escape");

  // Coming due, with her Claude on: asked as her, marked, and the table takes it.
  sql(`update public.schedules set next_at = now() - interval '10 seconds' where id = '${s1}'`);
  sql(`select public.fire_schedules()`);
  const m1 = sql(`select id from public.messages where chat_id = '${chat}' and meta ? 'scheduled' order by created_at desc limit 1`);
  check("due, it is asked as her in that chat", !!m1 && sql(`select member_id = '${maya}' and body = 'check the build and tell me what broke' from public.messages where id = '${m1}'`) === "t");
  check("and an AI takes it", sql(`select count(*) from public.jobs where question_id = '${m1}'`) !== "0");
  check("a repeating one moves to its next time", sql(`select next_at > now() and runs = 1 from public.schedules where id = '${s1}'`) === "t");
  const shown = await until(() => p.locator("[data-mid]", { hasText: "check the build and tell me what broke" }).locator("[data-testid=scheduled]").count());
  check("the chat shows it was scheduled", !!shown && !/late/.test(await p.locator("[data-testid=scheduled]").first().innerText()));

  // Her Claude off: it waits; back on, it runs and says it ran late. A once one then goes.
  sql(`update public.connections set last_seen = now() - interval '10 minutes' where member_id = '${maya}'`);
  const once = await rpc(await accessToken(owner.context), "add_schedule", { c: chat, words: "send Daniel the update", rep: "once", at: new Date(Date.now() + 60e3).toISOString(), tz: "Asia/Dubai" });
  check("a once one is kept", once.status < 300, once);
  sql(`update public.schedules set next_at = now() - interval '5 minutes' where id = '${once.body}'`);
  sql(`select public.fire_schedules()`);
  check("with her computer off, it waits", sql(`select count(*) from public.messages where chat_id = '${chat}' and body = 'send Daniel the update'`) === "0" && sql(`select count(*) from public.schedules where id = '${once.body}'`) === "1");
  sql(`update public.connections set last_seen = now() where member_id = '${maya}'`);
  sql(`select public.fire_schedules()`);
  check("back on, it runs and says it ran late", sql(`select (meta->>'late')::boolean from public.messages where chat_id = '${chat}' and body = 'send Daniel the update'`) === "t");
  check("a once one goes after it runs", sql(`select count(*) from public.schedules where id = '${once.body}'`) === "0");
  check("the late run says so on screen", !!(await until(() => p.locator("[data-testid=scheduled]", { hasText: "ran late" }).count())));

  // Taken off the table: hers go.
  const s2 = (await rpc(await accessToken(sam.context), "add_schedule", { c: chat, words: "check the logs", rep: "daily", at_time: "08:00", tz: "UTC" })).body;
  check("a developer can schedule", !!s2 && sql(`select count(*) from public.schedules where id = '${s2}'`) === "1");
  const samId = sql(`select id from public.members where table_id = '${T}' and display_name = 'Sam Reed'`);
  sql(`update public.members set removed_at = now() where id = '${samId}'`);
  sql(`update public.schedules set next_at = now() - interval '1 second' where id = '${s2}'`);
  sql(`select public.fire_schedules()`);
  check("someone taken off: theirs go, never asked", sql(`select count(*) from public.schedules where id = '${s2}'`) === "0" && sql(`select count(*) from public.messages where body = 'check the logs'`) === "0");

  // Deleting from the window.
  await box.fill("/schedule");
  await box.press("Enter");
  await win.waitFor();
  await until(() => win.locator("[data-testid=schedule-row]").count());
  await win.locator("[data-testid=schedule-delete]").first().click();
  check("Delete takes it away", !!(await until(async () => sql(`select count(*) from public.schedules where id = '${s1}'`) === "0")));
} catch (e) {
  results.error = String(e?.stack || e).slice(0, 800);
} finally {
  await browser.close();
}
const failed = Object.values(results.checks).filter((v) => v !== "pass").length + (results.error ? 1 : 0);
console.log(JSON.stringify(results, null, 2));
console.log(failed ? `${failed} failed` : `all ${Object.keys(results.checks).length} passed`);
process.exit(failed ? 1 : 0);
