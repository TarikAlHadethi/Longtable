// The connection keeps itself up to date, so nobody ever has to disconnect and connect again for a new version.
//
// Longtable says which version every connection should run (`runner_release`); the connection never takes whatever
// is newest on npm, so a version reaches people only when Longtable says so, and a version somebody else published
// is never installed. That exact version comes from the npm registry, checked against the registry's own sha512
// fingerprint, unpacked by this file (no tools needed), and put in place of ~/.longtable/app only between jobs. Then
// the connection starts again on it: under launchd or systemd by stopping with a failure code, so they start it
// again; anywhere else by starting the new copy itself and stopping.

import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { home, log, readConfig } from "./store.mjs";

export const REGISTRY = (process.env.LONGTABLE_REGISTRY || "https://registry.npmjs.org").replace(/\/+$/, "");
const NAME = "longtable";
const MAX_TARBALL = 8 * 1024 * 1024;
const appDir = () => join(home, "app");

export function versionOf(dir) {
  try { return JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).version || null; } catch { return null; }
}
// The version this code itself is.
export const ownDir = () => dirname(dirname(fileURLToPath(import.meta.url)));
export const ownVersion = () => versionOf(ownDir());

// Whether version a is newer than b (plain numbers only: 0.1.20; anything else is never newer).
export function newer(a, b) {
  const p = (v) => (/^\d+\.\d+\.\d+$/.test(String(v || "")) ? String(v).split(".").map(Number) : null);
  const x = p(a);
  const y = p(b);
  if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

// The files in an npm tarball (a gzipped tar): regular files only, by name. Long names (pax and GNU) are read; links,
// devices and anything else are skipped.
export function untar(gz) {
  const buf = gunzipSync(gz);
  const files = [];
  let pos = 0;
  let longName = null;
  const str = (b) => b.toString("utf8").replace(/\0[\s\S]*$/, "");
  while (pos + 512 <= buf.length) {
    const head = buf.subarray(pos, pos + 512);
    if (head.every((b) => b === 0)) break;
    const size = parseInt(str(head.subarray(124, 136)).trim() || "0", 8);
    const mode = parseInt(str(head.subarray(100, 108)).trim() || "644", 8);
    if (!Number.isFinite(size) || size < 0) throw new Error("a broken tar header");
    const type = String.fromCharCode(head[156] || 48);
    const prefix = str(head.subarray(345, 500));
    let name = longName ?? (prefix ? `${prefix}/${str(head.subarray(0, 100))}` : str(head.subarray(0, 100)));
    const body = buf.subarray(pos + 512, pos + 512 + size);
    if (body.length < size) throw new Error("a tar cut short");
    pos += 512 + Math.ceil(size / 512) * 512;
    longName = null;
    if (type === "x") { const m = body.toString("utf8").match(/(?:^|\n)\d+ path=([^\n]*)\n/); if (m) longName = m[1]; continue; }
    if (type === "L") { longName = str(body); continue; }
    if (type === "0" || type === "\0" || type === "7") files.push({ name, data: Buffer.from(body), exec: (mode & 0o111) !== 0 });
  }
  return files;
}

// Only the connection's own parts, at plain paths inside the package: never anything outside it.
export function keepFile(name) {
  if (!name.startsWith("package/")) return null;
  const rel = name.slice("package/".length);
  if (!rel || rel.includes("\\") || rel.includes("\0") || rel.split("/").some((p) => p === ".." || p === "." || p === "")) return null;
  if (rel === "package.json" || rel === "README.md" || /^(bin|src)\/[A-Za-z0-9._/-]+$/.test(rel)) return rel;
  return null;
}

// One exact version of one package from the registry, checked against the registry's own sha512 fingerprint and
// found where the registry keeps that package. Returns the files of its tarball.
export async function fetchChecked(name, version, max = MAX_TARBALL) {
  const metaRes = await fetch(`${REGISTRY}/${name.replace("/", "%2f")}/${version}`, { headers: { accept: "application/json" } });
  if (!metaRes.ok) throw new Error(`the registry has no ${name} ${version} yet (${metaRes.status})`);
  const meta = await metaRes.json();
  const tarball = meta?.dist?.tarball;
  const integrity = String(meta?.dist?.integrity || "");
  if (meta?.name !== name || meta?.version !== version) throw new Error("the registry answered for something else");
  if (typeof tarball !== "string" || !tarball.startsWith(`${REGISTRY}/${name}/-/`)) throw new Error("the package is not where the registry keeps it");
  const want = integrity.match(/^sha512-([A-Za-z0-9+/=]+)$/)?.[1];
  if (!want) throw new Error("the registry gave no sha512 fingerprint");
  const res = await fetch(tarball);
  if (!res.ok) throw new Error(`could not download ${name} ${version} (${res.status})`);
  const gz = Buffer.from(await res.arrayBuffer());
  if (gz.length > max) throw new Error("the package is far bigger than it should be");
  if (createHash("sha512").update(gz).digest("base64") !== want) throw new Error("the download does not match the registry's fingerprint");
  return untar(gz);
}

// Fetch that exact version of the connection, keeping only its own parts. Returns its files.
export async function fetchRelease(version) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`not a version: ${version}`);
  const files = [];
  for (const f of await fetchChecked(NAME, version)) { const rel = keepFile(f.name); if (rel) files.push({ rel, data: f.data }); }
  const pkg = files.find((f) => f.rel === "package.json");
  if (!pkg || JSON.parse(pkg.data.toString("utf8")).version !== version) throw new Error("the package says it is another version");
  if (!files.some((f) => f.rel === "bin/longtable.mjs")) throw new Error("the package has no connection in it");
  return files;
}

// Put a version's files in place of ~/.longtable/app, all at once: written beside it first, then swapped.
export function installRelease(files) {
  const app = appDir();
  const next = join(home, "app-next");
  const old = join(home, `app-old-${Date.now()}`);
  rmSync(next, { recursive: true, force: true });
  for (const f of files) {
    const to = normalize(join(next, ...f.rel.split("/")));
    if (!to.startsWith(next + sep)) throw new Error("a file would land outside the connection's folder");
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, f.data);
  }
  if (existsSync(app)) renameSync(app, old);
  try {
    renameSync(next, app);
  } catch (e) {
    if (existsSync(old)) renameSync(old, app);
    throw e;
  }
  rmSync(old, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  return join(app, "bin", "longtable.mjs");
}

// A connection started from somewhere else (an older copy, a cache) runs the newer copy in ~/.longtable/app instead.
export function handOffTo() {
  const target = join(appDir(), "bin", "longtable.mjs");
  if (normalize(ownDir()) === normalize(appDir()) || !existsSync(target)) return null;
  return newer(versionOf(appDir()), ownVersion()) ? target : null;
}

// Start again on the new copy. launchd and systemd start the connection again when it stops with a failure code;
// Windows' task, or a connection started by hand, has nobody to do that, so it starts the new copy itself.
export function restartOnNew(bin) {
  const supervised = (process.platform === "darwin" && process.env.XPC_SERVICE_NAME === "chat.longtable.connection")
    || (process.platform === "linux" && !!process.env.INVOCATION_ID);
  // The new one must not mistake this one for a rival and end it (and on Windows, every program it started).
  rmSync(join(home, "runner.pid"), { force: true });
  if (supervised) { log("update: starting again under the system's service on the new version"); process.exit(75); }
  const child = spawn(process.execPath, [bin, "run"], { detached: true, stdio: "ignore", windowsHide: true, env: process.env });
  child.unref();
  log(`update: started the new version (${child.pid}); this one stops`);
  process.exit(0);
}

// Whether there is a version to move to, and if so move to it: fetched, checked and put in place. The caller has
// stopped taking new jobs and waits for the ones running before it calls this.
export async function updateTo(want) {
  const have = ownVersion();
  if (!want || !newer(want, have)) return null;
  log(`update: ${have} -> ${want}`);
  const files = await fetchRelease(want);
  return installRelease(files);
}

// Installed as the Claude Code plugin: updates come only through where the plugin came from, never npm. Claude Code
// does not refresh a plugin from a marketplace outside Anthropic's by itself, so the connection asks it to
// (`updateThroughPlugin`), and the newer plugin's own `setup --plugin` puts its copy in place.
export const updatesFromPlugin = () => readConfig().updates === "plugin";

// Where Claude Code keeps the installed Longtable plugin: its id (longtable@<marketplace>), version and folder.
export function installedPlugin(claudeHome) {
  claudeHome ??= process.env.CLAUDE_CONFIG_DIR || join(process.env.USERPROFILE || process.env.HOME || "", ".claude");
  try {
    const all = JSON.parse(readFileSync(join(claudeHome, "plugins", "installed_plugins.json"), "utf8")).plugins ?? {};
    const id = Object.keys(all).find((k) => k.split("@")[0] === "longtable");
    const at = id && [...all[id]].sort((a, b) => (newer(a.version, b.version) ? -1 : 1))[0];
    return at ? { id, marketplace: id.split("@")[1], version: at.version, path: at.installPath } : null;
  } catch { return null; }
}

// Asks Claude Code itself to bring the plugin up to `want` (its marketplace refreshed, then the plugin), and starts
// the newer plugin's setup, which moves this connection onto it. Nothing is downloaded but by Claude Code.
export async function updateThroughPlugin(want, claude, { run = runQuiet, start = startApart, claudeHome } = {}) {
  const before = installedPlugin(claudeHome);
  if (!before) throw new Error("the Longtable plugin is not installed in Claude Code");
  if (newer(want, before.version)) {
    await run(claude, ["plugin", "marketplace", "update", before.marketplace]);
    await run(claude, ["plugin", "update", before.id]);
  }
  const now = installedPlugin(claudeHome);
  if (!now || newer(want, now.version)) throw new Error(`the plugin is still ${now?.version ?? "missing"}; its marketplace has no ${want} yet`);
  const bin = join(now.path, "connect", "bin", "longtable.mjs");
  if (!existsSync(bin)) throw new Error("the plugin has no connection in it");
  log(`update: the plugin is ${now.version}; its setup moves this connection`);
  start(process.execPath, [bin, "setup", "--plugin"]);
  return now.version;
}
function runQuiet(cmd, args) {
  return new Promise((ok, fail) => {
    let err = "";
    const p = spawn(cmd, args, { windowsHide: true, stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, LONGTABLE_RUN: "1" } });
    p.stderr.on("data", (d) => { if (err.length < 4000) err += d; });
    const t = setTimeout(() => p.kill(), 5 * 60 * 1000);
    p.on("error", (e) => { clearTimeout(t); fail(e); });
    p.on("close", (code) => { clearTimeout(t); code === 0 ? ok() : fail(new Error(`claude ${args.slice(0, 2).join(" ")} said: ${err.trim().split("\n").pop() || code}`)); });
  });
}
// Started so that ending this connection (with its whole tree, on Windows) does not end it too: through cmd's own
// start, which leaves it with no living parent, or as a process group of its own elsewhere.
function startApart(cmd, args) {
  const p = process.platform === "win32"
    ? spawn("cmd.exe", ["/d", "/c", "start", '""', "/b", cmd, ...args], { detached: true, stdio: "ignore", windowsHide: true, windowsVerbatimArguments: false })
    : spawn(cmd, args, { detached: true, stdio: "ignore" });
  p.unref();
}
