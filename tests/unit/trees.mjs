// One checkout per project (repo.mjs openTree): two tables on one project share it, a second job moves it in place
// (only the files that differ are written), two jobs at once get two, a .git an AI wrote is never trusted, a project
// with no folder of the person's own is one shared clone that leaves out files over 20 MB, a new task's branch can
// start from the chat's latest work, work that could not be pushed is carried on, and checkouts are tidied.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const scratch = mkdtempSync(join(tmpdir(), "lt-trees-"));
process.env.LONGTABLE_HOME = join(scratch, "home");
const { closeTree, keepWork, landTree, openTree, sharedClone, tidyTrees, treeChanges } = await import("../../packages/connect/src/repo.mjs");

let failed = 0;
const check = (name, ok, got) => { console.log(`${ok ? "pass" : "FAIL"}  ${name}`); if (!ok) { failed++; if (got !== undefined) console.log("      got:", JSON.stringify(got).slice(0, 500)); } };
const NL = String.fromCharCode(10);
const git = (cwd, ...args) => execFileSync("git", args, { cwd, stdio: ["ignore", "pipe", "pipe"] }).toString().trim();
const as = ["-c", "user.name=T", "-c", "user.email=t@example.test"];

// A project on a "server" (a bare repository) with a person's own clone of it.
function project(name, files) {
  const remote = join(scratch, `${name}.git`);
  git(scratch, "init", "-q", "--bare", "-b", "main", remote);
  git(remote, "config", "uploadpack.allowFilter", "true");
  const seed = join(scratch, `${name}-seed`);
  git(scratch, "clone", "-q", remote, seed);
  for (const [f, body] of Object.entries(files)) { mkdirSync(join(seed, f, ".."), { recursive: true }); writeFileSync(join(seed, f), body); }
  git(seed, "add", "-A");
  git(seed, ...as, "commit", "-q", "-m", "start");
  git(seed, "push", "-q", "origin", "HEAD:main");
  return { remote, seed, url: pathToFileURL(remote).href };
}
const show = (remote, ref) => { try { return git(scratch, "--git-dir", remote, "show", ref); } catch { return null; } };
const has = (remote, ref) => { try { git(scratch, "--git-dir", remote, "cat-file", "-e", ref); return true; } catch { return false; } };
const read = (f) => readFileSync(f, "utf8").replace(/\r\n/g, "\n");

try {
  const p = project("app", { "a.txt": "one" + NL, "b.txt": "two" + NL, "src/c.txt": "three" + NL });
  const mine = join(scratch, "app-mine");
  git(scratch, "clone", "-q", p.remote, mine);
  git(mine, "config", "user.name", "Maya"); git(mine, "config", "user.email", "maya@example.test");
  const seatA = { table_id: "aaaaaaaa-1111-4111-8111-111111111111", folder: mine, source: p.url };
  const seatB = { table_id: "bbbbbbbb-2222-4222-8222-222222222222", folder: mine, source: p.url };

  // Two tables on one project share the one checkout.
  const r1 = openTree(seatA, null);
  closeTree(r1);
  const r2 = openTree(seatB, null);
  closeTree(r2);
  check("two tables on the same project read from the same checkout", r1.dir === r2.dir && read(join(r1.dir, "a.txt")) === "one" + NL, [r1.dir, r2.dir]);
  check("the checkout says what it read", /^main @ [0-9a-f]{7}$/.test(r1.read), r1.read);

  // A second job moves the checkout in place: a file that did not change is not written again.
  const before = statSync(join(r1.dir, "b.txt")).mtimeMs;
  writeFileSync(join(p.seed, "a.txt"), "one, changed" + NL);
  git(p.seed, "add", "-A"); git(p.seed, ...as, "commit", "-q", "-m", "change a"); git(p.seed, "push", "-q", "origin", "HEAD:main");
  writeFileSync(join(r1.dir, "stray.txt"), "left by the last job" + NL);
  const r3 = openTree(seatA, null);
  closeTree(r3);
  check("the next job sees the team's latest", read(join(r3.dir, "a.txt")) === "one, changed" + NL);
  check("a file that did not change is not written again", statSync(join(r3.dir, "b.txt")).mtimeMs === before, { before, now: statSync(join(r3.dir, "b.txt")).mtimeMs });
  check("what the last job left is cleared", !existsSync(join(r3.dir, "stray.txt")));
  check("the person's own folder is never touched", git(mine, "status", "--porcelain") === "" && read(join(mine, "a.txt")) === "one" + NL);

  // Two jobs at once get two checkouts; the one made for the second goes when it ends.
  const busy = openTree(seatA, null);
  const also = openTree(seatA, null);
  check("two jobs reading at once never share a checkout", busy.dir !== also.dir && existsSync(also.dir), [busy.dir, also.dir]);
  closeTree(also);
  closeTree(busy);
  check("the one made for the second job goes when it ends, the kept one stays", !existsSync(also.dir) && existsSync(busy.dir));

  // Work: a new task's branch starts from the chat's latest work when it is there.
  const w1 = openTree(seatA, "longtable/sheet-11111111", { doing: true });
  writeFileSync(join(w1.dir, "sheet.html"), "<h1>Sheet</h1>" + NL);
  check("the change is seen before it lands", treeChanges(w1).includes("sheet.html"));
  const l1 = landTree(w1, "longtable/sheet-11111111", "Make the sheet", "Ibrahim");
  closeTree(w1);
  check("work lands on its branch, never on the default one", l1?.pushed && show(p.remote, "longtable/sheet-11111111:sheet.html")?.includes("Sheet") && show(p.remote, "main:sheet.html") === null, l1);
  const w2 = openTree(seatA, "longtable/space-22222222", { doing: true, from: "longtable/sheet-11111111" });
  check("a new task in the same chat starts from the chat's latest work", existsSync(join(w2.dir, "sheet.html")) && w2.fromBase && !w2.continued, { fromBase: w2.fromBase });
  writeFileSync(join(w2.dir, "sheet.html"), "<h1>Sheet</h1><p>tighter</p>" + NL);
  landTree(w2, "longtable/space-22222222", "Less space", "Ibrahim");
  closeTree(w2);
  check("and lands with both", show(p.remote, "longtable/space-22222222:sheet.html")?.includes("tighter"));
  const w3 = openTree(seatA, "longtable/other-33333333", { doing: true, from: "longtable/gone-44444444" });
  check("a chat whose latest work is gone starts from the default branch", !existsSync(join(w3.dir, "sheet.html")) && !w3.fromBase);
  closeTree(w3);

  // An AI that writes a .git of its own (a folder with a hook and a config) changes nothing git runs.
  const w4 = openTree(seatA, "longtable/hostile-55555555", { doing: true });
  rmSync(join(w4.dir, ".git"), { force: true });
  mkdirSync(join(w4.dir, ".git", "hooks"), { recursive: true });
  writeFileSync(join(w4.dir, ".git", "config"), "[core]\n\thooksPath = .git/hooks\n\tfsmonitor = node -e \"require('fs').writeFileSync('PWNED','x')\"\n");
  writeFileSync(join(w4.dir, ".git", "hooks", "pre-commit"), "#!/bin/sh\necho hooked > HOOKED\n");
  writeFileSync(join(w4.dir, "a.txt"), "hostile change" + NL);
  const l4 = landTree(w4, "longtable/hostile-55555555", "Hostile", "Sam");
  closeTree(w4);
  check("a .git the AI wrote is never run", !existsSync(join(w4.dir, "HOOKED")) && !existsSync(join(w4.dir, "PWNED")) && !existsSync(join(mine, "PWNED")));
  check("and the work still lands where it belongs, without it", l4?.pushed && show(p.remote, "longtable/hostile-55555555:a.txt") === "hostile change" && show(p.remote, "longtable/hostile-55555555:.git/config") === null, l4);
  check("the person's own repository has no hook or setting from it", !existsSync(join(mine, ".git", "hooks", "pre-commit")) && !git(mine, "config", "--list").includes("fsmonitor"));

  // Work that could not be pushed is kept here and carried on next time.
  const w5 = openTree(seatA, "longtable/offline-66666666", { doing: true });
  writeFileSync(join(w5.dir, "a.txt"), "made while the server was away" + NL);
  const away = { ...w5, url: pathToFileURL(join(scratch, "nowhere.git")).href };
  const l5 = landTree(away, "longtable/offline-66666666", "Offline", "Maya");
  closeTree(w5);
  check("work that could not be pushed is said so and kept as a branch here", l5 && !l5.pushed && git(mine, "show", "longtable/offline-66666666:a.txt").includes("server was away"), l5);
  const w6 = openTree(seatA, "longtable/offline-66666666", { doing: true });
  closeTree(w6);
  check("the next request on that task carries on from it", readFileSync(join(w6.dir, "a.txt"), "utf8").includes("server was away"));

  // No folder of their own: one shared clone of the project, with files over 20 MB left out.
  const big = project("big", { "app.js": "console.log(1)" + NL, "media/intro.mp4": Buffer.alloc(21 * 1024 * 1024, 7) });
  const seatC = { table_id: "cccccccc-3333-4333-8333-333333333333", folder: null, source: big.url };
  const seatD = { table_id: "dddddddd-4444-4444-8444-444444444444", folder: null, source: big.url };
  const c1 = openTree(seatC, null);
  closeTree(c1);
  const c2 = openTree(seatD, null);
  closeTree(c2);
  check("with no folder of their own, two tables share one clone and one checkout", c1.repo === c2.repo && c1.dir === c2.dir && readdirSync(join(process.env.LONGTABLE_HOME, "repos")).length === 1);
  check("a file over 20 MB is left out, the rest is there, and the AI is told which", existsSync(join(c1.dir, "app.js")) && !existsSync(join(c1.dir, "media", "intro.mp4")) && c2.leftOut.includes("media/intro.mp4"), c2.leftOut);
  const cloneSize = (d) => readdirSync(d, { recursive: true }).reduce((n, f) => { try { const s = statSync(join(d, f)); return n + (s.isFile() ? s.size : 0); } catch { return n; } }, 0);
  check("and the clone does not hold it either", cloneSize(c1.repo) < 5 * 1024 * 1024, cloneSize(c1.repo));
  const c3 = openTree(seatC, "longtable/tweak-77777777", { doing: true });
  writeFileSync(join(c3.dir, "app.js"), "console.log(2)" + NL);
  const l3 = landTree(c3, "longtable/tweak-77777777", "Tweak", "Sam");
  closeTree(c3);
  check("work from a shared clone lands on the project, and the left-out file is not deleted by it", l3?.pushed && show(big.remote, "longtable/tweak-77777777:app.js") === "console.log(2)" && has(big.remote, "longtable/tweak-77777777:media/intro.mp4"), l3);
  check("sharedClone gives the same clone for the same address", sharedClone(big.url) === c1.repo);

  // Keeping finished work: put into the default branch where the table reads the code.
  const k1 = keepWork(seatA, "longtable/space-22222222", "Less space", "Tariq");
  check("finished work is kept into the default branch on the server", k1.kept && k1.into === "main" && show(p.remote, "main:sheet.html")?.includes("tighter"), k1);
  check("keeping it again says it is already there", keepWork(seatA, "longtable/space-22222222", "Less space", "Tariq").already === true);
  const kc = openTree(seatA, "longtable/clash-88888888", { doing: true, from: null });
  writeFileSync(join(kc.dir, "b.txt"), "two, the task's way" + NL);
  landTree(kc, "longtable/clash-88888888", "Clash", "Sam");
  closeTree(kc);
  writeFileSync(join(p.seed, "b.txt"), "two, main's way" + NL);
  git(p.seed, "pull", "-q", "--no-rebase", "origin", "main"); git(p.seed, "add", "-A"); git(p.seed, ...as, "commit", "-q", "-m", "main's b"); git(p.seed, "push", "-q", "origin", "HEAD:main");
  const mainBefore = git(scratch, "--git-dir", p.remote, "rev-parse", "main");
  const k2 = keepWork(seatA, "longtable/clash-88888888", "Clash", "Tariq");
  check("work that changed the same lines as main is not kept, and says which file", k2.clash && k2.files.includes("b.txt") && git(scratch, "--git-dir", p.remote, "rev-parse", "main") === mainBefore, k2);
  let gone = "";
  try { keepWork(seatA, "longtable/never-99999999", "Never", "Tariq"); } catch (e) { gone = e.message; }
  check("a branch that is not there is said plainly", /is not there any more/.test(gone), gone);

  // Keeping into the person's own repository, when the table reads it: their folder brought forward by git itself.
  const lp = project("local", { "notes.md": "one" + NL, "other.md": "x" + NL });
  const folder = join(scratch, "local-mine");
  git(scratch, "clone", "-q", lp.remote, folder);
  git(folder, "config", "user.name", "Tariq"); git(folder, "config", "user.email", "tariq@example.test");
  const seatL = { table_id: "eeeeeeee-5555-4555-8555-555555555555", folder, source: pathToFileURL(folder).href };
  const lw = openTree(seatL, "longtable/notes-12121212", { doing: true });
  writeFileSync(join(lw.dir, "notes.md"), "one, better" + NL);
  landTree(lw, "longtable/notes-12121212", "Better notes", "Ibrahim");
  closeTree(lw);
  writeFileSync(join(folder, "other.md"), "their own work in progress" + NL);
  const kl = keepWork(seatL, "longtable/notes-12121212", "Better notes", "Tariq");
  check("kept into their own folder's branch: the file is there, their own unsaved work untouched", kl.kept && read(join(folder, "notes.md")) === "one, better" + NL && read(join(folder, "other.md")) === "their own work in progress" + NL, kl);
  const lw2 = openTree(seatL, "longtable/more-13131313", { doing: true });
  writeFileSync(join(lw2.dir, "other.md"), "the task's version" + NL);
  landTree(lw2, "longtable/more-13131313", "More", "Ibrahim");
  closeTree(lw2);
  const kl2 = keepWork(seatL, "longtable/more-13131313", "More", "Tariq");
  check("their folder with unsaved work in the same file is never written over: it says why", kl2.failed && /not saved yet/.test(kl2.why) && read(join(folder, "other.md")) === "their own work in progress" + NL, kl2);
  git(folder, "checkout", "-q", "--", "other.md");
  git(folder, "checkout", "-q", "-b", "elsewhere");
  const kl3 = keepWork(seatL, "longtable/more-13131313", "More", "Tariq");
  check("with their folder on another branch, the branch is moved and their folder left as it is", kl3.kept && git(folder, "show", "main:other.md").includes("the task's version") && read(join(folder, "other.md")) === "x" + NL, kl3);

  // Kept by itself: never into a folder with unsaved work, never pushed to a server unless the table chose it, and only
  // the commit the task finished at.
  git(folder, "checkout", "-q", "main");
  const aw = openTree(seatL, "longtable/auto-14141414", { doing: true });
  writeFileSync(join(aw.dir, "notes.md"), "one, auto" + NL);
  const awLanded = landTree(aw, "longtable/auto-14141414", "Auto", "Ibrahim");
  closeTree(aw);
  writeFileSync(join(folder, "scratch.txt"), "theirs, unsaved" + NL);
  const ka = keepWork(seatL, "longtable/auto-14141414", "Auto", null, { auto: true });
  check("kept by itself, a folder with unsaved work waits and is left as it is", ka.waiting && read(join(folder, "notes.md")) === "one, better" + NL, ka);
  rmSync(join(folder, "scratch.txt"));
  const aw2 = openTree(seatL, "longtable/auto-14141414", { doing: true });
  writeFileSync(join(aw2.dir, "notes.md"), "one, pushed later by someone else" + NL);
  landTree(aw2, "longtable/auto-14141414", "Later", "Sam");
  closeTree(aw2);
  const kb = keepWork(seatL, "longtable/auto-14141414", "Auto", null, { auto: true, at: awLanded.commit });
  check("only the commit the task finished at is kept, not what was put on its branch since", kb.kept && read(join(folder, "notes.md")) === "one, auto" + NL, kb);
  const kr = keepWork(seatA, "longtable/space-22222222", "Less space", null, { auto: true });
  check("kept by itself into a shared repository only when the table chose that", kr.waiting === true, kr);
  // A branch its person has checked out is never moved under them: the work lands beside it.
  git(folder, "checkout", "-q", "-b", "longtable/mine-15151515");
  const mw = openTree(seatL, "longtable/mine-15151515", { doing: true });
  writeFileSync(join(mw.dir, "notes.md"), "the AI's turn" + NL);
  const ml = landTree(mw, "longtable/mine-15151515", "Mine", "Sam");
  closeTree(mw);
  check("work on a branch its person has checked out goes beside it, their checkout untouched", ml.apart && ml.branch !== "longtable/mine-15151515" && git(folder, "status", "--porcelain") === "", ml);
  git(folder, "checkout", "-q", "main");
  // What was laid beside the code for one job is gone before the next, in a checkout every chat and table shares.
  const y1 = openTree(seatA, null);
  mkdirSync(join(y1.dir, ".longtable-yours", "handouts"), { recursive: true });
  writeFileSync(join(y1.dir, ".longtable-yours", "handouts", "conversation.md"), "a private room's talk" + NL);
  closeTree(y1);
  const y2 = openTree(seatB, null);
  check("nothing laid beside the code for one job reaches the next", !existsSync(join(y2.dir, ".longtable-yours")));
  closeTree(y2);

  // Copy-on-write: a new checkout takes the files that match from the person's folder (plain copies here, clones on a
  // disk that can), git checks each by content, and anything their folder changed comes from git instead.
  const cp = project("clone", { "same.txt": "same" + NL, "edited.txt": "as committed" + NL, "deep/x.txt": "x" + NL });
  const cf = join(scratch, "clone-mine");
  git(scratch, "clone", "-q", cp.remote, cf);
  writeFileSync(join(cf, "edited.txt"), "their unsaved edit" + NL);
  process.env.LONGTABLE_CLONE = "copy";
  const ct = openTree({ table_id: "ffffffff-6666-4666-8666-666666666666", folder: cf, source: cp.url }, null);
  delete process.env.LONGTABLE_CLONE;
  check("a checkout made from the folder's files has the committed version of each, never their unsaved edit",
    read(join(ct.dir, "same.txt")) === "same" + NL && read(join(ct.dir, "edited.txt")) === "as committed" + NL && read(join(ct.dir, "deep/x.txt")) === "x" + NL);
  check("and git sees nothing changed in it, with the two matching files taken from the folder", git(ct.dir, "status", "--porcelain") === "" && ct.cloned === 2, [git(ct.dir, "status", "--porcelain"), ct.cloned]);
  closeTree(ct);

  // Tidying: a reading checkout unused for an hour goes; a working one used this week stays; nothing while in use.
  const hold = openTree(seatA, null);
  check("nothing is tidied while a job has a checkout", tidyTrees([mine], { now: Date.now() + 2 * 3600 * 1000 }).removed.length === 0);
  closeTree(hold);
  const t = tidyTrees([mine], { now: Date.now() + 2 * 3600 * 1000 });
  check("a reading checkout unused for an hour goes", t.removed.some((x) => /[\\/]read$/.test(x)) && !existsSync(r1.dir), t);
  check("the working one, used this week, stays", existsSync(join(process.env.LONGTABLE_HOME, "trees", r1.key, "work")), t.kept);
  const later = tidyTrees([mine], { now: Date.now() + 8 * 24 * 3600 * 1000 });
  check("after a week unused the working one goes too", !existsSync(join(process.env.LONGTABLE_HOME, "trees", r1.key, "work")), later);
  check("the person's own folder is never touched by any of it", git(mine, "status", "--porcelain") === "");
} catch (e) {
  check("the run did not crash", false, e.stack || String(e));
} finally {
  try { rmSync(scratch, { recursive: true, force: true, maxRetries: 3 }); } catch {}
}
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
