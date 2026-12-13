// A call the database cancels for time (code 57014) is rolled back whole, so the connection sends it again; any other
// refusal is never sent twice.
import { createServer } from "node:http";

process.env.LONGTABLE_RETRY_MS = "10,10,10";
const { client } = await import("../../packages/connect/src/api.mjs");

let failed = 0;
const check = (name, ok, extra = "") => { console.log(`${ok ? "pass" : "FAIL"} ${name}${ok ? "" : ` ${extra}`}`); if (!ok) failed++; };

const seen = {};
let plan = {};
const server = createServer((req, res) => {
  const fn = req.url.split("/").pop();
  seen[fn] = (seen[fn] || 0) + 1;
  const left = plan[fn] ?? 0;
  if (left === "no") { res.writeHead(400, { "content-type": "application/json" }); return res.end(JSON.stringify({ code: "P0001", message: "not yours" })); }
  if (left > 0) { plan[fn] = left - 1; res.writeHead(500, { "content-type": "application/json" }); return res.end(JSON.stringify({ code: "57014", message: "canceling statement due to statement timeout" })); }
  res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ ok: fn }));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const rpc = client({ supabaseUrl: `http://127.0.0.1:${server.address().port}`, publishableKey: "k" });

plan = { runner_finish: 2 };
const r = await rpc("runner_finish", {});
check("a call cancelled for time twice goes through on the third try", r?.ok === "runner_finish" && seen.runner_finish === 3, JSON.stringify(seen));

plan = { runner_claim: 9 };
let err = "";
try { await rpc("runner_claim", {}); } catch (e) { err = e.message; }
check("it gives up after three more tries, with the database's reason", /statement timeout/.test(err) && seen.runner_claim === 4, `${err} ${seen.runner_claim}`);

plan = { runner_fail: "no" };
err = "";
try { await rpc("runner_fail", {}); } catch (e) { err = e.message; }
check("any other refusal is never sent again", err === "not yours" && seen.runner_fail === 1, `${err} ${seen.runner_fail}`);

server.close();
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
