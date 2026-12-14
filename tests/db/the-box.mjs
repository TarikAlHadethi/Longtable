// The message box and the chat behind it (14 Dec 2026, from his screenshots): no glow around the box, only its green
// line while it is in use; it grows a line only when the words really wrap (a scrollbar shown while measuring took width
// and added an empty line); the messages run on behind everything above the box's middle, with no strip of page cutting
// them off; and Stop takes effect on screen at once, before the server has answered.
//
//   node tests/db/the-box.mjs

import { execFileSync } from "node:child_process";
import { accessToken, API, KEY, launch, rpc, sleep, startTable } from "../lib.mjs";

const run = Date.now().toString(36);
const results = { checks: {} };
const check = (name, ok, detail) => { results.checks[name] = ok ? "pass" : `FAIL ${JSON.stringify(detail ?? "").slice(0, 400)}`; };
const sql = (q) => execFileSync("docker", ["exec", "-i", process.env.DB_CONTAINER || "supabase_db_longtable", "psql", "-U", "postgres", "-d", "postgres", "-At", "-c", q], { encoding: "utf8" }).trim().split(/\r?\n/)[0];
const anon = (fn, args) => fetch(`${API}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: KEY, "Content-Type": "application/json" }, body: JSON.stringify(args) }).then((r) => r.json());

const browser = await launch({ scrollbars: true });
try {
  const owner = await startTable(browser, `box-${run}@example.test`, "The box", "Maya");
  const p = owner.page;
  await p.setViewportSize({ width: 1200, height: 800 });
  const box = p.locator("textarea").first();

  // ---- the box
  await box.click();
  const look = await p.$eval("[data-composer]", (f) => ({ shadow: getComputedStyle(f).boxShadow, border: getComputedStyle(f).borderColor }));
  check("in use, the box has its green line and no glow around it", look.shadow === "none" && look.border !== "", look);
  const fits = await p.$eval("textarea", (t) => { const c = document.createElement("canvas").getContext("2d"); c.font = getComputedStyle(t).font; return Math.floor(t.clientWidth / c.measureText("s").width); });
  const grows = [];
  for (const lines of [1, 2, 3]) {
    const before = Array.from({ length: lines - 1 }, () => "x\n").join("");
    for (let n = fits - 6; n < fits + 6; n++) {
      await box.fill(before + "s".repeat(n));
      if ((await p.$eval("textarea", (t) => t.offsetHeight)) > lines * 24 + 11) { grows.push(n); break; }
    }
  }
  check("on every line, the box grows only when the words wrap, never a line early", grows.length === 3 && grows.every((n) => n === fits + 1), { fits, grows });
  await box.fill("");

  // ---- the chat behind it
  for (let i = 0; i < 16; i++) { await box.fill(`message ${i} with a few words so the chat fills up`); await box.press("Enter"); await sleep(200); }
  await sleep(1500);
  await p.evaluate(() => { const s = document.querySelector("[data-testid=messages]"); s.scrollTop = s.scrollHeight - s.clientHeight - 50; });
  await sleep(400);
  const through = await p.$eval("[data-composer]", (f) => {
    const r = f.getBoundingClientRect(), col = document.querySelector("[data-mid]").parentElement.getBoundingClientRect();
    const hit = document.elementFromPoint(Math.min(r.right, col.right) - 40, r.top - 4);
    return { message: !!hit?.closest("[data-mid]"), what: hit?.className?.toString().slice(0, 60) };
  });
  check("just above the box, the messages show through: no strip of page in front of them", through.message, through);
  await p.evaluate(() => { const s = document.querySelector("[data-testid=messages]"); s.scrollTop = s.scrollHeight; });
  await sleep(300);
  const last = await p.evaluate(() => { const m = [...document.querySelectorAll("[data-mid]")].at(-1).getBoundingClientRect(); return { bottom: m.bottom, box: document.querySelector("[data-composer]").getBoundingClientRect().top }; });
  check("at the bottom, the last message sits clear above the box", last.bottom <= last.box, last);
  // 14 Dec 2026: a tab still running the page's older code with the newer styles (right after an update) never measures
  // the box; the styles alone must still leave the last message clear of it.
  const unmeasured = await p.evaluate(async () => {
    const m = document.querySelector("main[class*=chatMain]"); m.style.removeProperty("--below"); m.style.removeProperty("--clear");
    const s = document.querySelector("[data-testid=messages]"); s.scrollTop = s.scrollHeight;
    await new Promise((r) => setTimeout(r, 300));
    return { bottom: [...document.querySelectorAll("[data-mid]")].at(-1).getBoundingClientRect().bottom, box: document.querySelector("[data-composer]").getBoundingClientRect().top };
  });
  check("even never measured, the chat scrolls all the way to its last message", unmeasured.bottom <= unmeasured.box, unmeasured);

  // ---- Stop
  const table = owner.tableId;
  const maya = sql(`select id from public.members where table_id = '${table}' and role = 'owner'`);
  const general = sql(`select id from public.chats where table_id = '${table}' and is_general`);
  const code = (await rpc(await accessToken(owner.context), "start_pairing", { t: table, ai_kind: "claude" })).body;
  await anon("pair_connection", { code, device_label: "box" });
  sql(`update public.jobs set status = 'skipped' where table_id = '${table}' and kind = 'intro'`);
  const asked = sql(`insert into public.messages (table_id, chat_id, member_id, body) values ('${table}', '${general}', '${maya}', 'make the page blue') returning id`);
  sql(`update public.jobs set status = 'skipped' where table_id = '${table}' and status in ('queued', 'running')`);
  sql(`insert into public.jobs (table_id, member_id, kind, chat_id, question_id, status, started_at, lease_until) values ('${table}', '${maya}', 'work', '${general}', '${asked}', 'running', now(), now() + interval '10 minutes')`);
  await p.reload();
  await p.waitForSelector("[data-testid=stop-job]", { timeout: 20000 });
  // The server takes its time answering: the screen must not wait for it.
  await p.route("**/rpc/stop_job", async (route) => { await sleep(3000); await route.continue(); });
  await p.click("[data-testid=stop-job]");
  await sleep(300);
  check("Stop takes the work off the screen at once, before the server answers", (await p.locator("[data-testid=stop-job]").count()) === 0);
  await sleep(4000);
  check("and the server stopped it too", sql(`select status from public.jobs where question_id = '${asked}' and kind = 'work'`) === "skipped");
} catch (e) {
  check("the run did not crash", false, e.stack || String(e));
} finally {
  await browser.close();
}
const failed = Object.entries(results.checks).filter(([, v]) => v !== "pass");
console.log(JSON.stringify(results, null, 2));
console.log(failed.length ? `${failed.length} failed` : "all passed");
process.exit(failed.length ? 1 : 0);
