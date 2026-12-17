// Rewinding a chat can undo what the person's own AI changed in their folder (undo.mjs), as Claude Code's rewind
// offers the code as well as the conversation. Each file goes back to what it held before the run, only while it still
// holds what the run left: a file the person changed since is kept. Files it made are removed, files it deleted come
// back, work not committed before the run comes back as it was, and nothing is ever committed or staged. A note made
// in another folder is never applied here, and a note is used once. No database, no AI.
//
//   node tests/unit/undo.mjs
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const scratch = mkdtempSync(join(tmpdir(), "longtable-undo-"));
process.env.LONGTABLE_HOME = join(scratch, "home");
const { snapFolder, recordChanges, undoRuns, canUndo } = await import("../../packages/connect/src/undo.mjs");
const { folderState, folderChanges } = await import("../../packages/connect/src/repo.mjs");

const results = {};
const check = (name, ok, detail) => { results[name] = ok ? "pass" : `FAIL ${JSON.stringify(detail ?? "").slice(0, 300)}`; };
const git = (dir, ...a) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", ...a], { cwd: dir, stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
const read = (f) => (existsSync(f) ? readFileSync(f, "utf8") : null);

try {
  const folder = join(scratch, "project");
  mkdirSync(join(folder, "src"), { recursive: true });
  git(scratch, "init", "-q", folder);
  writeFileSync(join(folder, "src", "app.ts"), "one\n");
  writeFileSync(join(folder, "src", "old.ts"), "old\n");
  writeFileSync(join(folder, "notes.md"), "kept\n");
  git(folder, "add", "-A"); git(folder, "commit", "-q", "-m", "start");
  // Work in progress before the AI starts: a change not committed, and a new file.
  writeFileSync(join(folder, "notes.md"), "mine, not committed\n");
  writeFileSync(join(folder, "draft.txt"), "my draft\n");

  const job = "11111111-2222-3333-4444-555555555555";
  const before = folderState(folder);
  const snap = snapFolder(folder, before);
  // The AI's run: edits, a new file, a delete, and a change to work in progress.
  writeFileSync(join(folder, "src", "app.ts"), "two\n");
  writeFileSync(join(folder, "src", "new.ts"), "made by the AI\n");
  unlinkSync(join(folder, "src", "old.ts"));
  writeFileSync(join(folder, "notes.md"), "the AI changed my notes\n");
  writeFileSync(join(folder, "draft.txt"), "the AI changed my draft\n");
  const n = recordChanges(snap, folderChanges(before, folderState(folder)), job);
  check("every file the run changed is noted", n === 5, n);
  check("nothing was staged or committed", git(folder, "rev-list", "--count", "HEAD") === "1" && git(folder, "diff", "--cached", "--name-only") === "");
  check("a run is offered for undoing", canUndo([job]));
  // The person changes one of them afterwards: that one stays theirs.
  writeFileSync(join(folder, "src", "app.ts"), "three, by me\n");

  const other = join(scratch, "elsewhere");
  mkdirSync(other);
  check("a note from another folder is never applied", undoRuns(other, [job]).undone.length === 0 && canUndo([job]));

  const r = undoRuns(folder, [job, "not-an-id", "../../etc"]);
  check("a file it made is removed", read(join(folder, "src", "new.ts")) === null);
  check("a file it deleted comes back", read(join(folder, "src", "old.ts")) === "old\n");
  check("work not committed comes back as it was", read(join(folder, "notes.md")) === "mine, not committed\n" && read(join(folder, "draft.txt")) === "my draft\n");
  check("a file changed since is kept, and said", read(join(folder, "src", "app.ts")) === "three, by me\n" && r.kept.includes("src/app.ts"), r);
  check("it says what it put back", r.undone.length === 4, r);
  check("still nothing staged or committed", git(folder, "rev-list", "--count", "HEAD") === "1" && git(folder, "diff", "--cached", "--name-only") === "");
  check("a note is used once", !canUndo([job]) && undoRuns(folder, [job]).undone.length === 0);

  // Work it committed itself is undone too (the files, never the commit).
  const job2 = "22222222-2222-3333-4444-555555555555";
  const b2 = folderState(folder);
  const s2 = snapFolder(folder, b2);
  writeFileSync(join(folder, "src", "old.ts"), "committed by the AI\n");
  git(folder, "add", "src/old.ts"); git(folder, "commit", "-q", "-m", "ai");
  recordChanges(s2, folderChanges(b2, folderState(folder)), job2);
  undoRuns(folder, [job2]);
  check("a file it committed goes back", read(join(folder, "src", "old.ts")) === "old\n");
  check("a run that changed nothing leaves no note", recordChanges(snapFolder(folder, folderState(folder)), [], "33333333-2222-3333-4444-555555555555") === 0);
} catch (e) {
  results.error = `FAIL ${String(e?.stack || e).slice(0, 500)}`;
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
const failed = Object.values(results).filter((v) => v !== "pass").length;
console.log(JSON.stringify(results, null, 2));
console.log(failed ? `${failed} failed` : `all ${Object.keys(results).length} passed`);
process.exit(failed ? 1 : 0);
