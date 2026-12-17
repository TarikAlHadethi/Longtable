// Undoing what a person's own AI changed in their folder, for rewinding a chat (as Claude Code's rewind offers "the
// code" as well as "the conversation"). Before a run in their own folder the connection notes what every file it might
// touch held: files with changes not committed are stored as git objects (git hash-object -w: nothing is committed,
// staged or added to a branch, and git forgets them by itself in a few weeks), the rest are what the commit then holds.
// After the run it writes down each file the run changed, what it held before and what it holds now. Undoing puts each
// file back only while it still holds what the run left: a file the person changed since is kept as it is, and said.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { home, writeWhole } from "./store.mjs";

const quiet = { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" };
const git = (folder, args, input) => execFileSync("git", ["-c", "core.quotePath=false", ...args], { cwd: folder, env: quiet, windowsHide: true, input, stdio: [input == null ? "ignore" : "pipe", "pipe", "ignore"], timeout: 120000, maxBuffer: 256 * 1024 * 1024 });
const dir = () => join(home, "undo");
const KEEP_DAYS = 7;
const BIG = 20 * 1024 * 1024; // a file this big is not kept: it cannot be put back, and says so
const ID = /^[0-9a-f-]{36}$/i;

// The commit the folder is on, or null outside a repository with one.
const head = (folder) => { try { return git(folder, ["rev-parse", "--verify", "-q", "HEAD"]).toString().trim() || null; } catch { return null; } };
// What a file holds now, as git names it, or null when it is not there; "big" when too big to keep.
function blobOf(folder, path, write) {
  const file = join(folder, path);
  let s;
  try { s = statSync(file); } catch { return null; }
  if (!s.isFile()) return null;
  if (s.size > BIG) return "big";
  try { return git(folder, ["hash-object", ...(write ? ["-w"] : []), "--", path]).toString().trim(); } catch { return "big"; }
}
// What a path held in a commit, or null when it was not there.
function blobAt(folder, commit, path) {
  if (!commit) return null;
  try { return git(folder, ["rev-parse", "--verify", "-q", `${commit}:${path}`]).toString().trim() || null; } catch { return null; }
}

// Before a run: the commit, and what every changed or new file holds (kept as git objects so they can come back).
// `state` is folderState (repo.mjs): the paths git sees as changed right now.
export function snapFolder(folder, state) {
  if (!folder || !state) return null;
  const files = {};
  for (const path of state.keys()) files[path] = blobOf(folder, path, true);
  return { folder: resolve(folder), head: head(folder), files };
}

// After a run: each file it changed, what it held before and what it holds now, written down for undoing.
export function recordChanges(snap, moved, job) {
  if (!snap || !ID.test(String(job))) return 0;
  const folder = snap.folder;
  const paths = new Set(moved);
  // Work it committed itself shows as no change in git's status: the commits say which files.
  const now = head(folder);
  if (now && snap.head && now !== snap.head) {
    try { for (const p of git(folder, ["diff", "--name-only", "-z", snap.head, now]).toString().split("\0")) if (p) paths.add(p); } catch { /* a history it cannot compare: the status changes still count */ }
  }
  const changes = [];
  for (const path of paths) {
    const before = path in snap.files ? snap.files[path] : blobAt(folder, snap.head, path);
    const after = blobOf(folder, path, false);
    if (before !== after) changes.push({ path, before, after });
  }
  prune();
  if (!changes.length) return 0;
  mkdirSync(dir(), { recursive: true });
  writeWhole(join(dir(), `${job}.json`), JSON.stringify({ folder, at: Date.now(), changes }));
  return changes.length;
}

// Older than a week, a note can no longer be trusted to come back (git forgets objects nobody points at in time).
function prune() {
  try { for (const f of readdirSync(dir())) { const p = join(dir(), f); if (Date.now() - statSync(p).mtimeMs > KEEP_DAYS * 864e5) rmSync(p, { force: true }); } } catch { /* nothing noted yet */ }
}

const inside = (folder, path) => { const full = resolve(folder, path); return full.startsWith(resolve(folder) + sep) ? full : null; };

// Undoing these runs in this folder, newest first: each file goes back to what it held before, while it still holds what
// the run left. Returns what was put back and what was kept because it changed since (or could not come back).
export function undoRuns(folder, jobs) {
  const notes = [];
  for (const j of jobs || []) {
    if (!ID.test(String(j))) continue;
    try { const n = JSON.parse(readFileSync(join(dir(), `${j}.json`), "utf8")); if (n && resolve(n.folder).toLowerCase() === resolve(folder).toLowerCase()) notes.push({ j, ...n }); } catch { /* that run changed nothing here */ }
  }
  notes.sort((a, b) => b.at - a.at);
  const undone = [];
  const kept = [];
  for (const n of notes) {
    for (const c of n.changes || []) {
      const file = inside(folder, c.path);
      if (!file || c.before === "big" || c.after === "big") { kept.push(c.path); continue; }
      if (blobOf(folder, c.path, false) !== c.after) { kept.push(c.path); continue; }
      try {
        if (c.before == null) unlinkSync(file);
        else { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, git(folder, ["cat-file", "blob", c.before])); }
        undone.push(c.path);
      } catch { kept.push(c.path); }
    }
    rmSync(join(dir(), `${n.j}.json`), { force: true });
  }
  return { undone: [...new Set(undone)], kept: [...new Set(kept)].filter((p) => !undone.includes(p)) };
}

// Whether any of these runs left changes that can be undone here (the page offers the choice only then).
export const canUndo = (jobs) => (jobs || []).some((j) => ID.test(String(j)) && existsSync(join(dir(), `${j}.json`)));
