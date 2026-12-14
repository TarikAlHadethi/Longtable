// An answer's boxes and the line over it: code has Copy, words to send are a message of their own, a shell command from
// the reader's own AI has Run in their own terminal and a teammate's has none, and the small print under an answer keeps
// no room of its own. Played with stand-in connections; no real AI.
//
//   node --experimental-websocket tests/db/answer-boxes.mjs

import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { accessToken, API, inviteLink, join as joinTable, KEY, launch, rpc, sleep, startTable } from "../lib.mjs";
import { bridgeKey } from "../../packages/connect/src/local.mjs";

const run = Date.now().toString(36);
const results = { checks: {} };
const check = (name, ok, detail) => { results.checks[name] = ok ? "pass" : `FAIL ${JSON.stringify(detail ?? "").slice(0, 400)}`; };
const sql = (q) => execFileSync("docker", ["exec", "-i", process.env.DB_CONTAINER || "supabase_db_longtable", "psql", "-U", "postgres", "-d", "postgres", "-At", "-c", q], { encoding: "utf8" }).trim().split(/\r?\n/)[0];
const anon = async (fn, args) => {
  const res = await fetch(`${API}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: KEY, "Content-Type": "application/json" }, body: JSON.stringify(args) });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const T3 = "```";
const answer = (cmd) => `Run this first:\n\n${T3}powershell\n${cmd}\n${T3}\n\nThe setting:\n\n${T3}js\nconst open = true;\n${T3}\n\nThen send Elena this:\n\n${T3}message to Elena\nHi Elena, booking is ready to try.\n${T3}\n\nThat is all.`;
const say = (table, who, body, meta) => sql(`insert into public.messages (table_id, chat_id, member_id, body, by_ai, kind, meta) select '${table}', c.id, m.id, $x$${body}$x$, true, 'answer', $x$${JSON.stringify(meta)}$x$::jsonb from public.members m join public.chats c on c.table_id = m.table_id and c.is_general where m.table_id = '${table}' and m.display_name = '${who}' returning id`);

const browser = await launch();
try {
  const owner = await startTable(browser, `boxes-${run}@example.test`, "Boxes", "Maya");
  const { tableId: table, page } = owner;
  const token = await accessToken(owner.context);
  await owner.context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await joinTable(browser, await inviteLink(page, "developer"), `boxes-sam-${run}@example.test`, "Sam");
  const code = (await rpc(token, "start_pairing", { t: table, ai_kind: "claude" })).body;
  const device = (await anon("pair_connection", { code, device_label: "boxes" })).body.token;
  sql(`update public.jobs set status = 'skipped' where table_id = '${table}' and kind = 'intro'`);
  await anon("runner_hello", { token: device });
  await anon("runner_local", { token: device, port: 41000, key: bridgeKey() });
  const own = say(table, "Maya", answer("cd C:\\app; npm test"), { read: "changed 2 files on longtable/boxes @ abc1234", sources: ["src/a.ts", "src/b.ts"] });
  const theirs = say(table, "Sam", answer("npm run build"), { read: "main @ abc1234", sources: ["src/a.ts"] });
  await page.setViewportSize({ width: 1400, height: 1000 });
  await page.reload();
  const at = (id) => page.locator(`[data-mid='${id}']`);
  await at(theirs).waitFor();
  await page.waitForSelector(`[data-mid='${own}'] [data-testid=run]`, { timeout: 15000 }).catch(() => {});

  check("code is in a box with Copy", (await at(own).locator("[data-testid=code-box]").count()) === 2 && (await at(own).locator("[data-testid=code-box] [data-testid=copy]").count()) === 2);
  check("a shell command from your own AI has Run, other code does not", (await at(own).locator("[data-testid=run]").count()) === 1);
  check("a command from someone else's AI has no Run", (await at(theirs).locator("[data-testid=run]").count()) === 0);
  const copied = await (async () => { await at(own).locator("[data-testid=code-box] [data-testid=copy]").first().click(); await sleep(300); return page.evaluate(() => navigator.clipboard.readText()); })();
  check("Copy takes the command and nothing else", copied === "cd C:\\app; npm test", copied);
  const box = at(own).locator("[data-testid=message-box]");
  check("words to send are a message of their own", /Message to Elena/.test(await box.textContent()) && /booking is ready to try/.test(await box.textContent()));
  await box.locator("[data-testid=copy]").click();
  await sleep(300);
  check("and copy whole", (await page.evaluate(() => navigator.clipboard.readText())) === "Hi Elena, booking is ready to try.");

  const line = at(own).locator("[data-testid=how-line]");
  check("what was done is one line over the answer", (await line.textContent()) === "Maya's Claude changed 2 files" && (await at(theirs).locator("[data-testid=how-line]").textContent()) === "Sam's Claude read the code", await line.textContent());
  const room = await at(own).evaluate((el) => { const r = el.getBoundingClientRect(); const t = [...el.querySelectorAll("[class*=aiText]")].pop().getBoundingClientRect(); return r.bottom - t.bottom; });
  check("nothing is kept empty under an answer", room < 8, room);
  await at(own).locator("p", { hasText: "That is all" }).hover();
  await sleep(400);
  // Since 14 Dec 2026 the time sits beside "The table" and Copy beside it on pointing (under the answer, Copy sat on the next name).
  check("pointing at it shows copy beside the time", (await at(own).locator("[class*=metaCopy]").evaluate((el) => getComputedStyle(el).opacity)) === "1" && /\d:\d\d [ap]m/.test(await at(own).locator("[class*=messageMeta]").textContent()));
  mkdirSync("tmp", { recursive: true });
  await page.screenshot({ path: "tmp/answer-boxes.png" });
  await line.click();
  await sleep(500);
  check("pressing the line opens what it read and where", /src\/a\.ts/.test(await at(own).locator("[data-testid=how]").innerText()) && /longtable\/boxes @ abc1234/.test(await at(own).locator("[data-testid=how]").innerText()));
  await page.screenshot({ path: "tmp/answer-boxes-open.png" });
  await at(own).locator("[data-testid=run]").click();
  check("Run opens their own terminal", await page.waitForSelector("[data-testid=computer-window][data-pane=terminal]", { timeout: 5000 }).then(() => true).catch(() => false));

  const typed = sql(`insert into public.messages (table_id, chat_id, member_id, body) select '${table}', c.id, m.id, $x$look at\n${T3}\nx = 1\n${T3}$x$ from public.members m join public.chats c on c.table_id = m.table_id and c.is_general where m.table_id = '${table}' and m.display_name = 'Maya' returning id`);
  await at(typed).waitFor();
  check("code in a person's own message is in a box too, with no Run", (await at(typed).locator("[data-testid=code-box]").count()) === 1 && (await at(typed).locator("[data-testid=run]").count()) === 0);
} catch (e) {
  check("the run did not crash", false, e.stack || String(e));
} finally {
  await browser.close();
}
const failed = Object.values(results.checks).filter((v) => v !== "pass").length;
console.log(JSON.stringify(results, null, 2));
process.exit(failed ? 1 : 0);
