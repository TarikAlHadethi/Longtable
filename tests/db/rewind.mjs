// Rewinding a chat (16 Dec 2026, item 15 of his list of what Claude Code has and Longtable lacks): after an AI has
// answered, your own message offers Rewind. It asks first, then the chat goes back to before that message: it and
// everything after it go (the AI's answer too), what the AIs were still doing on it stops, its words come back to your
// box, a teammate sees it go, and the log says so. Never past another person's words: once someone else has written
// after it, it is not offered, and the server refuses it. Nobody rewinds another person's message. An answer whose AI
// thought is marked so its steps open to it, even when it read nothing.
//
//   node --experimental-websocket tests/db/rewind.mjs

import { execFileSync } from "node:child_process";
import { accessToken, inviteLink, join, launch, rpc, sleep, startTable } from "../lib.mjs";

const run = Date.now().toString(36);
const results = { checks: {} };
const check = (name, ok, detail) => { results.checks[name] = ok ? "pass" : `FAIL ${JSON.stringify(detail ?? "").slice(0, 400)}`; };
const sql = (q) => execFileSync("docker", ["exec", "-i", process.env.DB_CONTAINER || "supabase_db_longtable", "psql", "-U", "postgres", "-d", "postgres", "-At", "-c", q], { encoding: "utf8" }).trim().split(/\r?\n/)[0];
const until = async (fn, ms = 12000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(300); } return v; };

const browser = await launch();
try {
  const owner = await startTable(browser, `rewind-${run}@example.test`, "Rewind", "Maya Stone");
  const T = owner.tableId;
  const link = await inviteLink(owner.page, "developer");
  const sam = await join(browser, link, `rewind-sam-${run}@example.test`, "Sam Reed");
  const p = owner.page;
  await p.goto(`${p.url().split("?")[0]}?c=general`);
  await sam.page.goto(`${sam.page.url().split("?")[0]}?c=general`);
  const box = p.locator("textarea").first();
  const say = async (words) => { await box.fill(words); await box.press("Enter"); await p.waitForFunction((w) => [...document.querySelectorAll("[data-mid]")].some((m) => m.textContent.includes(w) && !m.className.includes("pending")), words, { timeout: 15000 }); await sleep(600); };
  const row = (words) => p.locator("[data-mid]", { hasText: words }).last();
  const idOf = (words) => sql(`select id from public.messages where table_id = '${T}' and body = '${words}' order by created_at desc limit 1`);
  const maya = sql(`select id from public.members where table_id = '${T}' and display_name = 'Maya Stone'`);
  const chat = sql(`select id from public.chats where table_id = '${T}' and is_general`);
  const answer = (q, words, meta = "{}") => {
    const j = sql(`insert into public.jobs (table_id, chat_id, member_id, kind, status, question_id) values ('${T}', '${chat}', '${maya}', 'look', 'done', '${q}') returning id`);
    sql(`insert into public.messages (table_id, chat_id, member_id, kind, by_ai, body, meta) values ('${T}', '${chat}', '${maya}', 'answer', true, '${words}', '${meta}'::jsonb || jsonb_build_object('job', '${j}'))`);
    return j;
  };

  await say("keep the old header");
  answer(idOf("keep the old header"), "Done, the old header stays.");
  await say("make the button green");
  const q = idOf("make the button green");
  answer(q, "The button is green now.");
  const still = sql(`insert into public.jobs (table_id, chat_id, member_id, kind, status, question_id, started_at, lease_until) values ('${T}', '${chat}', '${maya}', 'work', 'running', '${q}', now(), now() + interval '5 minutes') returning id`);
  await until(() => p.locator("[data-mid]", { hasText: "The button is green now." }).count());
  await row("make the button green").hover();
  check("once an AI answered, your message offers Rewind (not Edit)", await row("make the button green").locator("[data-testid=rewind]").isVisible() && !(await row("make the button green").locator("[data-testid=edit]").count()));
  await row("make the button green").locator("[data-testid=rewind]").click();
  check("it asks first, in a window, saying what goes", /everything after it/.test(await p.locator("[data-testid=rewind-ask]").innerText().catch(() => "")) && /make the button green/.test(await p.locator("[data-testid=rewind-ask]").innerText().catch(() => "")));
  await p.locator("[data-testid=rewind-ask] button", { hasText: "Cancel" }).click();
  await p.locator("[data-testid=rewind-ask]").waitFor({ state: "detached" });
  check("Cancel leaves the chat as it was", sql(`select count(*) from public.messages where chat_id = '${chat}'`) === "4");
  await row("make the button green").hover();
  await row("make the button green").locator("[data-testid=rewind]").click();
  await p.locator("[data-testid=rewind-yes]").click();
  check("the message and the answer after it go", await until(async () => (await p.locator("[data-mid]", { hasText: "make the button green" }).count()) === 0 && (await p.locator("[data-mid]", { hasText: "The button is green now." }).count()) === 0));
  check("what came before stays", (await p.locator("[data-mid]", { hasText: "Done, the old header stays." }).count()) === 1);
  check("its words come back to the box", (await box.inputValue()) === "make the button green", await box.inputValue());
  check("the database holds the chat as it was before it", sql(`select count(*) from public.messages where chat_id = '${chat}'`) === "2");
  check("work still going on it is stopped", sql(`select status from public.jobs where id = '${still}'`) === "skipped");
  check("the chat says when it was rewound (its AI's session starts afresh)", sql(`select rewound_at is not null from public.chats where id = '${chat}'`) === "t");
  check("a teammate sees it go", await until(async () => (await sam.page.locator("[data-mid]", { hasText: "The button is green now." }).count()) === 0));
  check("the log says so", sql(`select count(*) from public.activity where table_id = '${T}' and action = 'chat.rewound'`) === "1");
  await box.fill("");

  // Never past another person's words.
  await say("rename the page");
  const r = idOf("rename the page");
  answer(r, "Renamed.");
  const sbox = sam.page.locator("textarea").first();
  await sbox.fill("i liked the old name"); await sbox.press("Enter");
  await until(() => p.locator("[data-mid]", { hasText: "i liked the old name" }).count());
  await sleep(500);
  await row("rename the page").hover();
  check("once someone else wrote after it, Rewind is not offered", (await row("rename the page").locator("[data-testid=rewind]").count()) === 0);
  const token = await accessToken(owner.context);
  const forced = await rpc(token, "rewind_chat", { m: r });
  check("and the server refuses it", forced.body?.status === "others" && sql(`select count(*) from public.messages where id = '${r}'`) === "1", forced);
  const samToken = await accessToken(sam.context);
  const theirs = await rpc(samToken, "rewind_chat", { m: idOf("keep the old header") });
  check("nobody rewinds another person's message", theirs.status >= 400 && sql(`select count(*) from public.messages where table_id = '${T}' and body = 'keep the old header'`) === "1", theirs);

  // An answer whose AI thought opens to it even when it read nothing.
  await say("why is it slow");
  const w = idOf("why is it slow");
  const tj = sql(`insert into public.jobs (table_id, chat_id, member_id, kind, status, question_id) values ('${T}', '${chat}', '${maya}', 'look', 'done', '${w}') returning id`);
  sql(`insert into public.job_thinking (job_id, member_id, words) values ('${tj}', '${maya}', 'It fetches the list on every visit.')`);
  sql(`insert into public.messages (table_id, chat_id, member_id, kind, by_ai, body, meta) values ('${T}', '${chat}', '${maya}', 'answer', true, 'It fetches the list every time.', jsonb_build_object('job', '${tj}'))`);
  check("an answer whose AI thought is marked so", sql(`select meta->>'thought' from public.messages where chat_id = '${chat}' and body = 'It fetches the list every time.'`) === "true");
  const ans = p.locator("[data-mid]", { hasText: "It fetches the list every time." });
  await until(() => ans.count());
  await ans.locator("[data-testid=how-line]").click();
  check("and its steps open to its thinking", await until(() => ans.locator("[data-testid=thought]").count()), await ans.innerText().catch(() => ""));
} catch (e) {
  results.error = String(e?.stack || e).slice(0, 800);
} finally {
  await browser.close();
  const failed = Object.entries(results.checks).filter(([, v]) => v !== "pass");
  console.log(JSON.stringify(results, null, 2));
  console.log(failed.length || results.error ? `${failed.length} failed` : "all passed");
  process.exit(failed.length || results.error ? 1 : 0);
}
