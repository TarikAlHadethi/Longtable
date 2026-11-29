// Days in a chat: a line with the day between one day's messages and the next, on the team's side and the client's,
// and on the client's side the time each thing was said, as under a message on the team's side. No AI.
//
//   node --experimental-websocket tests/db/chat-days.mjs

import { execFileSync } from "node:child_process";
import { APP, accessToken, inviteLink, join as joinTable, launch, rpc, startTable } from "../lib.mjs";

const run = Date.now().toString(36);
const results = {};
const check = (name, ok, detail) => { results[name] = ok ? "pass" : `FAIL ${JSON.stringify(detail ?? "").slice(0, 300)}`; };
const sql = (q) => execFileSync("docker", ["exec", "-i", process.env.DB_CONTAINER || "supabase_db_longtable", "psql", "-U", "postgres", "-d", "postgres", "-At", "-c", q], { encoding: "utf8" }).trim();
const browser = await launch();
try {
  const owner = await startTable(browser, `days-${run}@example.test`, "Fernhill Dental", "Maya Stone");
  const t = owner.tableId;
  const elena = await joinTable(browser, await inviteLink(owner.page, "client"), `days-elena-${run}@example.test`, "Elena Ruiz");
  const ot = await accessToken(owner.context);
  const client = sql(`select id from public.members where table_id = '${t}' and role = 'client'`);
  const maya = sql(`select id from public.members where table_id = '${t}' and display_name = 'Maya Stone'`);
  const general = sql(`select id from public.chats where table_id = '${t}' and is_general`);

  // Three days of the team's chat: two days ago (twice), yesterday, today.
  for (const [ago, words] of [["2 days", "first thing"], ["2 days", "second thing"], ["1 day", "yesterday's word"], ["0 days", "today's word"]]) {
    // Written as a person writes, then moved back in time (a person's message takes the server's time when written).
    const id = sql(`insert into public.messages (table_id, chat_id, member_id, body) values ('${t}', '${general}', '${maya}', '${words.replace(/'/g, "''")}') returning id`).slice(0, 36);
    sql(`update public.messages set created_at = now() - interval '${ago}' - interval '1 minute' where id = '${id}'`);
  }
  await owner.page.goto(`${APP}/t/${t}`);
  await owner.page.waitForSelector("text=today's word", { state: "attached" });
  await owner.page.click("[data-chat='General'] a, [data-chat='General'] button:not([aria-haspopup])"); await owner.page.waitForTimeout(1500);
  const rules = await owner.page.locator("[data-testid=day-rule]").allTextContents();
  check("the team's chat has one line for each day, not one a message", rules.length === 3 && rules[1] === "Yesterday" && rules[2] === "Today", rules);

  // The client's chat over two days, and the same on the team's view of it.
  await rpc(ot, "team_say", { m: client, words: "Hi Elena, welcome." });
  sql(`update public.client_lines set created_at = now() - interval '3 days' where member_id = '${client}'`);
  await rpc(ot, "team_say", { m: client, words: "Does Tuesday work?" });
  for (const page of [elena.page, owner.page]) {
    await page.goto(`${APP}/t/${t}${page === owner.page ? "?side=client" : ""}`);
    await page.waitForSelector("text=Does Tuesday work?");
    const days = await page.locator("[data-testid=client-chat] [data-testid=day-rule]").allTextContents();
    const who = page === owner.page ? "the team's view of it" : "the client's page";
    check(`${who} has a line for each day`, days.length === 2 && days[1] === "Today", days);
    const at = await page.locator("[data-testid=team-line]", { hasText: "Does Tuesday work?" }).locator("[data-testid=said-at]").textContent();
    check(`${who} says when each thing was said`, /^\d{1,2}:\d{2} (am|pm)$/.test(at ?? ""), at);
  }
} catch (e) { check("the run did not crash", false, e.stack || e.message); }
await browser.close();
console.log(JSON.stringify({ checks: results }, null, 2));
const failed = Object.values(results).filter((v) => v !== "pass").length;
console.log(`${Object.keys(results).length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
