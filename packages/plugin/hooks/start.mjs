// Runs when Claude Code starts a session. It starts Longtable's setup (connect/bin/longtable.mjs setup --plugin) in the
// background and returns at once, printing nothing, so the session starts as fast as without it and nothing is added
// to the conversation. Setup does nothing when everything is already in place; otherwise it opens a page in the
// browser to link this computer, or to give the background AI its own Claude sign-in. It never reads the session.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

// A Claude Code run that Longtable's own background connection started: setup is already done.
if (process.env.LONGTABLE_RUN) process.exit(0);
const setup = fileURLToPath(new URL("../connect/bin/longtable.mjs", import.meta.url));
try {
  spawn(process.execPath, [setup, "setup", "--plugin"], { detached: true, stdio: "ignore", windowsHide: true }).unref();
} catch {
  // Never stops Claude Code from starting: setup is tried again at the next session.
}
process.exit(0);
