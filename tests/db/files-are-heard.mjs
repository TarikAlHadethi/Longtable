// A message with a file attached (5 Dec 2026, on a live table: "what ab this" with a document got no answer). The
// listener used to see only the words; now a message with a file always reaches it, and it sees each file by name,
// on the message it decides about and on earlier ones. And a follow-up, however much later, is still handed the files of its chat, with links signed afresh.
// Played with a stand-in connection; no real AI.
//
//   node tests/db/files-are-heard.mjs

import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

const stuff = mkdtempSync(join(tmpdir(), "lt-heard-"));
const doc = join(stuff, "Notes for the team.txt");
writeFileSync(doc, "some notes");
const browser = await launch();
try {
  const owner = await startTable(browser, `heard-${run}@example.test`, "Files heard", "Maya");
  const { tableId: table, page } = owner;
  const token = await accessToken(owner.context);
  const code = (await rpc(token, "start_pairing", { t: table, ai_kind: "claude" })).body;
  const device = (await anon("pair_connection", { code, device_label: "heard" })).body.token;
  sql(`update public.jobs set status = 'skipped' where table_id = '${table}' and kind = 'intro'`);
  await anon("runner_hello", { token: device });
  const pulse = setInterval(() => anon("runner_hello", { token: device }).catch(() => {}), 8000);
  const box = page.locator("textarea").first();
  await box.waitFor();

  // Sent with or without a file; then whether the server made a listen job for it, and what that job was handed.
  async function said(words, file) {
    if (file) await page.setInputFiles("[data-testid=attach-input]", [file]);
    await box.fill(words);
    await page.keyboard.press("Enter");
    let claim = null;
    for (let i = 0; i < 20; i++) {
      const id = sql(`select j.id from public.jobs j join public.messages m on m.id = j.question_id where j.table_id = '${table}' and j.kind = 'listen' and m.body = '${words.replace(/'/g, "''")}'`);
      if (id) {
        claim = (await anon("runner_claim", { token: device, lane: "light" })).body;
        if (claim?.job_id) await anon("runner_finish", { token: device, job: claim.job_id, answer: "", info: { act: "silent" } });
        break;
      }
      await sleep(500);
    }
    sql(`update public.messages set created_at = created_at - interval '1 hour' where table_id = '${table}'`);
    sql(`update public.jobs set created_at = created_at - interval '1 hour' where table_id = '${table}'`);
    await sleep(1200);
    return claim;
  }

  const plain = await said("lol ok");
  check("a short word with no file is heard too, with no file named", !!plain?.job_id && plain.question === "lol ok", plain);
  const withFile = await said("lol", doc);
  check("the same word with a file is heard", !!withFile?.job_id, withFile);
  check("the listener sees the file by name on the message it decides about", /^lol \[attached: Notes for the team\.txt\]$/.test(withFile?.question || ""), withFile?.question);
  const after = await said("what ab this one? the notes");
  const line = (after?.history || []).find((h) => /attached/.test(h.body));
  check("and on an earlier message", line?.body === "lol [attached: Notes for the team.txt]", after?.history);
  check("a message without a file is handed as it was", after?.question === "what ab this one? the notes", after?.question);
  // Hours later the AI is still handed what people sent in the chat (it used to get only the last two hours), and a
  // file sent again is handed once.
  sql(`update public.messages set created_at = created_at - interval '4 hours' where table_id = '${table}'`);
  const later = await said("ok now make the guide from the notes");
  const notes = (c) => (c?.attachments || []).filter((a) => a.name === "Notes for the team.txt").length;
  check("hours later the AI is still handed the file sent in its chat", notes(later) === 1, later?.attachments);
  const again = await said("here they are again", doc);
  check("a file sent twice is handed once", notes(again) === 1, again?.attachments);
  // However old: a year later the file is still handed, and its link, run out long ago, is signed afresh by the page of
  // whoever writes in the chat before the AI fetches it.
  sql(`update public.messages set created_at = created_at - interval '365 days' where table_id = '${table}'`);
  sql(`update public.attachment_links l set expires_at = now() - interval '300 days', url = replace(url, 'token=', 'token=gone') from public.attachments a where a.id = l.attachment_id and a.table_id = '${table}'`);
  const yearOn = await said("make the guide from the notes from last year");
  check("a year later the file is still handed", notes(yearOn) === 1, yearOn?.attachments);
  const link = (yearOn?.attachments || []).find((a) => a.name === "Notes for the team.txt")?.url || "";
  const fresh = sql(`select count(*) from public.attachment_links l join public.attachments a on a.id = l.attachment_id where a.table_id = '${table}' and l.expires_at > now() + interval '20 hours' and l.url not like '%token=gone%'`);
  check("its link was signed afresh when someone wrote in the chat", Number(fresh) >= 1 && !/token=gone/.test(link), { fresh, link: link.slice(0, 80) });
  const got = await fetch(link.startsWith("http") ? link : `${API}/storage/v1${link}`);
  check("and the AI can fetch it with that link", got.ok && (await got.text()) === "some notes", got.status);
  const forged = await rpc(token, "renew_attachment_links", { links: [{ id: (yearOn?.attachments || [])[0]?.id, url: "https://evil.example/storage/v1/object/sign/attachments/x?token=1" }] });
  check("a link that is not that very file's signed address is never kept", forged.body === 0, forged.body);
  const outsider = await startTable(browser, `heard-out-${run}@example.test`, "Elsewhere", "Zed");
  const theirs = await rpc(await accessToken(outsider.context), "stale_attachment_links", { c: sql(`select chat_id from public.messages where table_id = '${table}' limit 1`) });
  check("someone from another table learns nothing of the chat's files", Array.isArray(theirs.body) ? theirs.body.length === 0 : theirs.status >= 400, theirs.body);
  const stored = sql(`select body from public.messages where table_id = '${table}' and meta ? 'files' order by created_at limit 1`);
  check("the message itself is unchanged", stored === "lol", stored);
  clearInterval(pulse);
} catch (e) {
  check("the run did not crash", false, e.stack || String(e));
} finally {
  await browser.close();
  rmSync(stuff, { recursive: true, force: true });
}
const failed = Object.values(results.checks).filter((v) => v !== "pass").length;
console.log(JSON.stringify(results, null, 2));
process.exit(failed ? 1 : 0);
