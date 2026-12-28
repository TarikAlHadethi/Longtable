// Signing Claude Code in, when it is signed out on this computer.
//
// This is Claude Code's own sign-in (`claude auth login`), start to finish: it opens Anthropic's page in the browser, the
// person approves there, and Claude Code keeps what it gets for itself. Longtable only starts it and asks afterwards
// whether Claude Code is signed in. It never reads, keeps or logs a sign-in, a code or what the sign-in prints.

import { spawn } from "node:child_process";
import { childEnv, signedIn } from "./claude.mjs";

export function openInBrowser(url) {
  // Tests drive the page themselves and never open the person's own browser.
  if (process.env.LONGTABLE_NO_BROWSER) { console.log(`open ${url}`); return; }
  if (process.platform === "win32") {
    spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "Start-Process $env:LT_URL"], {
      env: { ...process.env, LT_URL: url }, windowsHide: true, stdio: "ignore",
    });
  } else {
    spawn(process.platform === "darwin" ? "open" : "xdg-open", [url], { stdio: "ignore", detached: true }).unref();
  }
}

// Resolves true once Claude Code says it is signed in, false when the person did not finish within the time.
export function signIn(claude, { timeoutMs = 10 * 60 * 1000 } = {}) {
  return new Promise((resolve) => {
    // In a terminal the person sees Claude Code's own words and can paste a code if it asks for one; in the background
    // there is only its page in the browser.
    const child = spawn(claude, ["auth", "login"], { env: childEnv(), windowsHide: true, stdio: process.stdin.isTTY ? "inherit" : ["pipe", "ignore", "ignore"] });
    child.stdin?.on("error", () => {});
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.on("error", () => { clearTimeout(timer); resolve(false); });
    child.on("exit", () => { clearTimeout(timer); resolve(signedIn(claude)); });
  });
}
