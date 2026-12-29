// The chat, made to feel like Claude's (14 Dec 2026, his words: "for work it should just be built into the chat somehow
// the same exact way claude does it"; "it feels rough seeing a msg popup"): no Work panel; the live steps under the
// request and the finished answer with its steps, what it changed and Keep it; others' bubbles on one quiet grey, yours
// in your colour; the picture level with the name and the time beside it; only what arrives while the chat is open
// moves in, a message on its way is never faded, and an answer that arrives flows in.
//
//   node tests/db/chat-feel.mjs

import { execFileSync } from "node:child_process";
import { accessToken, API, APP, inviteLink, join, KEY, launch, rpc, sleep, startTable } from "../lib.mjs";

const run = Date.now().toString(36);
const results = { checks: {} };
const check = (name, ok, detail) => { results.checks[name] = ok ? "pass" : `FAIL ${JSON.stringify(detail ?? "").slice(0, 400)}`; };
const sql = (q) => execFileSync("docker", ["exec", "-i", process.env.DB_CONTAINER || "supabase_db_longtable", "psql", "-U", "postgres", "-d", "postgres", "-At", "-c", q], { encoding: "utf8" }).trim().split(/\r?\n/)[0];
const anon = (fn, args) => fetch(`${API}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: KEY, "Content-Type": "application/json" }, body: JSON.stringify(args) }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));

const browser = await launch();
try {
  const o = await startTable(browser, `feel-${run}@example.test`, "Feel", "Maya");
  const sam = await join(browser, await inviteLink(o.page, "developer"), `feel-sam-${run}@example.test`, "Sam");
  const t = o.tableId;
  const code = (await rpc(await accessToken(o.context), "start_pairing", { t, ai_kind: "claude" })).body;
  const token = (await anon("pair_connection", { code, device_label: "maya" })).body.token;
  sql(`update public.jobs set status = 'skipped' where table_id = '${t}' and kind = 'intro'`);
  const chat = sql(`select id from public.chats where table_id = '${t}' and is_general`);
  const maya = sql(`select id from public.members where table_id = '${t}' and display_name = 'Maya'`);
  const samId = sql(`select id from public.members where table_id = '${t}' and display_name = 'Sam'`);
  sql(`update public.members set bubble = 'rose' where id = '${samId}'`);
  sql(`update public.members set bubble = 'mint' where id = '${maya}'`);
  const put = (who, body, ai = false, meta = {}) => sql(`insert into public.messages (table_id, chat_id, member_id, body, by_ai, kind, meta, created_at) values ('${t}','${chat}','${who}',$x$${body}$x$,${ai},'${ai ? "answer" : "chat"}',$x$${JSON.stringify(meta)}$x$::jsonb, now() - interval '30 minutes') returning id`);

  // ---- steps are kept from the heartbeat, once each, never its words between steps
  const q = put(maya, "fix the help page");
  const task = sql(`insert into public.tasks (table_id, chat_id, member_id, title, branch, status) values ('${t}','${chat}','${maya}','Fix the help page','longtable/fix-the-help-page-1a2b3c4d','working') returning id`);
  const job = sql(`insert into public.jobs (table_id, chat_id, member_id, question_id, kind, status, task_id, started_at, lease_until, connection_id) values ('${t}','${chat}','${maya}','${q}','work','running','${task}', now(), now() + interval '1 hour', (select id from public.connections where member_id = '${maya}' and revoked_at is null limit 1)) returning id`);
  for (const note of ["reading src/help.tsx", "reading src/help.tsx", "\"Found it, fixing now", "editing src/help.tsx", "running npm test"]) await anon("runner_beat", { token, job, note });
  const kept = JSON.parse(sql(`select steps from public.jobs where id = '${job}'`)).map((x) => x.text);
  check("each step is kept once, in order, and its words between steps are not steps", JSON.stringify(kept) === JSON.stringify(["reading src/help.tsx", "editing src/help.tsx", "running npm test"]), kept);
  await anon("runner_beat", { token, job, note: "reading sk-ant-api03-" + "x".repeat(60) });
  check("a key in a step is hidden", !sql(`select steps::text from public.jobs where id = '${job}'`).includes("x".repeat(40)));

  // ---- the chat: no panel, the live steps under the request
  const p = o.page;
  await p.setViewportSize({ width: 1400, height: 900 });
  await p.goto(`${APP}/t/${t}?c=general`);
  await p.waitForSelector("[data-testid=back-room]");
  check("there is no Work panel beside the chat", (await p.$$("[data-testid=work-panel]")).length === 0 && (await p.$$("aside[aria-label=Work]")).length === 0);
  const live = await p.textContent("[data-testid=back-room]");
  check("the work under way shows in the chat as the table at work, with its step now and Stop", /The table/.test(live) && /Reading/.test(live) && /npm test/.test(live) && (await p.$$("[data-testid=stop-job]")).length === 1, live);
  check("it no longer says the back room", !/back room/i.test(live), live);
  await p.locator("[data-testid=step-group] > summary").first().click();
  await p.waitForTimeout(400);
  const sofar = await p.$$eval("[data-testid=back-room] [data-testid=step]", (els) => els.map((e) => e.textContent.trim()));
  check("the steps so far open from it, said as done", sofar.length >= 2 && sofar[0].startsWith("Read") && sofar.some((x) => x.startsWith("Edited")), sofar);

  // ---- finished: the answer with its steps, what it changed and Keep it
  sql(`update public.jobs set status = 'done', finished_at = now() where id = '${job}'`);
  sql(`update public.tasks set status = 'done', finished_at = now(), result = 'changed 2 files on longtable/fix-the-help-page-1a2b3c4d @ 4e1f9a0' where id = '${task}'`);
  put(maya, "Done. The help page no longer mentions ready to collect.", true, { job, task, part: "work", model: "claude-opus-5-5", read: "changed 2 files on longtable/fix-the-help-page-1a2b3c4d @ 4e1f9a0", sources: ["src/help.tsx"] });
  await p.goto(`${APP}/t/${t}?c=general`);
  await p.waitForSelector("[data-testid=work-card]");
  const card = await p.textContent("[data-testid=work-card]");
  check("under the answer: what it changed, where, and Keep it", /Changed 2 files/.test(card) && /longtable\/fix-the-help-page-1a2b3c4d/.test(card) && /Keep it/.test(card), card);
  await p.click("[data-mid] [data-testid=how-line] >> nth=-1");
  await p.waitForSelector("[data-testid=step-list] [data-testid=step]");
  const done = await p.$$eval("[data-testid=step-list] [data-testid=step]", (els) => els.map((e) => e.textContent.trim()));
  check("opening the line over the answer lists every step it took, as Claude does", done.length === 4 && done[0] === "Read src/help.tsx" && done[2] === "Ran npm test", done);

  // ---- how messages look
  put(samId, "did daniel reply");
  await p.goto(`${APP}/t/${t}?c=general`);
  await p.waitForSelector("[data-mid]");
  // Times are drawn once the page runs in the browser, a moment after the messages themselves.
  await p.waitForFunction(() => [...document.querySelectorAll("[data-ai=true] [class*=messageMeta]")].some((e) => /\d:\d{2}/.test(e.textContent)), null, { timeout: 10000 }).catch(() => {});
  const look = await p.evaluate(() => {
    const said = [...document.querySelectorAll("[data-mid]")].filter((e) => e.textContent.includes("did daniel reply"))[0];
    const mine = [...document.querySelectorAll("[data-mid]")].filter((e) => e.textContent.includes("fix the help page"))[0];
    const face = said.querySelector("[class*=messageAvatar]").getBoundingClientRect(), name = said.querySelector("[class*=sayName]").getBoundingClientRect();
    return {
      theirs: said.querySelector("[data-bubble]").dataset.bubble, mine: mine.querySelector("[data-bubble]").dataset.bubble,
      faceTop: Math.round(face.top), nameTop: Math.round(name.top), nameText: said.querySelector("[class*=sayName]").textContent,
      tableTime: [...document.querySelectorAll("[data-ai=true] [class*=messageMeta]")].map((e) => e.textContent).join("|"),
      moving: [...document.querySelectorAll("[data-mid]")].filter((e) => getComputedStyle(e).animationName !== "none").length,
      aiSize: getComputedStyle(document.querySelector("[class*=aiText]")).fontSize,
    };
  });
  check("someone else's words sit on the quiet grey; yours keep your colour", look.theirs === "stone" && look.mine === "mint", look);
  check("their picture is level with their name, and the time is beside it", Math.abs(look.faceTop - look.nameTop) <= 4 && /Sam\s*\d{1,2}:\d{2}/.test(look.nameText), look);
  check("the table's answers carry their time beside the name", /The table\s*\d{1,2}:\d{2}/.test(look.tableTime), look.tableTime);
  check("what was there when the chat opened does not move", look.moving === 0, look.moving);
  check("an answer is set at 16px, beside people's 16px", look.aiSize === "16px", look.aiSize);

  // ---- arriving
  await sleep(3000);
  const box = p.locator("textarea").first();
  await p.route("**/rest/v1/rpc/send_message*", async (r) => { await sleep(1500); await r.continue(); });
  await p.route("**/rest/v1/messages*", async (r) => { if (r.request().method() === "POST") await sleep(1500); await r.continue(); });
  await box.fill("on its way");
  await box.press("Enter");
  await sleep(250);
  const sending = await p.evaluate(() => { const e = [...document.querySelectorAll("[data-mid]")].find((x) => x.textContent.includes("on its way")); return e ? { opacity: getComputedStyle(e).opacity, when: getComputedStyle(e.querySelector("[class*=sayWhen]")).opacity, anim: getComputedStyle(e).animationName } : null; });
  check("a message on its way is shown whole, not faded, with no time flashing under it", sending && Number(sending.opacity) > 0.95 && sending.when === "0", sending);
  check("and it moves in, as only new things do", sending && /lt-sent/.test(sending.anim), sending);
  await p.unrouteAll({ behavior: "ignoreErrors" });
  await sleep(1500);
  const long = Array.from({ length: 60 }, (_, i) => `word${i}`).join(" ");
  sql(`insert into public.messages (table_id, chat_id, member_id, body, by_ai, kind, meta) values ('${t}','${chat}','${maya}','${long}',true,'answer','{"model":"claude-opus-5-5"}'::jsonb)`);
  let partial = null;
  for (let i = 0; i < 40 && !partial; i++) {
    await sleep(60);
    partial = await p.evaluate(() => { const e = [...document.querySelectorAll("[data-ai=true]")].find((x) => x.textContent.includes("word0")); return e ? e.querySelector("[class*=aiText]").textContent : null; });
  }
  check("an answer that arrives flows in, not all at once", partial !== null && !partial.includes("word59"), partial?.slice(-40));
  await sleep(2500);
  const whole = await p.evaluate(() => [...document.querySelectorAll("[data-ai=true]")].find((x) => x.textContent.includes("word0"))?.querySelector("[class*=aiText]").textContent ?? "");
  check("and is whole within two seconds", whole.includes("word59"), whole.slice(-40));

  // ---- a phone: no Work button
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto(`${APP}/t/${t}?c=general`);
  await p.waitForSelector("[data-mid]");
  check("on a phone the top bar has no Work button", (await p.$$("header button:has-text('Work')")).length === 0);
  await sam.context.close();
} catch (e) {
  check("the run did not crash", false, e.stack || String(e));
} finally {
  await browser.close();
}
const failed = Object.entries(results.checks).filter(([, v]) => v !== "pass");
console.log(JSON.stringify(results, null, 2));
console.log(failed.length ? `${failed.length} failed` : "all passed");
process.exit(failed.length ? 1 : 0);
