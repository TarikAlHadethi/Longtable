// How much room Longtable takes on this computer, kept under a budget by itself.
//
// Everything lives in ~/.longtable. Most of it is shared and reused (one checkout per project, files fetched once), but
// some of it only ever grows unless something tidies it: old checkouts, fetched attachments, videos made into pictures.
// This counts it (each file once, however many links it has) and, over the budget, takes away what is cheapest to make
// again, oldest first: never the programs Longtable runs on, never a checkout a job is using, never work that is not
// pushed (a work checkout's folder goes; its branch stays).
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { home, log, readConfig } from "./store.mjs";
import { tidyTrees } from "./repo.mjs";

const GB = 1024 ** 3;
const DAY = 24 * 3600 * 1000;

// The budget: 10 GB unless the person set their own (`longtable storage <GB>`, kept in the config) or a test does.
export function budget() {
  const env = Number(process.env.LONGTABLE_STORAGE_GB);
  if (env > 0) return env * GB;
  let set = 0;
  try { set = Number(readConfig()?.storageGB); } catch {}
  return (set > 0 ? set : 10) * GB;
}

// The bytes under a folder: links never followed, a file with several hard links counted once.
export function sizeOf(dir, seen = new Set()) {
  let total = 0;
  let names;
  try { names = readdirSync(dir); } catch { return 0; }
  for (const n of names) {
    const p = join(dir, n);
    let s;
    try { s = lstatSync(p); } catch { continue; }
    if (s.isSymbolicLink()) continue;
    if (s.isDirectory()) { total += sizeOf(p, seen); continue; }
    const id = `${s.dev}:${s.ino}`;
    if (s.nlink > 1 && s.ino) { if (seen.has(id)) continue; seen.add(id); }
    total += s.size;
  }
  return total;
}

// The newest change anywhere near the top of a folder: how long since it was last used.
function lastUsed(dir) {
  let t = 0;
  try { t = statSync(dir).mtimeMs; for (const n of readdirSync(dir)) { try { t = Math.max(t, statSync(join(dir, n)).mtimeMs); } catch {} } } catch {}
  return t;
}

// What earlier versions left behind and nothing uses any more: the browser window removed in November, the old
// per-table reading copies, and per-table copies only a client's copy still uses, once quiet for two weeks.
export function leftovers(now = Date.now()) {
  const gone = [];
  const drop = (p) => { try { rmSync(p, { recursive: true, force: true }); gone.push(p); } catch (e) { log(`could not remove ${p}: ${e.message}`); } };
  for (const old of ["browser", "look"]) { try { statSync(join(home, old)); drop(join(home, old)); } catch {} }
  for (const place of ["copies", "work"]) {
    let names = [];
    try { names = readdirSync(join(home, place)); } catch {}
    for (const n of names) {
      const dir = join(home, place, n);
      if (now - lastUsed(dir) <= 14 * DAY) continue;
      // A client's copy keeps commits it could not push under refs/longtable/: such a folder is never removed.
      if (place === "copies" && existsSync(join(dir, ".git"))) {
        let held = "x";
        try { held = execFileSync("git", ["--git-dir", join(dir, ".git"), "for-each-ref", "--format=%(refname)", "refs/longtable/"], { windowsHide: true, stdio: ["ignore", "pipe", "ignore"], timeout: 60000 }).toString().trim(); } catch {}
        if (held) continue;
      }
      drop(dir);
    }
  }
  return gone;
}

// Folders whose contents are made again whenever they are needed: oldest goes first when over the budget.
const REMAKEABLE = [join("media", "seen"), join("media", "files"), join("media", "links")];

// Brings the total under the budget, cheapest first. Returns what it used before and after, in bytes.
export function keepToBudget(repos, { limit = budget(), now = Date.now(), inUse = null } = {}) {
  const before = sizeOf(home);
  let used = before;
  if (used <= limit) return { before, after: used, limit };
  // 1. What is fetched or made again on demand, oldest first, until under the budget.
  const kept = [];
  for (const place of REMAKEABLE) {
    let names = [];
    try { names = readdirSync(join(home, place)); } catch {}
    for (const n of names) kept.push({ p: join(home, place, n), t: lastUsed(join(home, place, n)) });
  }
  kept.sort((a, b) => a.t - b.t);
  for (const k of kept) {
    if (used <= limit) break;
    const size = sizeOf(k.p);
    try { rmSync(k.p, { recursive: true, force: true }); used -= size; } catch {}
  }
  // 2. Checkouts not in use: reading ones at once, working ones' folders (their branches stay).
  if (used > limit) {
    try { tidyTrees(repos, { quietDays: 0, readHours: 0, now, ...(inUse ? { inUse } : {}) }); } catch (e) { log(`could not tidy checkouts to make room: ${e.message}`); }
    used = sizeOf(home);
  }
  if (used > limit) log(`Longtable uses ${(used / GB).toFixed(1)} GB here, over its ${(limit / GB).toFixed(0)} GB; what is left is in use or Longtable's own programs`);
  return { before, after: used, limit };
}

// For the AI window: megabytes used and the budget.
export const storageReport = (used, limit = budget()) => ({ used: Math.round(used / 1024 ** 2), budget: Math.round(limit / 1024 ** 2) });
