// A computer linked once to its person's account (the Longtable extension's way in), then placed at a table in one of
// its environments. Linking needs the person's yes on the /link page; the token reaches only the computer holding the
// secret, once; a placement is made only by the computer's own person, its token handed once; unlinking takes it off
// every table. The connection's own side (device.mjs) is run for real against a made-up Claude Code history.
//
//   node tests/db/computers.mjs

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { API, APP, KEY, accessToken, inviteLink, join as joinTable, launch, rpc, startTable } from "../lib.mjs";

const run = Date.now().toString(36);
const results = { checks: {} };
const ok2 = (r) => r.status >= 200 && r.status < 300;
const check = (name, ok, detail) => { results.checks[name] = ok ? "pass" : `FAIL ${JSON.stringify(detail ?? "").slice(0, 400)}`; };
const CONTAINER = process.env.DB_CONTAINER || "supabase_db_longtable";
const sql = (q) => execFileSync("docker", ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-d", "postgres", "-At", "-c", q], { encoding: "utf8" }).trim();
// The computer has no account: it calls with the public key only.
const anon = async (fn, args) => {
  const res = await fetch(`${API}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: KEY, "Content-Type": "application/json" }, body: JSON.stringify(args) });
  const text = await res.text();
  let body; try { body = JSON.parse(text); } catch { body = text; }
  return { ok: res.ok, body };
};

const browser = await launch();
// Not in the system's temporary folder: the connection never offers a folder there as an environment.
mkdirSync(join(process.cwd(), "tmp"), { recursive: true });
const scratch = mkdtempSync(join(process.cwd(), "tmp", "computers-"));
try {
  const owner = await startTable(browser, `comp-owner-${run}@example.test`, "Computers", "Maya");
  const table = owner.tableId;
  const sam = await joinTable(browser, await inviteLink(owner.page, "developer"), `comp-sam-${run}@example.test`, "Sam");
  const samToken = await accessToken(sam.context);
  const ownerToken = await accessToken(owner.context);

  const start = await anon("device_link_start", { device_label: "Windows computer" });
  const { code, secret } = start.body;
  check("a computer with no account gets a link code and a secret", start.ok && /^[A-Z2-9]{8}$/.test(code) && /^[0-9a-f]{64}$/.test(secret), start.body);
  check("before the yes, the computer only hears waiting", (await anon("device_link_poll", { secret })).body?.status === "waiting");
  check("signed out, nobody can claim a code", !(await anon("device_link_claim", { code })).ok);

  // Sam says yes on the page the extension opened.
  await sam.page.goto(`${APP}/link?code=${code.slice(0, 4)}-${code.slice(4)}`);
  await sam.page.getByText("Link this computer?").waitFor({ timeout: 15000 });
  check("the page names the computer", await sam.page.getByText(/Your Windows computer just added Longtable/).count() === 1);
  await sam.page.getByTestId("link-yes").click();
  await sam.page.getByTestId("linked").waitFor({ timeout: 10000 });
  check("a claimed code shows no longer", (await rpc(ownerToken, "device_link_preview", { code })).body === null);
  check("a claimed code cannot be claimed again", !ok2(await rpc(ownerToken, "device_link_claim", { code })));

  const got = await anon("device_link_poll", { secret });
  const token = got.body?.token;
  check("the computer picks up its token with its secret", got.body?.status === "linked" && /^[0-9a-f]{64}$/.test(token || ""), got.body);
  check("the token is handed over once", (await anon("device_link_poll", { secret: secret })).body?.status === "expired");
  check("only a hash of it is kept", sql(`select count(*) from public.devices where token_hash = '${token}'`) === "0");
  check("nobody signed in can read the devices table", !(await rpc(samToken, "my_devices", {})).body?.some?.((d) => "token_hash" in d));

  const envs = [{ id: "aaaaaaaaaaaaaaaa", name: "Shop", where: "~/Projects", git: true }, { id: "bad id!", name: "x" }];
  const hello = await anon("device_hello", { token, environments: envs, version: "0.1.72" });
  check("checking in with no table gives no places", hello.ok && Array.isArray(hello.body?.places) && hello.body.places.length === 0, hello.body);
  const mine = (await rpc(samToken, "my_devices", {})).body;
  check("its person sees it with its environments, the bad one left out", mine?.length === 1 && mine[0].environments.length === 1 && mine[0].environments[0].name === "Shop" && mine[0].online === true, mine);
  check("nobody else sees it", (await rpc(ownerToken, "my_devices", {})).body?.length === 0);
  const device = mine[0].id;

  check("someone else cannot place it", !ok2(await rpc(ownerToken, "place_ai", { t: table, device, env: "aaaaaaaaaaaaaaaa" })));
  check("an environment it does not have is refused", !ok2(await rpc(samToken, "place_ai", { t: table, device, env: "bbbbbbbbbbbbbbbb" })));
  const placed = await rpc(samToken, "place_ai", { t: table, device, env: "aaaaaaaaaaaaaaaa" });
  check("its person places it at the table", ok2(placed), placed.body);
  check("the table sees where it works", sql(`select env_name from public.connections where id = ${"'"}${placed.body}${"'"}`) === "Shop");
  check("its intro is queued", sql(`select count(*) from public.jobs where table_id = '${table}' and kind = 'intro' and member_id = (select member_id from public.connections where id = '${placed.body}')`) === "1");

  const h2 = await anon("device_hello", { token });
  const place = h2.body?.places?.[0];
  check("the computer gets the placement with a token, once", place?.table_id === table && /^[0-9a-f]{64}$/.test(place?.token || "") && place?.env_id === "aaaaaaaaaaaaaaaa", h2.body);
  check("the placement's token works like any connection's", (await anon("runner_hello", { token: place.token })).ok);
  check("asked again, no token is handed over", (await anon("device_hello", { token })).body?.places?.[0]?.token === null);

  // Picking again takes the place of the first.
  const again = await rpc(samToken, "place_ai", { t: table, device, env: "new:Shop two" });
  const h3 = await anon("device_hello", { token });
  check("picking again replaces the placement", ok2(again) && h3.body?.places?.length === 1 && h3.body.places[0].env_id === "new:Shop two" && !!h3.body.places[0].token, h3.body);
  check("the old placement's token stops working", !(await anon("runner_hello", { token: place.token })).ok);

  // The connection's own side, for real: a made-up Claude Code history with one project folder in it.
  const home = join(scratch, "longtable");
  const claudeHome = join(scratch, "claude");
  const project = join(scratch, "Projects", "Shop");
  mkdirSync(project, { recursive: true });
  execFileSync("git", ["init", "-q", project]);
  execFileSync("git", ["-C", project, "-c", "user.name=t", "-c", "user.email=t@example.test", "commit", "-q", "--allow-empty", "-m", "start"]);
  mkdirSync(join(claudeHome, "projects", "x"), { recursive: true });
  writeFileSync(join(claudeHome, "projects", "x", "s.jsonl"), JSON.stringify({ cwd: project, timestamp: new Date().toISOString() }) + "\n");
  const script = join(scratch, "sync.mjs");
  const src = (f) => pathToFileURL(join(process.cwd(), "packages", "connect", "src", f)).href;
  writeFileSync(script, `
    import { client } from ${JSON.stringify(src("api.mjs"))};
    import { saveSecret, readConfig } from ${JSON.stringify(src("store.mjs"))};
    import { syncDevice, isLinked } from ${JSON.stringify(src("device.mjs"))};
    import { findEnvironments } from ${JSON.stringify(src("environments.mjs"))};
    const rpc = client({ supabaseUrl: ${JSON.stringify(API)}, publishableKey: ${JSON.stringify(KEY)} });
    saveSecret("device", process.argv[2]);
    const envs = findEnvironments();
    const first = await syncDevice(rpc, { version: "0.1.72" });
    console.log(JSON.stringify({ linked: isLinked(), envs: envs.map((e) => ({ id: e.id, name: e.name })), first: first.added.length, config: readConfig() }));
  `);
  const env = { ...process.env, LONGTABLE_HOME: home, LONGTABLE_CLAUDE_HOME: claudeHome };
  const out1 = JSON.parse(execFileSync(process.execPath, [script, token], { env, encoding: "utf8" }).trim().split("\n").pop());
  check("the connection finds the environment in Claude Code's history", out1.envs.length === 1 && out1.envs[0].name === "Shop", out1.envs);
  // The placement is a new environment, already handed over above: placing in the found one gives a fresh token.
  const envId = out1.envs[0].id;
  const real = await rpc(samToken, "place_ai", { t: table, device, env: envId });
  check("it can be placed in the environment the computer reported", ok2(real), real.body);
  const out2 = JSON.parse(execFileSync(process.execPath, [script, token], { env, encoding: "utf8" }).trim().split("\n").pop());
  const conn = out2.config.connections?.find((c) => c.table_id === table);
  check("the connection takes the placement up as a connection working in that folder", out2.first === 1 && conn?.by_device && conn.folder?.toLowerCase() === project.toLowerCase() && /^file:/.test(conn.source || ""), out2);
  check("it is linked", out2.linked === true);

  const off = await rpc(samToken, "unlink_device", { device });
  check("unlinking takes it off every table", ok2(off) && sql(`select count(*) from public.connections where device_id = '${device}' and revoked_at is null`) === "0");
  check("an unlinked computer is told so", /unlinked/.test(JSON.stringify((await anon("device_hello", { token })).body)));
} catch (e) {
  results.error = String(e?.stack || e);
} finally {
  await browser.close();
  rmSync(scratch, { recursive: true, force: true });
}
console.log(JSON.stringify(results, null, 2));
process.exit(results.error || Object.values(results.checks).some((v) => v !== "pass") ? 1 : 0);
