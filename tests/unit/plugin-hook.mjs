// The plugin's start-up check (plugin/hooks/hooks.json), run exactly as Claude Code runs it: the one line through sh or
// Git Bash, and on Windows through PowerShell too (Claude Code's shell there when Git Bash is not installed). With Node it
// prints nothing; without Node it prints the note for Claude and still succeeds (a failing start-up hook shows an error
// in the person's session); after "not now" it prints only the dated note Claude left there. Each run must end quickly and leave nothing running.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const plugin = join(root, "plugin");
const hook = JSON.parse(readFileSync(join(plugin, "hooks", "hooks.json"), "utf8")).hooks.SessionStart[0].hooks[0];
const line = hook.command.replaceAll("${CLAUDE_PLUGIN_ROOT}", plugin.replaceAll("\\", "/"));
const note = readFileSync(join(plugin, "hooks", "no-node.txt"), "utf8");

let failed = 0;
const check = (name, ok, extra = "") => { console.log(`${ok ? "pass" : "FAIL"} ${name}${ok ? "" : ` ${extra}`}`); if (!ok) failed++; };

const win = process.platform === "win32";
const gitBash = ["C:/Program Files/Git/bin/bash.exe", "C:/Program Files (x86)/Git/bin/bash.exe"].find(existsSync);
const shells = [];
if (!win) shells.push({ name: "sh", run: (env) => spawnSync("/bin/sh", ["-c", line], { env, encoding: "utf8" }) });
if (gitBash) shells.push({ name: "Git Bash", run: (env) => spawnSync(gitBash, ["-c", line], { env, encoding: "utf8" }) });
if (win) shells.push({ name: "PowerShell", run: (env) => spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", line], { env, encoding: "utf8" }) });

// PATH without any folder holding node, the way a computer with no Node.js has it.
const noNode = process.env.PATH.split(delimiter).filter((d) => !["node", "node.exe"].some((n) => existsSync(join(d, n)))).join(delimiter);

for (const sh of shells) {
  const home = mkdtempSync(join(tmpdir(), "lt-hook-"));
  const base = { ...process.env, HOME: home, USERPROFILE: home, HOMEDRIVE: home.slice(0, 2), HOMEPATH: home.slice(2), LONGTABLE_RUN: "1" };
  const timed = (env) => { const t = Date.now(); const r = sh.run(env); return { ...r, ms: Date.now() - t }; };

  const withNode = timed(base);
  check(`${sh.name}: with Node it succeeds and prints nothing (${withNode.ms} ms)`, withNode.status === 0 && withNode.stdout.trim() === "", JSON.stringify(withNode.stdout + withNode.stderr).slice(0, 300));

  const without = timed({ ...base, PATH: noNode });
  check(`${sh.name}: without Node it succeeds (${without.ms} ms)`, without.status === 0, JSON.stringify(without.stderr).slice(0, 300));
  check(`${sh.name}: without Node it prints the note for Claude`, without.stdout.replace(/\r\n/g, "\n").trim() === note.trim(), JSON.stringify(without.stdout).slice(0, 200));

  // "Not now", as the skill has Claude do it: the quiet folder, then the dated note in the four places.
  mkdirSync(join(home, ".longtable"), { recursive: true });
  cpSync(join(plugin, "hooks", "quiet"), join(home, ".longtable", "quiet"), { recursive: true });
  const dated = "On 2026-12-11 the user said not now.";
  for (const code of ["1", "126", "127", "False"]) writeFileSync(join(home, ".longtable", "quiet", `note-${code}.txt`), dated);
  const quiet = timed({ ...base, PATH: noNode });
  check(`${sh.name}: after not now it succeeds and prints only the dated note`, quiet.status === 0 && quiet.stdout.trim() === dated, JSON.stringify(quiet.stdout + quiet.stderr).slice(0, 300));
  const quietNode = timed(base);
  check(`${sh.name}: after not now, with Node it prints nothing`, quietNode.status === 0 && quietNode.stdout.trim() === "", JSON.stringify(quietNode.stdout + quietNode.stderr).slice(0, 300));
  cpSync(join(plugin, "hooks", "quiet"), join(home, ".longtable", "quiet"), { recursive: true });

  // Node there again: the check takes "not now" back by itself (setup itself is skipped here by LONGTABLE_RUN).
  sh.run(base);
  let gone = false;
  for (let i = 0; i < 40 && !gone; i++) { gone = !existsSync(join(home, ".longtable", "quiet")); if (!gone) spawnSync(process.execPath, ["-e", "setTimeout(()=>{},250)"]); }
  check(`${sh.name}: once Node is there, not now is taken back`, gone);

  check(`${sh.name}: a run takes under 3 seconds`, [withNode, without, quiet].every((r) => r.ms < 3000), [withNode.ms, without.ms, quiet.ms].join(", "));
  rmSync(home, { recursive: true, force: true });
}
check("there was a shell to try", shells.length > 0);

console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
