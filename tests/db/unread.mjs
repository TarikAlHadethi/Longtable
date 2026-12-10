// The number beside each chat in the sidebar: how many messages wait there for this person. It goes up live as
// people and AIs write (no refresh), never for their own messages or the AIs' talk among themselves, and clears when
// they open the chat, on every device. Played on a real page with a stand-in for the others; no real AI.
//
//   node --experimental-websocket tests/db/unread.mjs

import { execFileSync } from "node:child_process";
import { accessToken, launch, rpc, sleep, startTable } from "../lib.mjs";

const run = Date.now().toString(36);
const results = { checks: {} };
const check = (name, ok, detail) => { results.checks[name] = ok ? "pass" : `FAIL ${JSON.stringify(detail ?? "").slice(0, 400)}`; };
const sql = (q) => execFileSync("docker", ["exec", "-i", process.env.DB_CONTAINER || "supabase_db_longtable", "psql", "-U", "postgres", "-d", "postgres", "-At", "-c", q], { encoding: "utf8" }).trim().split(/\r?\n/)[0];

const browser = await launch();
try {
  const owner = await startTable(browser, `unread-${run}@example.test`, "Unread", "Maya");
  const { page, tableId: t } = owner;
  const token = await accessToken(owner.context);
  const maya = sql(`select id from public.members where table_id = '${t}' and role = 'owner'`);
  await rpc(token, "add_test_client", { t });
  const elena = sql(`select id from public.members where table_id = '${t}' and test`);
  const other = sql(`insert into public.chats (table_id, name, answers) values ('${t}', 'Planning', 'normal') returning id`);
  await page.waitForSelector(`[data-chat="Planning"]`, { timeout: 20000 });
  const badge = () => page.locator(`[data-chat="Planning"] [data-testid=chat-unread]`);
  const count = async () => ((await badge().count()) ? (await badge().textContent()).trim() : "");
  const say = (who, body, extra = "") => sql(`insert into public.messages (table_id, chat_id, member_id, body${extra ? ", kind, by_ai" : ""}) values ('${t}', '${other}', '${who}', '${body}'${extra}) returning id`);
  const waitFor = async (want, ms = 8000) => { const until = Date.now() + ms; while (Date.now() < until) { if ((await count()) === want) return true; await sleep(200); } return false; };

  check("a chat with nothing new shows no number", (await count()) === "");
  say(elena, "can we move the launch", ", 'client', false");
  check("a message in another chat raises its number at once, with no refresh", await waitFor("1"), await count());
  say(maya, "what the AI thinks", ", 'answer', true");
  check("an AI's answer counts too", await waitFor("2"), await count());
  say(maya, "my own note");
  say(maya, "what the AIs said among themselves", ", 'view', true");
  await sleep(2500);
  check("my own message and the AIs' talk among themselves never count", (await count()) === "2", await count());
  const [{ n: fromTable }] = (await rpc(token, "chats_unread", { t })).body.filter((r) => r.chat === other);
  check("the table counts the same, read from another device", fromTable === 2, fromTable);

  await page.locator(`[data-chat="Planning"] button`).first().click();
  await sleep(1500);
  check("opening the chat clears its number", (await badge().count()) === 0);
  say(elena, "and one more while it is open", ", 'client', false");
  await sleep(2000);
  const after = (await rpc(token, "chats_unread", { t })).body.find((r) => r.chat === other)?.n;
  check("a message in the chat being read counts as read, here and on every device", (await badge().count()) === 0 && after === 0, after);

  await page.locator(`[data-chat="General"] button`).first().click();
  say(elena, "back in General now?", ", 'client', false");
  check("away from it again, it counts again", await waitFor("1"), await count());
  await page.reload();
  await page.waitForSelector(`[data-chat="Planning"]`, { timeout: 20000 });
  check("and a reload shows the same number", await waitFor("1"), await count());

  const outsider = await startTable(browser, `unread-out-${run}@example.test`, "Elsewhere", "Sam");
  const theirs = (await rpc(await accessToken(outsider.context), "chats_unread", { t })).body;
  check("nobody at another table learns anything about this one", Array.isArray(theirs) && theirs.length === 0, theirs);
  const mark = await rpc(await accessToken(outsider.context), "chat_read", { c: other, upto: new Date().toISOString() });
  check("nor can they mark its chats read", mark.status >= 400, mark.status);
  if (process.env.SHOT) {
    await page.screenshot({ path: process.env.SHOT });
    // The number seen close, at a phone's or a sharp screen's density, to check it sits in the middle of its circle.
    const sharp = await browser.newContext({ deviceScaleFactor: Number(process.env.DPR || 4), storageState: await owner.context.storageState(), viewport: { width: Number(process.env.VW || 1920), height: 1000 } });
    const near = await sharp.newPage();
    await near.goto(page.url());
    await near.locator(`[data-chat="Planning"] [data-testid=chat-unread]`).screenshot({ path: process.env.SHOT.replace(/\.png$/, "-badge.png") });
    await sharp.close();
  }
} finally {
  await browser.close();
}
const failed = Object.entries(results.checks).filter(([, v]) => v !== "pass");
for (const [k, v] of Object.entries(results.checks)) console.log(`${v === "pass" ? "pass" : "FAIL"}  ${k}${v === "pass" ? "" : `  ${v.slice(5)}`}`);
console.log(failed.length ? `\n${failed.length} failed` : "\nall passed");
process.exit(failed.length ? 1 : 0);
