// A long piece of work watched as in Claude Code: its words and its steps in the order they happened, a step under way
// with its command and a count, what each showed once it is over, and never a finished step shown as if it still ran.
// Played with a stand-in connection; no real AI.
//
//   node --experimental-websocket tests/db/live-steps.mjs

import { execFileSync } from "node:child_process";
import { accessToken, API, KEY, launch, rpc, startTable } from "../lib.mjs";

const run = Date.now().toString(36);
let fail = 0;
const check = (name, ok, detail) => { if (!ok) fail++; console.log(`${ok ? "pass" : "FAIL"} ${name}${ok ? "" : ` ${JSON.stringify(detail ?? "").slice(0, 500)}`}`); };
const sql = (q) => execFileSync("docker", ["exec", "-i", process.env.DB_CONTAINER || "supabase_db_longtable", "psql", "-U", "postgres", "-d", "postgres", "-At", "-c", q], { encoding: "utf8" }).trim().split(/\r?\n/)[0];
const anon = async (fn, args) => { const r = await fetch(`${API}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: KEY, "Content-Type": "application/json" }, body: JSON.stringify(args) }); return { status: r.status, body: await r.json().catch(() => null) }; };
const browser = await launch();
try {
  const o = await startTable(browser, `live-${run}@example.test`, "Fernhill Dental", "Maya Stone");
  const p = o.page, t = o.tableId;
  await p.setViewportSize({ width: 1400, height: 1000 });
  const maya = sql(`select id from public.members where table_id = '${t}'`), general = sql(`select id from public.chats where table_id = '${t}' and is_general`);
  const code = (await rpc(await accessToken(o.context), "start_pairing", { t, ai_kind: "claude" })).body;
  const token = (await anon("pair_connection", { code, device_label: "live" })).body.token;
  sql(`update public.jobs set status = 'skipped' where table_id = '${t}'`);
  const asked = sql(`insert into public.messages (table_id, chat_id, member_id, body) values ('${t}', '${general}', '${maya}', 'let people delete a retired item') returning id`);
  sql(`delete from public.listens where chat_id = '${general}'`);
  const job = sql(`insert into public.jobs (table_id, member_id, asked_by, kind, chat_id, question_id, status, started_at, lease_until) values ('${t}', '${maya}', '${maya}', 'work', '${general}', '${asked}', 'running', now() - interval '3 minutes', now() + interval '10 minutes') returning id`);
  const tool = (call, step) => anon("runner_tool", { token, job, call, step });
  const beat = (note) => anon("runner_beat", { token, job, note });
  const say = (words) => anon("runner_said", { token, job, words });
  const room = p.locator("[data-testid=back-room]");
  const until = (fn, arg) => p.waitForFunction(fn, arg, { timeout: 15000 }).then(() => true).catch(() => false);
  await p.reload();
  await room.waitFor();

  await say("I'll look at how retiring works first.");
  await beat("reading src/items.ts");
  await tool("call_a1", { text: "reading src/items.ts", kind: "read", state: "running" });
  await tool("call_a1", { state: "done" });
  await tool("call_a2", { text: "reading src/retire.ts", kind: "read", state: "running" });
  await tool("call_a2", { state: "done" });
  await say("Now the tests, before I touch anything.");
  await tool("call_b1", { text: "running npm", kind: "cmd", cmd: "DB_PASSWORD=hunter2 npm test \\\n  -- items", state: "running" });
  await beat("running npm");
  check("the step under way shows as running, live", await until(() => /Running\s*npm/.test(document.querySelector("[data-testid=step-now]")?.textContent || "")), await room.innerText());
  const steps = JSON.parse(sql(`select steps from public.jobs where id = '${job}'`));
  check("a step is listed once, whatever the heartbeats say", steps.length === 3 && steps.map((s) => s.id).join() === "call_a1,call_a2,call_b1", steps);
  const text = await room.innerText();
  check("words and steps are in the order they happened", /look at how retiring[\s\S]*Read 2 files[\s\S]*Now the tests[\s\S]*Running/.test(text), text);
  const group = p.locator("[data-testid=step-group][data-running]");
  const t1 = await group.locator("summary").first().innerText();
  await p.waitForTimeout(2200);
  check("and it counts", t1 !== await group.locator("summary").first().innerText(), t1);
  await group.locator("summary").first().click();
  await until(() => /npm test/.test(document.querySelector("[data-testid=step-command]")?.innerText || ""));
  await p.waitForTimeout(400);
  const cmd = await p.locator("[data-testid=step-command]").innerText();
  check("opened, the command as it was run, with a password in it hidden", /npm test/.test(cmd) && /-- items/.test(cmd) && !/hunter2/.test(cmd), cmd);
  if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/live-running.png` });

  await tool("call_b1", { state: "failed", detail: { kind: "output", text: "1 failed, 12 passed\npostgres://app:hunter2@db/x" } });
  await beat("\"Thinking");
  check("over, it is not running any more, and what it is on now is said", await until(() => !document.querySelector("[data-testid=step-group][data-running]") && /Thinking/.test(document.querySelector("[data-testid=now]")?.textContent || "")), await room.innerText());
  check("left open, it shows what came back", await until(() => /1 failed, 12 passed/.test(document.querySelector("[data-testid=step-output]")?.textContent || "")), await room.innerText());
  check("without the sign-in in it", !/hunter2/.test(await room.innerText()));
  check("and that it failed", await p.locator("[data-testid=step-failed]").count() === 1);
  await beat("\"Writing code");
  check("writing out a long file says so", await until(() => /Writing code/.test(document.querySelector("[data-testid=now]")?.textContent || "")));
  await tool("call_c1", { text: "editing src/items.ts", kind: "edit", state: "running" });
  await tool("call_c1", { state: "done", detail: { kind: "diff", file: "src/items.ts", lines: [{ t: "-", s: "a" }, { t: "+", s: "b" }, { t: "+", s: "c" }], more: 0 } });
  check("beside the time, how many files it has edited so far", await until(() => /1 file edited/.test(document.querySelector("[data-testid=changed-so-far]")?.textContent || "")), await room.innerText());
  await tool("call_d1", { text: "running node", kind: "cmd", cmd: "node serve.js", state: "running" });
  await tool("call_d1", { state: "background", detail: { kind: "output", text: "Command running in background" } });
  check("the folded line counts what was done, and the lines that changed", await until(() => /Ran 2 commands, edited 1 file/.test([...document.querySelectorAll("[data-testid=step-group]")].at(-1)?.querySelector("summary").textContent || "")), await room.innerText());
  if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/live-between.png` });
  check("another person's or a made-up token changes nothing", (await anon("runner_tool", { token: "0".repeat(64), job, call: "call_x", step: { text: "running x" } })).status >= 400);

  sql(`update public.connections set last_seen = now() - interval '4 minutes' where table_id = '${t}'`);
  await p.reload();
  check("a computer gone quiet is said, never shown as work going on", await until(() => /No word from Maya Stone's computer for/.test(document.querySelector("[data-testid=gone-quiet]")?.textContent || "")), await room.innerText().catch(() => ""));

  for (let i = 0; i < 70; i += 10) await Promise.all(Array.from({ length: 10 }, (_, k) => tool(`call_z${i + k}`, { text: "running ls", kind: "cmd", cmd: "ls", state: "done", detail: { kind: "output", text: "ok" } })));
  const long = JSON.parse(sql(`select steps from public.jobs where id = '${job}'`));
  check("a long run keeps every step, and the newest sixty with what they showed", long.length === 75 && long.filter((s) => s.detail).length <= 60 && !!long.at(-1).detail, { n: long.length, d: long.filter((s) => s.detail).length });

  sql(`update public.jobs set status = 'done', finished_at = now() where id = '${job}'`);
  sql(`insert into public.messages (table_id, chat_id, member_id, kind, by_ai, body, meta) values ('${t}', '${general}', '${maya}', 'answer', true, 'Done.', jsonb_build_object('job', '${job}', 'read', 'main', 'model', 'claude-opus-5-6'))`);
  await p.reload();
  await p.click("[data-testid=how-line]");
  await p.waitForSelector("[data-testid=step-list] [data-testid=said-line]");
  const after = await p.locator("[data-testid=step-list]").innerText();
  check("the answer keeps all of it, in the same order", /look at how retiring[\s\S]*Read 2 files[\s\S]*Now the tests[\s\S]*Ran \d+ commands/.test(after), after);
} finally { await browser.close(); }
console.log(fail ? `${fail} failed` : "all passed");
process.exit(fail ? 1 : 0);
