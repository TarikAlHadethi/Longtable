// Runs when Claude Code starts a session, through the one-line check in hooks.json. That line works the same in sh,
// Git Bash and PowerShell: it runs this file with Node, then prints the note named after how Node exited (notes/note-0
// and note-True are empty; the others tell Claude that Node is missing and to offer, once, to install it). When the
// person said not now, it reads the notes from ~/.longtable/quiet instead, which are all empty.
//
// This file starts Longtable's setup (connect/bin/longtable.mjs setup --plugin) in the background and returns at once,
// printing nothing, so the session starts as fast as without it and nothing is added to the conversation. Setup does
// nothing when everything is already in place (one runs at a time, so many sessions at once still start one); otherwise
// it opens a page in the browser to link this computer, or to give the background AI its own Claude sign-in. It never
// reads the session. Nothing keeps running here: this process ends as soon as setup has been started.
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Too old to run Longtable: the same note as no Node at all, for Claude to offer the current one.
if (Number(process.versions.node.split(".")[0]) < 20) {
  try { process.stdout.write(readFileSync(fileURLToPath(new URL("./no-node.txt", import.meta.url)), "utf8")); } catch { /* left out */ }
  process.exit(0);
}

// A Node that can run it is here, so "not now" no longer applies. The check is still standing in that folder (Windows
// will not remove it until the check ends), so a small process of its own removes it a moment later, then ends.
const quiet = join(homedir(), ".longtable", "quiet");
if (existsSync(quiet)) {
  const later = `const f=require("fs");let n=0;const go=()=>{try{f.rmSync(${JSON.stringify(quiet)},{recursive:true,force:true})}catch{if(++n<20)setTimeout(go,500)}};setTimeout(go,500);`;
  try { spawn(process.execPath, ["-e", later], { detached: true, stdio: "ignore", windowsHide: true, cwd: homedir() }).unref(); } catch { /* next session */ }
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
