// A connect code used at the very moment its person is taken off the table: one waits for the other, never a
// deadlock, and the person never ends up taken off with a live connection. The weekly chaos run found the deadlock
// (pair_connection locked the code, then the connections; remove_member the connections, then the code). To make the
// unlucky moment happen every time, a pause is put inside pair_connection, after it holds the code, through a trigger
// on pairings that only fires in the pairing's own session; the removal is sent meanwhile.
//
//   node tests/db/pair-while-removed.mjs

import { execFileSync, spawn } from "node:child_process";
import { accessToken, inviteLink, join as joinTable, launch, rpc, sleep, startTable } from "../lib.mjs";

const run = Date.now().toString(36);
const results = { checks: {} };
const check = (name, ok, detail) => { results.checks[name] = ok ? "pass" : `FAIL ${JSON.stringify(detail ?? "").slice(0, 400)}`; };
const CONTAINER = process.env.DB_CONTAINER || "supabase_db_longtable";
const sql = (q) => execFileSync("docker", ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-d", "postgres", "-At", "-c", q], { encoding: "utf8" }).trim();
// A session of its own, so two can run at the same moment. Resolves with what psql said and whether it failed.
const session = (q) => new Promise((resolve) => {
  const p = spawn("docker", ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-d", "postgres", "-At", "-v", "ON_ERROR_STOP=1"], { stdio: ["pipe", "pipe", "pipe"] });
  let out = "";
  p.stdout.on("data", (d) => { out += d; });
  p.stderr.on("data", (d) => { out += d; });
  p.on("close", (code) => resolve({ ok: code === 0, out: out.trim() }));
  p.stdin.end(q);
});

const PAUSE = `
create or replace function public.test_pause_pairing() returns trigger language plpgsql as $$
begin
  if current_setting('longtable.test_pause', true) = 'on' then perform pg_sleep(1.5); end if;
  return new;
end $$;
drop trigger if exists test_pause_pairing on public.pairings;
create trigger test_pause_pairing before update on public.pairings for each row execute function public.test_pause_pairing();`;
const UNPAUSE = "drop trigger if exists test_pause_pairing on public.pairings; drop function if exists public.test_pause_pairing();";

const browser = await launch();
try {
  const owner = await startTable(browser, `pair-owner-${run}@example.test`, "Pair race", "Maya");
  const table = owner.tableId;
  const sam = await joinTable(browser, await inviteLink(owner.page, "developer"), `pair-sam-${run}@example.test`, "Sam");
  const samToken = await accessToken(sam.context);
  const samId = sql(`select id from public.members where table_id = '${table}' and display_name = 'Sam'`);
  const ownerUser = sql(`select user_id from public.members where table_id = '${table}' and role = 'owner'`);
  sql(PAUSE);

  const outcomes = [];
  for (let i = 0; i < 3; i++) {
    sql(`update public.members set removed_at = null where id = '${samId}'`);
    const code = (await rpc(samToken, "start_pairing", { t: table, ai_kind: "claude" })).body;
    const pairing = session(`begin; set local longtable.test_pause = 'on'; select public.pair_connection('${code}', 'race'); commit;`);
    await sleep(400);
    const removal = session(`begin; set local role authenticated; set local request.jwt.claims = '{"sub":"${ownerUser}","role":"authenticated"}'; select public.remove_member('${samId}'::uuid); commit;`);
    const [a, b] = await Promise.all([pairing, removal]);
    const live = Number(sql(`select count(*) from public.connections where member_id = '${samId}' and revoked_at is null`));
    const removed = sql(`select removed_at is not null from public.members where id = '${samId}'`) === "t";
    outcomes.push({ pair: a, remove: b, live, removed });
  }
  const said = outcomes.map((o) => `${o.pair.out} | ${o.remove.out}`).join(" || ");
  check("a code used while its person is taken off never deadlocks", !/deadlock/i.test(said), said);
  check("the removal always goes through", outcomes.every((o) => o.remove.ok && o.removed), outcomes);
  check("someone taken off is never left with a live connection", outcomes.every((o) => o.live === 0), outcomes.map((o) => o.live));
} catch (e) {
  check("the run did not crash", false, e.stack || String(e));
} finally {
  try { sql(UNPAUSE); } catch {}
  await browser.close();
}
const failed = Object.values(results.checks).filter((v) => v !== "pass").length;
console.log(JSON.stringify(results, null, 2));
process.exit(failed ? 1 : 0);
