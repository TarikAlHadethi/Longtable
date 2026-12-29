// What one person's AI read from their own computer is handed to the other AIs on the same request, and to nobody
// else. Fake connections hold each step still: no AI is asked anything.
//
//   node --experimental-websocket tests/db/share.mjs

import { execFileSync } from "node:child_process";
import { accessToken, API, inviteLink, join as joinTable, KEY, launch, rest, rpc, sleep, startTable } from "../lib.mjs";

const run = Date.now().toString(36);
const results = {};
const check = (name, ok, detail) => { results[name] = ok ? "pass" : `FAIL ${JSON.stringify(detail ?? "")}`.slice(0, 500); };
const sql = (q) => execFileSync("docker", ["exec", "-i", process.env.DB_CONTAINER || "supabase_db_longtable", "psql", "-U", "postgres", "-d", "postgres", "-At", "-c", q], { encoding: "utf8" }).trim();
const anon = async (fn, args) => { const r = await fetch(`${API}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: KEY, "Content-Type": "application/json" }, body: JSON.stringify(args) }); return { status: r.status, body: await r.json().catch(() => null) }; };

const browser = await launch();
try {
  const owner = await startTable(browser, `owner-${run}@example.test`, "Booking app", "Maya");
  const table = owner.tableId;
  const dev = await joinTable(browser, await inviteLink(owner.page, "developer"), `dev-${run}@example.test`, "Sam");
  const elena = await joinTable(browser, await inviteLink(owner.page, "client"), `client-${run}@example.test`, "Elena Ruiz");
  const tokens = { Maya: await accessToken(owner.context), Sam: await accessToken(dev.context), Elena: await accessToken(elena.context) };
  const device = {};
  for (const name of ["Maya", "Sam"]) {
    const code = (await rpc(tokens[name], "start_pairing", { t: table, ai_kind: "claude" })).body;
    device[name] = (await anon("pair_connection", { code, device_label: "share" })).body.token;
  }
  sql(`update public.jobs set status = 'skipped' where table_id = '${table}' and kind = 'intro'`);
  const chat = (await rest(tokens.Maya, `chats?select=id&table_id=eq.${table}`)).body[0].id;
  const pulse = setInterval(() => { for (const d of Object.values(device)) anon("runner_hello", { token: d }); }, 8000);
  const take = async (name, lane) => { for (let i = 0; i < 40; i++) { const j = (await anon("runner_claim", { token: device[name], lane })).body; if (j) return j; await sleep(500); } return null; };
  const fin = (name, job, answer, info) => anon("runner_finish", { token: device[name], job: job.job_id, answer, info });

  // Her commands, by name.
  const told = await anon("runner_commands", { token: device.Maya, list: [{ name: "ship-it", about: "Ship with the key sk-ant-REDACTME1234567890abcdef", kind: "command" }, { name: "bad name!", about: "x" }, { name: "plan", about: "Plan the work", kind: "skill" }] });
  const hers = (await rpc(tokens.Maya, "my_commands", { t: table })).body ?? [];
  check("a connection's commands are kept by name, bad names dropped", told.body === 2 && hers.length === 2 && hers.some((c) => c.name === "ship-it") && hers.some((c) => c.kind === "skill"), hers);
  check("nothing shaped like a key is kept in what a command is for", !JSON.stringify(hers).includes("REDACTME"), hers);

  // Maya asks for work, pointing at a file on her own computer: hers to open, and it goes to nobody else.
  await rpc(tokens.Maya, "ask_table", { c: chat, body: 'Build the importer from the spec at "C:\\Users\\maya\\specs\\importer.md"' });
  const work = await take("Maya", "heavy");
  check("the asker's own AI may open what she points at", work?.own_paths === true, work && { own: work.own_paths });
  check("what is on her computer is never asked for by the table", work?.share_paths === false && work.materials.length === 0, work && { share: work.share_paths, m: work.materials });
  check("no other AI is given the request", (await anon("runner_claim", { token: device.Sam, lane: "light" })).body === null && (await anon("runner_claim", { token: device.Sam, lane: "heavy" })).body === null);
  await fin("Maya", work, "done", {});

  // With opening off nothing is hers to open.
  const conn = sql(`select id from public.connections where token_hash is not null and member_id = (select id from public.members where table_id = '${table}' and role = 'owner') and revoked_at is null`);
  check("someone else cannot flip her switches", (await rpc(tokens.Sam, "set_connection_options", { conn, open: false, share: false })).status >= 400);
  await rpc(tokens.Maya, "set_connection_options", { conn, open: false, share: null });
  await rpc(tokens.Maya, "ask_table", { c: chat, body: 'And the exporter, from "C:\\Users\\maya\\specs\\exporter.md"' });
  const work2 = await take("Maya", "heavy");
  check("with opening off nothing on her computer is hers to open from the table", work2?.own_paths === false, work2 && { own: work2.own_paths });
  clearInterval(pulse);
} catch (e) {
  check("the run did not crash", false, e.stack || String(e));
} finally {
  await browser.close();
}
console.log(JSON.stringify(results, null, 2));
process.exit(Object.values(results).some((v) => v !== "pass") ? 1 : 0);
