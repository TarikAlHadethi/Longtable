// A long question from a person's own AI fits the window: never under the top bar, its answer box and its Hide button
// always in reach, on a laptop, a wide screen and a phone.
//
//   node --experimental-websocket tests/db/ask-fits.mjs

import { execFileSync } from "node:child_process";
import { accessToken, API, KEY, launch, rpc, startTable } from "../lib.mjs";

const psql = (q) => execFileSync("docker", ["exec", "-i", process.env.DB_CONTAINER || "supabase_db_longtable", "psql", "-U", "postgres", "-d", "postgres", "-At", "-v", "ON_ERROR_STOP=1", "-c", q], { encoding: "utf8" }).trim();
let fail = 0;
const check = (name, ok, detail) => { if (!ok) fail++; console.log(`${ok ? "pass" : "FAIL"} ${name}${ok ? "" : ` ${JSON.stringify(detail ?? "").slice(0, 400)}`}`); };
const browser = await launch();
try {
  const o = await startTable(browser, `fits-${Date.now().toString(36)}@example.test`, "Fernhill Dental", "Maya Stone");
  const code = (await rpc(await accessToken(o.context), "start_pairing", { t: o.tableId, ai_kind: "claude" })).body;
  await fetch(`${API}/rest/v1/rpc/pair_connection`, { method: "POST", headers: { apikey: KEY, "Content-Type": "application/json" }, body: JSON.stringify({ code, device_label: "maya" }) });
  const maya = psql(`select id from public.members where table_id = '${o.tableId}'`), conn = psql(`select id from public.connections where table_id = '${o.tableId}' and revoked_at is null`);
  const chat = psql(`select id from public.chats where table_id = '${o.tableId}' and is_general`);
  psql(`update public.jobs set status = 'skipped' where table_id = '${o.tableId}'; update public.connections set last_seen = now() where id = '${conn}'`);
  const job = psql(`insert into public.jobs (table_id, member_id, asked_by, kind, chat_id, status, started_at, lease_until) values ('${o.tableId}', '${maya}', '${maya}', 'work', '${chat}', 'running', now(), now() + interval '1 hour') returning id`).split("\n")[0];
  const about = "This keeps the record for past loans, so the history pages still open, but the item no longer shows anywhere else, and nobody can bring it back without a backup.";
  const options = JSON.stringify([1, 2, 3, 4].map((n) => ({ label: `Way ${n}: erase the item and keep a line in the history`, about: `${about} ${about}` })));
  psql(`insert into public.approvals (table_id, connection_id, member_id, job_id, tool, summary, kind, options) values ('${o.tableId}', '${conn}', '${maya}', '${job}', 'ask', 'How should erasing a retired item treat the loans and repairs that still point to it?', 'question', '${options}'::jsonb)`);
  await o.page.reload();
  for (const [name, width, height] of [["laptop", 1366, 640], ["wide", 1920, 900], ["phone", 390, 740]]) {
    await o.page.setViewportSize({ width, height });
    await o.page.waitForSelector("[data-kind=question]");
    await o.page.waitForTimeout(500);
    const m = await o.page.evaluate(() => {
      const box = document.querySelector("[data-testid=approvals]"), bar = document.querySelector("header").getBoundingClientRect().bottom;
      const at = (q) => box.querySelector(q).getBoundingClientRect();
      const own = at("[data-testid=answer-own]"), hide = at("[data-testid=approvals-hide]"), card = at("[data-kind=question]");
      const front = (r) => box.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
      return { bar, h: innerHeight, card: [card.top, card.bottom], own: [own.top, own.bottom, front(own)], hide: [hide.top, hide.bottom, front(hide)] };
    });
    if (process.env.SHOTS) await o.page.screenshot({ path: `${process.env.SHOTS}/ask-${name}.png` });
    check(`${name}: the card is between the top bar and the bottom`, m.card[0] >= m.bar - 1 && m.card[1] <= m.h, m);
    check(`${name}: the answer box and Hide can be pressed`, m.own[2] && m.hide[2], m);
    await o.page.getByTestId("choice").last().scrollIntoViewIfNeeded();
    check(`${name}: the last choice can be reached`, await o.page.getByTestId("choice").last().isVisible());
  }
  // Answering shows in the chat at once, as their own message, with the AI thinking under it: never just a closed card.
  await o.page.setViewportSize({ width: 1366, height: 900 });
  psql(`update public.jobs set question_id = null, progress = 'waiting for an answer to its question', steps = jsonb_build_array(jsonb_build_object('at', now(), 'id', 'call_q', 'kind', 'ask', 'state', 'running', 'text', 'waiting for an answer to its question')) where id = '${job}'`);
  await o.page.waitForFunction(() => /Waiting for an answer/i.test(document.querySelector("[data-testid=back-room]")?.textContent || ""), null, { timeout: 15000 }).catch(() => {});
  const words = "Delete it, but keep old bookings as they are";
  await o.page.getByTestId("answer-own").fill(words);
  const t0 = Date.now();
  await o.page.getByTestId("answer-own").press("Enter");
  await o.page.waitForSelector("[data-testid=answered]", { timeout: 5000 }).catch(() => {});
  const took = Date.now() - t0;
  const room = () => o.page.locator("[data-testid=back-room]").innerText();
  const now = await room();
  check("what was typed shows in the chat at once, under the question", took < 1000 && /How should erasing[\s\S]*Delete it, but keep old bookings/.test(now), { took, now });
  check("and its AI is thinking under it, not waiting", /Delete it, but keep[\s\S]*Thinking/.test(now) && !/Waiting for an answer/i.test(now), now);
  await o.page.waitForTimeout(1500);
  check("the table keeps it, once", psql(`select answer from public.approvals where job_id = '${job}'`) === words && (await o.page.locator("[data-testid=answered]").count()) === 1 && psql(`select jsonb_array_length(said) from public.jobs where id = '${job}'`) === "1", await room());
  if (process.env.SHOTS) await o.page.screenshot({ path: `${process.env.SHOTS}/answered.png` });
  psql(`update public.jobs set status = 'done', finished_at = now() where id = '${job}'`);
  psql(`insert into public.messages (table_id, chat_id, member_id, kind, by_ai, body, meta) values ('${o.tableId}', '${chat}', '${maya}', 'answer', true, 'Built it.', jsonb_build_object('job', '${job}', 'read', 'main', 'model', 'claude-opus-5-6'))`);
  await o.page.reload();
  await o.page.waitForSelector("[data-ai=true]");
  const kept = await o.page.locator("[data-ai=true]").last().innerText();
  check("and it stays over the finished answer", /Delete it, but keep old bookings[\s\S]*Built it/.test(kept), kept);
} finally { await browser.close(); }
console.log(fail ? `${fail} failed` : "all passed");
process.exit(fail ? 1 : 0);
