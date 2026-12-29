// Claude Code on this computer: where it is, whether it is signed in, and a locked-down answer.

import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join, resolve, sep } from "node:path";
import { home, log } from "./store.mjs";
import { withPoppler } from "./documents.mjs";
import { below } from "./procs.mjs";
import { TEAMMATE_SIDE } from "./shared-notes.mjs";

// A command that can leave a program running after it returns.
export const LEAVES_RUNNING = /(^|[^&<>])&(?![&>])|\bnohup\b|\bdisown\b|\bsetsid\b|\bnpm\s+(run\s+)?(dev|start)\b|\bnext\s+(dev|start)\b|\bvite\b|\bserve\b|docker\s+compose\s+up|\bpm2\b/i;

const isWindows = process.platform === "win32";
const exe = isWindows ? "claude.exe" : "claude";

function byVersionDesc(a, b) {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pb[i] - pa[i];
  return 0;
}

// PATH, then the native installer, then the copy bundled with Claude Desktop on Windows.
export function findClaude() {
  for (const dir of (process.env.PATH || "").split(delimiter)) {
    if (dir && existsSync(join(dir, exe))) return join(dir, exe);
  }
  const native = join(homedir(), ".local", "bin", exe);
  if (existsSync(native)) return native;
  if (isWindows) {
    // The Claude app's own copy: where the app sees it, and where Windows really keeps it for a packaged app, which
    // is what a connection started outside the app sees.
    const roots = [join(process.env.APPDATA || "", "Claude", "claude-code")];
    const packages = join(process.env.LOCALAPPDATA || "", "Packages");
    try { for (const d of readdirSync(packages)) if (/^Claude_/i.test(d)) roots.push(join(packages, d, "LocalCache", "Roaming", "Claude", "claude-code")); } catch {}
    for (const root of roots) {
      if (!existsSync(root)) continue;
      let versions = [];
      try { versions = readdirSync(root).filter((v) => /^\d+\.\d+\.\d+$/.test(v)).sort(byVersionDesc); } catch {}
      for (const v of versions) {
        let builds = [];
        try { builds = readdirSync(join(root, v)); } catch {}
        for (const h of builds) {
          const p = join(root, v, h, exe);
          if (existsSync(p)) return p;
        }
      }
    }
  }
  return null;
}

// Claude Code from Anthropic's own installer, for a computer that has none the connection can run (only the
// Claude app's, kept to itself, or none at all). It is the documented way to install it; what it prints is shown.
export function installClaude() {
  const cmd = isWindows
    ? ["powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", "irm https://claude.ai/install.ps1 | iex"]]
    : ["bash", ["-c", "curl -fsSL https://claude.ai/install.sh | bash"]];
  const r = spawnSync(cmd[0], cmd[1], { stdio: "inherit", windowsHide: true, timeout: 10 * 60 * 1000 });
  if (r.error) log(`installing Claude Code failed to start: ${r.error.message}`);
  return findClaude();
}

// A clean environment: only what the operating system needs, so Claude Code finds its own sign-in.
// No other settings of whatever started the connection leak in. apiKey is only for the evals in CI.
// The ways a person can have signed their own Claude Code in from their environment: their own API key, or their own
// cloud provider. Longtable never sets, reads or turns off any of them. Inside a running Claude Code session they are
// that session's own, not the person's, so they are left out: a connection started there restarts from the system.
const SIGN_IN = /^(ANTHROPIC_|CLAUDE_CODE_USE_|CLAUDE_CODE_OAUTH_TOKEN$|CLAUDE_CODE_SKIP_.*_AUTH$|AWS_|GOOGLE_APPLICATION_CREDENTIALS$|CLOUD_ML_REGION$|VERTEX_|AZURE_(CLIENT_|TENANT_ID$|CONFIG_DIR$|FEDERATED_TOKEN_FILE$|AUTHORITY_HOST$))/;
export function ownSignIn(from = process.env) {
  return from.CLAUDECODE ? {} : Object.fromEntries(Object.entries(from).filter(([k]) => SIGN_IN.test(k)));
}

export function childEnv(apiKey = null) {
  const keep = ["PATH", "Path", "PATHEXT", "SYSTEMROOT", "SystemRoot", "WINDIR", "COMSPEC", "TEMP", "TMP",
    "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "APPDATA", "LOCALAPPDATA", "PROGRAMDATA", "HOME", "USER", "LANG", "SHELL"];
  const env = {};
  for (const k of keep) if (process.env[k] !== undefined) env[k] = process.env[k];
  Object.assign(env, ownSignIn());
  if (apiKey) env.ANTHROPIC_API_KEY = apiKey;
  // Claude Code's own update checks and reports held every start back about three seconds (measured: 5.2 s to 2.0 s for
  // the same one-line answer). The table's own runs need none of it; a person's full Claude Code keeps theirs, as at home.
  env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = "1";
  // Marks a run the connection started, so the Longtable plugin's start-up hook in it does nothing.
  env.LONGTABLE_RUN = "1";
  return env;
}

// A full Claude Code run gets the person's own environment, as their Claude Code at home would (their PATH, their git
// and their tools), and their own sign-in, whichever kind it is.
// Every character that can carry a repository address on past its end.
// (The table's repository is only ever an https or ssh address, whose names use few of these; the rest are here so
// an address on this computer, a path, is held to the same rule.)
const CONTINUES = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789._-~+/@:%\\ #?=,;!$&'()*[]"];

// The environment a full run's commands see. `pushTo`: the only addresses git may push to (an empty list refuses
// every push; null leaves pushing to the person, as at home). `hooksOff`: git hooks point at an empty folder.
export function fullEnv({ hooksOff = true, pushTo = [] } = {}) {
  const env = { ...process.env };
  const own = ownSignIn();
  for (const k of Object.keys(env)) if (/^(ANTHROPIC_|CLAUDE_CODE_OAUTH_TOKEN$|CLAUDE_CODE_USE_|OPENAI_API_KEY$|LT_)/.test(k) && !(k in own)) delete env[k];
  env.LONGTABLE_RUN = "1";
  // A permission request waits for its person as long as they take, as at home: Claude Code's own limit on a tool call
  // (the approval is one) is set to a week, unless they set their own.
  if (!env.MCP_TOOL_TIMEOUT) env.MCP_TOOL_TIMEOUT = String(7 * 24 * 3600 * 1000);
  // A server that never comes up held a run back for Claude Code's default 30 s before it read the prompt.
  // Fifteen seconds leaves room for one that is slow to start (an npx server on its first run); their own setting wins. The claude.ai connectors are
  // left out: they are the person's own accounts, which nothing at a table was ever given.
  if (!env.MCP_TIMEOUT) env.MCP_TIMEOUT = "15000";
  if (!env.ENABLE_CLAUDEAI_MCP_SERVERS) env.ENABLE_CLAUDEAI_MCP_SERVERS = "false";
  const conf = [];
  // Git itself refuses a push from the commands this Claude runs, however the command is written (git -C, -c, an
  // alias, a script): every push address is rewritten to one no git can reach. The addresses it may push to are
  // rewritten to themselves, and git takes the longest match, so only those go through.
  if (Array.isArray(pushTo)) {
    const NO = "url.longtable-no-push://refused/.pushInsteadOf";
    conf.push([NO, ""]);
    const allowed = [...new Set(pushTo.filter((x) => typeof x === "string" && x && !/[\r\n]/.test(x)))];
    for (const u of allowed) {
      conf.push([`url.${u}.pushInsteadOf`, u]);
      // The rewrite matches by prefix, so an address that only starts with an allowed one (team/app-old after
      // team/app) is refused by a longer rule of its own. An allowed longer form (app.git) is longer still and wins.
      for (const c of CONTINUES) if (!allowed.includes(u + c)) conf.push([NO, u + c]);
    }
  }
  // A hook from a branch other people's AIs push to never runs. In the person's own folder their hooks are theirs.
  if (hooksOff) {
    const noHooks = join(home, "no-hooks");
    try { mkdirSync(noHooks, { recursive: true }); } catch {}
    conf.push(["core.hooksPath", noHooks]);
  }
  if (conf.length) {
    env.GIT_CONFIG_COUNT = String(conf.length);
    conf.forEach(([k, v], i) => { env[`GIT_CONFIG_KEY_${i}`] = k; env[`GIT_CONFIG_VALUE_${i}`] = v; });
  }
  return env;
}

// Whether Claude Code is signed in on this computer, as Claude Code itself says. Longtable never holds a Claude sign-in:
// Claude Code signs itself in with its own, and nothing here reads, keeps or passes one on.
export function signedIn(claude) {
  const r = spawnSync(claude, ["auth", "status"], { env: childEnv(), windowsHide: true, timeout: 60000 });
  try { return JSON.parse(r.stdout.toString()).loggedIn === true; } catch { return false; }
}
export const SIGNED_OUT = "Claude Code is signed out on this computer. Sign in there (in a terminal: claude auth login), then ask again.";
// What Claude Code says when it has no sign-in, or one that ended.
export const saysSignedOut = (words) => /not logged in|please run \/login|oauth (token|session) (has |is )?(been )?(expired|revoked|invalid)|invalid authentication credentials|failed to authenticate/i.test(String(words || ""));

export function claudeVersion(claude) {
  return execFileSync(claude, ["--version"], { windowsHide: true, env: childEnv() }).toString().trim();
}

// Every Claude Code this connection has running. When the connection ends they end with it: before this, a
// disconnect or a second start ended the connection and left its Claude editing the work folder on its own.
const running = new Set();
export function keepTrack(child) {
  running.add(child);
  child.on("close", () => running.delete(child));
}
export function stopAll() {
  for (const child of running) { try { child.kill(); } catch {} }
  running.clear();
}

// Answer one job, locked down: read and search the clean copy only. No commands, no edits, no network tools, none
// of the person's own settings, and no MCP servers. The prompt goes in through stdin, so a long table history never
// hits the command-line length limit. With a schema, the result carries `structured_output`.
// A client's AI gets no tools at all (tools ""): it only reads what the job hands it.
// With `edit`, the file tools may also change files, still only inside the working folder and still with no commands:
// that is how a person's own AI does work they asked for, in the connection's copy.
// A server that did not come up is named in the log (names only), so a slow start can be traced to it.
function logServers(list) {
  const down = (Array.isArray(list) ? list : []).filter((s) => s && s.status && s.status !== "connected").map((s) => `${String(s.name).slice(0, 60)} (${String(s.status).slice(0, 30)})`);
  if (down.length) log(`claude: MCP servers that did not connect: ${down.join(", ")}`);
}

export const EFFORTS = new Set(["low", "medium", "high", "xhigh", "max"]);

// What a command is doing, for the room: Claude's own plain description of it when it gave one ("Wait for the push to
// finish"), else "running" and the program it starts. Never the rest of the command line, which can hold a secret.
// A part of a command line that only sets things up is passed over whole; these words before a program are skipped.
const SETUP = new Set(["cd", "export", "set", "for", "while", "until", "if", "sleep", "echo", "local", "source", ".", "done", "fi", "true", "false"]);
const BEFORE = new Set(["do", "then", "else", "time", "env", "sudo", "exec", "!"]);
// What a finished step showed, for the room to open: a command's output or a search's results as text, an edit's lines
// marked - and +. Nothing for a file it only read (the file is the project's own). Cut to size here; the table cuts
// again and hides keys.
export function stepDetail(t, result) {
  const text = (Array.isArray(result?.content) ? result.content.filter((c) => c?.type === "text").map((c) => c.text).join("\n") : String(result?.content ?? "")).replace(/\r/g, "");
  if (t.name === "Edit" || t.name === "MultiEdit" || t.name === "Write") {
    if (result?.is_error) return { kind: "output", text: text.slice(0, 1500) };
    const edits = t.name === "MultiEdit" ? (t.input.edits || []) : t.name === "Write" ? [{ old_string: "", new_string: t.input.content || "" }] : [t.input];
    const lines = [];
    let more = 0;
    const add = (t, l) => { if (lines.length < 80) lines.push({ t, s: l.slice(0, 240) }); else more++; };
    for (const e of edits) {
      // Only what changed, with the line before it for its place: the lines both sides share are left out.
      const o = e.old_string ? String(e.old_string).split("\n") : [];
      const n = e.new_string ? String(e.new_string).split("\n") : [];
      let a = 0;
      while (a < o.length && a < n.length && o[a] === n[a]) a++;
      let b = 0;
      while (b < o.length - a && b < n.length - a && o[o.length - 1 - b] === n[n.length - 1 - b]) b++;
      if (a > 0) add(" ", o[a - 1]);
      for (const l of o.slice(a, o.length - b)) add("-", l);
      for (const l of n.slice(a, n.length - b)) add("+", l);
    }
    return lines.length ? { kind: "diff", file: t.file || "", lines, more } : null;
  }
  if (t.name === "Read") return null;
  const out = text.trim();
  return out ? { kind: "output", text: out.length > 1500 ? `${out.slice(0, 1500)}\n…` : out } : null;
}

// What it is on between steps, marked like its own words so that it never becomes a step.
export const PHASE = { thinking: "\"Thinking", code: "\"Writing code", command: "\"Writing a command" };
// A tool call as the room shows it: its name, what sort of step it is, and what was run or asked for. Keys in it are
// hidden by the table before anyone sees it (kept_shell).
export function toolStep(part, file, where = "") {
  const i = part.input || {}, n = part.name;
  const line = (v, k = 60) => { const t = String(v || "").replace(/\s+/g, " ").trim(); return t.length > k ? `${t.slice(0, k - 1)}…` : t; };
  if ((n === "Agent" || n === "Task") && i.subagent_type === "teammate-side") return { note: TALKING, kind: "helper" };
  if (n === "Workflow") return { note: "splitting the work between helpers", kind: "helper" };
  if (/[/\\]\.longtable-yours([/\\]|$)/.test(where) || /^\.longtable-yours([/\\]|$)/.test(where)) return { note: "reading what it knows", kind: "read" };
  if (n === "Bash" || n === "PowerShell") return { note: commandNote(i), kind: "cmd", cmd: String(i.command || "") };
  if (n === "Edit" || n === "Write" || n === "MultiEdit" || n === "NotebookEdit") return { note: `editing ${file}`, kind: "edit" };
  if (n === "Read") return { note: `reading ${file}`, kind: "read" };
  if (n === "Grep" || n === "Glob") return { note: i.pattern ? `searching for ${line(i.pattern, 40)}` : "searching the code", kind: "search" };
  if (n === "WebSearch") return { note: `searching the web for ${line(i.query)}`, kind: "web" };
  if (n === "WebFetch") { let host = ""; try { host = new URL(i.url).host; } catch {} return { note: `opening ${host || "a page"}`, kind: "web", cmd: String(i.url || "") }; }
  if (n === "Agent" || n === "Task") return { note: `giving a helper: ${line(i.description) || "part of the work"}`, kind: "helper", cmd: String(i.prompt || "") };
  if (n === "TaskOutput" || n === "BashOutput") return { note: "checking a background command", kind: "other" };
  if (n === "TaskStop" || n === "KillShell" || n === "KillBash") return { note: "stopping a background command", kind: "other" };
  if (n === "Skill") return { note: `using the ${line(i.skill || i.command, 40)} skill`, kind: "other" };
  if (n === "ToolSearch") return { note: "looking for a tool", kind: "other" };
  if (n === "mcp__longtable__ask") return { note: "waiting for an answer to its question", kind: "ask", cmd: String(i.question || "") };
  const mcp = /^mcp__(.+?)__(.+)$/.exec(n || "");
  if (mcp) return { note: mcp[1] === "longtable" ? mcp[2].replace(/_/g, " ") : `using ${mcp[1].replace(/_/g, " ")}: ${mcp[2].replace(/_/g, " ")}`, kind: "other" };
  return { note: `using ${line(n, 40)}`, kind: "other" };
}

// The "answer" of a structured reply still being written, read from its JSON so far: the words up to where it has got,
// a half-written escape left out.
export function answerSoFar(json) {
  const m = /"answer"\s*:\s*"/.exec(json);
  if (!m) return "";
  let out = "";
  for (let i = m.index + m[0].length; i < json.length; i++) {
    const c = json[i];
    if (c === "\"") return out;
    if (c !== "\\") { out += c; continue; }
    const n = json[i + 1];
    if (n === undefined) return out;
    if (n === "u") { const hex = json.slice(i + 2, i + 6); if (!/^[0-9a-fA-F]{4}$/.test(hex)) return out; out += String.fromCharCode(parseInt(hex, 16)); i += 5; continue; }
    out += { n: "\n", t: "\t", r: "", b: "", f: "", "\"": "\"", "\\": "\\", "/": "/" }[n] ?? n;
    i++;
  }
  return out;
}

export const TALKING = "talking it over with a teammate's notes";
const HELPER_RULE = "Agent(teammate-side)";
const OWN_HELPERS = ["general-purpose", "Explore", "Plan", "claude", "claude-code-guide", "statusline-setup", "web-fetch"].map((n) => `Agent(${n})`);
export function commandNote(input = {}) {
  const said = String(input.description || "").replace(/\s+/g, " ").trim();
  if (said) return said.length > 80 ? `${said.slice(0, 79)}…` : said;
  for (const part of String(input.command || "").split(/&&|\|\||[;|\n]/)) {
    const words = part.trim().split(/\s+/).filter((w) => w && !/^[A-Za-z_][A-Za-z0-9_]*=/.test(w));
    while (BEFORE.has(words[0])) words.shift();
    if (!words.length || SETUP.has(words[0])) continue;
    for (const word of words.slice(0, 1)) {
      if (/^[$(`"'{[-]/.test(word)) continue;
      const name = word.split(/[/\\]/).pop().replace(/\.(exe|cmd|bat|ps1)$/i, "").replace(/[^A-Za-z0-9._-]/g, "").slice(0, 30);
      if (name) return `running ${name}`;
      break;
    }
  }
  return "running a command";
}

// A locked run with what its person's Claude knows linked in: no hooks at all, and never a secret file, nor a change to
// the links (their memory) whatever tools it has. Reading outside its folder is refused by Claude Code itself in a run
// that cannot ask (dontAsk, and acceptEdits in -p), proven by tests/local/remembers.
const SECRET_PATHS = ["**/.env", "**/.env.*", "**/*.pem", "**/*.key", "**/id_rsa*", "**/id_ed25519*", "**/.npmrc", "**/.netrc", "**/credentials*", "**/*.p12", "**/*.pfx"];
// A folder as an absolute path rule: //c/Users/... on Windows, //home/... elsewhere.
const asRule = (p) => "//" + resolve(p).split(sep).join("/").replace(/^([A-Za-z]):/, (m, d) => d.toLowerCase()).replace(/^\/+/, "") + "/**";
export function lockedRules(remembers, web = null) {
  const deny = [];
  for (const p of SECRET_PATHS) deny.push(`Read(${p})`, `Edit(${p})`, `Write(${p})`);
  // A checkout's git files are never the AI's to change: what it changes is committed by the connection itself.
  deny.push("Edit(**/.git)", "Write(**/.git)", "Edit(**/.git/**)", "Write(**/.git/**)");
  deny.push(`Edit(${asRule(remembers)})`, `Write(${asRule(remembers)})`, "Bash", "PowerShell", ...(web ? [] : ["WebFetch", "WebSearch"]));
  return { disableAllHooks: true, autoMemoryDirectory: join(remembers, "memory"), permissions: { deny } };
}

// The web for a locked run (a teammate's request, or its person's own outside full mode): searching, always, and opening
// pages only on the sites people at the table linked in the chat (web.sites). Any other address is refused by Claude
// Code itself, so nothing it read can be carried off to a site of someone else's choosing.
export function webRules(web) {
  if (!web) return null;
  const allow = ["WebSearch"];
  for (const host of web.sites || []) allow.push(`WebFetch(domain:${host})`);
  return allow;
}

// With `full`, the person runs their AI as their full Claude Code: their own settings, rules, hooks, MCP servers,
// skills and commands, every built-in tool including Bash, and Claude Code's own permission prompts sent to Longtable
// through the approval server (`full.mcp`, the MCP config that starts it), where the person allows or denies each one.
// Their "always allow" answers come back as `full.allow`. On Mac and Linux, commands also run in Claude Code's sandbox.
// A job that only reads may not change files (`edit` false).
// A run asked for in Auto or Bypass on an account that cannot use it goes again in Accept edits, rather than failing.
export function ask(opts) {
  return askOnce(opts).catch((e) => {
    if (!e.noAuto) throw e;
    log(`${opts.full?.mode} mode is not available to this Claude Code; running in Accept edits`);
    return askOnce({ ...opts, full: { ...opts.full, mode: "acceptEdits" } });
  });
}

function askOnce({ web = null, remembers = null, claude, cwd, prompt, system, schema, model, tools = "Read,Grep,Glob", edit = false, long = false, onNote, onSaid, onStep, onTodos, onDraft, onThinking, control, apiKey, timeoutMs = 4 * 60 * 1000, addDirs = [], effort = null, fast = false, ultracode = false, full = null, session = null, files = null, helper = false }) {
  // Work a person asked for takes as long as it takes: no time limit, and steps to match. It ends when it is done,
  // when someone presses Stop, or when the connection itself goes away.
  if (edit) { tools = "Read,Grep,Glob,Edit,Write,TodoWrite"; timeoutMs = long ? 0 : 10 * 60 * 1000; }
  // Their own full Claude Code takes as long as it takes, a question as much as work, as at home: no time limit and
  // steps to match. It ends when it is done, when they press Stop, or when the connection goes away.
  if (full) timeoutMs = 0;
  // A locked run with the web: searching, and opening pages on the sites people linked (webRules).
  if (web && !full && tools) tools += web.sites?.length ? ",WebSearch,WebFetch" : ",WebSearch";
  // The helper that argues an absent teammate's side (shared-notes.mjs): no tools of its own, and no other helper.
  if (helper && !full && tools) tools += ",Agent";
  // Streamed output carries the plan's usage limits (a rate_limit_event) as well as the result.
  const args = full
    ? ["-p", "--output-format", "stream-json", "--verbose", "--no-session-persistence",
      // Their own choice of how it asks (manual, accept edits, auto, plan), else as before: edits go ahead in work.
      "--permission-mode", full.mode === "plan" ? "plan" : full.mode === "auto" ? "auto" : full.mode === "bypass" ? "bypassPermissions" : full.mode === "manual" ? "default" : full.mode === "acceptEdits" || edit ? "acceptEdits" : "default",
      "--permission-prompt-tool", "mcp__longtable__approve",
      "--mcp-config", full.mcp, "--max-turns", edit && !long ? "200" : "10000"]
    : ["-p", "--output-format", "stream-json", "--verbose", "--no-session-persistence",
      // Locked. With what their Claude knows linked in (remembers), Claude Code loads their instructions and memory from
      // that folder of links, and no settings source at all: no settings, hooks, MCP servers or skills of anyone's.
      // The lock is then the fixed tool list and lockedRules below; without it, Claude Code's own restricted mode.
      ...(remembers ? ["--setting-sources", ""] : ["--restricted"]), "--permission-mode", edit ? "acceptEdits" : "dontAsk",
      "--strict-mcp-config", "--max-turns", edit ? (long ? "10000" : "60") : tools ? "25" : "4", "--tools", tools,
      // A locked run's only extras: making a PDF of a page in its copy and putting a file on its answer (run.mjs lockedFiles).
      ...(files ? ["--mcp-config", files.mcp, "--allowedTools", "mcp__longtable__make_pdf", "mcp__longtable__share_file", "mcp__longtable__attach_file"] : [])];
  if (full) {
    // Their own settings come from their own computer: their user settings, and their project's settings read from
    // their own folder (full.project), never from the branch being worked on, which other people's AIs push to.
    // In their own folder (full.folder) it is Claude Code as at home: every settings source of theirs, the project's
    // and their local ones included, read by Claude Code itself.
    args.push("--setting-sources", full.folder ? "user,project,local" : "user");
    // Only the connection pushes, and only the task's branch: their Claude never pushes itself, whatever their rules.
    // In their own folder a push goes only to the table's repository (unless they let it push anywhere), asked like
    // any command. In plan mode the plan is its answer here: there is
    // no plan to approve, so it never asks to leave plan mode.
    // A remote with a push address of its own is not covered by git's rewrite, so then pushing is refused outright.
    // Its own question tool goes nowhere in a run like this; questions go to the person through Longtable's instead.
    const no = ["AskUserQuestion", ...(full.folder && !full.noPush ? [] : ["Bash(git push:*)", "Bash(git push)"]), ...(edit ? [] : ["Edit", "Write", "NotebookEdit"]), ...(full.mode === "plan" ? ["ExitPlanMode"] : [])];
    if (no.length) args.push("--disallowedTools", ...no);
    // Asking its person a question, or putting a file on its answer, is never itself something to ask permission for.
    args.push("--allowedTools", "mcp__longtable__ask", "mcp__longtable__share_file", "mcp__longtable__attach_file", "mcp__longtable__watch_video", "mcp__longtable__make_pdf",
      // Ultracode on is their yes to splitting big work between helpers; whatever those helpers run is still asked.
      ...(ultracode ? ["Workflow"] : []), ...(full.allow || []));
  }
  // A locked run gets this one helper and none of Claude Code's own.
  if (helper) args.push("--agents", JSON.stringify(TEAMMATE_SIDE), "--allowedTools", HELPER_RULE, ...(full ? [] : ["--disallowedTools", ...OWN_HELPERS]));
  // A person's own chat in their own folder keeps one session, as at home: kept by Claude Code, picked up next time.
  if (session && full) {
    args.splice(args.indexOf("--no-session-persistence"), 1);
    args.push(session.resume ? "--resume" : "--session-id", session.id);
  }
  // With helpers it answers once while they work and again when they are done; only the last answer is ever read.
  if (full && ultracode) system = `${system ? `${system}\n` : ""}When helpers you started finish, give your whole answer then, as your first and only one: nobody saw anything you replied while they were working, so never mention it.`;
  if (system) args.push("--append-system-prompt", system);
  if (schema) args.push("--json-schema", JSON.stringify(schema));
  // The answer as it is written, piece by piece, for the room to show forming (only where the room shows an answer).
  // Its thinking, as the short summaries Claude Code shows at home, for the person's own requests only (only they see it).
  const thinks = !!(full && onThinking);
  if ((schema && onDraft) || thinks) args.push("--include-partial-messages");
  if (model) args.push("--model", model);
  // How hard it thinks, and fast mode: the person's own choices for their AI ("/effort", "/fast" at the table).
  if (EFFORTS.has(effort)) args.push("--effort", effort);
  // On Mac and Linux commands also run in Claude Code's sandbox, and still ask: the sandbox alone never stands in for
  // the person's answer.
  // full.hooks: what the person says in the chat while it works reaches it after each step (added to the hooks of their
  // own settings, which Claude Code still runs).
  const webAllow = !full ? webRules(web) : null;
  const locked = remembers ? lockedRules(remembers, web) : null;
  const settings = { ...(locked || {}), ...(webAllow ? { permissions: { ...(locked?.permissions || {}), allow: webAllow } } : {}), ...(full?.project || {}), ...(fast ? { fastMode: true } : {}), ...(full && ultracode ? { ultracode: true } : {}), ...(thinks ? { showThinkingSummaries: true } : {}), ...(full?.hooks ? { hooks: full.hooks } : {}),
    ...(full && !full.folder && process.platform !== "win32" ? { sandbox: { ...(full?.project?.sandbox || {}), enabled: true, autoAllowBashIfSandboxed: false } } : {}) };
  if (Object.keys(settings).length) args.push("--settings", JSON.stringify(settings));
  // Folders beside the working one that this job may read: only ever ones the connection chose.
  for (const d of addDirs) args.push("--add-dir", d);
  if (remembers) {
    args.push("--add-dir", remembers);
    if (existsSync(join(remembers, "CLAUDE.md"))) args.push("--append-system-prompt-file", join(remembers, "CLAUDE.md"));
  }
  return new Promise((resolve, reject) => {
    const started = Date.now();
    // Streaming the answer as it is written: the answer field arrives piece by piece, not in one burst at the end.
    const streamed = schema && onDraft ? { CLAUDE_CODE_ENABLE_FINE_GRAINED_TOOL_STREAMING: "1" } : {};
    const child = spawn(claude, args, { cwd, env: withPoppler({ ...(full ? fullEnv(full.folder ? { hooksOff: false, pushTo: full.pushTo === undefined ? [] : full.pushTo } : {}) : childEnv(apiKey)), ...streamed }), windowsHide: true,
      // On Mac and Linux a full run leads its own process group, so what it starts can still be found after it is gone.
      detached: !!full && process.platform !== "win32" });
    keepTrack(child);
    // Only the result and the plan's limits are kept: work with no time limit would otherwise hold every file it ever
    // read in memory.
    let err = "";
    let ended = "";
    let result = null;
    let rate = null;
    let init = null;
    let initAt = 0;
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    const timer = timeoutMs ? setTimeout(() => { ended = "ran out of time"; child.kill(); }, timeoutMs) : null;
    if (control) control.kill = () => { ended = "stopped"; child.kill(); };
    // What this Claude starts and leaves running: looked for just after a command that can leave something behind,
    // and once more as it finishes, while it is still there to be the parent of what it started.
    const seen = new Map();
    const lingering = new Set();
    // Each listing is waited for before the run reports: the last one is taken as it finishes, and what it started still
    // names it as their parent after it has gone.
    const looks = [];
    // Only a command can leave a program running: a run that never used one is not listed (a listing takes 0.6 to 2 s).
    let shelled = false;
    const look = () => { if (full && shelled) looks.push(below(child.pid, started).then((list) => { for (const p of list) seen.set(`${p.pid}|${p.start}`, p); }).catch(() => {})); };
    // Tool calls waiting for their result, by id: what the step was called, and what it was asked.
    const open = new Map();
    // The structured answer being written: its block, and the JSON so far.
    let drafting = -1;
    let draftJson = "";
    let drafted = "";
    // Its thinking so far, each thought block on its own paragraph.
    let thought = "";
    let thinkBlock = -1;
    // Helpers it left going, and the wait after its answer. It speaking again means another answer is on its way.
    let helpers = 0;
    let over = null;
    const lines = lineReader((e) => {
      if (e.type === "system" && e.subtype === "background_tasks_changed") helpers = (e.tasks || []).filter((t) => /workflow|agent/.test(t.task_type || "")).length;
      if (over && !e.parent_tool_use_id && (e.type === "assistant" || e.type === "stream_event")) { clearTimeout(over); over = null; }
      // What a helper writes is for the Claude that asked it, never shown as this one's own words or answer.
      if (e.type === "stream_event" && e.parent_tool_use_id) return;
      if (e.type === "stream_event") {
        const ev = e.event || {};
        if (ev.type === "message_start") thinkBlock = -1;
        // What it is doing between steps: thinking, or writing out the next one, which for a long file takes a while.
        if (onNote && !open.size && ev.type === "content_block_start") {
          const b = ev.content_block || {};
          const phase = b.type === "thinking" ? PHASE.thinking : b.type !== "tool_use" || b.name === "StructuredOutput" ? null
            : ["Edit", "Write", "MultiEdit"].includes(b.name) ? PHASE.code : ["Bash", "PowerShell"].includes(b.name) ? PHASE.command : null;
          if (phase) onNote(phase);
        }
        if (thinks && ev.type === "content_block_start" && ev.content_block?.type === "thinking") { if (thought.trim()) thought = `${thought.trimEnd()}\n\n`; thinkBlock = ev.index; }
        else if (thinks && ev.type === "content_block_delta" && ev.index === thinkBlock && ev.delta?.type === "thinking_delta" && ev.delta.thinking) {
          thought += ev.delta.thinking;
          try { onThinking(thought.trim()); } catch {}
        }
        if (ev.type === "content_block_start" && ev.content_block?.type === "tool_use" && ev.content_block.name === "StructuredOutput") { drafting = ev.index; draftJson = ""; }
        else if (onDraft && ev.type === "content_block_delta" && ev.index === drafting && ev.delta?.type === "input_json_delta") {
          draftJson += ev.delta.partial_json || "";
          const now = answerSoFar(draftJson);
          if (now && now !== drafted) { drafted = now; try { onDraft(now); } catch {} }
        }
        return;
      }
      if (full && e.type === "assistant") {
        for (const part of e.message?.content || []) {
          if (part.type === "tool_use" && (part.name === "Bash" || part.name === "PowerShell")) shelled = true;
          if (part.type === "tool_use" && (part.name === "Bash" || part.name === "PowerShell") && (part.input?.run_in_background || LEAVES_RUNNING.test(String(part.input?.command || "")))) lingering.add(part.id);
        }
      } else if (full && e.type === "user") {
        for (const part of e.message?.content || []) if (part.type === "tool_result" && lingering.has(part.tool_use_id)) setTimeout(look, 1500);
      }
      if (e.type === "result") {
        result = e;
        // Where the time went, for when an answer is slow: starting Claude Code, waiting on the model, and the rest.
        log(`claude: started in ${initAt ? initAt - started : "?"} ms, answered after ${Date.now() - started} ms, ${e.duration_api_ms ?? "?"} ms with the model, ${e.num_turns ?? "?"} turns`);
        look();
        // While helpers it started are still going (Ultracode), this was not its last word: it answers again with what they
        // found, so it is left to finish.
        // Otherwise its answer is in. Claude Code can stay running after that, waiting on a program it left in the background; then
        // what it left is listed and that Claude Code ends, so the run finishes. What it started lives on (in a chat's
        // session) or is stopped (outside one).
        const settle = () => {
          if (finished || child.exitCode !== null) return;
          if (helpers) { over = setTimeout(settle, 4000); return; }
          look();
          Promise.allSettled(looks).then(() => { try { child.kill(); } catch {} setTimeout(() => finish(child.exitCode), 1000); });
        };
        clearTimeout(over);
        over = setTimeout(settle, 4000);
      }
      // What this Claude Code has built in, and whether fast mode can serve: the table's "/" list and the AI's window.
      else if (e.type === "system" && e.subtype === "init" && (initAt = initAt || Date.now()) && (logServers(e.mcp_servers), true)) init = { commands: Array.isArray(e.slash_commands) ? e.slash_commands : [], fast: e.fast_mode_state || null, fastWhy: e.fast_mode_disabled_reason || null };
      else if (e.type === "rate_limit_event") rate = e.rate_limit_info;
      // A step finished: what it showed (a command's output, a search's results, the lines an edit changed), so the
      // room can open it, as Claude Code opens its own.
      else if (onStep && e.type === "user") {
        for (const part of e.message?.content || []) {
          if (part.type !== "tool_result" || !open.has(part.tool_use_id)) continue;
          const t = open.get(part.tool_use_id);
          open.delete(part.tool_use_id);
          try { onStep(part.tool_use_id, { state: part.is_error ? "failed" : t.input.run_in_background ? "background" : "done", detail: stepDetail(t, part) }); } catch {}
          // What it does next is not this step any more: said at once, so nothing finished ever looks as if it still runs.
          if (onNote && !open.size) onNote(PHASE.thinking);
        }
      }
      else if (onNote && e.type === "assistant") {
        // A tool call says what the AI is doing right now, and what it writes between steps ("Rebuilt, running the
        // checks again") is shown as it says it, as in Claude Code: its first sentence, marked with a quote mark.
        for (const part of e.message?.content || []) {
          if (part.type === "text") {
            // Only from a person's own full Claude Code, as at home: never from work done for a client's copy or others.
            if (!full || e.parent_tool_use_id) continue;
            const first = Array.from(String(part.text || "").replace(/\s+/g, " ").trim().split(/(?<=[.!?:])\s/)[0] || "");
            if (first.length > 2) onNote(`"${first.length > 115 ? `${first.slice(0, 114).join("")}…` : first.join("")}`);
            // And all of it, kept as a running list the room shows while it works.
            if (onSaid && String(part.text || "").trim()) onSaid(String(part.text).trim());
            continue;
          }
          if (part.type !== "tool_use") continue;
          // Its own to-do list, as it changes: shown ticking off while it works, never as a step.
          if (part.name === "TodoWrite") { if (onTodos && Array.isArray(part.input?.todos)) onTodos(part.input.todos); continue; }
          // How its answer is handed over, not something it did: the answer shows forming instead.
          if (part.name === "StructuredOutput") continue;
          const where = String(part.input?.file_path || part.input?.path || "");
          // The path inside the project when it is in it (src/booking/StaffPicker.tsx), else the file's name alone.
          const inside = where && where.toLowerCase().startsWith(String(cwd).toLowerCase()) ? where.slice(String(cwd).length).replace(/^[/\\]+/, "").replace(/\\/g, "/") : "";
          const file = inside && inside.length <= 80 ? inside : where.split(/[/\\]/).pop();
          const { note, kind, cmd } = toolStep(part, file, where);
          onNote(note);
          if (onStep && part.id && note !== "reading what it knows") {
            open.set(part.id, { note, name: part.name, input: part.input || {}, file });
            try { onStep(part.id, { text: note, kind, cmd, state: "running" }); } catch {}
          }
        }
      }
    });
    let finished = false;
    // Read for as long as anything writes to it, even after the run is done, so a program left running never blocks on
    // a full pipe or fails writing to a closed one; what comes after the run is not kept.
    child.stdout.on("data", (d) => { if (!finished) lines.push(d); });
    child.stderr.on("data", (d) => { if (!finished && err.length < 4000) err += d; });
    child.on("error", (e) => { clearTimeout(timer); reject(e); });
    // Done when Claude itself has exited, not when its output closes: a program it left running in the background holds
    // its output open, so waiting for that would wait as long as the program runs. A moment after it exits, for the
    // last of its output to be read, the run is finished, once.
    const finish = (code) => { if (finished) return; finished = true; if (lingering.size) look(); return Promise.allSettled(looks).then(() => {
      clearTimeout(timer);
      lines.end();
      const procs = [...seen.values()];
      if (ended) return reject(Object.assign(new Error(ended), { procs }));
      // Asked for Auto or Bypass on an account or model that cannot use it (an organisation can turn Bypass off): said
      // so, so the run is tried again without it.
      const noAuto = (full?.mode === "auto" || full?.mode === "bypass") && (full.mode === "auto" ? /auto/i : /bypass/i).test(`${err} ${result?.is_error ? result.result || "" : ""}`)
        && /not (available|supported|enabled)|unavailable|unsupported|requires|disabled/i.test(`${err} ${result?.result || ""}`)
        && (!result || result.is_error);
      if (noAuto) return reject(Object.assign(new Error(`${full.mode} mode is not available here`), { noAuto: true }));
      // A session that is gone (deleted, or never written) cannot be picked up: said so, so the request starts a new one.
      if (session?.resume && (!result || result.is_error) && /no conversation found with session id/i.test(`${err} ${result?.result || ""}`)) {
        return reject(Object.assign(new Error("that session could not be picked up"), { noSession: true }));
      }
      if ((!result && saysSignedOut(err)) || (result?.is_error && saysSignedOut(result.result))) return reject(Object.assign(new Error(SIGNED_OUT), { signedOut: true, procs }));
      if (!result) {
        log(`claude exited ${code} without a result: ${err.slice(0, 300)}`);
        return reject(new Error("Claude Code did not answer. See the runner log."));
      }
      resolve({ ...result, wall_ms: Date.now() - started, limits: claudeLimits(rate), init, procs });
    }); };
    child.on("close", (code) => finish(code));
    child.on("exit", (code) => setTimeout(() => finish(code), 1500));
    // A child that dies before it has read the whole prompt must not take the connection down with it.
    child.stdin.on("error", () => {});
    child.stdin.end(prompt);
  });
}

// Output arrives a line at a time, each line one event: every whole line that is JSON goes to onEvent, blank and
// other lines are passed over, and a last line with no end is read when the output ends.
export function lineReader(onEvent) {
  let rest = "";
  const take = (line) => {
    if (!line.trim()) return;
    let e;
    try { e = JSON.parse(line); } catch { return; }
    onEvent(e);
  };
  return {
    push(d) {
      rest += d;
      let at;
      while ((at = rest.indexOf(String.fromCharCode(10))) !== -1) {
        const line = rest.slice(0, at);
        rest = rest.slice(at + 1);
        try { take(line); } catch {}
      }
    },
    end() { try { take(rest); } catch {} rest = ""; },
  };
}

// The plan's limits as Longtable shows them: each window's use in percent and when it resets.
export function claudeLimits(rate) {
  if (!rate) return null;
  const names = { five_hour: "5-hour", seven_day: "weekly" };
  const windows = Object.entries(rate.unifiedWindows || {}).map(([k, w]) => ({
    // A week counted for one model alone arrives as seven_day_<model>.
    name: names[k] || (k.startsWith("seven_day_") ? `weekly ${k.slice(10).replace(/_/g, " ")}` : k.replace(/_/g, " ")),
    used: Math.round((w.utilization ?? 0) * 100),
    resets: w.resetsAt ? new Date(w.resetsAt * 1000).toISOString() : null,
  }));
  return { ai: "claude", plan: null, status: rate.status === "rejected" ? "limited" : "allowed", windows };
}
