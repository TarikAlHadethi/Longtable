// Run by Claude Code at the start of every session (hooks.json: node with this file, the form Anthropic's directory
// accepts). Without Node.js at all, Claude Code shows its own "Executable not found" line instead; the skill tells Claude
// to offer to install Node.js when someone mentions it.
//
// This file starts Longtable's setup (connect/bin/longtable.mjs setup --plugin) in the background and returns at once,
// printing nothing, so the session starts as fast as without it and nothing is added to the conversation. Setup does
// nothing when everything is already in place (one runs at a time, so many sessions at once still start one); otherwise
// it opens a page in the browser to link this computer, or to give the background AI its own Claude sign-in. It never
// reads the session. Nothing keeps running here: this process ends as soon as setup has been started.
import { spawn } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Too old to run Longtable: a note for Claude to offer the current one, except for a week after the person said not now.
if (Number(process.versions.node.split(".")[0]) < 20) {
  try {
    const mark = join(homedir(), ".longtable", "node-not-now");
    if (!(existsSync(mark) && Date.now() - statSync(mark).mtimeMs < 7 * 24 * 3600 * 1000)) process.stdout.write(readFileSync(fileURLToPath(new URL("./no-node.txt", import.meta.url)), "utf8"));
  } catch { /* left out */ }
  process.exit(0);
}

// A Claude Code run that Longtable's own background connection started: setup is already done.
if (process.env.LONGTABLE_RUN) process.exit(0);

const setup = fileURLToPath(new URL("../connect/bin/longtable.mjs", import.meta.url));
try {
  spawn(process.execPath, [setup, "setup", "--plugin"], { detached: true, stdio: "ignore", windowsHide: true }).unref();
} catch {
  // Never stops Claude Code from starting: setup is tried again at the next session.
}
process.exit(0);
