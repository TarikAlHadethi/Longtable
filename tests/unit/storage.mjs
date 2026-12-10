// The room Longtable takes on a computer: counted honestly, leftovers of older versions removed, kept under its budget
// by taking away what is made again on demand, oldest first, and never Longtable's own programs.
import { execFileSync } from "node:child_process";
import { existsSync, linkSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const scratch = mkdtempSync(join(tmpdir(), "lt-storage-"));
process.env.LONGTABLE_HOME = join(scratch, "home");
const { budget, keepToBudget, leftovers, sizeOf } = await import("../../packages/connect/src/storage.mjs");
const home = process.env.LONGTABLE_HOME;

let failed = 0;
const check = (name, ok, got) => { console.log(`${ok ? "pass" : "FAIL"}  ${name}`); if (!ok) { failed++; if (got !== undefined) console.log("      got:", JSON.stringify(got).slice(0, 400)); } };
const MB = 1024 ** 2;
const file = (rel, mb, daysOld = 0) => {
  const p = join(home, rel);
  mkdirSync(join(p, ".."), { recursive: true });
  writeFileSync(p, Buffer.alloc(mb * MB));
  if (daysOld) { const t = new Date(Date.now() - daysOld * 86400000); utimesSync(p, t, t); utimesSync(join(p, ".."), t, t); }
  return p;
};
const age = (rel, days) => { const t = new Date(Date.now() - days * 86400000); utimesSync(join(home, rel), t, t); };

try {
  check("10 GB unless set otherwise", budget() === 10 * 1024 ** 3);
  process.env.LONGTABLE_STORAGE_GB = "3";
  check("a budget set for the computer is used", budget() === 3 * 1024 ** 3);
  delete process.env.LONGTABLE_STORAGE_GB;

  // Counted once however many links: an attachment linked into a job folder costs nothing more.
  const a = file("media/files/one/file", 2);
  mkdirSync(join(home, "jobs"), { recursive: true });
  linkSync(a, join(home, "jobs", "file"));
  check("a file with two links is counted once", sizeOf(home) === 2 * MB, sizeOf(home));

  // Leftovers: the browser window removed in November and the old reading copies go; per-table copies only once quiet
  // for two weeks.
  file("browser/Default/cache", 1);
  file("look/t1/a.txt", 1);
  file("copies/old/a.txt", 1, 30); age("copies/old", 30);
  file("copies/recent/a.txt", 1);
  file("work/old/a.txt", 1, 30); age("work/old", 30);
  file("copies/held/a.txt", 1, 30);
  execFileSync("git", ["init", "-q", join(home, "copies/held")]);
  execFileSync("git", ["-C", join(home, "copies/held"), "-c", "user.name=T", "-c", "user.email=t@example.test", "commit", "-q", "--allow-empty", "-m", "x"]);
  execFileSync("git", ["-C", join(home, "copies/held"), "update-ref", "refs/longtable/copy", "HEAD"]);
  for (const p of ["copies/held", "copies/held/.git", "copies/held/a.txt"]) age(p, 30);
  const gone = leftovers();
  check("an old client copy that holds work it could not push is never removed", existsSync(join(home, "copies/held")), gone);
  rmSync(join(home, "copies/held"), { recursive: true, force: true });
  check("the old browser and reading copies are removed", !existsSync(join(home, "browser")) && !existsSync(join(home, "look")), gone);
  check("a per-table copy quiet for a month is removed, one used today stays", !existsSync(join(home, "copies/old")) && !existsSync(join(home, "work/old")) && existsSync(join(home, "copies/recent")), gone);

  // Over the budget: what is made again on demand goes, oldest first, only as much as needed; the programs stay.
  file("poppler-26.09.0/bin/pdftoppm.exe", 3);
  file("media/seen/old/frames.bin", 3, 9); age("media/seen/old", 9);
  file("media/seen/new/frames.bin", 3, 1); age("media/seen/new", 1);
  const r = keepToBudget([], { limit: 9 * MB, inUse: () => false });
  check("over the budget, the oldest made-again files go first, and only as many as needed",
    !existsSync(join(home, "media/seen/old")) && existsSync(join(home, "media/seen/new")) && r.after <= 9 * MB && r.before > r.after, r);
  check("Longtable's own programs are never taken to make room", existsSync(join(home, "poppler-26.09.0/bin/pdftoppm.exe")));
  const r2 = keepToBudget([], { limit: 100 * MB });
  check("under the budget nothing is touched", r2.before === r2.after && existsSync(join(home, "media/seen/new")), r2);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
