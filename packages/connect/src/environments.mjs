// The person's Claude Code environments: the folders they work in with Claude Code, found from Claude Code's own
// history (~/.claude/projects/<folder>/<session>.jsonl, each session noting the folder it ran in). Only a short id,
// the folder's name and where it sits (home written as ~) ever leave this computer, so a table can ask "Where should
// it work?"; the full path stays here, looked up again by id.

import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { claudeHome } from "./extras.mjs";
import { home } from "./store.mjs";

const same = (p) => (process.platform === "win32" ? resolve(p).toLowerCase() : resolve(p));
export const envId = (path) => createHash("sha256").update(same(path)).digest("hex").slice(0, 16);
const tilde = (p) => {
  const h = homedir();
  return same(p).startsWith(same(h)) ? "~" + resolve(p).slice(h.length).replace(/\\/g, "/") : resolve(p).replace(/\\/g, "/");
};

// The folder a session file says it ran in, from its first lines only.
function cwdOf(file) {
  let fd;
  try {
    fd = openSync(file, "r");
    const buf = Buffer.alloc(64 * 1024);
    const n = readSync(fd, buf, 0, buf.length, 0);
    const m = buf.subarray(0, n).toString("utf8").match(/"cwd":"((?:[^"\\]|\\.)*)"/);
    return m ? JSON.parse(`"${m[1]}"`) : null;
  } catch { return null; } finally { if (fd !== undefined) closeSync(fd); }
}

// When the session was last used: the last time written in it (a file's own date moves when the app merely opens it).
function lastUsed(file, size) {
  let fd;
  try {
    fd = openSync(file, "r");
    const len = Math.min(size, 16 * 1024);
    const buf = Buffer.alloc(len);
    readSync(fd, buf, 0, len, size - len);
    const all = [...buf.toString("utf8").matchAll(/"timestamp":"([0-9T:.\-]+Z)"/g)];
    const t = all.length ? Date.parse(all[all.length - 1][1]) : NaN;
    return Number.isFinite(t) ? t : null;
  } catch { return null; } finally { if (fd !== undefined) closeSync(fd); }
}

// Never offered: the home folder itself, a drive, Longtable's own folder, temporary folders, Claude Code's worktrees.
function offered(path) {
  const p = same(path);
  if (p === same(homedir()) || p === same(home) || p.startsWith(same(home) + sep)) return false;
  if (p.startsWith(same(tmpdir()))) return false;
  if (/^[a-z]:\\?$/i.test(path) || path === "/") return false;
  if (/[\\/]\.claude[\\/]worktrees[\\/]/i.test(path)) return false;
  // An app's own working folders (the Claude app's scratch spaces live in AppData).
  if (/[\\/]AppData[\\/]/i.test(path) || /[\\/]Library[\\/]Application Support[\\/]/.test(path)) return false;
  return true;
}

// Newest first, at most 60. `made` adds folders Longtable made for the person that have no session yet.
export function findEnvironments(made = []) {
  const root = join(claudeHome(), "projects");
  const seen = new Map();
  let dirs = [];
  try { dirs = readdirSync(root); } catch {}
  for (const d of dirs) {
    let files = [];
    try { files = readdirSync(join(root, d)).filter((f) => f.endsWith(".jsonl")).map((f) => { const st = statSync(join(root, d, f)); return { f: join(root, d, f), t: st.mtimeMs, size: st.size }; }); } catch { continue; }
    files.sort((a, b) => b.t - a.t);
    for (const { f, size } of files.slice(0, 3)) {
      const cwd = cwdOf(f);
      const t = lastUsed(f, size) || 0;
      if (!cwd || !offered(cwd)) continue;
      const key = same(cwd);
      if (!seen.has(key) || seen.get(key).t < t) seen.set(key, { path: resolve(cwd), t });
      break;
    }
  }
  for (const path of made) if (!seen.has(same(path))) seen.set(same(path), { path: resolve(path), t: Date.now() });
  return [...seen.values()]
    .filter((e) => { try { return statSync(e.path).isDirectory(); } catch { return false; } })
    .sort((a, b) => b.t - a.t)
    .slice(0, 60)
    .map((e) => ({ id: envId(e.path), name: basename(e.path), where: tilde(dirname(e.path)), git: existsSync(join(e.path, ".git")),
      at: new Date(e.t).toISOString(), path: e.path }));
}

// What goes to Longtable: everything but the full path.
export const reported = (envs) => envs.map(({ path, ...rest }) => rest);

// A new environment, made where most of theirs already live (else ~/Projects), as a git repository with one empty
// commit so teammates' AIs can read it from the start. A name already taken gets " 2", " 3"...
export function makeEnvironment(name, envs) {
  const clean = String(name || "").replace(/[^A-Za-z0-9 ._-]/g, "").trim();
  if (!clean || clean === "." || clean === "..") throw new Error("the new environment needs a plain name");
  const counts = new Map();
  for (const e of envs) { const p = dirname(e.path); if (same(p) !== same(homedir())) counts.set(p, (counts.get(p) || 0) + 1); }
  const parent = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || join(homedir(), "Projects");
  let folder = join(parent, clean);
  for (let i = 2; existsSync(folder); i++) folder = join(parent, `${clean} ${i}`);
  mkdirSync(folder, { recursive: true });
  const git = (args) => spawnSync("git", ["-C", folder, ...args], { windowsHide: true, encoding: "utf8" });
  if (git(["init", "-q"]).status === 0) {
    git(["-c", "user.name=Longtable", "-c", "user.email=hello@longtable.chat", "commit", "-q", "--allow-empty", "-m", "A new environment"]);
  }
  return folder;
}
