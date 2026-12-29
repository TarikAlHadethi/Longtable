// The table thinking before any AI has started: shown at once only when an answer is certain (an @tag or a "/"
// command), until an AI's work takes over. Anything else shows nothing until the table decides to answer, so nothing
// ever shows only to vanish again (16 Dec 2026).
//
//   node --experimental-websocket tests/db/thinking.mjs

import { execFileSync } from "node:child_process";
import { API, KEY, accessToken, launch, rpc, startTable, sleep } from "../lib.mjs";
const sql = (q) => execFileSync("docker", ["exec", "-i", process.env.DB_CONTAINER || "supabase_db_longtable", "psql", "-U", "postgres", "-d", "postgres", "-At", "-c", q], { encoding: "utf8" }).trim();
const run = Date.now().toString(36);
const results = {};
const check = (name, ok, detail) => { results[name] = ok ? "pass" : `FAIL ${JSON.stringify(detail ?? "").slice(0, 300)}`; };
const browser = await launch();
try {
const o = await startTable(browser, `think-${run}@example.test`, "Fernhill Dental", "Maya Stone");
const tok = await accessToken(o.context);
const code = (await rpc(tok, "start_pairing", { t: o.tableId, ai_kind: "claude" })).body;
const device = (await (await fetch(`${API}/rest/v1/rpc/pair_connection`, { method: "POST", headers: { apikey: KEY, "Content-Type": "application/json" }, body: JSON.stringify({ code, device_label: "x" }) })).json()).token;
sql(`update public.jobs set status='skipped' where table_id='${o.tableId}' and kind='intro'`);
sql(`update public.connections set last_seen=now() where table_id='${o.tableId}'`);
await o.page.reload(); await sleep(2500);
await o.page.locator("textarea").first().fill("@Claude are you there?");
await o.page.keyboard.press("Enter");
await sleep(400);
const t0 = await o.page.locator("[data-testid=thinking]").count();
await sleep(8000); sql(`update public.connections set last_seen=now() where table_id='${o.tableId}'`);
const t1 = await o.page.locator("[data-testid=thinking]").count();
const listen = sql(`select status from public.jobs where table_id='${o.tableId}' and kind='listen'`);
// The listener decides look: the AI's own work takes over from the table thinking.
const owner = sql(`select id from public.members where table_id='${o.tableId}' and role='owner'`);
const general0 = sql(`select id from public.chats where table_id='${o.tableId}' and is_general`);
sql(`update public.jobs set status='done' where table_id='${o.tableId}' and kind='listen'`);
sql(`insert into public.jobs (table_id, chat_id, member_id, kind, status, asked_by) values ('${o.tableId}', '${general0}', '${owner}', 'look', 'queued', '${owner}')`);
await sleep(5000);
const t2 = await o.page.locator("[data-testid=thinking]").count();
sql(`update public.jobs set status='done' where table_id='${o.tableId}' and status <> 'done'`);
// A plain question, no tag: the table is deciding in the background and nothing shows until it answers.
await o.page.locator("textarea").first().fill("claude are you there?"); await o.page.keyboard.press("Enter");
let t3 = 0; for (let i = 0; i < 8; i++) { await sleep(400); t3 = Math.max(t3, await o.page.locator("[data-testid=thinking]").count()); }
// A word to a teammate: the table still decides in the background, but nothing shows unless it chooses to answer.
await sleep(3000); sql(`update public.jobs set status='done' where table_id='${o.tableId}' and (kind='listen' or early) and status <> 'done'`);
await o.page.locator("textarea").first().fill("@Faisal yo check this out"); await o.page.keyboard.press("Enter");
let t4 = 0; for (let i = 0; i < 12; i++) { await sleep(500); t4 = Math.max(t4, await o.page.locator("[data-testid=thinking]").count()); }
// A room where the AIs only listen never answers, so it never shows the table thinking; one where they answer only
// when named shows it only when they are named.
const general = sql(`select id from public.chats where table_id='${o.tableId}' and is_general`);
sql(`update public.jobs set status='done' where table_id='${o.tableId}' and (kind='listen' or early) and status <> 'done'`);
sql(`update public.chats set answers='silent' where id='${general}'`);
await o.page.reload(); await sleep(2500);
await o.page.locator("textarea").first().fill("@Claude can you check the booking page?"); await o.page.keyboard.press("Enter"); await sleep(600);
const silentRoom = await o.page.locator("[data-testid=thinking]").count();
await sleep(15000); // changing a room's settings takes a while; what was said before is not part of the next ask
sql(`update public.chats set answers='named' where id='${general}'`);
await o.page.reload(); await sleep(2500);
await o.page.locator("textarea").first().fill("what should we do about the booking page tomorrow?"); await o.page.keyboard.press("Enter"); await sleep(600);
const unnamed = await o.page.locator("[data-testid=thinking]").count();
sql(`update public.jobs set status='done' where table_id='${o.tableId}' and (kind='listen' or early) and status <> 'done'`);
await o.page.locator("textarea").first().fill("@Claude what should we do about the booking page?"); await o.page.keyboard.press("Enter"); await sleep(600);
const named = await o.page.locator("[data-testid=thinking]").count();
check("a listen-only room never shows the table thinking", silentRoom === 0, silentRoom);
check("a room that answers only when named shows nothing for an unnamed question", unnamed === 0, unnamed);
check("and shows the table thinking when the AI is named", named === 1, named);
check("the table shows it is thinking the moment an AI is tagged", t0 === 1, t0);
check("and keeps showing it while the listener has it", t1 === 1 && listen === "queued", { t1, listen });
check("it gives way when an AI starts on it", t2 === 0, t2);
check("a plain question shows nothing while the table decides", t3 === 0, t3);
check("a word to a teammate shows no thinking while the table decides", t4 === 0, t4);
} catch (e) { check("the run did not crash", false, e.stack || e.message); }
await browser.close();
console.log(JSON.stringify({ checks: results }, null, 2));
const failed = Object.values(results).filter((v) => v !== "pass").length;
console.log(`${Object.keys(results).length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
