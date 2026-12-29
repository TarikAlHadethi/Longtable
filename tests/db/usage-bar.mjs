// The usage bar at the foot of the sidebar: the viewer's own plan only, nothing before their AI has reported, every
// limit while pointed at, stronger only when nearly used up, and Usage when pressed. Pictures in tmp/look.
//
//   node --experimental-websocket tests/db/usage-bar.mjs

import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { accessToken, API, inviteLink, join as joinTable, KEY, launch, rpc, sleep, startTable } from "../lib.mjs";

const run = Date.now().toString(36);
const results = {};
const check = (name, ok, detail) => { results[name] = ok ? "pass" : `FAIL ${JSON.stringify(detail ?? "").slice(0, 400)}`; };
const sql = (q) => execFileSync("docker", ["exec", "-i", process.env.DB_CONTAINER || "supabase_db_longtable", "psql", "-U", "postgres", "-d", "postgres", "-At", "-c", q], { encoding: "utf8" }).trim();
const anon = (fn, args) => fetch(`${API}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: KEY, "Content-Type": "application/json" }, body: JSON.stringify(args) }).then((r) => r.json());
mkdirSync("tmp/look", { recursive: true });

const browser = await launch();
try {
  const { tableId, page, context } = await startTable(browser, `owner-${run}@example.test`, "Usage bar", "Maya Stone");
  const sam = await joinTable(browser, await inviteLink(page, "developer"), `sam-${run}@example.test`, "Sam Ali");
  const elena = await joinTable(browser, await inviteLink(page, "client"), `elena-${run}@example.test`, "Elena Ruiz");
  await page.setViewportSize({ width: 1500, height: 900 });
  await page.reload();
  const bar = page.locator("[data-testid=usage-bar]");
  await page.waitForSelector("[data-testid=bug]");
  await sleep(1000);
  check("no AI, no bar", (await bar.count()) === 0);
  await anon("pair_connection", { code: (await rpc(await accessToken(context), "start_pairing", { t: tableId, ai_kind: "claude" })).body, device_label: "usage" });
  const limits = (session, week) => sql(`update public.connections set last_seen = now(), limits = jsonb_build_object('ai', 'claude', 'windows', jsonb_build_array(
    jsonb_build_object('name', '5-hour', 'used', ${session}, 'resets', now() + interval '2 hours'), jsonb_build_object('name', 'weekly', 'used', ${week}, 'resets', now() + interval '4 days'))) where table_id = '${tableId}'`);
  await page.reload();
  await page.waitForSelector("[data-testid=bug]");
  await sleep(1000);
  check("an AI that has reported nothing, no bar", (await bar.count()) === 0);
  limits(12, 34);
  check("it arrives with the report, on the fullest limit", await bar.waitFor({ timeout: 35000 }).then(async () => /34%/.test(await bar.textContent()), () => false));
  const level = await page.evaluate(() => { const c = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return r.top + r.height / 2; }; return Math.abs(c("[data-testid=bug]") - c("[data-testid=usage-bar]")); });
  const beside = await page.evaluate(() => document.querySelector("[data-testid=usage-bar]").getBoundingClientRect().left >= document.querySelector("[data-testid=bug]").getBoundingClientRect().right);
  check("right of the feedback button and level with it", beside && level < 1.5, { beside, level });
  await bar.hover();
  const card = page.locator("[data-testid=usage-card]");
  await sleep(350);
  const said = await card.textContent();
  check("pointed at, each limit with its reset", (await card.isVisible()) && /Session limit12% · resets in 1 h/.test(said) && /Weekly · all models34% · resets/.test(said), said);
  check("and each has its bar", (await card.locator("[class*=meterFill]").evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().height > 4).length)) === 2);
  await page.screenshot({ path: "tmp/look/usage-light.png" });
  await page.evaluate(() => document.documentElement.dataset.theme = "dark");
  limits(92, 34);
  await page.waitForFunction(() => /92%/.test(document.querySelector("[data-testid=usage-bar]")?.textContent ?? ""), null, { timeout: 35000 });
  await sleep(900);
  await page.screenshot({ path: "tmp/look/usage-dark.png" });
  check("nearly used up, it stands out", /meterWarn/.test(await bar.locator("span span").first().getAttribute("class")));

  await sam.page.waitForSelector("[data-testid=bug]");
  check("a teammate never sees her numbers there", (await sam.page.locator("[data-testid=usage-bar]").count()) === 0);
  check("nor does a client", (await elena.page.locator("[data-testid=usage-bar]").count()) === 0);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await page.locator("[aria-label*=menu i]").first().click();
  await bar.waitFor();
  await sleep(600);
  await page.screenshot({ path: "tmp/look/usage-phone.png" });
  const box = await bar.boundingBox();
  check("it fits the phone's drawer", box.x >= 0 && box.x + box.width <= 332 && box.y + box.height <= 844, box);
  await bar.click();
  check("pressed, it opens Usage", await page.waitForURL(/\/usage$/, { timeout: 15000 }).then(() => true, () => false));
} catch (e) { check("ran to the end", false, String(e.stack || e).slice(0, 380)); } finally { await browser.close(); }
for (const [k, v] of Object.entries(results)) console.log(`${v === "pass" ? "ok  " : "FAIL"} ${k}${v === "pass" ? "" : `  ${v}`}`);
const bad = Object.values(results).filter((v) => v !== "pass").length;
console.log(`${Object.keys(results).length - bad} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
