// The message box behaves like Claude's: "/" offers commands anywhere in a message, not only at its start, and a
// command named mid-message reaches the asker's own AI; Shift+Enter carries a numbered or bulleted list on by itself;
// and a long reply arriving while the reader is at the bottom glides into view instead of landing under the box.
// Played with a stand-in connection; no real AI.
//
//   node tests/db/box-like-claude.mjs

import { execFileSync } from "node:child_process";
import { accessToken, API, KEY, launch, rpc, sleep, startTable } from "../lib.mjs";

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
  const owner = await startTable(browser, `box-${run}@example.test`, "Box like Claude", "Maya");
  const { tableId: table, page } = owner;
  const token = await accessToken(owner.context);
  const code = (await rpc(token, "start_pairing", { t: table, ai_kind: "claude" })).body;
  const device = (await anon("pair_connection", { code, device_label: "box" })).body.token;
  sql(`update public.jobs set status = 'skipped' where table_id = '${table}' and kind = 'intro'`);
  await anon("runner_hello", { token: device });
  await anon("runner_commands", { token: device, list: [{ name: "ship-clinic", about: "Ship the clinic site", kind: "command" }, { name: "review", about: "Read code for bugs", kind: "builtin" }] });
  const general = sql(`select id from public.chats where table_id = '${table}' and is_general`);

  await page.setViewportSize({ width: 1400, height: 900 });
  await page.reload();
  const box = page.locator("textarea").first();
  await box.waitFor();

  // ---- "/" anywhere
  await box.fill("");
  await box.type("can you run /ship");
  const menu = await page.waitForSelector("[data-testid=slash-menu]", { timeout: 5000 }).then(() => page.textContent("[data-testid=slash-menu]")).catch(() => "");
  check("typing / mid-message offers her commands", /\/ship-clinic/.test(menu), menu);
  await page.keyboard.press("Enter");
  check("picking one puts it in place and keeps what was written", (await box.inputValue()) === "can you run /ship-clinic ", await box.inputValue());
  await box.type("for the new page");
  check("the menu is gone once the name is done", (await page.locator("[data-testid=slash-menu]").count()) === 0);
  await box.fill("look at /c/Projects/app");
  check("a path is not a command: no menu", (await page.locator("[data-testid=slash-menu]").count()) === 0);
  await box.fill("can you run /ship-clinic for the new page");
  await page.keyboard.press("Enter");
  // The listener hears it as a command, and the claim hands her own AI the command it names.
  const listen = await (async () => { for (let i = 0; i < 30; i++) { const id = sql(`select id from public.jobs where table_id = '${table}' and kind = 'listen' order by created_at desc limit 1`); if (id) return id; await sleep(500); } return ""; })();
  check("a command mid-message is heard", !!listen, listen);
  const claim = (await anon("runner_claim", { token: device, lane: "light" })).body;
  check("and her own AI is handed the command it names", claim?.command?.name === "ship-clinic" && claim.command.mine === true, claim?.command);
  if (claim?.job_id) await anon("runner_finish", { token: device, job: claim.job_id, answer: "", info: { act: "silent" } });

  // ---- Shift+Enter lists
  await box.fill("");
  await box.type("1. a");
  await page.keyboard.press("Shift+Enter");
  await box.type("b");
  await page.keyboard.press("Shift+Enter");
  await box.type("c");
  check("Shift+Enter numbers the list by itself", (await box.inputValue()) === "1. a\n2. b\n3. c", await box.inputValue());
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.press("Shift+Enter");
  check("Shift+Enter on an empty item ends the list", (await box.inputValue()) === "1. a\n2. b\n3. c\n", await box.inputValue());
  await box.fill("");
  await box.type("- one");
  await page.keyboard.press("Shift+Enter");
  check("bullets carry on too", (await box.inputValue()) === "- one\n- ", await box.inputValue());
  await box.fill("plain");
  await page.keyboard.press("Shift+Enter");
  check("anywhere else Shift+Enter is a plain new line", (await box.inputValue()) === "plain\n", await box.inputValue());
  await box.fill("");

  // ---- a long reply lands in view
  for (let i = 0; i < 25; i++) sql(`insert into public.messages (table_id, chat_id, member_id, body) select '${table}', '${general}', id, 'Line ${i} to fill the chat' from public.members where table_id = '${table}' and role = 'owner'`);
  await sleep(2500);
  const scroller = page.locator("[data-testid=messages]");
  await scroller.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await sleep(400);
  const long = Array.from({ length: 14 }, (_, i) => `Paragraph ${i + 1}: the reply goes on so it is taller than the room left on the screen.`).join("\\n\\n");
  sql(`insert into public.messages (table_id, chat_id, member_id, body, by_ai, kind, meta) select '${table}', '${general}', id, E'${long} THE-END', true, 'answer', '{"part":"reply"}'::jsonb from public.members where table_id = '${table}' and role = 'owner'`);
  await page.waitForSelector("text=THE-END", { timeout: 15000 });
  await sleep(1500);
  const gap = await scroller.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
  const endShown = await page.locator("text=THE-END").evaluate((el) => { const r = el.getBoundingClientRect(); const box = document.querySelector("textarea").getBoundingClientRect(); return r.bottom <= box.top; });
  check("a long reply that arrives at the bottom ends in view, above the box", gap < 4 && endShown, { gap, endShown });
  await scroller.evaluate((el) => { el.scrollTop = 0; });
  await sleep(300);
  sql(`insert into public.messages (table_id, chat_id, member_id, body) select '${table}', '${general}', id, 'NEW-ONE' from public.members where table_id = '${table}' and role = 'owner'`);
  await page.waitForSelector("text=NEW-ONE", { timeout: 15000 });
  await sleep(1200);
  check("someone who scrolled up to read is left where they were", (await scroller.evaluate((el) => el.scrollTop)) < 50);
} catch (e) {
  check("the run did not crash", false, e.stack || String(e));
} finally {
  await browser.close();
}
const failed = Object.values(results.checks).filter((v) => v !== "pass").length;
console.log(JSON.stringify(results, null, 2));
process.exit(failed ? 1 : 0);
