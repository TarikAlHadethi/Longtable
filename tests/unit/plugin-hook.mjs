// The plugin's start-up hook (plugin/hooks/hooks.json), in the one form Anthropic's directory accepts: node as the
// program and a file of the plugin as its argument, with no shell text. Run as Claude Code runs it, it succeeds quickly,
// prints nothing (nothing is added to the person's conversation) and leaves nothing running.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const plugin = join(root, "plugin");
const hooks = JSON.parse(readFileSync(join(plugin, "hooks", "hooks.json"), "utf8")).hooks.SessionStart;

let failed = 0;
const check = (name, ok, extra = "") => { console.log(`${ok ? "pass" : "FAIL"} ${name}${ok ? "" : ` ${extra}`}`); if (!ok) failed++; };

const all = hooks.flatMap((h) => h.hooks);
check("one start-up hook", all.length === 1, JSON.stringify(all));
const hook = all[0];
check("it is node with a file of the plugin, no shell text", hook.type === "command" && hook.command === "node" && Array.isArray(hook.args) && hook.args.length === 1 && /^\$\{CLAUDE_PLUGIN_ROOT\}\/[\w./-]+\.mjs$/.test(hook.args[0]), JSON.stringify(hook));

const home = mkdtempSync(join(tmpdir(), "lt-hook-"));
const file = hook.args[0].replace("${CLAUDE_PLUGIN_ROOT}", plugin);
const t = Date.now();
const r = spawnSync(process.execPath, [file], { env: { ...process.env, HOME: home, USERPROFILE: home, LONGTABLE_RUN: "1", CLAUDE_PLUGIN_ROOT: plugin }, encoding: "utf8" });
const ms = Date.now() - t;
check(`it succeeds and prints nothing (${ms} ms)`, r.status === 0 && r.stdout === "", JSON.stringify(r.stdout + r.stderr).slice(0, 300));
check("it takes under a second", ms < 1000, String(ms));
rmSync(home, { recursive: true, force: true });

console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
