// The connection's own clean copy of the team's code: the latest main, never the person's work folder.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { constants as FS, copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { home, log } from "./store.mjs";

// Git never stops to ask for a name or password here: if this computer's saved sign-in cannot reach a repository,
// the command fails and the connection says so.
const quiet = { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" };
const git = (args, cwdOrEnv) => execFileSync("git", args, { cwd: typeof cwdOrEnv === "string" ? cwdOrEnv : undefined, env: typeof cwdOrEnv === "object" && cwdOrEnv ? cwdOrEnv : quiet, windowsHide: true, stdio: ["ignore", "pipe", "pipe"], timeout: 120000 }).toString().trim();

export function canReach(source) {
  try {
    git(["ls-remote", "--exit-code", source, "HEAD"]);
    return true;
  } catch {
    return false;
  }
}

// Given a folder or a git address, find where to copy from. For a folder: the folder's own history, which is still
// only committed work. Never whatever the folder happens to call origin: that can be somebody else's repository (a
// client's), and the team's work must never land there. Where the team shares its code is the table's repository,
// set once in Longtable. An address that cannot be reached is an error, said before anything else happens.
export function resolveSource(repo) {
  if (!repo) return null;
  if (isAddress(repo)) {
    if (!canReach(repo)) throw new Error(`This computer's git cannot open ${repo}. Sign in to git for it, or open your AI in the project's own folder and connect from there.`);
    return repo;
  }
  const folder = resolve(repo);
  if (!existsSync(join(folder, ".git"))) throw new Error(`${folder} is not a git repository`);
  return fileAddress(folder);
}

// A folder on this computer as a file:// address (file:///C:/x on Windows, file:///home/x elsewhere, where a path
// already starts with "/"), and back. Written plainly, as git takes it: spaces are not encoded.
export const fileAddress = (folder) => { const p = String(folder).replace(/\\/g, "/"); return "file://" + (p.startsWith("/") ? "" : "/") + p; };
export const fileFolder = (address) => {
  const s = String(address || "");
  if (!/^file:\/\//i.test(s)) return null;
  const p = s.replace(/^file:\/\//i, "");
  return /^\/[A-Za-z]:/.test(p) ? p.slice(1) : p;
};

export const isAddress = (s) => /^(https?:|git@|ssh:|file:)/i.test(String(s || ""));

// One repository written two ways is still one: https and ssh, with or without .git, any case in the host.
export function addressKey(a) {
  let s = String(a || "").trim();
  // A repository on this computer, as a file:// address or a plain path (what git writes for a clone of one).
  if (/^file:/i.test(s) || /^([A-Za-z]:[\\/]|\/)/.test(s)) {
    let p = s;
    if (/^file:/i.test(p)) { try { p = fileURLToPath(p); } catch { return null; } }
    // Windows paths are the same in any case; elsewhere a path's case is part of it.
    const key = resolve(p).replace(/\\/g, "/").replace(/\/+$/, "").replace(/\.git$/i, "");
    return "file:" + (process.platform === "win32" ? key.toLowerCase() : key);
  }
  if (!isAddress(s)) return null;
  s = s.replace(/^ssh:\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\//i, "$1/").replace(/^git@([^:]+):/i, "$1/").replace(/^https?:\/\/(?:[^@/]+@)?/i, "");
  s = s.replace(/\/+$/, "").replace(/\.git$/i, "");
  const [host, ...rest] = s.split("/");
  return rest.length ? `${host.toLowerCase()}/${rest.join("/").toLowerCase()}` : null;
}
export const sameAddress = (a, b) => { const x = addressKey(a); return !!x && x === addressKey(b); };

// The remotes a folder's git knows: name, address, and whether it has a push address of its own.
// Addresses as git itself resolves them, the person's own url.*.insteadOf shortcuts applied (gh:team/app).
// Read again only when the folder's git config has changed since: every job asks, some twice.
const remotesSeen = new Map();
export function remotesOf(folder) {
  let stamp = null;
  try { const st = statSync(join(folder, ".git", "config")); stamp = `${st.mtimeMs}:${st.size}`; } catch {}
  const seen = remotesSeen.get(folder);
  if (stamp && seen?.stamp === stamp) return seen.list;
  const list = readRemotes(folder);
  if (stamp) remotesSeen.set(folder, { stamp, list });
  return list;
}
function readRemotes(folder) {
  let names = [];
  try { names = git(["-C", folder, "remote"]).split(/\r?\n/).filter(Boolean); } catch { return []; }
  return names.map((name) => {
    const list = (args) => { try { return git(["-C", folder, "remote", "get-url", ...args, name]).split(/\r?\n/).filter(Boolean); } catch { return []; } };
    let pushurl = false;
    try { pushurl = git(["-C", folder, "config", "--get-all", `remote.${name}.pushurl`]) !== ""; } catch {}
    return { name, urls: [...new Set([...list(["--all"]), ...list(["--push", "--all"])])], pushurl };
  });
}

// Where a run in the person's own folder may push: only to the table's repository (any of the folder's remotes that is
// it), unless they let it push anywhere. With no table repository, nowhere. A remote with a push address of its own is
// outside git's rewrite, so when one points anywhere else, pushing is refused outright (noPush).
export function pushPlan(folder, repo, anywhere) {
  if (anywhere) return { pushTo: null, noPush: false };
  const remotes = remotesOf(folder);
  const ok = (u) => !!repo && sameAddress(u, repo);
  // Each address with and without its .git, since git is given exact addresses and refuses anything longer.
  const twins = (u) => { const bare = u.replace(/\/+$/, "").replace(/\.git$/i, ""); return [bare, `${bare}.git`]; };
  const pushTo = repo ? [...new Set([repo, ...remotes.flatMap((r) => r.urls.filter(ok))].flatMap(twins))] : [];
  return { pushTo, noPush: remotes.some((r) => r.pushurl && !r.urls.every(ok)) };
}

// The folder a connection keeps as its person's own: the one it was connected from. Connected with an address, the
// folder it ran in is kept only when it is that same project (one of its remotes is the address): an AI opened
// anywhere else has no folder of its person's to work in.
export function folderFor(repo, cwd) {
  if (!isAddress(repo)) return resolve(repo || cwd);
  try {
    if (!existsSync(join(cwd, ".git"))) return null;
    return remotesOf(cwd).some((r) => r.urls.some((u) => sameAddress(u, repo))) ? resolve(cwd) : null;
  } catch { return null; }
}

// The table's repository, when this person's connection may use it: they connected with that address, or they said
// yes to exactly that address in their AI's window (`agreed`) and their own folder's git knows it. Never on the
// table's word alone: anyone who may change settings could otherwise send this person's AI's work to any repository
// their folder can reach (a client's, named as origin). A changed address needs their yes again.
export function trustedRepo(seat, repo, agreed) {
  if (!repo || !isAddress(repo) || !addressKey(repo) || /^(https|ssh):\/\/[^/]*@/i.test(repo)) return null;
  if (sameAddress(seat.source, repo)) return repo;
  if (agreed === repo && seat.folder && remotesOf(seat.folder).some((r) => r.urls.some((u) => sameAddress(u, repo)))) return repo;
  return null;
}

// The table's repository, when the person's own folder already has it as a remote. Enough for a push they asked for from
// that folder: at home the same push would go through. Reading from it and landing branches there still need their yes.
export function knownRepo(folder, repo) {
  if (!folder || !repo || !isAddress(repo) || !addressKey(repo) || /^(https|ssh):\/\/[^/]*@/i.test(repo)) return null;
  return remotesOf(folder).some((r) => r.urls.some((u) => sameAddress(u, repo))) ? repo : null;
}

// Where this job reads the team's code from and lands its branches: the trusted table repository, else what this
// connection was connected with. Changing the table's repository takes effect without connecting again.
export function sourceFor(seat, repo, agreed) {
  const t = trustedRepo(seat, repo, agreed);
  return t && !sameAddress(seat.source, t) ? t : seat.source;
}

// Bring the copy up to the latest default branch. Symlinks are checked out as plain files, so a link in the
// repository can never point the AI at a file outside the copy.
export function freshCopy(tableId, source) {
  const dir = join(home, "copies", safeTable(tableId));
  if (!source) {
    mkdirSync(dir, { recursive: true });
    return { dir, read: "no code connected" };
  }
  if (!existsSync(join(dir, ".git"))) {
    mkdirSync(join(home, "copies"), { recursive: true });
    git(["clone", "--quiet", "--depth", "1", "--no-tags", "-c", "core.symlinks=false", source, dir]);
  } else {
    // The address may have changed since the copy was made (connected again after fixing git's sign-in, or the
    // repository moved): fetch from, and later push to, where the project is now.
    git(["-C", dir, "remote", "set-url", "origin", source]);
    git(["-C", dir, "fetch", "--quiet", "--depth", "1", "--no-tags", "origin", "HEAD"]);
    git(["-C", dir, "reset", "--quiet", "--hard", "FETCH_HEAD"]);
    // The folder laid beside the code for an AI to read stays: a job that only reads may be in the middle of it
    // while the copy is refreshed for long work in the other lane. Each job clears and lays it for itself.
    git(["-C", dir, "clean", "-qfdx", "-e", ".longtable-yours"]);
  }
  const branch = git(["-C", dir, "rev-parse", "--abbrev-ref", "HEAD"]);
  const head = git(["-C", dir, "rev-parse", "--short", "HEAD"]);
  return { dir, read: `${branch === "HEAD" ? "main" : branch} @ ${head}` };
}

// Work the team asked for happens in a second folder that holds the files and nothing else: no .git inside it, so
// nothing the AI writes there can change what git itself runs. Git reaches it from outside, with its own index.
const places = (tableId, name = "work") => ({ G: join(home, "copies", safeTable(tableId), ".git"), W: join(home, name, safeTable(tableId)), I: join(home, name, `${safeTable(tableId)}.index`) });
// File names come back as they are. Left to itself git writes a name with letters outside plain English in quotes
// with numbers for the letters, and then the name is neither a file that can be read nor one a rule can match.
const wgit = (p, args, env = {}) => execFileSync("git", ["-c", "core.quotePath=false", "--git-dir", p.G, "--work-tree", p.W, ...args],
  { cwd: p.W, env: { ...quiet, GIT_INDEX_FILE: p.I, ...env }, windowsHide: true, stdio: ["ignore", "pipe", "pipe"], timeout: 120000 }).toString().trim();

// Whatever the table names, the connection only ever writes to a plain branch under longtable/. Never the default
// branch, never anything that is not a simple name: this holds even if the server it talks to is not the real one.
export function safeBranch(b) {
  if (typeof b !== "string" || !/^longtable\/[a-z0-9][a-z0-9-]{0,79}$/.test(b)) throw new Error("the table named a branch this connection will not write to");
  return b;
}

// A table's id becomes a folder name on this computer, so it must be one: a server that is not the real one could
// otherwise name "../../somewhere" and have that folder written to or wiped.
export function safeTable(t) {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(String(t))) throw new Error("the table named itself in a way this connection will not use as a folder");
  return t;
}

export const workBranch = (chatName) => "longtable/" + (String(chatName || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "work");

// A folder laid beside the code for the AI to read, and never to be committed: the repository's own exclude list says so.
export function neverCommit(tableId, name) {
  const file = join(home, "copies", safeTable(tableId), ".git", "info", "exclude");
  // Git does not always make the info folder (a person's own template may leave it out). If the list cannot be
  // written this throws and the job stops: better no answer than their own notes pushed to the team's branch.
  try {
    mkdirSync(join(home, "copies", safeTable(tableId), ".git", "info"), { recursive: true });
    const now = existsSync(file) ? readFileSync(file, "utf8") : "";
    if (!now.split(/\r?\n/).includes(`${name}/`)) writeFileSync(file, `${now}${now.endsWith(String.fromCharCode(10)) || !now ? "" : String.fromCharCode(10)}${name}/${String.fromCharCode(10)}`);
  } catch (e) {
    // The table is sent one plain sentence. What the system said names folders on this person's computer, so that
    // stays in the log here, where they can read it.
    log(`could not write the list of what is never committed for ${tableId}: ${e.message}`);
    throw new Error("could not set aside what is this person's alone on their computer, so nothing was done; the connection's log there says why");
  }
}

// Lay out the files to work on: the chat's own branch when it already exists, so one request builds on the last,
// else the latest default branch.
// Whether this computer's git can put two parts of work together on one branch (merge-tree --write-tree, git 2.38
// and later). An older git still works: a part goes on its own branch beside the other, as when two parts touch the
// same lines. "version" is what git says of itself, for the person to be told.
export function gitCanJoin(said) {
  let version = said;
  try { version ??= execFileSync("git", ["--version"], { encoding: "utf8", windowsHide: true }).trim(); } catch { return { ok: false, version: "no git found" }; }
  const m = String(version).match(/(\d+)\.(\d+)/);
  const ok = !!m && (Number(m[1]) > 2 || (Number(m[1]) === 2 && Number(m[2]) >= 38));
  return { ok, version };
}

// Everything the connection keeps of these tables' code on this computer: the clean copies, the work and reading
// folders, and the kept copies of folders a person pointed at. Done after the connection has stopped; a file still
// held for a moment is tried again.
export function forgetCopies(tableIds, folders = []) {
  const gone = (p) => { try { rmSync(p, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch (e) { log(`could not remove ${p}: ${e.message}`); } };
  for (const t of tableIds) {
    let safe;
    try { safe = safeTable(t); } catch { continue; }
    for (const place of ["copies", "work", "look", "trees"]) gone(join(home, place, safe));
  }
  gone(join(home, "pointed"));
  // Disconnecting leaves every table on this computer: the shared checkouts and clones, and the files fetched for jobs,
  // go too. The checkouts are worktrees of the person's own repositories, pruned there just below.
  for (const place of ["trees", "repos", join("media", "files")]) gone(join(home, place));
  // The person's own repositories forget the worktrees full Claude Code made in them, now their folders are gone.
  for (const f of folders) { try { if (existsSync(join(f, ".git"))) execFileSync("git", ["-C", f, "worktree", "prune"], { windowsHide: true, stdio: "ignore" }); } catch {} }
}

export function openWork(tableId, branch, name = "work", { refresh = false } = {}) {
  safeBranch(branch);
  const p = places(tableId, name);
  rmSync(p.W, { recursive: true, force: true });
  rmSync(p.I, { force: true });
  mkdirSync(p.W, { recursive: true });
  let base = git(["--git-dir", p.G, "rev-parse", "HEAD"]);
  let continued = false;
  // "There is no such branch yet" and "the repository could not be reached" are different things. Only the first
  // means start from the default branch; the second stops the job, or a follow-up would be built on the wrong code.
  let exists = false;
  try {
    git(["--git-dir", p.G, "ls-remote", "--exit-code", "origin", `refs/heads/${branch}`]);
    exists = true;
  } catch (e) {
    if (e.status !== 2) throw new Error("this computer could not reach the project's repository");
  }
  if (exists) {
    git(["--git-dir", p.G, "fetch", "--quiet", "--depth", "1", "--no-tags", "origin", `refs/heads/${branch}`]);
    base = git(["--git-dir", p.G, "rev-parse", "FETCH_HEAD"]);
    continued = true;
  }
  // A client's sandbox lives a long time, so each time it is opened it takes in what the team has shipped since.
  // If the two no longer fit together it stays as it is and says so: the team's work is never bent to fit it.
  let stale = false;
  if (refresh && continued) {
    const main = git(["--git-dir", p.G, "rev-parse", "HEAD"]);
    try {
      git(["--git-dir", p.G, "fetch", "--quiet", "--no-tags", "--depth", "400", "origin", "HEAD", `refs/heads/${branch}`]);
      const common = git(["--git-dir", p.G, "merge-base", main, base]);
      if (common !== main) {
        const both = git(["--git-dir", p.G, "merge-tree", "--write-tree", `--merge-base=${common}`, base, main]).split(/\r?\n/)[0];
        base = git(["--git-dir", p.G, "commit-tree", both, "-p", base, "-p", main, "-m", "Take in the team's latest"], signer(p.G));
      }
    } catch {
      stale = true;
    }
  }
  wgit(p, ["read-tree", base]);
  // -u records each file's size and time in the index, so finding what changed later does not reread every file.
  wgit(p, ["checkout-index", "-a", "-f", "-u"]);
  return { dir: p.W, base, continued, stale };
}

// What was changed in the work folder, before anything is committed: every file touched (a rename counts as both
// names), and the whole of each one as it now stands. If any of it cannot be read, that is said, and the caller
// treats it as a refusal: this check fails closed.
export function changedSoFar(tableId, work) {
  const p = places(tableId);
  wgit(p, ["add", "-A"]);
  const files = wgit(p, ["diff", "--cached", "--no-renames", "--name-only", work.base]).split(/\r?\n/).filter(Boolean);
  const gone = wgit(p, ["diff", "--cached", "--no-renames", "--name-only", "--diff-filter=D", work.base]).split(/\r?\n/).filter(Boolean);
  let text = "";
  let unread = false;
  for (const f of files) {
    if (gone.includes(f)) continue;
    try {
      const body = readFileSync(join(p.W, f));
      if (body.length > 2 * 1024 * 1024 || body.includes(0)) { unread = true; continue; }
      text += String.fromCharCode(10) + body.toString("utf8");
    } catch { unread = true; }
  }
  return { files, gone, text, unread };
}

// Make the place for a copy: its branch, pushed with one empty commit of its own on top of the latest default branch,
// so the hosting sees something new and puts it up. If the branch is already there, it is left as it is.
// With fresh, a copy that already exists is put back to the product as it stands: one more commit on top, holding the
// default branch's files, so whatever was tried in it before is gone from what the hosting puts up.
export function openBranch(tableId, branch, fresh = false) {
  safeBranch(branch);
  const G = join(home, "copies", safeTable(tableId), ".git");
  try {
    git(["--git-dir", G, "ls-remote", "--exit-code", "origin", `refs/heads/${branch}`]);
    git(["--git-dir", G, "fetch", "--quiet", "--depth", "1", "--no-tags", "origin", `refs/heads/${branch}`]);
    const tip = git(["--git-dir", G, "rev-parse", "FETCH_HEAD"]);
    if (!fresh) return tip;
    const clean = git(["--git-dir", G, "rev-parse", "HEAD^{tree}"]);
    if (git(["--git-dir", G, "rev-parse", `${tip}^{tree}`]) === clean) return tip;
    const again = git(["--git-dir", G, "commit-tree", clean, "-p", tip, "-m", "A clean copy"], signer(G));
    git(["--git-dir", G, "push", "--quiet", "origin", `${again}:refs/heads/${branch}`]);
    return again;
  } catch (e) {
    if (e.status !== 2) throw new Error("this computer could not reach the project's repository");
  }
  const head = git(["--git-dir", G, "rev-parse", "HEAD"]);
  const tree = git(["--git-dir", G, "rev-parse", `${head}^{tree}`]);
  const commit = git(["--git-dir", G, "commit-tree", tree, "-p", head, "-m", "A copy of its own"], signer(G));
  git(["--git-dir", G, "push", "--quiet", "origin", `${commit}:refs/heads/${branch}`]);
  return commit;
}

// The files of one commit, laid out in a folder of their own (no .git in it), for checking what a change started from.
export function layTree(tableId, commit, name = "check") {
  const p = places(tableId, name);
  rmSync(p.W, { recursive: true, force: true });
  rmSync(p.I, { force: true });
  mkdirSync(p.W, { recursive: true });
  wgit(p, ["read-tree", commit]);
  wgit(p, ["checkout-index", "-a", "-f"]);
  return p.W;
}

const LONGTABLE = { ...quiet, GIT_AUTHOR_NAME: "Longtable", GIT_AUTHOR_EMAIL: "longtable@users.noreply.github.com", GIT_COMMITTER_NAME: "Longtable", GIT_COMMITTER_EMAIL: "longtable@users.noreply.github.com" };

// Who a copy's own commits (its start, a clean copy, catching up, a take-back) are signed by: the person whose
// computer makes them, as git already knows them, the same way landWork signs a change. Vercel's free plan refuses
// to build a private repository's commit whose author is not the account's own, so a copy signed "Longtable" was
// never put up (found on a real team's preview hosting, 26 Oct 2026). "Longtable" only when this computer has no git identity.
function signer(G) {
  let name = "";
  let email = "";
  try { name = git(["--git-dir", G, "config", "user.name"]); email = git(["--git-dir", G, "config", "user.email"]); } catch {}
  if (!name || !email) return LONGTABLE;
  return { ...quiet, GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email };
}

// A client's copy brought up to what the team has shipped, their own changes kept on top, and pushed. Nothing moves
// when it is already current; when the two no longer fit together it stays as it is and says so (stale).
export function refreshBranch(tableId, branch) {
  safeBranch(branch);
  const G = join(home, "copies", safeTable(tableId), ".git");
  try { git(["--git-dir", G, "ls-remote", "--exit-code", "origin", `refs/heads/${branch}`]); }
  catch (e) { if (e.status === 2) return null; throw new Error("this computer could not reach the project's repository"); }
  const main = git(["--git-dir", G, "rev-parse", "HEAD"]);
  git(["--git-dir", G, "fetch", "--quiet", "--no-tags", "--depth", "400", "origin", "HEAD"]);
  git(["--git-dir", G, "fetch", "--quiet", "--no-tags", "--depth", "400", "origin", `refs/heads/${branch}`]);
  const tip = git(["--git-dir", G, "rev-parse", "FETCH_HEAD"]);
  let common;
  try { common = git(["--git-dir", G, "merge-base", main, tip]); } catch { return { commit: tip, moved: false, stale: true }; }
  if (common === main) return { commit: tip, moved: false, stale: false };
  let tree;
  try { tree = git(["--git-dir", G, "merge-tree", "--write-tree", `--merge-base=${common}`, tip, main]).split(/\r?\n/)[0]; }
  catch { return { commit: tip, moved: false, stale: true }; }
  const commit = git(["--git-dir", G, "commit-tree", tree, "-p", tip, "-p", main, "-m", "Take in the team's latest"], signer(G));
  git(["--git-dir", G, "push", "--quiet", "origin", `${commit}:refs/heads/${branch}`]);
  return { commit, moved: true, stale: false };
}

// One change taken back out of a client's copy: what that commit did is undone on top of everything since, and pushed.
// A change that later ones have built on so that it cannot come out cleanly is left, and that is said (null).
export function undoCommit(tableId, branch, sha, words = "") {
  safeBranch(branch);
  if (!/^[0-9a-f]{7,40}$/.test(String(sha || ""))) return null;
  const G = join(home, "copies", safeTable(tableId), ".git");
  try { git(["--git-dir", G, "fetch", "--quiet", "--no-tags", "--depth", "400", "origin", `refs/heads/${branch}`]); }
  catch { throw new Error("this computer could not reach the project's repository"); }
  const tip = git(["--git-dir", G, "rev-parse", "FETCH_HEAD"]);
  let full;
  try { full = git(["--git-dir", G, "rev-parse", "--verify", `${sha}^{commit}`]); } catch { return null; }
  // Only a change that is really on the copy's branch.
  try { git(["--git-dir", G, "merge-base", "--is-ancestor", full, tip]); } catch { return null; }
  let tree;
  try { tree = git(["--git-dir", G, "merge-tree", "--write-tree", `--merge-base=${full}`, tip, `${full}^`]).split(/\r?\n/)[0]; }
  catch { return null; }
  if (tree === git(["--git-dir", G, "rev-parse", `${tip}^{tree}`])) return tip;
  const said = String(words || "").split(/\r?\n/)[0].slice(0, 60);
  const commit = git(["--git-dir", G, "commit-tree", tree, "-p", tip, "-m", `Take back: ${said || "a change"}`], signer(G));
  git(["--git-dir", G, "push", "--quiet", "origin", `${commit}:refs/heads/${branch}`]);
  return commit;
}

// One commit of a sandbox, as a patch the team's AI can read to see what the client ended up with.
export function patchOf(tableId, branch, commit) {
  safeBranch(branch);
  if (!/^[0-9a-f]{7,40}$/.test(String(commit || ""))) return "";
  const G = join(home, "copies", safeTable(tableId), ".git");
  try {
    // The commit itself, by its full name; a host that will not serve one commit gets the branch asked for instead.
    try { git(["--git-dir", G, "fetch", "--quiet", "--no-tags", "--depth", "2", "origin", commit]); }
    catch { git(["--git-dir", G, "fetch", "--quiet", "--no-tags", "--depth", "400", "origin", `refs/heads/${branch}`]); }
    return execFileSync("git", ["--git-dir", G, "show", "--format=", "--stat", "--patch", commit],
      { env: quiet, windowsHide: true, stdio: ["ignore", "pipe", "pipe"], timeout: 120000, maxBuffer: 64 * 1024 * 1024 }).toString().slice(0, 80000);
  } catch {
    return "";
  }
}

// Whatever changed becomes one commit on the chat's branch, pushed for the team to look at. Never the default branch.
export function landWork(tableId, work, branch, message, who) {
  safeBranch(branch);
  const p = places(tableId);
  wgit(p, ["add", "-A"]);
  const files = wgit(p, ["diff", "--cached", "--name-only", work.base]).split(/\r?\n/).filter(Boolean);
  if (!files.length) return null;
  const tree = wgit(p, ["write-tree"]);
  let name = "";
  let email = "";
  try { name = git(["--git-dir", p.G, "config", "user.name"]); email = git(["--git-dir", p.G, "config", "user.email"]); } catch {}
  const id = { GIT_AUTHOR_NAME: name || who, GIT_AUTHOR_EMAIL: email || "longtable@users.noreply.github.com" };
  const commit = wgit(p, ["commit-tree", tree, "-p", work.base, "-m", message],
    { ...id, GIT_COMMITTER_NAME: id.GIT_AUTHOR_NAME, GIT_COMMITTER_EMAIL: id.GIT_AUTHOR_EMAIL });
  const env = { ...id, GIT_COMMITTER_NAME: id.GIT_AUTHOR_NAME, GIT_COMMITTER_EMAIL: id.GIT_AUTHOR_EMAIL };
  const push = (sha, to) => { try { git(["--git-dir", p.G, "push", "--quiet", "origin", `${sha}:refs/heads/${to}`]); return true; } catch { return false; } };
  if (push(commit, branch)) return { files, commit: commit.slice(0, 7), sha: commit, pushed: true, branch };
  // Refused: another AI landed its part of the same task first. Put the two together when they do not touch the
  // same lines; when they do, this part goes to a branch of its own beside it and says so.
  for (let i = 0; i < 3; i++) {
    let theirs;
    try {
      git(["--git-dir", p.G, "fetch", "--quiet", "--no-tags", "origin", `refs/heads/${branch}`]);
      theirs = git(["--git-dir", p.G, "rev-parse", "FETCH_HEAD"]);
    } catch { break; }
    let merged;
    try {
      // Putting two parts together is only right when the other part was built on the same starting point. If it
      // was not, a merge would quietly undo what is on the branch, so this part goes beside it instead.
      git(["--git-dir", p.G, "merge-base", "--is-ancestor", work.base, theirs]);
      const both = git(["--git-dir", p.G, "merge-tree", "--write-tree", `--merge-base=${work.base}`, theirs, commit]).split(/\r?\n/)[0];
      merged = wgit(p, ["commit-tree", both, "-p", theirs, "-p", commit, "-m", `Put together: ${message}`], env);
    } catch { break; }
    if (push(merged, branch)) return { files, commit: merged.slice(0, 7), sha: merged, pushed: true, branch };
  }
  // A name with no Latin letters in it leaves nothing to name the branch by, so it is just "part".
  const side = `${branch}-${String(who || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 20).replace(/^-+|-+$/g, "") || "part"}`;
  // A tripwire, written to this computer's log and nothing more: a side branch from a long branch name can be longer
  // than the connection's own rule for branches, and a later job handed it could not write to it.
  try { safeBranch(side); } catch { try { log("tripwire: a side branch came out longer than the connection's own branch rule"); } catch {} }
  if (push(commit, side)) return { files, commit: commit.slice(0, 7), sha: commit, pushed: true, branch: side, apart: true };
  // Nothing could be pushed. Keep the commit findable on this computer, so the work is not lost with the folder.
  try { git(["--git-dir", p.G, "update-ref", `refs/longtable/${branch.slice(10)}`, commit]); } catch (e) { log(`work that could not be pushed could not be kept either: ${e.message}`); }
  return { files, commit: commit.slice(0, 7), pushed: false, branch };
}

// ---- The person's own folder and repository ----

const tgit = (cwd, args) => execFileSync("git", ["-c", "core.quotePath=false", ...args], { cwd, env: quiet, windowsHide: true, stdio: ["ignore", "pipe", "pipe"], timeout: 120000 }).toString().trim();

// The person's own repository, when the folder they connected from is one.
export function realRepo(seat) {
  const folder = seat?.folder;
  if (!folder) return null;
  try { return existsSync(join(folder, ".git")) ? resolve(folder) : null; } catch { return null; }
}

// The folder they connected from, as their own Claude Code at home would open it: their own requests work there by
// default ("Work in my folder"), git repository or not.
export function ownFolder(seat) {
  const folder = seat?.folder;
  if (!folder) return null;
  try { return statSync(folder).isDirectory() ? resolve(folder) : null; } catch { return null; }
}

// What git sees as changed in their folder right now, each path with its status and the file's size and time, so a
// job can say which files it changed even in a folder that already had work in progress.
export function folderState(folder) {
  const out = new Map();
  let raw = "";
  try { raw = execFileSync("git", ["-c", "core.quotePath=false", "status", "--porcelain=v1", "-z", "--untracked-files=all"], { cwd: folder, env: quiet, windowsHide: true, stdio: ["ignore", "pipe", "ignore"], timeout: 60000, maxBuffer: 64 * 1024 * 1024 }).toString(); }
  catch { return null; }
  const parts = raw.split("\0");
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p.length < 4) continue;
    const code = p.slice(0, 2);
    const path = p.slice(3);
    // A rename carries the old name next; it is not a file of its own.
    if (code[0] === "R" || code[0] === "C") i++;
    let seen = "gone";
    try { const s = statSync(join(folder, path)); seen = `${s.size}:${s.mtimeMs}`; } catch {}
    out.set(path, `${code}|${seen}`);
  }
  return out;
}
export function folderChanges(before, after) {
  if (!before || !after) return [];
  const all = new Set([...before.keys(), ...after.keys()]);
  return [...all].filter((p) => before.get(p) !== after.get(p)).sort();
}

// Where the team's code lives is the table's source (what the locked mode reads too), never whatever the person's own
// repository happens to call origin: that can be somebody else's repository (a client's), which work must never reach.
// When the source is this very repository, work stays in it as a local branch and nothing is pushed anywhere.
function sameRepo(source, repo) {
  if (!source) return true;
  let p = String(source);
  if (/^file:/i.test(p)) { try { p = fileURLToPath(p); } catch { return false; } }
  else if (!/^([A-Za-z]:[\\/]|[\\/])/.test(p)) return false;
  const norm = (x) => resolve(x).replace(/[\\/]+$/, "").toLowerCase();
  return norm(p) === norm(repo) || norm(p) === norm(join(repo, ".git"));
}

// The tip of a branch (or of the source's default branch) at the source, fetched under a private name of the
// connection's and read back as a commit: nothing of the person's own refs or remotes changes.
function sourceTip(repo, url, ref) {
  const tmp = `refs/longtable-src/tip-${process.pid}-${Date.now()}`;
  try {
    tgit(repo, ["fetch", "--quiet", "--no-tags", url, `+${ref}:${tmp}`]);
    return tgit(repo, ["rev-parse", tmp]);
  } catch { return null; }
  finally { try { tgit(repo, ["update-ref", "-d", tmp]); } catch {} }
}

// Only files git ignores are copied, as Claude Code does: something tracked is already in the worktree, and something
// untracked but not ignored would otherwise be committed with the work.
function copyIncluded(repo, dir) {
  let list;
  try { list = readFileSync(join(repo, ".worktreeinclude"), "utf8"); } catch { return 0; }
  let n = 0;
  for (const raw of list.split(/\r?\n/)) {
    const p = raw.trim();
    if (!p || p.startsWith("#") || p.includes("..") || /^([A-Za-z]:|[\\/])/.test(p)) continue;
    try { tgit(repo, ["check-ignore", "--quiet", p]); } catch { continue; }
    const from = join(repo, p);
    const to = join(dir, p);
    try { if (existsSync(from) && !existsSync(to)) { cpSync(from, to, { recursive: true }); n++; } } catch {}
  }
  return n;
}

// ---- Checkouts: one per project on this computer, kept and moved, never copied again ----
//
// Every job that reads or changes the team's code works in a git worktree: a second checkout that shares the history
// of a repository already here, the way Claude Code's own --worktree, Codex and Cursor give an AI a place to work.
// The repository is the person's own (the folder they connected from) when it is one; else one clone of the project
// that every table on it shares (`~/.longtable/repos`), which has no history beyond what it needs and leaves out files
// over 20 MB that are not needed (see sparse below).
// A project has one checkout for work and one for reading, kept between jobs: the next job moves it to its version
// with git, which writes only the files that differ. A third is made only while both are busy (two jobs at once), and
// goes when that job ends. Checkouts sit at a detached commit, so no branch is ever "checked out" by us and nothing
// of the person's own is ever held; the task's branch is written only when work lands.
// After an AI has been in a checkout, the connection's own git never trusts anything inside it: the checkout's .git
// file is written again from the repository's side and git is always pointed at both places outright, with no hooks.

const LARGE = 20 * 1024 * 1024;
const BUSY = new Map();
const projectKey = (repo) => createHash("sha256").update(resolve(repo).replace(/[\\/]+$/, "").toLowerCase()).digest("hex").slice(0, 16);
const noHooks = () => { const d = join(home, "no-hooks"); mkdirSync(d, { recursive: true }); return d; };

// One clone per project shared by every table on it: bare, with file contents over 20 MB left at the source until
// something needs them. Kept up to date by the fetches that read a branch's tip.
export function sharedClone(source) {
  const dir = join(home, "repos", `${createHash("sha256").update(addressKey(source) || String(source)).digest("hex").slice(0, 16)}.git`);
  if (!existsSync(join(dir, "HEAD"))) {
    mkdirSync(join(home, "repos"), { recursive: true });
    rmSync(dir, { recursive: true, force: true });
    git(["clone", "--quiet", "--bare", "--no-tags", `--filter=blob:limit=${LARGE}`, "-c", "core.symlinks=false", source, dir]);
    // Each checkout keeps its own list of files to leave out.
    git(["--git-dir", dir, "config", "extensions.worktreeConfig", "true"]);
  } else {
    git(["--git-dir", dir, "remote", "set-url", "origin", source]);
  }
  return dir;
}

// The repository's own folder of git data (where worktrees are listed), whatever kind of repository it is.
function commonDir(repo) {
  return resolve(repo, tgit(repo, ["rev-parse", "--git-common-dir"]));
}
// The worktree's own git folder, found from the repository's side (never by reading the checkout's .git file, which an
// AI may have written).
// A path as the disk really has it, so two spellings of one folder compare equal: on a Mac /var is a link to
// /private/var and git writes down the real one.
function realPath(p) {
  let at = resolve(p);
  try { at = realpathSync.native(at); } catch {}
  return at.replace(/\\/g, "/").toLowerCase();
}
function gitDirOf(common, dir) {
  const want = realPath(dir);
  let names = [];
  try { names = readdirSync(join(common, "worktrees")); } catch { return null; }
  for (const n of names) {
    try {
      const at = readFileSync(join(common, "worktrees", n, "gitdir"), "utf8").trim().replace(/[\\/]\.git$/, "");
      if (realPath(at) === want) return join(common, "worktrees", n);
    } catch {}
  }
  return null;
}
// Git for a checkout, pointed outright at its git folder and its files: nothing written inside the checkout (a .git
// file, a hooks folder, a config) changes what it runs.
function wt(tree, args, env = {}) {
  // Long paths on: Windows otherwise refuses a file deeper than 260 characters, which large projects have.
  return execFileSync("git", ["-c", "core.quotePath=false", "-c", `core.hooksPath=${noHooks()}`, "-c", "core.fsmonitor=false", "-c", "core.longpaths=true",
    "--git-dir", tree.gitDir, "--work-tree", tree.dir, ...args],
  { cwd: tree.dir, env: { ...quiet, ...env }, windowsHide: true, stdio: ["ignore", "pipe", "pipe"], timeout: 10 * 60 * 1000, maxBuffer: 256 * 1024 * 1024 }).toString().trim();
}
// Where a branch is checked out in the person's own repository (their folder or a worktree of theirs), never ours:
// moving it with update-ref would leave their files behind it, and their next commit would undo the change.
function checkedOutAt(repo, branch) {
  const ours = realPath(join(home, "trees")) + "/";
  let list = "";
  try { list = tgit(repo, ["worktree", "list", "--porcelain"]); } catch { return null; }
  for (const block of list.split(/\r?\n\r?\n/)) {
    const path = /^worktree (.+)$/m.exec(block)?.[1];
    if (path && /^branch (.+)$/m.exec(block)?.[1] === `refs/heads/${branch}` && !(realPath(path) + "/").startsWith(ours)) return path;
  }
  return null;
}

// The checkout's .git file put back as git wrote it, whatever is there now.
function resetGitFile(tree) {
  const at = join(tree.dir, ".git");
  const want = `gitdir: ${tree.gitDir.replace(/\\/g, "/")}\n`;
  try { if (statSync(at).isFile() && readFileSync(at, "utf8") === want) return; } catch {}
  // Removed first: Windows will not write over the hidden file git leaves there.
  rmSync(at, { recursive: true, force: true });
  writeFileSync(at, want);
}

// Which checkout of a project a job gets: the kept one for its kind when free, else one of its own for this job.
function takeSlot(key, kind) {
  const busy = BUSY.get(key) || new Set();
  BUSY.set(key, busy);
  let name = kind;
  for (let n = 2; busy.has(name); n++) name = `${kind}-${n}`;
  busy.add(name);
  return name;
}
function giveSlot(key, name) { BUSY.get(key)?.delete(name); }
export const slotsInUse = () => [...BUSY.values()].reduce((n, s) => n + s.size, 0);

// The paths to leave out of a shared clone's checkout: files over 20 MB, which the clone does not hold, found
// without fetching them.
const LEFT_OUT = new Map();
function largeLeftOut(repo, commit) {
  const memo = `${repo}:${commit}`;
  if (!LEFT_OUT.has(memo)) { if (LEFT_OUT.size > 200) LEFT_OUT.clear(); LEFT_OUT.set(memo, findLargeLeftOut(repo, commit)); }
  return LEFT_OUT.get(memo);
}
function findLargeLeftOut(repo, commit) {
  let missing;
  try { missing = new Set(tgit(repo, ["rev-list", "--objects", "--missing=print", commit]).split(/\r?\n/).filter((l) => l.startsWith("?")).map((l) => l.slice(1))); } catch { return []; }
  if (!missing.size) return [];
  const out = [];
  for (const line of tgit(repo, ["ls-tree", "-r", "-z", commit]).split("\0")) {
    const m = /^\d+ blob ([0-9a-f]+)\t(.+)$/.exec(line);
    if (m && missing.has(m[1])) out.push(m[2]);
  }
  return out;
}

// The name of the branch a job reads when it reads the default one: as the table's repository calls it.
const DEFAULT_NAMES = new Map();
function defaultName(repo, local, shared, url) {
  try {
    if (local || shared) { const n = tgit(repo, ["symbolic-ref", "--short", "HEAD"]); return n || "main"; }
    if (!DEFAULT_NAMES.has(url)) DEFAULT_NAMES.set(url, (/ref: refs\/heads\/(\S+)\s+HEAD/.exec(tgit(repo, ["ls-remote", "--symref", url, "HEAD"])) || [])[1] || "main");
    return DEFAULT_NAMES.get(url);
  } catch { return "main"; }
}

// Copy-on-write: on a disk that can clone files (APFS on a Mac, btrfs or XFS on Linux, a Dev Drive on Windows), a
// new checkout of the person's own repository takes its files from their folder as clones, which cost no space until
// one of them changes. Only files that match the version being checked out; git then checks each one by its content
// and writes whatever differs, so a clone is never trusted over git. Anywhere else nothing is done here.
const CAN_CLONE = new Map();
function canClone(folder) {
  const where = resolve(folder);
  const disk = process.platform === "win32" ? where.slice(0, 2).toUpperCase() : where;
  // Tests on a disk that cannot clone check the rest of the path with plain copies.
  if (process.env.LONGTABLE_CLONE === "copy") return true;
  if (CAN_CLONE.has(disk)) return CAN_CLONE.get(disk);
  let yes = false;
  if (process.platform === "win32") {
    // Windows clones blocks by itself when copying on a Dev Drive (ReFS); Node cannot ask for it directly.
    try { yes = /ReFS/i.test(execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `(Get-Volume -DriveLetter ${disk[0]}).FileSystemType`], { windowsHide: true, timeout: 15000, stdio: ["ignore", "pipe", "ignore"] }).toString()); } catch {}
  } else {
    const probe = join(home, "trees", ".clone-probe");
    try {
      mkdirSync(probe, { recursive: true });
      const a = join(probe, "a");
      writeFileSync(a, "x");
      // A clone across disks is never possible: the probe sits beside the checkouts, and the source must share it.
      if (statSync(probe).dev === statSync(where).dev) { copyFileSync(a, join(probe, "b"), FS.COPYFILE_FICLONE_FORCE); yes = true; }
    } catch {} finally { rmSync(probe, { recursive: true, force: true }); }
  }
  CAN_CLONE.set(disk, yes);
  return yes;
}
function cloneFrom(folder, tree, base) {
  if (!canClone(folder)) return 0;
  if (process.platform === "win32" && resolve(folder).slice(0, 2).toUpperCase() !== resolve(tree.dir).slice(0, 2).toUpperCase()) return 0;
  let changed;
  try { changed = new Set(tgit(folder, ["-c", "core.quotePath=false", "diff", "--name-only", "-z", base]).split(String.fromCharCode(0)).filter(Boolean)); } catch { return 0; }
  const list = execFileSync("git", ["-c", "core.quotePath=false", "ls-tree", "-r", "-z", base], { cwd: folder, env: quiet, windowsHide: true, maxBuffer: 512 * 1024 * 1024, timeout: 120000 }).toString().split(String.fromCharCode(0));
  const mode = process.platform === "win32" || process.env.LONGTABLE_CLONE === "copy" ? 0 : FS.COPYFILE_FICLONE_FORCE;
  let n = 0;
  for (const line of list) {
    const m = /^(100644|100755) blob [0-9a-f]+\t(.+)$/.exec(line);
    if (!m || changed.has(m[2]) || m[2].split("/").some((part) => part === ".." || part === ".git")) continue;
    try { const to = join(tree.dir, m[2]); mkdirSync(dirname(to), { recursive: true }); copyFileSync(join(folder, m[2]), to, mode); n++; } catch {}
  }
  if (n) { try { wt(tree, ["read-tree", base]); wt(tree, ["update-index", "-q", "--refresh"]); } catch {} }
  return n;
}

// Opens the checkout for a job. `branch` is the task's branch for work, or the branch to read for a review; with no
// branch it reads the default one. Work on a branch that already exists picks up where it left off; a new task's
// branch that does not exist yet starts from `from` (the chat's latest work) when that exists, else the default.
export function openTree(seat, branch, { doing = false, from = null } = {}) {
  if (branch) safeBranch(branch);
  if (from) safeBranch(from);
  if (doing && !branch) throw new Error("work needs a branch of its own");
  const own = realRepo(seat);
  if (!own && !seat.source) return null;
  const shared = !own;
  const repo = own || sharedClone(seat.source);
  // The table's code: this repository itself, or the address the table reads from (never the person's "origin" by
  // name; our own shared clone's origin is that address).
  const local = own ? sameRepo(seat.source, own) : false;
  const url = local ? null : shared ? "origin" : seat.source;
  const tip = (ref) => {
    if (local) { try { return tgit(repo, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]); } catch { return null; } }
    return sourceTip(repo, url, ref);
  };
  let base = null;
  let onRemote = false;
  let fromBase = false;
  if (branch) {
    base = tip(`refs/heads/${branch}`);
    onRemote = !!base;
    // Work kept on this computer because it could not be pushed is carried on, never reset over.
    if (!local) {
      let mine = null;
      try { mine = tgit(repo, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]); } catch {}
      if (mine && mine !== base) {
        let behind = false;
        if (base) { try { tgit(repo, ["merge-base", "--is-ancestor", mine, base]); behind = true; } catch {} }
        if (!behind) {
          if (base) { try { tgit(repo, ["merge-base", "--is-ancestor", base, mine]); } catch { throw new Error(`a branch named ${branch} on this computer has work that is not on the server, so it was left as it is`); } }
          if (doing) { base = mine; onRemote = true; }
        }
      }
    }
  }
  if (!base && from && doing) { base = tip(`refs/heads/${from}`); fromBase = !!base; }
  base ??= local ? tip("HEAD") : sourceTip(repo, url, "HEAD");
  if (!base) throw new Error("the project's code could not be fetched from where the table reads it");

  const key = projectKey(repo);
  const name = takeSlot(key, doing ? "work" : "read");
  const dir = join(home, "trees", key, name);
  try {
    const common = commonDir(repo);
    let gitDir = existsSync(dir) ? gitDirOf(common, dir) : null;
    const fresh = !gitDir;
    if (fresh) {
      mkdirSync(join(home, "trees", key), { recursive: true });
      try { tgit(repo, ["worktree", "remove", "--force", dir]); } catch {}
      rmSync(dir, { recursive: true, force: true });
      try { tgit(repo, ["worktree", "prune"]); } catch {}
      tgit(repo, ["worktree", "add", "--quiet", "--no-checkout", "--detach", dir, base]);
      gitDir = gitDirOf(common, dir);
      if (!gitDir) throw new Error("git made the checkout but it is not listed where it should be");
    }
    const tree = { dir, repo, url, local, shared, gitDir, key, slot: name, base, continued: onRemote, fromBase, tree: true, leftOut: [] };
    resetGitFile(tree);
    const used = new Date();
    try { utimesSync(dir, used, used); } catch {}
    // What is laid beside the code for the AI is never committed, in every checkout of this repository.
    mkdirSync(join(common, "info"), { recursive: true });
    const exclude = join(common, "info", "exclude");
    const now = existsSync(exclude) ? readFileSync(exclude, "utf8") : "";
    const NL = String.fromCharCode(10);
    if (!now.split(/\r?\n/).includes(".longtable-yours/")) writeFileSync(exclude, `${now}${now && !now.endsWith(NL) ? NL : ""}.longtable-yours/${NL}`);
    // A shared clone does not hold files over 20 MB: they are left out of the checkout, and the AI is told.
    if (shared) {
      tree.leftOut = largeLeftOut(repo, base);
      wt(tree, ["config", "--worktree", "core.sparseCheckout", "true"]);
      const info = join(gitDir, "info");
      mkdirSync(info, { recursive: true });
      writeFileSync(join(info, "sparse-checkout"), ["/*", ...tree.leftOut.map((p) => `!/${p.replace(/([*?[\]\\!#])/g, "\\$1")}`)].join(NL) + NL);
    }
    // Moved to this job's version: only the files that differ are written. What the last job left is cleared, apart
    // from what git ignores (installed packages, build output) and what the connection lays beside the code.
    if (fresh && own) { const n = tree.cloned = cloneFrom(own, tree, base); if (n) log(`a new checkout took ${n} files from the folder as clones, costing no space`); }
    wt(tree, ["checkout", "--quiet", "--force", "--detach", base]);
    wt(tree, ["clean", "-qffd", "-e", ".longtable-yours"]);
    // What was laid beside the code for the last job (its conversation, handouts, attachments, pointed folders) is
    // that job's alone: the checkout is shared by every chat and table on the project, so it goes before the next.
    rmSync(join(dir, ".longtable-yours"), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    if (fresh && own) copyIncluded(repo, dir);
    tree.base = wt(tree, ["rev-parse", "HEAD"]);
    tree.read = `${branch && (onRemote || fromBase) ? (onRemote ? branch : from) : defaultName(repo, local, shared, url)} @ ${tree.base.slice(0, 7)}`;
    return tree;
  } catch (e) {
    giveSlot(key, name);
    if (name !== "work" && name !== "read") { try { tgit(repo, ["worktree", "remove", "--force", dir]); } catch {} rmSync(dir, { recursive: true, force: true }); }
    throw e;
  }
}

// What changed in the checkout since it was opened, committed or not.
export function treeChanges(tree) {
  try {
    resetGitFile(tree);
    const committed = wt(tree, ["diff", "--name-only", tree.base, "HEAD"]).split(/\r?\n/).filter(Boolean);
    const open = wt(tree, ["status", "--porcelain"]).split(/\r?\n/).filter(Boolean).map((l) => l.slice(3));
    return [...new Set([...committed, ...open])].filter((f) => !f.startsWith(".longtable-yours"));
  } catch { return []; }
}

// Who a commit is by: the person's own git name on this computer, as anything else they commit, else the asker.
function ident(tree, who) {
  let name = "";
  let email = "";
  try { name = wt(tree, ["config", "user.name"]); email = wt(tree, ["config", "user.email"]); } catch {}
  name ||= who || "Longtable";
  email ||= "longtable@users.noreply.github.com";
  return { GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email };
}

// Lands a checkout's work: whatever is left uncommitted becomes one commit (Claude may have made its own along the
// way, which stay as they are), and the task's branch is written: in the repository itself when the table reads it,
// else pushed with the person's own git sign-in. Only ever to the task's longtable/ branch, never with force, no hooks.
export function landTree(tree, branch, message, who) {
  safeBranch(branch);
  resetGitFile(tree);
  const id = ident(tree, who);
  if (wt(tree, ["status", "--porcelain"])) {
    wt(tree, ["add", "-A"]);
    wt(tree, ["commit", "--quiet", "--no-verify", "-m", `${message}${String.fromCharCode(10, 10)}Asked at the table by ${who}.`], id);
  }
  const files = wt(tree, ["diff", "--name-only", tree.base, "HEAD"]).split(/\r?\n/).filter(Boolean);
  if (!files.length) return null;
  const head = wt(tree, ["rev-parse", "HEAD"]);
  const commit = head.slice(0, 7);
  const sideOf = () => `${branch}-${String(who || "part").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`.slice(0, 100);
  // Work on the table's own repository: the branch is written there, moved only from where this work started.
  if (!tree.url) {
    const was = tree.continued ? tree.base : "0".repeat(head.length);
    try {
      if (checkedOutAt(tree.repo, branch)) throw new Error("checked out by its person");
      tgit(tree.repo, ["update-ref", `refs/heads/${branch}`, head, was]); return { files, commit, branch, pushed: true, apart: false, local: true }; }
    catch {
      const side = sideOf();
      try { safeBranch(side); tgit(tree.repo, ["update-ref", `refs/heads/${side}`, head]); return { files, commit, branch: side, pushed: true, apart: true, local: true }; }
      catch (e) { log(`work could not be kept as a branch: ${String(e.message).split(/\r?\n/)[0]}`); return { files, commit, branch, pushed: false }; }
    }
  }
  const push = (to) => wt(tree, ["push", "--quiet", "--no-verify", tree.url, `HEAD:refs/heads/${to}`]);
  let landed = branch;
  let pushed = false;
  try { push(branch); pushed = true; } catch (e) {
    log(`push of ${branch} failed: ${String(e.message).split(/\r?\n/)[0]}`);
    // Another part landed on the branch first (two people's work on one task): put the two together and try again;
    // when they touch the same lines, this part goes on a branch of its own beside it, as the other work does.
    try {
      wt(tree, ["fetch", "--quiet", "--no-tags", tree.url, `refs/heads/${branch}`]);
      wt(tree, ["merge", "--quiet", "--no-edit", "--no-verify", "FETCH_HEAD"], id);
      push(branch);
      pushed = true;
    } catch {
      try { wt(tree, ["merge", "--abort"]); } catch {}
      try { wt(tree, ["checkout", "--quiet", "--force", "--detach", head]); } catch {}
      const side = sideOf();
      try { safeBranch(side); push(side); pushed = true; landed = side; } catch (e2) { log(`push of ${side} failed: ${String(e2.message).split(/\r?\n/)[0]}`); }
    }
  }
  const now = wt(tree, ["rev-parse", "HEAD"]);
  // Nothing could be pushed: the commit is kept as the branch in the repository here, so the next request carries on.
  if (!pushed) {
    try { tgit(tree.repo, ["update-ref", `refs/heads/${branch}`, now]); } catch (e) { log(`work that could not be pushed could not be kept either: ${e.message}`); }
    // Marked as held only here, so no tidying ever removes the clone that holds it.
    if (tree.shared) { try { tgit(tree.repo, ["update-ref", `refs/longtable-held/${branch}`, now]); } catch {} }
  } else if (tree.shared) { try { tgit(tree.repo, ["update-ref", "-d", `refs/longtable-held/${landed}`]); } catch {} }
  return { files, commit: pushed ? now.slice(0, 7) : commit, branch: landed, pushed, apart: landed !== branch };
}

// A job is done with its checkout: the kept ones stay for the next job, one made only for this job goes.
export function closeTree(tree) {
  if (!tree?.tree) return;
  try { rmSync(join(tree.dir, ".longtable-yours"), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (e) { log(`could not clear what was laid for a job: ${e.message}`); }
  giveSlot(tree.key, tree.slot);
  if (tree.slot === "work" || tree.slot === "read") return;
  try { tgit(tree.repo, ["worktree", "remove", "--force", tree.dir]); } catch (e) { log(`could not remove a checkout made for one job: ${String(e.message).split(/\r?\n/)[0]}`); }
  rmSync(tree.dir, { recursive: true, force: true });
}

// The checkouts and clones Longtable keeps, tidied when no job runs. A checkout with changes not committed is never
// touched. A reading checkout goes after an hour unused (it is quick to make again); a working one after a week; a
// shared clone no table uses any more after a week. Checkouts from before (one per task, one per table) go when
// clean, and a branch of ours that holds nothing of its own goes with them. The person's own worktrees are never
// looked at.
export function tidyTrees(repos, { quietDays = 7, readHours = 1, now = Date.now(), inUse = () => slotsInUse() > 0 } = {}) {
  const real = (p) => { try { return realpathSync.native(p); } catch { return resolve(p); } };
  const key = (p) => real(p).replace(/\\/g, "/").toLowerCase() + "/";
  const ours = key(join(home, "trees"));
  const out = { removed: [], deleted: [], kept: [] };
  if (inUse()) return out;
  let sharedClones = [];
  try { sharedClones = readdirSync(join(home, "repos")).filter((n) => n.endsWith(".git")).map((n) => join(home, "repos", n)); } catch {}
  for (const repo of [...new Set([...(repos || []).filter(Boolean), ...sharedClones])]) {
    let list = "";
    try { list = tgit(repo, ["worktree", "list", "--porcelain"]); } catch { continue; }
    for (const block of list.split(/\r?\n\r?\n/)) {
      const path = /^worktree (.+)$/m.exec(block)?.[1];
      const ref = /^branch (refs\/heads\/.+)$/m.exec(block)?.[1] || null;
      if (!path || !existsSync(path) || !key(path).startsWith(ours)) continue;
      const slot = path.replace(/[\\/]+$/, "").split(/[\\/]/).pop();
      // Read only through the git folder found from the repository's side, hooks and fsmonitor off: nothing an AI
      // wrote into the checkout is run.
      let gd = null;
      try { gd = gitDirOf(commonDir(repo), path); } catch {}
      const look = (args) => wt({ dir: path, gitDir: gd }, args);
      let dirty = true;
      try { if (gd) dirty = look(["status", "--porcelain"]) !== ""; } catch {}
      if (dirty) { out.kept.push({ path, why: "changes not committed" }); continue; }
      let at = 0;
      try { at = statSync(path).mtimeMs; } catch {}
      if (slot === "read" && now - at < readHours * 3600 * 1000) { out.kept.push({ path, why: "read from recently" }); continue; }
      const branch = ref ? ref.slice("refs/heads/".length) : null;
      const mine = !!branch && branch.startsWith("longtable/");
      let unique = false;
      if (mine) {
        try {
          const tip = tgit(repo, ["rev-parse", ref]);
          unique = !tgit(repo, ["for-each-ref", "--contains", tip, "--format=%(refname)"]).split(/\r?\n/).some((r) => r && !r.startsWith("refs/heads/longtable/"));
        } catch { unique = true; }
      }
      if (slot === "work" || unique) {
        // A kept working checkout counts from when a job last opened it; one from before, from its last commit.
        let used = slot === "work" ? at : 0;
        try { used = Math.max(used, Number(look(["log", "-1", "--format=%ct"])) * 1000); } catch {}
        if (now - used < quietDays * 24 * 3600 * 1000) { out.kept.push({ path, why: "work from this week" }); continue; }
      }
      try { tgit(repo, ["worktree", "remove", "--force", path]); out.removed.push(path); } catch { out.kept.push({ path, why: "could not be removed" }); continue; }
      if (mine && !unique) { try { tgit(repo, ["branch", "-D", branch]); out.deleted.push(branch); } catch {} }
    }
    try { tgit(repo, ["worktree", "prune"]); } catch {}
  }
  // A shared clone with no checkout left that nothing has fetched into for a week.
  for (const clone of sharedClones) {
    try {
      const left = tgit(clone, ["worktree", "list", "--porcelain"]).split(/\r?\n\r?\n/).filter((b) => /^worktree /m.test(b) && !/^bare$/m.test(b)).length;
      const held = tgit(clone, ["for-each-ref", "--format=%(refname)", "refs/longtable-held/"]);
      if (held) { out.kept.push({ path: clone, why: "work not pushed yet" }); continue; }
      if (!left && now - statSync(join(clone, "FETCH_HEAD")).mtimeMs > quietDays * 24 * 3600 * 1000) { rmSync(clone, { recursive: true, force: true }); out.removed.push(clone); }
    } catch {}
  }
  return out;
}

// The main branch of the person's own repository, whatever branch their folder is on now: what its own remote calls
// its default, else main or master, else the branch they are on.
function mainOf(repo) {
  try { const r = tgit(repo, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]); if (r) return r.replace(/^origin\//, ""); } catch {}
  for (const b of ["main", "master"]) { try { tgit(repo, ["rev-parse", "--verify", "--quiet", `refs/heads/${b}`]); return b; } catch {} }
  try { return tgit(repo, ["symbolic-ref", "--short", "HEAD"]); } catch { return "main"; }
}

// ---- Keeping finished work: the task's branch put into the project's default branch ----
//
// Asked for by "Keep it" (or by itself where the table says so). Git only, no AI. The two are put together without
// touching any files first (merge-tree): when they changed the same lines nothing moves and that is said. Otherwise
// the result goes where the table reads the code: pushed to the default branch there (never forced), or, when the
// table reads the person's own repository, written into the branch their folder is on. A folder with work of its own
// in the same files is never written over: git refuses, and that is said.
// `auto`: kept by itself, nobody pressed anything. Then it only ever moves the person's own repository, and only when
// the folder that would move has nothing unsaved; pushing to a server's default branch by itself needs the table set
// to it (`chosen`). `at`: the commit the task finished at, so later pushes to its branch are never swept in.
export function keepWork(seat, branch, title, who, { auto = false, chosen = false, at = null } = {}) {
  safeBranch(branch);
  const own = realRepo(seat);
  if (!own && !seat.source) throw new Error("this table has no code connected");
  const local = own ? sameRepo(seat.source, own) : false;
  const repo = own || sharedClone(seat.source);
  const url = local ? null : own ? seat.source : "origin";
  const into = local ? mainOf(repo) : defaultName(repo, local, !own, url);
  if (!/^[A-Za-z0-9._/-]{1,100}$/.test(into) || into.startsWith("longtable/")) throw new Error(`the default branch ${into} is not one work can be kept into`);
  const rev = (r) => { try { return tgit(repo, ["rev-parse", "--verify", "--quiet", `${r}^{commit}`]); } catch { return null; } };
  if (auto && !local && !chosen) return { waiting: true, into, why: "the table keeps work into a shared repository only when someone presses Keep it" };
  const branchTip = local ? rev(`refs/heads/${branch}`) : sourceTip(repo, url, `refs/heads/${branch}`);
  if (!branchTip) throw new Error(`the branch ${branch} is not there any more`);
  const ancestor = (a, b) => { try { tgit(repo, ["merge-base", "--is-ancestor", a, b]); return true; } catch { return false; } };
  // The task's own commit when it is still on its branch; anything pushed to the branch since is not this task's.
  const done = at && /^[0-9a-f]{7,40}$/.test(at) ? rev(at) : null;
  const tip = done && ancestor(done, branchTip) ? done : branchTip;
  const message = `Keep: ${String(title || branch).split(/\r?\n/)[0].slice(0, 72)}${String.fromCharCode(10, 10)}Kept at the table${who ? ` by ${who}` : ""}.`;
  let name = "", email = "";
  try { name = tgit(repo, ["config", "user.name"]); email = tgit(repo, ["config", "user.email"]); } catch {}
  const id = { ...quiet, GIT_AUTHOR_NAME: name || who || "Longtable", GIT_AUTHOR_EMAIL: email || "longtable@users.noreply.github.com", GIT_COMMITTER_NAME: name || who || "Longtable", GIT_COMMITTER_EMAIL: email || "longtable@users.noreply.github.com" };
  const together = (main) => {
    if (ancestor(tip, main)) return { already: true, commit: main };
    if (ancestor(main, tip)) return { commit: tip };
    let out = "";
    try { out = execFileSync("git", ["-c", "core.quotePath=false", "merge-tree", "--write-tree", "--name-only", main, tip], { cwd: repo, env: quiet, windowsHide: true, stdio: ["ignore", "pipe", "pipe"], timeout: 120000 }).toString(); }
    catch (e) {
      if (e.status === 1) return { clash: String(e.stdout || "").split(/\r?\n/).slice(1).filter((l) => l && !/^(Auto-merging|CONFLICT)/.test(l)).slice(0, 20) };
      throw new Error(`git could not put the two together: ${String(e.stderr || e.message).split(/\r?\n/)[0]}`);
    }
    const tree = out.split(/\r?\n/)[0];
    return { commit: execFileSync("git", ["commit-tree", tree, "-p", main, "-p", tip, "-m", message], { cwd: repo, env: id, windowsHide: true, stdio: ["ignore", "pipe", "pipe"], timeout: 120000 }).toString().trim() };
  };
  if (local) {
    const main = rev(`refs/heads/${into}`);
    if (!main) throw new Error(`there is no branch ${into} to keep it into`);
    const t = together(main);
    if (t.clash) return { clash: true, into, files: t.clash };
    if (t.already) return { kept: true, into, commit: main.slice(0, 7), already: true };
    const folder = checkedOutAt(repo, into);
    if (!folder) { tgit(repo, ["update-ref", `refs/heads/${into}`, t.commit, main]); return { kept: true, into, commit: t.commit.slice(0, 7) }; }
    // Kept by itself: only into a folder with nothing unsaved, so it never lands in the middle of their own work.
    if (auto) {
      let unsaved = "x";
      try { unsaved = execFileSync("git", ["status", "--porcelain"], { cwd: folder, env: quiet, windowsHide: true, stdio: ["ignore", "pipe", "pipe"], timeout: 120000 }).toString().trim(); } catch {}
      if (unsaved) return { waiting: true, into, why: "the folder it would go into has work not saved yet" };
    }
    // Their folder is on that branch: brought forward by git itself, which refuses rather than write over their work.
    try { execFileSync("git", ["-c", `core.hooksPath=${noHooks()}`, "merge", "--ff-only", "--quiet", t.commit], { cwd: folder, env: quiet, windowsHide: true, stdio: ["ignore", "pipe", "pipe"], timeout: 120000 }); }
    catch (e) {
      const why = String(e.stderr || e.message);
      if (/would be overwritten|untracked working tree files/i.test(why)) return { failed: true, into, why: "the folder it would go into has changes of its own in the same files, not saved yet" };
      throw new Error(`git could not bring the folder forward: ${why.split(/\r?\n/)[0]}`);
    }
    return { kept: true, into, commit: t.commit.slice(0, 7) };
  }
  // Pushed to the default branch where the table reads the code: tried again if it moved meanwhile, never forced.
  for (let i = 0; i < 3; i++) {
    const main = sourceTip(repo, url, `refs/heads/${into}`);
    if (!main) throw new Error(`there is no branch ${into} to keep it into`);
    const t = together(main);
    if (t.clash) return { clash: true, into, files: t.clash };
    if (t.already) return { kept: true, into, commit: main.slice(0, 7), already: true };
    try {
      execFileSync("git", ["-c", `core.hooksPath=${noHooks()}`, "push", "--quiet", "--no-verify", url, `${t.commit}:refs/heads/${into}`], { cwd: repo, env: quiet, windowsHide: true, stdio: ["ignore", "pipe", "pipe"], timeout: 120000 });
      return { kept: true, into, commit: t.commit.slice(0, 7) };
    } catch (e) {
      const why = String(e.stderr || e.message);
      if (!/rejected|fetch first|non-fast-forward|stale info/i.test(why)) throw new Error(`git could not push to ${into}: ${why.split(/\r?\n/).find((l) => l.trim()) || "no reason given"}`);
    }
  }
  throw new Error(`${into} kept moving while this was being kept; try again`);
}
