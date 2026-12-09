// The environments a linked computer offers a table: the folders found in a made-up Claude Code history, newest
// first by when they were last used, never the home folder, Longtable's own, temporary or app folders, Claude Code's
// worktrees or a folder that is gone; only id, name and place (home as ~) are reported; a new environment is made
// beside the others as a git repository, with a fresh name when taken. No database, no AI.
//
//   node tests/unit/environments.mjs

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(fileURLToPath(new URL("../..", import.meta.url)));
mkdirSync(join(repoRoot, "tmp"), { recursive: true });
const scratch = mkdtempSync(join(repoRoot, "tmp", "envs-"));
process.env.LONGTABLE_HOME = join(scratch, "longtable");
process.env.LONGTABLE_CLAUDE_HOME = join(scratch, "claude");
const { envId, findEnvironments, makeEnvironment, reported } = await import("../../packages/connect/src/environments.mjs");
const results = {};
const check = (name, ok, detail) => { results[name] = ok ? "pass" : `FAIL ${JSON.stringify(detail ?? "").slice(0, 300)}`; };

try {
  const session = (slug, cwd, at, extra = "") => {
    mkdirSync(join(process.env.LONGTABLE_CLAUDE_HOME, "projects", slug), { recursive: true });
    writeFileSync(join(process.env.LONGTABLE_CLAUDE_HOME, "projects", slug, `${slug}.jsonl`),
      JSON.stringify({ type: "x", cwd, timestamp: "2026-01-01T00:00:00.000Z" }) + "\n" + extra + JSON.stringify({ type: "y", timestamp: at }) + "\n");
  };
  const shop = join(scratch, "Projects", "Shop");
  const notes = join(scratch, "Projects", "Notes");
  mkdirSync(join(shop, ".git"), { recursive: true });
  mkdirSync(notes, { recursive: true });
  session("shop", shop, "2026-12-01T10:00:00.000Z");
  session("notes", notes, "2026-12-05T10:00:00.000Z");
  session("home", homedir(), "2026-12-06T10:00:00.000Z");
  session("lt", join(process.env.LONGTABLE_HOME, "work", "x"), "2026-12-06T10:00:00.000Z");
  session("tmp", join(tmpdir(), "somewhere"), "2026-12-06T10:00:00.000Z");
  session("app", join(scratch, "AppData", "Local", "Claude", "scratch"), "2026-12-06T10:00:00.000Z");
  session("tree", join(shop, ".claude", "worktrees", "x"), "2026-12-06T10:00:00.000Z");
  session("gone", join(scratch, "Projects", "Gone"), "2026-12-07T10:00:00.000Z");
  const envs = findEnvironments();
  check("only real project folders are offered", envs.map((e) => e.name).join(",") === "Notes,Shop", envs.map((e) => e.path));
  check("newest first by when it was last used", envs[0].name === "Notes" && envs[0].at === "2026-12-05T10:00:00.000Z", envs);
  check("whether it is a git repository is known", envs.find((e) => e.name === "Shop").git === true && envs.find((e) => e.name === "Notes").git === false);
  check("the id is the same for the same folder", envs[1].id === envId(shop) && /^[0-9a-f]{16}$/.test(envs[1].id));
  const out = reported(envs);
  check("the full path is never reported", out.every((e) => !("path" in e)) && !JSON.stringify(out).includes(scratch.replace(/\\/g, "/").split("/").pop() + "/Projects/Shop"));

  const made = makeEnvironment("Bakery: new!", envs);
  check("a new environment is made beside the others, with a plain name", resolve(made) === resolve(join(scratch, "Projects", "Bakery new")), made);
  check("it is a git repository", existsSync(join(made, ".git")));
  const again = makeEnvironment("Bakery new", envs);
  check("a name already taken gets a number", resolve(again) === resolve(join(scratch, "Projects", "Bakery new 2")), again);
  let refused = false;
  try { makeEnvironment("..", envs); } catch { refused = true; }
  check("a name that is no name is refused", refused);
  check("a folder Longtable made shows before it has a session", findEnvironments([made]).some((e) => e.name === "Bakery new"));
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
const failed = Object.values(results).filter((v) => v !== "pass").length;
console.log(JSON.stringify(results, null, 2));
console.log(`${Object.keys(results).length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
