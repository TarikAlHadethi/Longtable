// Messages the free check used to let fall (2 Dec 2026, on a live table): the AIs named in the plural ("hello
// claudes"), and carrying on after a task was stopped ("ok pick up where u left off"). Both are heard now; a plain
// "ok" and a word between people are still not.
// Played with a stand-in connection; no real AI.
//
//   node tests/db/carrying-on.mjs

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

const browser = await launch();
try {
  const owner = await startTable(browser, `carry-${run}@example.test`, "Carrying on", "Maya");
  const { tableId: table, page } = owner;
  const token = await accessToken(owner.context);
  const code = (await rpc(token, "start_pairing", { t: table, ai_kind: "claude" })).body;
  const device = (await anon("pair_connection", { code, device_label: "carry" })).body.token;
  sql(`update public.jobs set status = 'skipped' where table_id = '${table}' and kind = 'intro'`);
  await anon("runner_hello", { token: device });
  const pulse = setInterval(() => anon("runner_hello", { token: device }).catch(() => {}), 8000);
  const box = page.locator("textarea").first();
  await box.waitFor();

  // Each message on its own: sent, then whether the server made a listen job for it (or left it), and whether the
  // room showed Thinking for it. A listen job is answered silent at once, so the next message starts clean.
  async function said(words) {
    await box.fill(words);
    await page.keyboard.press("Enter");
    const thinking = await page.waitForSelector("text=Thinking", { timeout: 2500 }).then(() => true).catch(() => false);
    let heard = false;
    for (let i = 0; i < 16; i++) {
      const id = sql(`select j.id from public.jobs j join public.messages m on m.id = j.question_id where j.table_id = '${table}' and j.kind = 'listen' and m.body = '${words.replace(/'/g, "''")}'`);
      if (id) {
        heard = true;
        const c = (await anon("runner_claim", { token: device, lane: "light" })).body;
        if (c?.job_id) await anon("runner_finish", { token: device, job: c.job_id, answer: "", info: { act: "silent" } });
        break;
      }
      await sleep(500);
    }
    // Long enough that the next message is not "straight after" anything the table did.
    sql(`update public.messages set created_at = created_at - interval '1 hour' where table_id = '${table}'`);
    sql(`update public.jobs set created_at = created_at - interval '1 hour' where table_id = '${table}'`);
    await sleep(1200);
    return { heard, thinking };
  }

  const hello = await said("hello claudes");
  check("the AIs named in the plural are heard", hello.heard, hello);
  const carry = await said("ok pick up where u left off");
  check("carrying on after a stop is heard", carry.heard, carry);
  // 6 Dec 2026, live: a question behind "nice", with "whats" run together.
  const nice = await said("nice so whats left for either of us");
  check("a question after nice, with whats, is heard", nice.heard, nice);
  const cool = await said("cool thanks, hows the build doing");
  check("a question after cool thanks, with hows, is heard", cool.heard, cool);
  const ok = await said("ok");
  check("a plain ok is heard too: every message is, and the listener decides", ok.heard, ok);
  const chat = await said("lol nice");
  check("a word between people is heard, with no Thinking shown for it", chat.heard && !chat.thinking, chat);
  // 13 Dec 2026, live: dropped by the word check that came before the listener.
  const back = await said("yo im back, answer");
  check("a nudge with no question or request word is heard", back.heard, back);
  clearInterval(pulse);
} catch (e) {
  check("the run did not crash", false, e.stack || String(e));
} finally {
  await browser.close();
}
const failed = Object.values(results.checks).filter((v) => v !== "pass").length;
console.log(JSON.stringify(results, null, 2));
process.exit(failed ? 1 : 0);
