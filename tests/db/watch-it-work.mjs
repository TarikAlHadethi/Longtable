// Watching a person's own Claude at work, as in Claude Code: what it writes between steps is kept as a running list on
// its job and shown in the back room while it works (the newest few, the rest a press away), and "how's it going"
// asked meanwhile is answered at once by the table from that list. Played with a stand-in connection; no real AI.
//
//   node tests/db/watch-it-work.mjs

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
const FAKE_KEY = "sk-ant-api03-" + "Qw8Er7Ty6Ui5Op4As3Df2Gh1Jk0Lz9Xc"; // scan:fake

const browser = await launch();
try {
  const owner = await startTable(browser, `watch-${run}@example.test`, "Watch it work", "Maya");
  const table = owner.tableId;
  const token = await accessToken(owner.context);
  const maya = sql(`select id from public.members where table_id = '${table}' and role = 'owner'`);
  const general = sql(`select id from public.chats where table_id = '${table}' and is_general`);
  const code = (await rpc(token, "start_pairing", { t: table, ai_kind: "claude" })).body;
  const device = (await anon("pair_connection", { code, device_label: "watch" })).body.token;
  sql(`update public.jobs set status = 'skipped' where table_id = '${table}' and kind = 'intro'`);
  const asked = sql(`insert into public.messages (table_id, chat_id, member_id, body) values ('${table}', '${general}', '${maya}', 'go through the go-live list and finish it') returning id`);
  sql(`update public.jobs set status = 'skipped' where table_id = '${table}' and status in ('queued', 'running')`);
  const job = sql(`insert into public.jobs (table_id, member_id, kind, chat_id, question_id, status, started_at, lease_until) values ('${table}', '${maya}', 'work', '${general}', '${asked}', 'running', now() - interval '63 minutes', now() + interval '10 minutes') returning id`);
  const saidOf = () => JSON.parse(sql(`select said from public.jobs where id = '${job}'`));

  // ---- the running list
  const first = await anon("runner_said", { token: device, job, words: "Reading the go-live list first." });
  check("a connection can add what its run said", first.body === true && saidOf().length === 1, first);
  await anon("runner_said", { token: device, job, words: `Found the key ${FAKE_KEY} in an old note, leaving it.` });
  check("keys are hidden in what is kept", !saidOf()[1].text.includes(FAKE_KEY), saidOf()[1]);
  const stranger = await anon("runner_said", { token: "0".repeat(64), job, words: "not mine" });
  check("nobody else's connection can add to it", stranger.status >= 400 || stranger.body === false, stranger);
  for (let i = 3; i <= 34; i++) await anon("runner_said", { token: device, job, words: `Step ${i} done.` });
  const kept = saidOf();
  check("the newest 30 are kept, in order", kept.length === 30 && kept[29].text === "Step 34 done." && kept[0].text === "Step 5 done.", kept.map((k) => k.text));
  await anon("runner_said", { token: device, job, words: "Pushed. Waiting for GitHub's checks, about 35 minutes." });

  await owner.page.reload();
  await owner.page.waitForSelector("[data-testid=said-so-far]", { timeout: 20000 });
  const lines = await owner.page.locator("[data-testid=said-line]").allTextContents();
  check("the back room shows the newest few things it said, the latest last", lines.length === 4 && /Pushed\. Waiting for GitHub/.test(lines.at(-1)), lines);
  if (process.env.SHOT) await owner.page.screenshot({ path: process.env.SHOT.replace(".png", "-first.png") });
  await owner.page.click("[data-testid=said-earlier]");
  check("the rest are a press away", (await owner.page.locator("[data-testid=said-line]").count()) === 30);

  // ---- a status question while it works
  const plain = sql(`insert into public.messages (table_id, chat_id, member_id, body) values ('${table}', '${general}', '${maya}', 'add a progress bar to the upload page too') returning id`);
  await anon("runner_inbox", { token: device, job, open: true });
  const afterPlain = Number(sql(`select count(*) from public.messages where chat_id = '${general}' and meta ->> 'part' = 'status'`));
  check("a change that happens to name progress gets no status reply", afterPlain === 0, afterPlain);
  const asking = sql(`insert into public.messages (table_id, chat_id, member_id, body) values ('${table}', '${general}', '${maya}', 'yo whats going on, whats the status rn') returning id`);
  const handed = (await anon("runner_inbox", { token: device, job, open: true })).body;
  check("the run still gets the question", Array.isArray(handed) && handed.some((h) => h.id === asking), handed);
  const status = sql(`select body from public.messages where chat_id = '${general}' and meta ->> 'part' = 'status' order by created_at desc limit 1`);
  check("the table answers at once with how long and what it last said", /Maya's Claude is still on it, 1 h 3 min in\./.test(status) && /Last it said: "Pushed\. Waiting for GitHub/.test(status), status);
  await sleep(1500);
  const shown = await owner.page.locator("[data-mid]").filter({ hasText: "still on it" }).count();
  check("the reply shows in the chat", shown > 0, shown);
  if (process.env.SHOT) { await owner.page.click("[data-testid=said-earlier]").catch(() => {}); await owner.page.locator("[data-mid]").filter({ hasText: "still on it" }).last().scrollIntoViewIfNeeded(); await owner.page.screenshot({ path: process.env.SHOT }); }
} catch (e) {
  check("the run did not crash", false, e.stack || String(e));
} finally {
  await browser.close();
}
const failed = Object.values(results.checks).filter((v) => v !== "pass").length;
console.log(JSON.stringify(results, null, 2));
process.exit(failed ? 1 : 0);
