#!/usr/bin/env node
// longtable: brings your own Claude Code or Codex to your team's Longtable, quietly, on your own plan.
//
//   longtable connect <code> [--ai claude|codex] [--app <url>] [--repo <folder or git address>] [--model <name>]
//                     [--no-autostart] [--no-run]
//   longtable setup [--app <url>] [--now]
//   longtable run
//   longtable status
//   longtable disconnect
//
// Nobody types these. The Longtable extension in Claude runs `setup` each time Claude starts: it links this computer
// to the person's Longtable account once (their browser asks them), gives the connection its own Claude sign-in, and
// keeps it running in the background; each table then asks which environment it works in. The older way, still
// working: Longtable's Connect button hands `connect <code>` to the person's own Claude or Codex, which runs it after
// the person presses Send. A client's AI gets no copy of the code.

import { spawn } from "node:child_process";
import { rmSync } from "node:fs";
import { basename, join } from "node:path";
import { findEnvironments } from "../src/environments.mjs";
import { fileURLToPath } from "node:url";
import { client, fetchConfig } from "../src/api.mjs";
import { claudeVersion, findClaude, installClaude, tokenWorks } from "../src/claude.mjs";
import { codexSignIn, codexSignedIn, codexVersion, findCodex } from "../src/codex.mjs";
import { disableAutostart, enableAutostart } from "../src/autostart.mjs";
import { folderFor, forgetCopies, freshCopy, gitCanJoin, resolveSource } from "../src/repo.mjs";
import { forgetTableSessions } from "../src/sessions.mjs";
import { stopLeftovers } from "../src/procs.mjs";
import { endConnection, runLoop, runningConnection } from "../src/run.mjs";
import { handOffTo, newer, ownVersion } from "../src/update.mjs";
import { isLinked, linkDevice } from "../src/device.mjs";
import { budget, sizeOf } from "../src/storage.mjs";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { forgetSecret, home, loadSecret, log, readConfig, saveSecret, writeConfig } from "../src/store.mjs";

const binPath = fileURLToPath(import.meta.url);
const [command, ...args] = process.argv.slice(2);
const option = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : undefined;
};
const has = (name) => args.includes(`--${name}`);
const say = (line) => process.stdout.write(`${line}\n`);

async function connect() {
  const code = args.find((a, i) => !a.startsWith("--") && !(i > 0 && args[i - 1].startsWith("--") && ["app", "repo", "model", "ai"].includes(args[i - 1].slice(2))));
  if (!code) throw new Error("Missing the connect code. Press Connect in Longtable again.");
  const app = option("app") || "https://longtable.chat";
  const ai = option("ai") || "claude";
  if (!["claude", "codex"].includes(ai)) throw new Error("--ai is claude or codex.");
  // Check the AI is here before the one-use code is spent.
  let claude = ai === "claude" ? findClaude() : null;
  const codex = ai === "codex" ? findCodex() : null;
  // No Claude Code this connection can run: it is installed now with Anthropic's own installer, so connecting never
  // stops on a step someone skipped. --no-install leaves it to the person.
  if (ai === "claude" && !claude && !args.includes("--no-install") && await yesTo("Claude Code isn't on this computer yet, outside the Claude app. Install it with Anthropic's own installer (claude.ai/install, about 200 MB)?")) {
    say("Installing Claude Code, one moment.");
    claude = installClaude();
    if (claude) say("Claude Code is installed.");
  }
  if (ai === "claude" && !claude) throw new Error("Claude Code isn't installed on this computer. Install it from claude.com/claude-code, then press Connect again.");
  if (ai === "codex" && !codex) throw new Error("Codex's command-line tool isn't installed on this computer. Install it with npm install -g @openai/codex, then press Connect again.");

  // Find the code before the one-use code is spent: a repository this computer cannot open stops here, with
  // nothing changed at the table. (A client's AI gets no code; whether this is one is only known after pairing.)
  let source = null;
  const repo = option("repo");
  try {
    source = resolveSource(repo || process.cwd());
  } catch (e) {
    if (repo) throw e;
  }

  const cfg = await fetchConfig(app);
  const rpc = client(cfg);
  const paired = await rpc("pair_connection", { code, device_label: { win32: "Windows computer", darwin: "Mac", linux: "Linux computer" }[process.platform] || "computer" });
  // From here on, anything that goes wrong takes the connection off the table again, so the table never shows an AI
  // as connected that is not running.
  const leave = async (message) => {
    try { await rpc("runner_leave", { token: paired.token, reason: message }); } catch {}
    forgetSecret(`device-${paired.table_id}-${paired.kind}`);
    throw new Error(message);
  };
  if (paired.kind !== ai) await leave(`That connect code is for ${paired.kind === "codex" ? "Codex" : "Claude"}. Press Connect again.`);
  saveSecret(`device-${paired.table_id}-${paired.kind}`, paired.token);
  if (paired.role === "client") source = null;
  else if (!source) await leave("This folder is not the project. Open your AI in the project's own folder, then press Connect again.");

  const config = readConfig();
  config.app = app;
  config.supabaseUrl = cfg.supabaseUrl;
  config.publishableKey = cfg.publishableKey;
  // One seat per person at a table: connecting a different AI takes the place of the one that was there.
  for (const old of (config.connections || []).filter((c) => c.table_id === paired.table_id && c.kind !== paired.kind)) forgetSecret(`device-${old.table_id}-${old.kind}`);
  config.connections = (config.connections || []).filter((c) => c.table_id !== paired.table_id);
  config.connections.push({
    table_id: paired.table_id,
    kind: paired.kind,
    table_name: paired.table_name,
    member_name: paired.member_name,
    role: paired.role,
    source,
    // Connected with the table's repository from inside the project's own folder, that folder is still theirs:
    // their own requests work in it.
    folder: folderFor(repo, process.cwd()),
    model: option("model") || null,
  });
  writeConfig(config);

  if (source) {
    try {
      freshCopy(paired.table_id, source);
    } catch (e) {
      writeConfig({ ...config, connections: config.connections.filter((c) => c.table_id !== paired.table_id) });
      await leave(`The connection could not copy the project's code: ${String(e.message).split(/\r?\n/).map((l) => l.trim()).filter(Boolean).pop() || "git could not reach it"}`);
    }
  }

  if (ai === "claude") {
    const token = loadSecret("claude-token");
    if (!token || !tokenWorks(claude, token)) {
      say("A page is opening in your browser so this connection can have its own Claude sign-in. Approve it there.");
      // Loaded only here: it needs packages that the copy kept for start-up does not carry.
      const { signIn } = await import("../src/signin.mjs");
      if (!(await signIn(claude))) await leave("The Claude sign-in didn't finish. Press Connect again.");
    }
  } else if (!codexSignedIn(codex)) {
    say("A page is opening in your browser so this connection can have its own ChatGPT sign-in for Codex. Approve it there.");
    if (!(await codexSignIn(codex))) await leave("The ChatGPT sign-in didn't finish. Press Connect again.");
  }

  // A connection already running holds the old settings in memory: it is ended first, so the one the start-up task
  // starts now (which never replaces a running one) is this new one.
  try { const old = runningConnection(); if (old && old !== process.pid) endConnection(old); } catch {}
  const auto = has("no-autostart") ? { started: false } : enableAutostart(process.execPath, binPath);
  if (!has("no-run") && !auto.started) {
    // A stand-in until the start-up task runs it: it never ends a connection the task started.
    spawn(process.execPath, [binPath, "run", "--backup"], { detached: true, stdio: "ignore", windowsHide: true }).unref();
  }
  const word = ai === "codex" ? "Codex" : "Claude";
  log(`connected to "${paired.table_name}" for ${paired.member_name} (${ai === "codex" ? codexVersion(codex) : claudeVersion(claude)})`);
  say(auto.started || has("no-autostart")
    ? `Connected. ${paired.member_name}'s ${word} is now at "${paired.table_name}". It answers in the background whenever this computer is on.`
    // Said plainly when it could not be set to run by itself: today it runs from here, and from the next sign-in on
    // Windows starts it, so closing this window takes it away until then.
    : `Connected. ${paired.member_name}'s ${word} is now at "${paired.table_name}". It could not start in the background just now, so it is running from this window: leave it open for now. From the next time you sign in to this computer it starts by itself.`);
  const git = gitCanJoin();
  if (!git.ok) {
    log(`git cannot join two parts of work (${git.version})`);
    say(`One thing to know: this computer's git (${git.version}) is older than 2.38, so when two AIs work on one task, this one's part goes on a branch of its own beside the other. Updating git puts them together.`);
  }
}

// What the Longtable plugin (at every Claude Code start) and the Claude app extension run. Quick when everything is
// already in place; each missing piece asks the person in their browser, never in a terminal. `--plugin`: this copy came
// with the plugin from Anthropic's directory, so updates come only that way (a newer plugin brings a newer copy, put in
// place here), never from npm. One setup at a time: Claude Code can start several sessions at once.
async function setup() {
  const lock = join(home, "setup.lock");
  try {
    const [pid, at] = readFileSync(lock, "utf8").split(" ").map(Number);
    if (Date.now() - at < 15 * 60 * 1000 && pid !== process.pid) { try { process.kill(pid, 0); log("setup: another setup is already running"); return; } catch {} }
  } catch {}
  writeFileSync(lock, `${process.pid} ${Date.now()}`);
  try { await setupOnce(); } finally { try { rmSync(lock, { force: true }); } catch {} }
}
// Asked in the terminal when someone is there to answer, as nothing is installed without a yes. Run by their own Claude
// from the Connect message (which says it installs Claude Code when missing), there is nobody to type: their Claude
// showed them the command and they allowed it.
async function yesTo(question) {
  if (!process.stdin.isTTY) return true;
  const { createInterface } = await import("node:readline/promises");
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try { return /^\s*(y|yes)?\s*$/i.test(await rl.question(`${question} [Y/n] `)); } finally { rl.close(); }
}
async function setupOnce() {
  const app = option("app") || readConfig().app || "https://longtable.chat";
  if (has("plugin") && readConfig().updates !== "plugin") writeConfig({ ...readConfig(), updates: "plugin" });
  let claude = findClaude();
  if (!claude) {
    say("Installing Claude Code for the background (Anthropic's own installer), one moment.");
    claude = installClaude();
  }
  if (!claude) throw new Error("Claude Code couldn't be installed on this computer. Install it from claude.com/claude-code, then restart Claude.");
  // Loaded only here: it needs a package the self-updating copy does not carry.
  const { openInBrowser, signIn } = await import("../src/signin.mjs");
  let justLinked = false;
  if (!isLinked()) {
    // A browser tab opens on its own at most every six hours, so someone who closed it is not asked at every start.
    const cfg = readConfig();
    if (!has("now") && Date.now() - (cfg.linkAskedAt || 0) < 6 * 3600 * 1000) {
      say("Not linked to your Longtable account yet. Ask Claude to link Longtable, or restart Claude later.");
      return;
    }
    writeConfig({ ...cfg, linkAskedAt: Date.now() });
    say("A page is opening in your browser to link this computer to your Longtable account.");
    log("setup: asking to link this computer");
    const linked = await linkDevice({ app, open: openInBrowser, say });
    if (!linked) throw new Error("This computer wasn't linked. Ask Claude to link Longtable to try again.");
    justLinked = true;
    log("setup: this computer is linked");
    say(`Linked to ${linked.name || "your"} Longtable account.`);
  }
  // Its own Claude sign-in, checked with a one-word request at most once a day.
  const cfg = readConfig();
  const token = loadSecret("claude-token");
  if (!token || (Date.now() - (cfg.claudeCheckedAt || 0) > 24 * 3600 * 1000 && !tokenWorks(claude, token))) {
    say("A page is opening in your browser so the background AI has its own Claude sign-in. Approve it there.");
    log("setup: asking for the background AI's own Claude sign-in");
    if (!(await signIn(claude))) throw new Error("The Claude sign-in didn't finish. Ask Claude to link Longtable to try again.");
  }
  writeConfig({ ...readConfig(), claudeCheckedAt: Date.now() });
  // Running in the background, from the newest copy on this computer, kept in ~/.longtable/app. A newer copy than the
  // one there (a plugin or extension update) is put in place and the running connection starts again on it, at once:
  // it holds no job across a restart that is not taken up again.
  const appBin = join(home, "app", "bin", "longtable.mjs");
  let appVersion = null;
  try { appVersion = JSON.parse(readFileSync(join(home, "app", "package.json"), "utf8")).version; } catch {}
  const bin = existsSync(appBin) && appVersion && !newer(ownVersion(), appVersion) ? appBin : binPath;
  const upgrading = bin === binPath && !!appVersion && newer(ownVersion(), appVersion);
  const running = runningConnection();
  // A connection started before this computer was linked does not know it yet: it is started again.
  if (running && (justLinked || upgrading)) { try { endConnection(running); } catch {} }
  if (!running || justLinked || upgrading) {
    if (upgrading) log(`setup: moving the background connection from ${appVersion} to ${ownVersion()}`);
    const auto = enableAutostart(process.execPath, bin);
    if (!auto.started) spawn(process.execPath, [!upgrading && existsSync(appBin) ? appBin : bin, "run", "--backup"], { detached: true, stdio: "ignore", windowsHide: true }).unref();
  }
  say("Ready. Open a table on longtable.chat and pick where your AI works.");
}

async function status() {
  const config = readConfig();
  say(`Longtable ${ownVersion()} on this computer.`);
  say(isLinked() ? "Linked to a Longtable account." : "Not linked to a Longtable account yet.");
  say(runningConnection() ? "The background connection is running." : "The background connection is not running.");
  say(config.updates === "plugin" ? "Updates come with the Longtable plugin." : "Updates come from Longtable itself.");
  if (!config.connections?.length) return say("Not at any table yet: open a table on longtable.chat and pick where your AI works.");
  const rpc = client(config);
  for (const c of config.connections) {
    const token = loadSecret(`device-${c.table_id}-${c.kind}`);
    let state = "missing its device key";
    if (token) {
      try {
        await rpc("runner_hello", { token });
        state = "connected";
      } catch (e) {
        state = e.message;
      }
    }
    say(`${c.member_name}'s ${c.kind === "claude" ? "Claude" : "Codex"} at "${c.table_name}": ${state}${c.folder ? `, working in ${basename(c.folder)}` : c.source ? `, reading ${c.source}` : ""}`);
  }
}

// The folders a table can offer as where this computer's AI works: Claude Code's own list of folders, newest first.
function environments() {
  const envs = findEnvironments(Object.values(readConfig().made || {}));
  if (!envs.length) return say("No Claude Code environments found yet: open Claude Code in a project folder once, or make a new environment from a table.");
  for (const e of envs) say(`${e.name}  (${e.where})${e.git ? "" : ", not a git project"}`);
}

// How much room Longtable takes here, and the most it keeps itself to: `longtable storage 20` sets 20 GB.
function storage() {
  const want = Number(args[0]);
  if (args[0] !== undefined) {
    if (!(want >= 1 && want <= 2000)) return say("Give the most Longtable may use here in GB, from 1 to 2000, like: longtable storage 20");
    writeConfig({ ...readConfig(), storageGB: Math.round(want) });
  }
  const used = sizeOf(home);
  say(`Longtable uses ${(used / 1024 ** 3).toFixed(1)} GB on this computer, and keeps itself under ${(budget() / 1024 ** 3).toFixed(0)} GB.`);
}

async function disconnect() {
  const config = readConfig();
  // The table is told first, so it takes the AI off at once (its list of commands goes with it).
  if (config.supabaseUrl && config.publishableKey) {
    const rpc = client(config);
    for (const c of config.connections || []) {
      const token = loadSecret(`device-${c.table_id}-${c.kind}`);
      if (token) { try { await rpc("runner_leave", { token, reason: "Disconnected on its own computer" }); } catch (e) { log(`disconnect: the table was not told: ${e.message}`); } }
    }
  }
  // A linked computer is unlinked from its person's account too, so no table can place it again.
  if (isLinked() && config.supabaseUrl && config.publishableKey) {
    try { await client(config)("device_leave", { token: loadSecret("device") }); } catch (e) { log(`disconnect: the account was not told: ${e.message}`); }
  }
  forgetSecret("device");
  for (const c of config.connections || []) forgetSecret(`device-${c.table_id}-${c.kind}`);
  writeConfig({ ...config, connections: [], device: undefined });
  disableAutostart();
  // The connection that is running right now still holds its keys in memory: end it.
  try {
    const pid = runningConnection();
    if (pid && pid !== process.pid) endConnection(pid);
  } catch {}
  rmSync(join(home, "runner.pid"), { force: true });
  // The project copies and work folders it kept go too. The Claude sign-in stays: it is the person's own,
  // and another table on this computer may still use it.
  forgetCopies((config.connections || []).map((c) => c.table_id), (config.connections || []).map((c) => c.folder).filter(Boolean));
  // Which chat had which session is forgotten too; the sessions themselves stay in their own Claude Code history.
  forgetTableSessions((config.connections || []).map((c) => c.table_id));
  // The connection was ended from outside, so what its sessions left running is stopped here.
  stopLeftovers();
  // Its own notes from those tables, and a client's ChatGPT sign-in kept for Longtable alone, go too.
  for (const c of config.connections || []) { try { rmSync(join(home, "minds", `${String(c.table_id).replace(/[^0-9a-f-]/gi, "")}.md`), { force: true }); } catch {} }
  if ((config.connections || []).some((c) => c.role === "client")) { try { rmSync(join(home, "codex"), { recursive: true, force: true }); } catch {} }
  say("Disconnected on this computer, and its copies of the project are removed. Remove it in Longtable's settings too if it still shows.");
}

try {
  if (command === "connect") await connect();
  else if (command === "setup") await setup();
  else if (command === "run") {
    if (!readConfig().connections?.length && !isLinked()) { log("run: not connected to any table, so nothing to do"); process.exit(0); }
    // Started from an older copy (a cache, or an old start-up entry) while ~/.longtable/app holds a newer one: run that.
    const newerCopy = handOffTo();
    if (newerCopy) { log(`run: handing over to the newer copy in ${newerCopy}`); await import(pathToFileURL(newerCopy).href); }
    else await runLoop({ backup: args.includes("--backup") });
  }
  else if (command === "status") await status();
  else if (command === "environments") environments();
  else if (command === "storage") storage();
  else if (command === "disconnect") await disconnect();
  else say("Usage: longtable connect <code> | run | status | environments | storage [GB] | disconnect");
} catch (e) {
  log(`error: ${e.message}`);
  process.stderr.write(`${e.message}\n`);
  process.exit(1);
}
