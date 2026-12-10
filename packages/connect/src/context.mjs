// What a person's own Claude knows and keeps on their own computer, laid beside a job for it.

import { existsSync, linkSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { isAbsolute, join, normalize, relative, resolve } from "node:path";
import { fileFolder, neverCommit, safeTable } from "./repo.mjs";
import { tableSessionIds } from "./sessions.mjs";
import { claudeHome } from "./extras.mjs";
import { cut, hideSecrets, home, log, writeWhole } from "./store.mjs";

const NL = String.fromCharCode(10);

// What makes a person's AI at the table the same Claude they talk to at home: their standing instructions and the
// memory their Claude keeps for this project. Longtable never opens or reads them (the Anthropic Software Directory
// Policy forbids software reading Claude's memory or chat history). It makes a Claude Code settings folder of its own
// for the run, holding only hard links to those files, and points Claude Code at it (CLAUDE_CONFIG_DIR): Claude Code
// itself loads them, as it does at home. Only file names are listed here, never their contents. The memory is the one
// kept for the person's own folder, linked under the folder this job works in (a clean copy, or a worktree), so it
// loads there. No settings, hooks, MCP servers or skills of theirs come with it: a run in this folder has only the
// tools the connection gives it, and reads nothing outside its own folder (proven by tests/local/remembers).
export const remembersRoot = () => join(home, "claude-home");
export const memorySlug = (folder) => resolve(folder).replace(/[^a-zA-Z0-9]/g, "-");
export function remembers(seat, cwd, jobId) {
  if (seat.kind !== "claude") return null;
  const dir = join(remembersRoot(), String(jobId).replace(/[^a-zA-Z0-9-]/g, "").slice(0, 60) || "job");
  try {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    let linked = 0;
    const link = (from, to) => {
      try { if (statSync(from).isFile()) { linkSync(from, to); linked++; } } catch (e) { if (e.code !== "ENOENT") log(`a file of what their Claude knows could not be linked for this job: ${e.code || e.message}`); }
    };
    link(join(claudeHome(), "CLAUDE.md"), join(dir, "CLAUDE.md"));
    const folder = seat.folder || fileFolder(seat.source);
    if (folder) {
      const from = join(claudeHome(), "projects", memorySlug(folder), "memory");
      let names = [];
      try { names = readdirSync(from).filter((f) => f.endsWith(".md")).slice(0, 400); } catch {}
      // Under the folder the run starts in, and under their own folder too: Claude Code keeps a git worktree's memory
      // with its main repository's, and the checkout a job runs in is a worktree of their repository.
      for (const at of new Set([memorySlug(cwd), memorySlug(folder)])) {
        if (!names.length) break;
        const to = join(dir, "projects", at, "memory");
        mkdirSync(to, { recursive: true });
        const was = linked;
        for (const f of names) link(join(from, f), join(to, f));
        if (at !== memorySlug(cwd)) linked = was;
      }
    }
    return { dir, linked };
  } catch (e) {
    log(`what their Claude knows could not be laid out for this job: ${e.message}`);
    try { rmSync(dir, { recursive: true, force: true }); } catch {}
    return null;
  }
}
export function forgetRemembers(r) { if (r?.dir) { try { rmSync(r.dir, { recursive: true, force: true }); } catch {} } }

// Where a job's own things are laid beside the code (attachments, pointed places, handouts), never committed.
export const YOURS = ".longtable-yours";
// Where Claude Code keeps the sessions it ran in a folder.
const sessionsDir = (folder) => join(claudeHome(), "projects", resolve(folder).replace(/[^a-zA-Z0-9]/g, "-"));
// The kinds of job that are a person's own request to their own AI, and so carry on the chat's session.
export const SESSION_KINDS = new Set(["look", "work", "answer", "plan"]);
// A session can only be picked up while Claude Code still has it (the person may have cleared it).
export const sessionOnDisk = (folder, id) => { try { return statSync(join(sessionsDir(folder), `${id}.jsonl`)).isFile(); } catch { return false; } };
// The person's own Claude Code sessions in this folder (never a table's), each with its size, to tell afterwards whether
// one was written to while a run worked.
export function folderSessions(folder) {
  const tables = tableSessionIds();
  const out = new Map();
  try { for (const f of readdirSync(sessionsDir(folder))) if (f.endsWith(".jsonl") && !tables.has(f.slice(0, -6))) out.set(f, statSync(join(sessionsDir(folder), f)).size); } catch {}
  return out;
}
export const sessionsGrew = (before, folder) => !!before && [...folderSessions(folder)].some(([f, size]) => before.get(f) !== size);

// Whether one of the person's own Claude Code sessions (not a table's) was at work in this folder in the last two
// minutes: then two Claudes are changing the same files, which is worth saying, not stopping.
export function folderBusy(folder, withinMs = 120000) {
  const tables = tableSessionIds();
  try {
    return readdirSync(sessionsDir(folder)).some((f) => f.endsWith(".jsonl") && !tables.has(f.slice(0, -6))
      && Date.now() - statSync(join(sessionsDir(folder), f)).mtimeMs < withinMs);
  } catch { return false; }
}

// Where a handout's HTML is left for this job to open when it needs it: beside the attachments, never committed. Named
// by its path inside the working folder, or whole when it sits beside their own folder.
export function handoutPlace(seat, folder, handed, dir) {
  return {
    write(name, text) {
      if (seat.source && !folder) neverCommit(seat.table_id, YOURS);
      const at = join(handed, YOURS, "handouts");
      mkdirSync(at, { recursive: true });
      writeFileSync(join(at, name), text);
      const file = join(at, name);
      const rel = relative(dir, file);
      return rel && !rel.startsWith("..") && !isAbsolute(rel) ? rel.split(/[\\/]/).join("/") : file;
    },
  };
}
// Each person's AI keeps its own short notes on that person's computer. They are what makes one person's AI differ
// from another's on the same model: what it has learned here, in its own words. They never leave this computer.
const mindFile = (tableId) => join(home, "minds", `${safeTable(tableId)}.md`);
export function mind(tableId) {
  try { return readFileSync(mindFile(tableId), "utf8").trim(); } catch { return ""; }
}
export function remember(tableId, text) {
  const line = cut(hideSecrets(String(text || "")).replace(/\s+/g, " ").trim(), 300);
  if (line.length < 12) return;
  mkdirSync(join(home, "minds"), { recursive: true });
  const kept = mind(tableId).split(NL).filter(Boolean).slice(-39);
  writeWhole(mindFile(tableId), [...kept, `- ${new Date().toISOString().slice(0, 10)}: ${line}`].join(NL) + NL);
}

// Keep only sources that are real files inside the copy, written relative to it.
export function cleanSources(dir, sources) {
  const out = [];
  for (const s of sources || []) {
    if (typeof s !== "string" || !s.trim()) continue;
    let p = s.trim().replace(/^\.\//, "");
    if (isAbsolute(p)) p = relative(dir, p);
    p = normalize(p).replace(/\\/g, "/");
    // On Windows and macOS ".LONGTABLE-YOURS" is the same folder, so the person's own is matched in any letter case.
    if (p.startsWith("..") || isAbsolute(p) || p.toLowerCase().startsWith(YOURS)) continue;
    if (existsSync(join(dir, p)) && !out.includes(p)) out.push(p);
  }
  return out.slice(0, 6);
}

