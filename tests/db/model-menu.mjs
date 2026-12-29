// The model menu, laid out like Claude's own: the newest models, Effort (with Ultracode) and the older models beside it.
// Every choice is kept and reaches the person's connection, only its own person can set it, and no menu in the AI
// window is ever cut off.
//
//   node --experimental-websocket tests/db/model-menu.mjs

import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { accessToken, API, inviteLink, join as joinTable, KEY, launch, rpc, sleep, startTable } from "../lib.mjs";

const run = Date.now().toString(36);
const results = {};
const check = (name, ok, detail) => { results[name] = ok ? "pass" : `FAIL ${JSON.stringify(detail ?? "").slice(0, 400)}`; };
const sql = (q) => execFileSync("docker", ["exec", "-i", process.env.DB_CONTAINER || "supabase_db_longtable", "psql", "-U", "postgres", "-d", "postgres", "-At", "-c", q], { encoding: "utf8" }).trim();
const anon = async (fn, args) => {
  const res = await fetch(`${API}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: KEY, "Content-Type": "application/json" }, body: JSON.stringify(args) });
  return res.json().catch(() => null);
};
const until = async (fn, ms = 6000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) if (await fn()) return true; return false; };
mkdirSync("tmp/look", { recursive: true });

const browser = await launch();
let beat = null;
try {
  const { tableId, page, context } = await startTable(browser, `owner-${run}@example.test`, "Model menu", "Maya Stone");
  const sam = await joinTable(browser, await inviteLink(page, "developer"), `sam-${run}@example.test`, "Sam Ali");
  const maya = await accessToken(context);
  const { token } = await anon("pair_connection", { code: (await rpc(maya, "start_pairing", { t: tableId, ai_kind: "claude" })).body, device_label: "models" });
  sql(`update public.jobs set status = 'skipped' where table_id = '${tableId}'`);
  const conn = sql(`select id from public.connections where table_id = '${tableId}' and revoked_at is null`);
  const installs = Object.fromEntries(["recordings", "links", "pdfs", "terminal", "pages"].map((f) => [f, { state: f === "pages" ? "none" : "ours", choice: f === "pages" ? "ask" : "always", mb: 12 }]));
  sql(`update public.connections set limits = jsonb_build_object('installs', '${JSON.stringify(installs)}'::jsonb) where id = '${conn}'`);
  beat = setInterval(() => sql(`update public.connections set last_seen = now() where id = '${conn}'`), 20000);
  const kept = (col) => sql(`select coalesce(${col}::text, 'none') from public.connections where id = '${conn}'`);

  await page.setViewportSize({ width: 1920, height: 1000 });
  await page.goto(`${page.url().split("?")[0]}?view=table`);
  const words = page.locator("[data-testid=model-pick]").first();
  if (!(await words.waitFor({ timeout: 8000 }).then(() => true, () => false))) { await page.click("header >> text=Longtable"); await words.waitFor({ timeout: 8000 }); }
  check("with nothing picked it says the newest Opus", (await words.textContent()).trim() === "Opus 5.6", await words.textContent());

  const menu = page.locator("[role=menu][aria-label='Choose a model']");
  const list = async (at) => at.locator("[data-model]").evaluateAll((els) => els.map((e) => e.dataset.model));
  const inSight = (sel) => page.locator(sel).evaluate((el) => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth; });
  await words.click();
  check("the list is the newest of each family", JSON.stringify(await list(menu)) === JSON.stringify(["claude-opus-5-6", "claude-fable-5-2", "claude-sonnet-5-6", "claude-haiku-5-5"]), await list(menu));
  await menu.locator("[data-side=more]").hover();
  const more = page.locator("[data-testid=side-more]");
  await more.waitFor();
  await sleep(300);
  check("the older ones are under More models, all in sight", (await more.locator("[data-model]").count()) === 10 && (await inSight("[data-testid=side-more]")));
  await page.screenshot({ path: "tmp/look/models-more.png" });
  await more.locator("[data-model=claude-haiku-4-5]").click();
  check("an older one is kept", await until(() => kept("model_choice") === "claude-haiku-4-5"), kept("model_choice"));

  await words.click();
  await menu.locator("[data-side=effort]").hover();
  const effort = page.locator("[data-testid=side-effort]");
  await effort.waitFor();
  await sleep(300);
  check("Effort has every level, with Medium picked, all in sight", (await effort.locator("[data-effort]").count()) === 5
    && (await effort.locator("[data-effort=medium]").getAttribute("aria-checked")) === "true" && (await inSight("[data-testid=side-effort]")));
  await page.screenshot({ path: "tmp/look/models-effort.png" });
  await effort.locator("[data-testid=ultracode]").click();
  check("Ultracode is kept, and the menu stays open", (await until(() => kept("ultracode") === "true")) && (await effort.count()) === 1, kept("ultracode"));
  check("the connection is told of it with the model", await anon("runner_models", { token }).then((m) => m.ultracode === true && m.mine === "claude-haiku-4-5"));
  await effort.locator("[data-effort=xhigh]").click();
  check("a level is kept", await until(() => kept("effort") === "xhigh"), kept("effort"));
  await words.click();
  await menu.locator("[data-model=claude-opus-5-6]").click();
  check("picking the default is no pick, so it moves on with Claude", await until(() => kept("model_choice") === "none"), kept("model_choice"));

  check("someone else cannot turn on Ultracode for her", (await rpc(await accessToken(sam.context), "set_ultracode", { conn, on_: false })).status >= 400 && kept("ultracode") === "true");

  // The AI window: no menu in it is cut off, the last line of the folded list included.
  const cut = (sel) => page.locator(sel).last().evaluate((el) => {
    const shown = (x, y) => el.contains(document.elementFromPoint(x, y));
    const r = el.getBoundingClientRect();
    return ![[r.left + 12, r.top + 8], [r.right - 12, r.bottom - 8], [r.left + r.width / 2, r.top + r.height / 2]].every(([x, y]) => shown(x, y));
  });
  await page.locator("aside >> text=General").first().click();
  const box = page.locator("textarea").first();
  await box.waitFor();
  await sleep(1500);
  await box.fill("/model");
  await box.press("Enter");
  await page.waitForSelector("[data-testid=ai-window]");
  await sleep(700);
  await page.click("[data-testid=ai-window] [data-testid=model-pick]");
  await page.hover("[data-testid=ai-window] [data-side=more]");
  await sleep(400);
  await page.screenshot({ path: "tmp/look/models-window.png" });
  check("in the window, the model menu and the one beside it are whole", !(await cut("[aria-label='Choose a model']")) && !(await cut("[data-testid=side-more]")));
  await page.keyboard.press("Escape");
  await sleep(700);
  if (!(await page.locator("[data-testid=ai-window]").count())) { await box.fill("/model"); await box.press("Enter"); await page.waitForSelector("[data-testid=ai-window]"); await sleep(700); }
  await page.click("[data-testid=on-this-computer] summary");
  await sleep(700);
  check("a program not here says what happens when it is needed", /Asks to install the first time it's needed/.test(await page.textContent("[data-feature=pages]")));
  for (const f of ["terminal", "pages"]) {
    await page.locator(`[data-feature=${f}]`).scrollIntoViewIfNeeded();
    await page.click(`[data-feature=${f}] button[aria-haspopup=listbox]`);
    await sleep(300);
    if (f === "pages") await page.screenshot({ path: "tmp/look/models-computer.png" });
    check(`the ${f} menu is whole`, !(await cut(`[data-feature=${f}] [role=listbox]`)));
    await page.click(`[data-feature=${f}] button[aria-haspopup=listbox]`);
    await sleep(200);
  }
} catch (e) { check("ran to the end", false, String(e.stack || e).slice(0, 380)); } finally {
  clearInterval(beat);
  await browser.close();
}
for (const [k, v] of Object.entries(results)) console.log(`${v === "pass" ? "ok  " : "FAIL"} ${k}${v === "pass" ? "" : `  ${v}`}`);
const bad = Object.values(results).filter((v) => v !== "pass").length;
console.log(`${Object.keys(results).length - bad} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
