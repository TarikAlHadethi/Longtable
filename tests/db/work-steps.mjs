// Watching a long task as in Claude Code (17 Dec 2026, checklist 7 to 9): its own to-do list ticking off in the back
// room, and any step opening to what it showed: a command's output, or the lines an edit changed. Played with a
// stand-in connection; no real AI.
//
//   node tests/db/work-steps.mjs

import { execFileSync } from "node:child_process";
import { accessToken, API, KEY, launch, rpc, startTable } from "../lib.mjs";

const run = Date.now().toString(36);
const results = { checks: {} };
const check = (name, ok, detail) => { results.checks[name] = ok ? "pass" : `FAIL ${JSON.stringify(detail ?? "").slice(0, 400)}`; };
const sql = (q) => execFileSync("docker", ["exec", "-i", process.env.DB_CONTAINER || "supabase_db_longtable", "psql", "-U", "postgres", "-d", "postgres", "-At", "-c", q], { encoding: "utf8" }).trim().split(/\r?\n/)[0];
const anon = async (fn, args) => {
  const res = await fetch(`${API}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: KEY, "Content-Type": "application/json" }, body: JSON.stringify(args) });
  const text = await res.text();
  try { return { status: res.status, body: JSON.parse(text) }; } catch { return { status: res.status, body: text }; }
};
const FAKE_KEY = "sk-ant-api03-" + "Qw8Er7Ty6Ui5Op4As3Df2Gh1Jk0Lz9Xc"; // scan:fake

const browser = await launch();
try {
  const owner = await startTable(browser, `steps-${run}@example.test`, "Work steps", "Maya");
  const table = owner.tableId;
  const page = owner.page;
  const token = await accessToken(owner.context);
  const maya = sql(`select id from public.members where table_id = '${table}' and role = 'owner'`);
  const general = sql(`select id from public.chats where table_id = '${table}' and is_general`);
  const code = (await rpc(token, "start_pairing", { t: table, ai_kind: "claude" })).body;
  const device = (await anon("pair_connection", { code, device_label: "steps" })).body.token;
  sql(`update public.jobs set status = 'skipped' where table_id = '${table}' and kind = 'intro'`);
  const asked = sql(`insert into public.messages (table_id, chat_id, member_id, body) values ('${table}', '${general}', '${maya}', 'make the booking page faster') returning id`);
  sql(`update public.jobs set status = 'skipped' where table_id = '${table}' and status in ('queued', 'running')`);
  const job = sql(`insert into public.jobs (table_id, member_id, kind, chat_id, question_id, status, started_at, lease_until) values ('${table}', '${maya}', 'work', '${general}', '${asked}', 'running', now(), now() + interval '10 minutes') returning id`);
  const jobRow = (col) => JSON.parse(sql(`select ${col} from public.jobs where id = '${job}'`));

  // ---- the to-do list
  const todos = [
    { content: "Measure the page", status: "completed", activeForm: "Measuring the page" },
    { content: "Cache the staff list", status: "in_progress", activeForm: "Caching the staff list" },
    { content: "Run the tests", status: "pending", activeForm: "Running the tests" },
  ];
  const set = await anon("runner_todos", { token: device, job, todos });
  check("a connection hands over its to-do list", set.body === true && jobRow("todos").length === 3, set);
  const stranger = await anon("runner_todos", { token: "0".repeat(64), job, todos: [] });
  check("nobody else's connection can change it", stranger.status >= 400 || stranger.body === false, stranger);

  // ---- steps with what they showed
  await anon("runner_beat", { token: device, job, note: "running npm test" });
  await anon("runner_step", { token: device, job, note: "running npm test", detail: { kind: "output", text: `PASS booking.test.js\n3 passed\ntoken ${FAKE_KEY}` } });
  await anon("runner_step", { token: device, job, note: "editing src/booking/StaffPicker.tsx", detail: { kind: "diff", file: "src/booking/StaffPicker.tsx",
    lines: [{ t: " ", s: "export function StaffPicker() {" }, { t: "-", s: "  const staff = useStaff();" }, { t: "+", s: "  const staff = useStaff({ cached: true });" }], more: 0 } });
  await anon("runner_step", { token: device, job, note: "reading src/booking/api.ts" });
  await anon("runner_beat", { token: device, job, note: "running npm run build" });
  const steps = jobRow("steps");
  check("the step the heartbeat listed takes its output, not a second copy", steps.filter((s) => s.text === "running npm test").length === 1 && steps[0].detail?.kind === "output", steps);
  check("keys are hidden in an output", !JSON.stringify(steps).includes(FAKE_KEY), steps[0]);
  check("a step the heartbeat missed is added with its diff", steps.some((s) => s.text === "editing src/booking/StaffPicker.tsx" && s.detail?.kind === "diff" && s.detail.lines.length === 3), steps);
  check("a read step carries nothing to open", steps.some((s) => s.text === "reading src/booking/api.ts" && !s.detail), steps);

  await page.reload();
  await page.waitForSelector("[data-testid=todos]", { timeout: 20000 });
  const items = await page.locator("[data-testid=todos] li").allTextContents();
  check("the back room shows the list: done, the one it is on in its doing words, and what is next", items.length === 3 && /Measure the page/.test(items[0]) && /Caching the staff list/.test(items[1]) && /Run the tests/.test(items[2]), items);
  const ticks = await page.locator("[data-testid=todos] li[data-status=completed] span").first().evaluate((e) => { const c = getComputedStyle(e); return { w: e.getBoundingClientRect().width, h: e.getBoundingClientRect().height, pos: c.backgroundPosition, img: c.backgroundImage.includes("svg") }; });
  check("a done tick is one centred picture in a square box", ticks.img && Math.abs(ticks.w - ticks.h) < 0.5 && /50% 50%/.test(ticks.pos), ticks);
  check("done ones ticked", (await page.locator("[data-testid=todos] li[data-status=completed]").count()) === 1);

  await page.locator("[data-testid=step-group] > summary").first().click();
  await page.waitForTimeout(400);
  const test = page.locator("[data-testid=step]", { hasText: "npm test" });
  await test.locator("summary").click();
  await page.waitForFunction(() => /3 passed/.test(document.querySelector("[data-testid=step-output]")?.innerText || ""), null, { timeout: 5000 }).catch(() => {});
  check("a command's step opens to its output", /3 passed/.test(await test.locator("[data-testid=step-output]").innerText()), await test.innerText());
  const edit = page.locator("[data-testid=step]", { hasText: "StaffPicker.tsx" });
  check("an edit's step says how many lines came and went", /\+1\s*-1/.test(await edit.locator("summary").innerText()), await edit.locator("summary").innerText());
  await edit.locator("summary").click();
  const diff = edit.locator("[data-testid=step-diff]");
  await page.waitForFunction(() => /cached: true/.test(document.querySelector("[data-testid=step-diff]")?.innerText || ""), null, { timeout: 5000 }).catch(() => {});
  check("and opens to the lines it changed", /useStaff\(\{ cached: true \}\)/.test(await diff.innerText()) && (await diff.locator("div").count()) === 3, await diff.innerText());
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace(".png", "-steps.png") });
  check("a step with nothing to show does not open", (await page.locator("[data-testid=step]", { hasText: "api.ts" }).evaluate((e) => e.tagName)) === "DIV");

  // ---- the answer as it is written (checklist 10)
  const look = sql(`insert into public.jobs (table_id, member_id, kind, chat_id, question_id, status, started_at, lease_until) values ('${table}', '${maya}', 'look', '${general}', '${asked}', 'running', now(), now() + interval '10 minutes') returning id`);
  // ---- its thinking (checklist 14): shown to its own person while it works, nobody else ever reads it
  await anon("runner_thinking", { token: device, job: look, words: "I'm checking where the page waits.\n\nThe staff list is fetched on every visit, so caching it should help." });
  const thought = page.locator("[data-testid=thought]");
  check("its thinking shows while it works, under Thinking", await thought.waitFor({ timeout: 15000 }).then(() => true).catch(() => false));
  check("with its newest thought", /caching it should help/.test(await page.locator("[data-testid=thought-newest]").innerText().catch(() => "")));
  if (process.env.SHOT) { await thought.evaluate((e) => e.scrollIntoView({ block: "center" })); await page.waitForTimeout(300); await page.screenshot({ path: process.env.SHOT.replace(".png", "-thinking.png") }); }
  await thought.locator("summary").evaluate((e) => e.scrollIntoView({ block: "center" })); await thought.locator("summary").click(); await page.waitForTimeout(800);
  check("pressed, all of it", /where the page waits/.test(await thought.innerText()) && /caching it should help/.test(await thought.innerText()), await thought.innerText());
  const otherThought = await anon("runner_thinking", { token: "0".repeat(64), job: look, words: "not mine" });
  check("nobody else's connection writes its thinking", otherThought.status >= 400 || otherThought.body === false, otherThought);
  const outsider = execFileSync("docker", ["exec", "-i", process.env.DB_CONTAINER || "supabase_db_longtable", "psql", "-U", "postgres", "-d", "postgres", "-At", "-c",
    `begin; set local role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000beef","role":"authenticated"}', true); select count(*) from public.my_thinking(array['${look}']::uuid[]); rollback;`], { encoding: "utf8" }).trim().split(/\r?\n/);
  check("someone else reads none of it", outsider.includes("0") && !outsider.some((l) => /^[1-9]/.test(l)), outsider);
  check("and the table itself is closed to everyone", sql("select has_table_privilege('authenticated', 'public.job_thinking', 'select') or has_table_privilege('anon', 'public.job_thinking', 'select')") === "f");
  const anonRead = await anon("my_thinking", { jobs: [look] });
  check("signed out, none of it", anonRead.status >= 400, anonRead.status);
  await anon("runner_draft", { token: device, job: look, words: "The page waits on the staff list. **Caching it** cuts the" });
  const forming = page.locator("[data-testid=draft]");
  await forming.waitFor({ timeout: 15000 });
  // It is revealed letter by letter, in many small steps, never a chunk at once.
  const lengths = await page.evaluate(() => new Promise((done) => {
    const seen = [];
    const t0 = performance.now();
    const look = () => {
      seen.push((document.querySelector("[data-testid=draft]")?.textContent || "").length);
      if (performance.now() - t0 < 1500) requestAnimationFrame(look); else done(seen);
    };
    look();
  }));
  const distinct = new Set(lengths).size;
  const jumps = lengths.slice(1).map((n, i) => n - lengths[i]);
  check("it is revealed in small steps, letter by letter", distinct >= 15 && Math.max(...jumps) <= 6, { distinct, biggest: Math.max(...jumps) });
  await page.waitForFunction(() => /Caching it/.test(document.querySelector("[data-testid=draft]")?.textContent || ""), null, { timeout: 5000 }).catch(() => {});
  check("the answer shows forming as it is written", /Caching it/.test(await forming.innerText()) && (await forming.locator("strong, b").count()) === 1, await forming.innerText());
  await anon("runner_draft", { token: device, job: look, words: "The page waits on the staff list. **Caching it** cuts the wait to a third." });
  await page.waitForFunction(() => /a third/.test(document.querySelector("[data-testid=draft]")?.textContent || ""), null, { timeout: 15000 }).catch(() => {});
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace(".png", "-draft.png") });
  check("and grows as more is written", /a third/.test(await forming.innerText()), await forming.innerText());
  const otherDraft = await anon("runner_draft", { token: "0".repeat(64), job: look, words: "not mine" });
  check("nobody else's connection writes into it", otherDraft.status >= 400 || otherDraft.body === false, otherDraft);

  // ---- after it is done, the answer keeps them
  for (let i = 0; i < 40; i++) await anon("runner_step", { token: device, job, note: `running step ${i}`, detail: { kind: "output", text: "ok" } });
  const long = jobRow("steps");
  check("a long run keeps details on its newest 30 steps only", long.filter((s) => s.detail).length <= 30 && long.at(-1).detail, long.filter((s) => s.detail).length);

  // ---- plan approval (checklist 12)
  const conn = sql(`select id from public.connections where table_id = '${table}' and member_id = '${maya}' and revoked_at is null`);
  sql(`update public.connections set mode = 'bypass' where id = '${conn}'`);
  await rpc(token, "set_ai_mode", { conn, mode: "plan" });
  const want = sql(`insert into public.messages (table_id, chat_id, member_id, body) values ('${table}', '${general}', '${maya}', 'plan out caching the staff list') returning id`);
  sql(`update public.jobs set status = 'skipped' where table_id = '${table}' and status in ('queued', 'running', 'waiting') and id <> '${job}'`);
  const planJob = sql(`insert into public.jobs (table_id, member_id, kind, chat_id, question_id, status, started_at, lease_until) values ('${table}', '${maya}', 'work', '${general}', '${want}', 'running', now(), now() + interval '10 minutes') returning id`);
  await anon("runner_planned", { token: device, job: planJob });
  const planMsg = sql(`insert into public.messages (table_id, chat_id, member_id, kind, by_ai, body, meta) values ('${table}', '${general}', '${maya}', 'answer', true, 'Plan: 1. cache it 2. test it', jsonb_build_object('job', '${planJob}')) returning id`);
  check("an answer written in plan mode is marked a plan", sql(`select meta ->> 'plan' from public.messages where id = '${planMsg}'`) === "true");
  sql(`update public.jobs set status = 'done' where id in ('${planJob}', '${job}', '${look}')`);
  await page.reload();
  const approve = page.locator("[data-testid=approve-plan]");
  check("its asker gets Approve and start under it", await approve.waitFor({ timeout: 15000 }).then(() => true).catch(() => false));
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace(".png", "-plan.png") });
  check("beside it, Deny", (await page.locator("[data-testid=deny-plan]").count()) === 1);
  await page.click("[data-testid=deny-plan]");
  check("Deny hides the card and puts the cursor in the box", (await page.locator("[data-testid=plan-card]").count()) === 0
    && await page.evaluate(() => document.activeElement?.getAttribute("aria-label") === "Message the table"));
  await page.evaluate(() => { for (const k of Object.keys(sessionStorage)) if (k.startsWith("lt-plan-denied-")) sessionStorage.removeItem(k); });
  await page.reload();
  await approve.waitFor({ timeout: 15000 });
  await approve.click();
  await page.waitForFunction(() => [...document.querySelectorAll("[data-mid]")].some((e) => /Go ahead with the plan\./.test(e.textContent || "")), null, { timeout: 15000 }).catch(() => {});
  check("approving says go ahead in the chat as them", Number(sql(`select count(*) from public.messages where chat_id = '${general}' and member_id = '${maya}' and not by_ai and body = 'Go ahead with the plan.'`)) === 1);
  check("and their AI goes back to the mode it was in before plan mode", sql(`select mode from public.connections where id = '${conn}'`) === "bypass");
  check("and an AI is asked to do it", Number(sql(`select count(*) from public.jobs j join public.messages q on q.id = j.question_id where q.body = 'Go ahead with the plan.' and q.chat_id = '${general}'`)) > 0);
  check("the button is gone once something is said after the plan", (await approve.count()) === 0);
  const other = await rpc(token, "approve_plan", { m: asked });
  check("a message that is not a plan cannot be approved", other.status >= 400, other);
} catch (e) {
  check("the run did not crash", false, e.stack || String(e));
} finally {
  await browser.close();
}
const failed = Object.values(results.checks).filter((v) => v !== "pass").length;
console.log(JSON.stringify(results, null, 2));
process.exit(failed ? 1 : 0);
