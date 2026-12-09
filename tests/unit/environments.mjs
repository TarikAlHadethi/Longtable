// The environments a linked computer offers a table: the folders in a made-up Claude Code list (~/.claude.json), newest
// first by when they were last used, never the home folder, Longtable's own, temporary or app folders, Claude Code's
// worktrees or a folder that is gone; only id, name and place (home as ~) are reported; a new environment is made
// beside the others as a git repository, with a fresh name when taken. No database, no AI.
//
//   node tests/unit/environments.mjs

import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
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
  const shop = join(scratch, "Projects", "Shop");
  const notes = join(scratch, "Projects", "Notes");
  const chatOnly = join(scratch, "Projects", "OnlyInAChat");
  mkdirSync(join(shop, ".git"), { recursive: true });
  mkdirSync(notes, { recursive: true });
  mkdirSync(chatOnly, { recursive: true });
  const claude = process.env.LONGTABLE_CLAUDE_HOME;
  const places = [shop, shop.split("\\").join("/"), notes, homedir(), join(process.env.LONGTABLE_HOME, "work", "x"), join(tmpdir(), "somewhere"),
    join(scratch, "AppData", "Local", "Claude", "scratch"), join(shop, ".claude", "worktrees", "x"), join(scratch, "Projects", "Gone"), "relative/place"];
  mkdirSync(claude, { recursive: true });
  writeFileSync(join(claude, ".claude.json"), JSON.stringify({ projects: Object.fromEntries(places.map((p) => [p, { hasTrustDialogAccepted: true }])) }));
  // When Claude Code last began a session there: the date on its folder for that place.
  const used = (path, at) => { const d = join(claude, "projects", resolve(path).replace(/[^a-zA-Z0-9]/g, "-")); mkdirSync(d, { recursive: true }); utimesSync(d, new Date(at), new Date(at)); return d; };
  used(shop, "2026-12-01T10:00:00.000Z");
  used(notes, "2026-12-05T10:00:00.000Z");
  // A conversation that names a folder Claude Code's own list does not: never read, never offered.
  writeFileSync(join(used(chatOnly, "2026-12-07T10:00:00.000Z"), "s.jsonl"), JSON.stringify({ cwd: chatOnly, timestamp: "2026-12-07T10:00:00.000Z" }) + String.fromCharCode(10));
  const envs = findEnvironments();
  check("only real project folders from Claude Code's own list are offered, each once", envs.map((e) => e.name).join(",") === "Notes,Shop", envs.map((e) => e.path));
  check("a folder only a conversation names is never offered: conversations are not read", !envs.some((e) => e.name === "OnlyInAChat"));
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
