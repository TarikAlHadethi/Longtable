// Search in the open chat (16 Dec 2026, from his list of what Claude Code has and Longtable lacks): Ctrl+F opens it,
// it searches the whole chat (a message older than what the page read in is found too) and only that chat, picking a
// match brings it into view and lights it, and a word nobody said says so.
//
//   node tests/db/chat-search.mjs

import { execFileSync } from "node:child_process";
import { launch, sleep, startTable } from "../lib.mjs";

const run = Date.now().toString(36);
const results = { checks: {} };
const check = (name, ok, detail) => { results.checks[name] = ok ? "pass" : `FAIL ${JSON.stringify(detail ?? "").slice(0, 400)}`; };
const sql = (q) => execFileSync("docker", ["exec", "-i", process.env.DB_CONTAINER || "supabase_db_longtable", "psql", "-U", "postgres", "-d", "postgres", "-At", "-c", q], { encoding: "utf8" }).trim().split(/\r?\n/)[0];

const browser = await launch();
try {
  const owner = await startTable(browser, `search-${run}@example.test`, "Search", "Maya");
  const { tableId: T, page } = owner;
  const general = sql(`select id from public.chats where table_id = '${T}' and is_general`);
  const me = sql(`select id from public.members where table_id = '${T}' and role = 'owner'`);
  // One old message, then 400 newer ones: more than the page reads in at first.
  const old = sql(`insert into public.messages (table_id, chat_id, member_id, body, created_at) values ('${T}', '${general}', '${me}', 'we agreed on the purple elephant logo', now() - interval '3 days') returning id`);
  sql(`insert into public.messages (table_id, chat_id, member_id, body, created_at) select '${T}', '${general}', '${me}', 'filler message ' || n, now() - interval '2 days' + n * interval '1 minute' from generate_series(1, 400) n`);
  const other = sql(`insert into public.chats (table_id, name, created_by, set_up) values ('${T}', 'Design', '${me}', true) returning id`);
  sql(`insert into public.messages (table_id, chat_id, member_id, body) values ('${T}', '${other}', '${me}', 'another purple elephant in another chat')`);
  await page.reload();
  await page.waitForSelector("[data-mid]");
  check("the old message is not on the page at first", (await page.locator(`[data-mid='${old}']`).count()) === 0);

  await page.locator("[data-testid=messages]").click({ position: { x: 20, y: 20 } }).catch(() => {});
  await page.keyboard.press("Control+f");
  check("Ctrl+F opens search for the chat", await page.locator("[data-testid=chat-search]").isVisible().catch(() => false));
  await page.keyboard.type("purple elephant");
  await page.waitForSelector("[data-testid=search-hit]", { timeout: 10000 }).catch(() => {});
  const hits = await page.locator("[data-testid=search-hit]").allInnerTexts();
  check("it finds the old message, and only in this chat", hits.length === 1 && /purple elephant logo/.test(hits[0]), hits);
  check("the match is set apart in the words", (await page.locator("[data-testid=search-hit] mark").first().textContent()) === "purple elephant");
  await page.keyboard.press("Enter");
  const shown = await page.waitForSelector(`[data-mid='${old}']`, { timeout: 10000 }).then(() => true).catch(() => false);
  check("picking it reads it in", shown);
  await sleep(900);
  const view = await page.evaluate((id) => {
    const r = document.querySelector(`[data-mid='${id}']`).getBoundingClientRect(), s = document.querySelector("[data-testid=messages]").getBoundingClientRect();
    return { inView: r.top >= s.top && r.bottom <= s.bottom, lit: document.querySelector(`[data-mid='${id}']`).hasAttribute("data-found") };
  }, old);
  check("and brings it into view, lit", view.inView && view.lit, view);
  check("search closes once one is picked", (await page.locator("[data-testid=chat-search]").count()) === 0);

  await page.click("[data-testid=search-button]");
  await page.keyboard.type("zebra crossing");
  check("a word nobody said says so", await page.getByText("Nothing in #General says that.").waitFor({ timeout: 10000 }).then(() => true).catch(() => false), await page.locator("[data-testid=chat-search]").innerText().catch(() => ""));
  await page.keyboard.press("Escape");
  check("Escape closes it", (await page.locator("[data-testid=chat-search]").count()) === 0);

  // ---- every chat at the table (checklist 11)
  const secret = sql(`insert into public.chats (table_id, name, created_by, set_up, private) values ('${T}', 'Hidden', '${me}', true, true) returning id`);
  sql(`delete from public.chat_people where chat_id = '${secret}'`);
  sql(`insert into public.messages (table_id, chat_id, member_id, body) values ('${T}', '${secret}', '${me}', 'purple elephant in a room I left')`);
  sql(`update public.chats set created_by = null where id = '${secret}'`);
  await page.keyboard.press("Control+f");
  await page.click("[data-testid=search-all]");
  await page.keyboard.type("purple elephant");
  await page.waitForFunction(() => document.querySelectorAll("[data-testid=search-hit]").length >= 2, null, { timeout: 10000 }).catch(() => {});
  const all = await page.locator("[data-testid=search-hit]").allInnerTexts();
  check("All chats finds it in every chat this person sees, naming the chat", all.length === 2 && all.some((h) => /in #Design/.test(h)) && all.some((h) => /in #General/.test(h)), all);
  check("never in a private chat they are not in", !all.some((h) => /room I left/.test(h)), all);
  await page.locator("[data-testid=search-hit]", { hasText: "another chat" }).click();
  await page.waitForFunction(() => /another purple elephant/.test(document.querySelector("[data-found]")?.textContent || ""), null, { timeout: 10000 }).catch(() => {});
  check("picking one in another chat opens that chat and lights it", await page.locator("[data-found]", { hasText: "another purple elephant" }).count() === 1);
} finally {
  await browser.close();
}
const failed = Object.values(results.checks).filter((v) => v !== "pass").length;
console.log(JSON.stringify(results, null, 2));
console.log(failed ? `${failed} failed` : `all ${Object.keys(results.checks).length} passed`);
process.exit(failed ? 1 : 0);
