// Changing or taking back what you sent (16 Dec 2026, item 6 of his list of what Claude Code has and Longtable lacks):
// your own message can have its words changed, or be taken back, until an AI has started on it. A teammate sees either
// at once. The listener having decided (or staying quiet) does not count: its decision is dropped and the message is
// heard again. Work, a look or an answer does, and then the message stays. Nobody changes another person's message.
//
//   node --experimental-websocket tests/db/edit-message.mjs

import { execFileSync } from "node:child_process";
import { accessToken, inviteLink, join, launch, rpc, sleep, startTable } from "../lib.mjs";

const run = Date.now().toString(36);
const results = { checks: {} };
const check = (name, ok, detail) => { results.checks[name] = ok ? "pass" : `FAIL ${JSON.stringify(detail ?? "").slice(0, 400)}`; };
const sql = (q) => execFileSync("docker", ["exec", "-i", process.env.DB_CONTAINER || "supabase_db_longtable", "psql", "-U", "postgres", "-d", "postgres", "-At", "-c", q], { encoding: "utf8" }).trim();
const until = async (fn, ms = 12000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(300); } return v; };

const browser = await launch();
try {
  const owner = await startTable(browser, `edit-${run}@example.test`, "Edit", "Maya Stone");
  const T = owner.tableId;
  const link = await inviteLink(owner.page, "developer");
  const sam = await join(browser, link, `edit-sam-${run}@example.test`, "Sam Reed");
  const p = owner.page;
  await p.goto(`${p.url().split("?")[0]}?c=general`);
  const box = p.locator("textarea").first();
  const say = async (words) => { await box.fill(words); await box.press("Enter"); await p.waitForFunction((w) => [...document.querySelectorAll("[data-mid]")].some((m) => m.textContent.includes(w) && !m.className.includes("pending")), words, { timeout: 15000 }); await sleep(600); };
  const row = (words) => p.locator("[data-mid]", { hasText: words }).last();
  const idOf = (words) => sql(`select id from public.messages where table_id = '${T}' and body = '${words}' order by created_at desc limit 1`);

  await say("the logo shuold be bigger");
  await row("the logo shuold be bigger").hover();
  check("your own message offers Edit and Take back", await row("the logo shuold be bigger").locator("[data-testid=edit]").isVisible() && await row("the logo shuold be bigger").locator("[data-testid=take-back]").isVisible());
  const first = idOf("the logo shuold be bigger");
  // The listener already decided to stay quiet on it: that does not hold the message.
  const mayaId = sql(`select id from public.members where table_id = '${T}' and display_name = 'Maya Stone'`);
  const chat = sql(`select chat_id from public.messages where id = '${first}'`);
  const listened = sql(`insert into public.jobs (table_id, chat_id, member_id, kind, status, question_id, outcome) values ('${T}', '${chat}', '${mayaId}', 'listen', 'done', '${first}', '{"act":"silent"}') returning id`).split(/\r?\n/)[0];
  await row("the logo shuold be bigger").locator("[data-testid=edit]").click();
  const edit = p.locator("[data-testid=edit-box] textarea");
  check("Edit opens the words in place", (await edit.inputValue()) === "the logo shuold be bigger");
  await edit.fill("the logo should be bigger");
  await edit.press("Enter");
  check("Enter keeps the new words", await until(() => p.locator("[data-mid]", { hasText: "the logo should be bigger" }).count()));
  check("and says it was edited", await until(async () => /edited/.test(await row("the logo should be bigger").textContent())));
  check("the database holds the new words", sql(`select body from public.messages where id = '${first}'`) === "the logo should be bigger");
  check("a teammate sees the new words at once", await until(() => sam.page.locator("[data-mid]", { hasText: "the logo should be bigger" }).count()));
  check("the listener's old decision is dropped, so it is heard again", sql(`select status || ':' || coalesce(question_id::text, '') from public.jobs where id = '${listened}'`) === "skipped:");

  await row("the logo should be bigger").hover();
  await row("the logo should be bigger").locator("[data-testid=edit]").click();
  await p.locator("[data-testid=edit-box] textarea").fill("never mind");
  await p.locator("[data-testid=edit-box] textarea").press("Escape");
  check("Escape leaves it as it was", (await p.locator("[data-testid=edit-box]").count()) === 0 && sql(`select body from public.messages where id = '${first}'`) === "the logo should be bigger");

  await say("oops wrong chat");
  const second = idOf("oops wrong chat");
  const queued = sql(`insert into public.jobs (table_id, chat_id, member_id, kind, status, question_id) values ('${T}', '${chat}', '${mayaId}', 'look', 'queued', '${second}') returning id`).split(/\r?\n/)[0];
  await row("oops wrong chat").hover();
  await row("oops wrong chat").locator("[data-testid=take-back]").click();
  check("Take back removes it from the chat", await until(async () => (await p.locator("[data-mid]", { hasText: "oops wrong chat" }).count()) === 0));
  check("and from the database", sql(`select count(*) from public.messages where id = '${second}'`) === "0");
  check("a teammate sees it go at once", await until(async () => (await sam.page.locator("[data-mid]", { hasText: "oops wrong chat" }).count()) === 0));
  check("what was waiting to be done with it is dropped", sql(`select status from public.jobs where id = '${queued}'`) === "skipped");

  // Once an AI has started on it, the message stays.
  await say("what does the booking page do");
  const third = idOf("what does the booking page do");
  sql(`insert into public.jobs (table_id, chat_id, member_id, kind, status, question_id, started_at) values ('${T}', '${chat}', '${mayaId}', 'look', 'running', '${third}', now())`);
  const tok = await accessToken(owner.context);
  const edited = await rpc(tok, "edit_message", { m: third, words: "something else" });
  check("once an AI started on it, its words cannot change", edited.body?.status === "started" && sql(`select body from public.messages where id = '${third}'`) === "what does the booking page do", edited.body);
  const gone = await rpc(tok, "take_back_message", { m: third });
  check("nor can it be taken back", gone.body?.status === "started" && sql(`select count(*) from public.messages where id = '${third}'`) === "1", gone.body);
  await p.reload();
  await row("what does the booking page do").hover();
  check("and it no longer offers Edit", (await row("what does the booking page do").locator("[data-testid=edit]").count()) === 0);
  check("an earlier message of yours is held by it too", (await row("the logo should be bigger").locator("[data-testid=edit]").count()) === 0
    && (await rpc(tok, "edit_message", { m: first, words: "x" })).body?.status === "started");

  // Nobody changes or takes back another person's message.
  const samTok = await accessToken(sam.context);
  await sam.page.locator("textarea").first().fill("sam's own words");
  await sam.page.locator("textarea").first().press("Enter");
  await until(() => idOf("sam''s own words"));
  const samMsg = idOf("sam''s own words");
  const stranger = await rpc(tok, "edit_message", { m: samMsg, words: "changed by maya" });
  check("nobody changes another person's message", stranger.status >= 400 && sql(`select body from public.messages where id = '${samMsg}'`) === "sam's own words", stranger);
  const stranger2 = await rpc(tok, "take_back_message", { m: samMsg });
  check("nor takes it back", stranger2.status >= 400 && sql(`select count(*) from public.messages where id = '${samMsg}'`) === "1", stranger2);
  await p.locator("[data-mid]", { hasText: "sam's own words" }).hover();
  check("and theirs offers neither", (await p.locator("[data-mid]", { hasText: "sam's own words" }).locator("[data-testid=edit], [data-testid=take-back]").count()) === 0);
  check("Sam can change their own", (await rpc(samTok, "edit_message", { m: samMsg, words: "sam's better words" })).body?.status === "edited");
} finally {
  await browser.close();
}
const failed = Object.values(results.checks).filter((v) => v !== "pass").length;
console.log(JSON.stringify(results, null, 2));
console.log(failed ? `${failed} failed` : `all ${Object.keys(results.checks).length} passed`);
process.exit(failed ? 1 : 0);
