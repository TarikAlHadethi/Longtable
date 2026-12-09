// The whole way in through the Longtable extension, on this computer (9 Dec 2026): `setup` (what the extension runs)
// links the computer once through the /link page, then the background connection waits at no table; opening a
// table, "Where should it work?" opens by itself, lists the environments found in a made-up Claude Code history,
// and picking one brings the AI to the table within seconds, with no reconnecting. Unlinking lets it go.
// Uses the saved Claude sign-in; asks the model nothing but the sign-in check and the AI's one introduction.
//
//   node --experimental-websocket tests/local/computer.mjs

import { execFileSync, spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { APP, accessToken, launch, rpc, sleep, startTable } from "../lib.mjs";

const repoRoot = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const bin = join(repoRoot, "packages", "connect", "bin", "longtable.mjs");
const run = Date.now().toString(36);
const results = {};
const check = (name, ok, detail) => { results[name] = ok ? "pass" : `FAIL ${JSON.stringify(detail ?? "").slice(0, 500)}`; };
const sql = (q) => execFileSync("docker", ["exec", "-i", process.env.DB_CONTAINER || "supabase_db_longtable", "psql", "-U", "postgres", "-d", "postgres", "-At", "-c", q], { encoding: "utf8" }).trim();
const stop = (pid) => { if (!pid) return; if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" }); else try { process.kill(pid); } catch {} };

// Never in the system's temporary folder: the connection does not offer folders there.
mkdirSync(join(repoRoot, "tmp"), { recursive: true });
const scratch = mkdtempSync(join(repoRoot, "tmp", "computer-"));
const home = join(scratch, "longtable");
const claudeHome = join(scratch, "claude");
const project = join(scratch, "Projects", "Bakery");
mkdirSync(join(home, "secrets"), { recursive: true });
const savedSignIn = join(homedir(), ".longtable", "secrets", process.platform === "win32" ? "claude-token.bin" : "claude-token");
if (!existsSync(savedSignIn)) { console.log("needs the saved Claude sign-in"); process.exit(1); }
copyFileSync(savedSignIn, join(home, "secrets", process.platform === "win32" ? "claude-token.bin" : "claude-token"));
mkdirSync(project, { recursive: true });
execFileSync("git", ["init", "-q", project]);
writeFileSync(join(project, "README.md"), "# Bakery\nA made-up shop.\n");
execFileSync("git", ["-C", project, "add", "."]);
execFileSync("git", ["-C", project, "-c", "user.name=t", "-c", "user.email=t@example.test", "commit", "-q", "-m", "start"]);
mkdirSync(join(claudeHome, "projects", "bakery"), { recursive: true });
writeFileSync(join(claudeHome, "projects", "bakery", "s.jsonl"), JSON.stringify({ cwd: project, timestamp: new Date().toISOString() }) + "\n");

const env = { ...process.env, LONGTABLE_HOME: home, LONGTABLE_CLAUDE_HOME: claudeHome, LONGTABLE_NO_BROWSER: "1", LONGTABLE_NO_UPDATE: "1" };
const browser = await launch();
let setup = null;
let runPid = null;
try {
  const owner = await startTable(browser, `computer-${run}@example.test`, "Bakery", "Rosa");
  const token = await accessToken(owner.context);

  // What the extension runs. It prints the page to open instead of opening a browser.
  let said = "";
  setup = spawn(process.execPath, [bin, "setup", "--app", APP, "--now"], { env, stdio: ["ignore", "pipe", "pipe"] });
  setup.stdout.on("data", (d) => { said += d; });
  setup.stderr.on("data", (d) => { said += d; });
  const ended = new Promise((r) => setup.on("exit", r));
  let link = null;
  for (let i = 0; i < 60 && !link; i++) { await sleep(500); link = /open (http\S+\/link\?code=\S+)/.exec(said)?.[1]; }
  check("setup asks for the link page", !!link, said);
  await owner.page.goto(link);
  await owner.page.getByTestId("link-yes").click();
  await owner.page.getByTestId("linked").waitFor({ timeout: 10000 });
  const code = await Promise.race([ended, sleep(120000).then(() => "timeout")]);
  check("setup links the computer and finishes", code === 0 && /Linked/.test(said) && /Ready/.test(said), { code, said });
  const pidLine = () => { try { return Number(readFileSync(join(home, "runner.pid"), "utf8").split(" ")[0]); } catch { return null; } };
  for (let i = 0; i < 40 && !runPid; i++) { await sleep(500); runPid = pidLine(); }
  check("the background connection runs at no table yet", !!runPid);

  const devices = (await rpc(token, "my_devices", {})).body;
  check("the computer shows as the person's, with the environment it found", devices?.length === 1 && devices[0].environments.some((e) => e.name === "Bakery"), devices);

  // Opening the table: the window comes by itself and lists the environment.
  await owner.page.goto(`${APP}/t/${owner.tableId}`);
  await owner.page.getByTestId("where-window").waitFor({ timeout: 15000 });
  check("'Where should it work?' opens by itself on the table", true);
  const env1 = owner.page.getByTestId("where-env").filter({ hasText: "Bakery" });
  await env1.first().waitFor({ timeout: 10000 });
  check("it lists the environment by name", await env1.count() === 1);
  const picked = Date.now();
  await env1.click();
  await owner.page.getByTestId("where-ready").waitFor({ timeout: 30000 });
  const took = Date.now() - picked;
  results.secondsToReady = (took / 1000).toFixed(1);
  check("the AI is at the table within seconds of the pick", took < 30000, took);
  const conn = sql(`select env_name || '|' || (last_seen is not null) from public.connections where table_id = '${owner.tableId}' and revoked_at is null`);
  check("its connection works in the picked environment", conn === "Bakery|true", conn);
  const cfg = JSON.parse(readFileSync(join(home, "config.json"), "utf8"));
  const seat = cfg.connections.find((c) => c.table_id === owner.tableId);
  check("the computer keeps it as a connection in that folder", seat?.by_device && resolve(seat.folder).toLowerCase() === resolve(project).toLowerCase(), seat);
  await owner.page.getByRole("button", { name: "Done" }).click();
  // Its introduction: the real AI read the folder it was placed in.
  let intro = "";
  for (let i = 0; i < 90 && !intro; i++) { await sleep(2000); intro = sql(`select body from public.messages where table_id = '${owner.tableId}' and kind = 'intro' limit 1`); }
  check("it introduces itself at the table", intro.length > 0, intro);

  // Unlinked from the account: the running connection lets the table go by itself.
  const device = devices[0].id;
  await rpc(token, "unlink_device", { device });
  let gone = false;
  for (let i = 0; i < 20 && !gone; i++) { await sleep(1000); gone = !existsSync(join(home, "secrets", process.platform === "win32" ? "device.bin" : "device")); }
  check("an unlinked computer forgets the link by itself", gone);
} catch (e) {
  results.error = String(e?.stack || e);
} finally {
  try { setup?.kill(); } catch {}
  stop(runPid);
  await browser.close();
  await sleep(500);
  rmSync(scratch, { recursive: true, force: true });
}
console.log(JSON.stringify(results, null, 2));
process.exit(results.error || Object.values(results).some((v) => String(v).startsWith("FAIL")) ? 1 : 0);
