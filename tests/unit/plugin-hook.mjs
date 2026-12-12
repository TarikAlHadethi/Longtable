// The plugin's start-up check (plugin/hooks/hooks.json), run exactly as Claude Code runs it: the one line through sh or
// Git Bash, and on Windows through PowerShell too (Claude Code's shell there when Git Bash is not installed). With Node it
// prints nothing; without Node it prints the note for Claude and still succeeds (a failing start-up hook shows an error
// in the person's session); for a week after "not now" it prints nothing, then the note again. Each run ends quickly.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const plugin = join(root, "plugin");
const hook = JSON.parse(readFileSync(join(plugin, "hooks", "hooks.json"), "utf8")).hooks.SessionStart[0].hooks[0];
const pluginRoot = plugin.replaceAll("\\", "/");
const line = hook.command.replaceAll("${CLAUDE_PLUGIN_ROOT}", pluginRoot);
const note = readFileSync(join(plugin, "hooks", "no-node.txt"), "utf8");

let failed = 0;
const check = (name, ok, extra = "") => { console.log(`${ok ? "pass" : "FAIL"} ${name}${ok ? "" : ` ${extra}`}`); if (!ok) failed++; };

// Every path the line runs is spelled from the plugin's own folder, as the directory's validator requires.
check("the hook names its files only by ${CLAUDE_PLUGIN_ROOT}", !/~|\$\?|\$\(|`|\*/.test(hook.command) && !/\$(?!\{CLAUDE_PLUGIN_ROOT\})/.test(hook.command), hook.command);

const win = process.platform === "win32";
const gitBash = ["C:/Program Files/Git/bin/bash.exe", "C:/Program Files (x86)/Git/bin/bash.exe"].find(existsSync);
const shells = [];
// Claude Code runs the line with CLAUDE_PLUGIN_ROOT in the environment too.
if (!win) shells.push({ name: "sh", run: (env) => spawnSync("/bin/sh", ["-c", line], { env, encoding: "utf8" }) });
if (gitBash) shells.push({ name: "Git Bash", run: (env) => spawnSync(gitBash, ["-c", line], { env: { ...env, MSYSTEM: "MINGW64" }, encoding: "utf8" }) });
// A Windows computer with no Git Bash has no sh either.
const noSh = (path) => path.split(delimiter).filter((d) => !["sh", "sh.exe"].some((n) => existsSync(join(d, n)))).join(delimiter);
if (win) shells.push({ name: "PowerShell", run: (env) => spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", line], { env: { ...env, [pathKey]: noSh(env[pathKey]) }, encoding: "utf8" }) });

// PATH without any folder holding node, the way a computer with no Node.js has it.
const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === "PATH");
const noNode = process.env[pathKey].split(delimiter).filter((d) => !["node", "node.exe"].some((n) => existsSync(join(d, n)))).join(delimiter);
const clean = (s) => s.replace(/\r\n/g, "\n").trim();

for (const sh of shells) {
  const home = mkdtempSync(join(tmpdir(), "lt-hook-"));
  const base = { ...process.env, HOME: home, USERPROFILE: home, HOMEDRIVE: home.slice(0, 2), HOMEPATH: home.slice(2), LONGTABLE_RUN: "1", CLAUDE_PLUGIN_ROOT: pluginRoot };
  delete base.MSYSTEM;
  const timed = (env) => { const t = Date.now(); const r = sh.run(env); return { ...r, ms: Date.now() - t }; };
  const show = (r) => JSON.stringify(r.stdout + r.stderr).slice(0, 300);

  const withNode = timed(base);
  check(`${sh.name}: with Node it succeeds and prints nothing (${withNode.ms} ms)`, withNode.status === 0 && clean(withNode.stdout) === "", show(withNode));
  const without = timed({ ...base, [pathKey]: noNode });
  check(`${sh.name}: without Node it succeeds and prints the note for Claude (${without.ms} ms)`, without.status === 0 && clean(without.stdout) === clean(note), show(without));

  // "Not now", as the skill has Claude do it.
  mkdirSync(join(home, ".longtable"), { recursive: true });
  const mark = join(home, ".longtable", "node-not-now");
  writeFileSync(mark, "");
  const quiet = timed({ ...base, [pathKey]: noNode });
  check(`${sh.name}: in the week after not now it prints nothing`, quiet.status === 0 && clean(quiet.stdout) === "", show(quiet));
  const old = (Date.now() - 8 * 24 * 3600 * 1000) / 1000;
  utimesSync(mark, old, old);
  const again = timed({ ...base, [pathKey]: noNode });
  check(`${sh.name}: a week after not now it offers again`, again.status === 0 && clean(again.stdout) === clean(note), show(again));

  // PowerShell given a brand-new home folder (as here) rebuilds its module cache at each start, about 2 s more than on a
  // person's own computer, where the whole line takes about half a second.
  const limit = sh.name === "PowerShell" ? 6000 : 3000;
  check(`${sh.name}: a run takes under ${limit / 1000} seconds`, [withNode, without, quiet, again].every((r) => r.ms < limit), [withNode.ms, without.ms, quiet.ms, again.ms].join(", "));
  rmSync(home, { recursive: true, force: true });
}
check("there was a shell to try", shells.length > 0);

console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
