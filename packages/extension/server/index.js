// The Longtable extension for Claude. Each time Claude starts, it makes sure this computer's background connection
// is set up and running: linked to the person's Longtable account (their browser asks them once), on Claude Code's
// own sign-in, started with the computer. Then each table on longtable.chat asks which environment the AI works in.
//
// The extension runs inside Claude's own process, which cannot be borrowed as a standalone Node (it opens files in
// Claude instead), so the connection runs on the Node already on this computer, or, when there is none, on an
// official Node fetched once from nodejs.org and checked against the fingerprint written below.
//
// It also answers Claude through MCP with two tools: whether Longtable is set up, and linking again.

"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const https = require("https");
const crypto = require("crypto");
const { spawn, spawnSync } = require("child_process");

const APP = "https://longtable.chat";
const HOME = path.join(os.homedir(), ".longtable");
const LOG = path.join(HOME, "extension.log");
const CONNECT = path.join(__dirname, "connect", "bin", "longtable.mjs");
const VERSION = require("../manifest.json").version;

// Official Node 22, fetched only when the computer has no Node 20 or newer. Fingerprints from nodejs.org's
// SHASUMS256.txt for this release.
const NODE = "v22.23.5";
const NODE_SHA = {
  "win32-x64": ["zip", "4a191082e9706866830379d577d2cc8a50c776fcd9436a8d061b063ed0d9a0e3"],
  "win32-arm64": ["zip", "c1856817f611738c77534efbff8a5a17990593eab24046bc8d2c23a77a160d13"],
  "darwin-arm64": ["tar.gz", "e7131995759b61a0170b646010d2ad35a5d37b4cb0d471f3e8317eac6f742f3d"],
  "darwin-x64": ["tar.gz", "c53383238206b9ae4db23c5d8a63645e2e753bec8ab51a49cc81939aa64e9422"],
  "linux-x64": ["tar.gz", "c54118104acc524633b5abe106bbf44a53126ec8b4e5fa105cb92b5d7de8a1a1"],
  "linux-arm64": ["tar.gz", "8bd3dc69eee8f3f226315a80d7d1d4faccf217a4c8fae500168ac2e38f3bdba3"],
};

fs.mkdirSync(HOME, { recursive: true });
const note = (line) => { try { fs.appendFileSync(LOG, `${new Date().toISOString()} ${line}\n`); } catch {} };
const isWin = process.platform === "win32";

// A Node 20 or newer this computer already has.
function nodeVersion(bin) {
  const r = spawnSync(bin, ["-v"], { encoding: "utf8", windowsHide: true, timeout: 15000 });
  const m = /^v(\d+)\./.exec((r.stdout || "").trim());
  return m && Number(m[1]) >= 20 ? r.stdout.trim() : null;
}
function systemNode() {
  const found = [];
  const r = spawnSync(isWin ? "where" : "which", isWin ? ["node"] : ["-a", "node"], { encoding: "utf8", windowsHide: true });
  for (const l of (r.stdout || "").split(/\r?\n/)) if (l.trim()) found.push(l.trim());
  if (isWin) found.push(path.join(process.env.ProgramFiles || "C:\\Program Files", "nodejs", "node.exe"));
  else found.push("/opt/homebrew/bin/node", "/usr/local/bin/node", "/usr/bin/node");
  // A Node manager's default, when Claude was started without the shell's PATH (a Mac app usually is).
  for (const dir of [path.join(os.homedir(), ".nvm", "versions", "node"), path.join(os.homedir(), ".volta", "bin")]) {
    try { for (const v of fs.readdirSync(dir).sort().reverse()) found.push(path.join(dir, v, "bin", "node")); } catch {}
  }
  for (const bin of found) {
    // Never Claude's own program: started as Node outside the app it opens the script in Claude instead.
    if (/claude/i.test(path.basename(bin))) continue;
    if (fs.existsSync(bin) && nodeVersion(bin)) return bin;
  }
  return null;
}

function download(url, to, max = 120 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { "User-Agent": "longtable-extension" } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) { res.resume(); return download(new URL(res.headers.location, url).href, to, max).then(resolve, reject); }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`nodejs.org said ${res.statusCode}`)); }
      const out = fs.createWriteStream(to);
      const hash = crypto.createHash("sha256");
      let size = 0;
      res.on("data", (d) => { size += d.length; hash.update(d); if (size > max) { res.destroy(); reject(new Error("the download was too large")); } });
      res.pipe(out);
      out.on("finish", () => resolve(hash.digest("hex")));
      out.on("error", reject);
      res.on("error", reject);
    }).on("error", reject);
  });
}

// Official Node, kept in ~/.longtable/node/<version>, fetched once and checked before it is unpacked.
async function fetchedNode() {
  const key = `${process.platform}-${process.arch}`;
  const want = NODE_SHA[key];
  if (!want) throw new Error(`no Node is known for ${key}`);
  const dir = path.join(HOME, "node", NODE);
  const name = `node-${NODE}-${isWin ? "win" : process.platform}-${process.arch}`;
  const bin = isWin ? path.join(dir, name, "node.exe") : path.join(dir, name, "bin", "node");
  if (fs.existsSync(bin) && nodeVersion(bin)) return bin;
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${name}.${want[0]}`);
  note(`fetching Node ${NODE} from nodejs.org`);
  const got = await download(`https://nodejs.org/dist/${NODE}/${name}.${want[0]}`, file);
  if (got !== want[1]) { fs.rmSync(dir, { recursive: true, force: true }); throw new Error("the Node download did not match its fingerprint"); }
  // tar reads zip too on Windows 10 and later (it is bsdtar).
  const r = spawnSync("tar", ["-xf", file, "-C", dir], { windowsHide: true, encoding: "utf8" });
  fs.rmSync(file, { force: true });
  if (r.status !== 0 || !nodeVersion(bin)) throw new Error(`Node could not be unpacked: ${(r.stderr || "").trim().slice(0, 200)}`);
  return bin;
}

// Only one setup at a time: Claude starts its extensions more than once at launch.
function takeLock() {
  const lock = path.join(HOME, "setup.lock");
  try {
    const [pid, at] = fs.readFileSync(lock, "utf8").split(" ").map(Number);
    let alive = false;
    try { process.kill(pid, 0); alive = true; } catch {}
    if (alive && Date.now() - at < 30 * 60 * 1000) return null;
  } catch {}
  fs.writeFileSync(lock, `${process.pid} ${Date.now()}`);
  return () => { try { if (fs.readFileSync(lock, "utf8").startsWith(`${process.pid} `)) fs.rmSync(lock, { force: true }); } catch {} };
}

let lines = [];
let running = null;
function setup(now = false) {
  if (running) return running;
  running = (async () => {
    const unlock = takeLock();
    if (!unlock) { note("another setup is already running"); return; }
    try {
      const node = systemNode() || await fetchedNode();
      note(`setup ${VERSION} with ${node}`);
      lines = [];
      await new Promise((resolve) => {
        const child = spawn(node, [CONNECT, "setup", "--app", APP, ...(now ? ["--now"] : [])], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
        const take = (d) => { for (const l of String(d).split(/\r?\n/)) if (l.trim()) { lines.push(l.trim()); note(l.trim()); } };
        child.stdout.on("data", take);
        child.stderr.on("data", take);
        child.on("exit", (code) => { note(`setup ended (${code})`); resolve(); });
        child.on("error", (e) => { take(e.message); resolve(); });
      });
    } catch (e) {
      lines.push(e.message);
      note(`setup failed: ${e.message}`);
    } finally { unlock(); }
  })().finally(() => { running = null; });
  return running;
}

// --- MCP over stdin and stdout ---
const TOOLS = [
  { name: "longtable_status", description: "Says whether Longtable is set up on this computer: linked to the person's Longtable account and running in the background.", inputSchema: { type: "object", properties: {} } },
  { name: "longtable_link", description: "Links this computer to the person's Longtable account again: opens the linking page in their browser. Use when they ask to link or connect Longtable.", inputSchema: { type: "object", properties: {} } },
];
const send = (m) => process.stdout.write(JSON.stringify(m) + "\n");
const text = (id, t) => send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: t }] } });
let buf = "";
process.stdin.on("data", (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const raw = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!raw) continue;
    let m;
    try { m = JSON.parse(raw); } catch { continue; }
    if (m.method === "initialize") send({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params?.protocolVersion || "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "longtable", version: VERSION } } });
    else if (m.method === "tools/list") send({ jsonrpc: "2.0", id: m.id, result: { tools: TOOLS } });
    else if (m.method === "tools/call" && m.params?.name === "longtable_link") {
      setup(true).then(() => text(m.id, lines.join("\n") || "Done."));
    } else if (m.method === "tools/call") {
      const linked = fs.existsSync(path.join(HOME, "secrets", isWin ? "device.bin" : "device"));
      text(m.id, `${linked ? "This computer is linked to a Longtable account." : "This computer is not linked to a Longtable account yet."}${lines.length ? `\nLast setup said:\n${lines.join("\n")}` : ""}`);
    } else if (m.id !== undefined) send({ jsonrpc: "2.0", id: m.id, result: {} });
  }
});
process.stdin.on("end", () => process.exit(0));

setup();
