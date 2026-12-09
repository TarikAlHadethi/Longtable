// Step 4 check: several Claudes at one table. Each introduces itself; a deeper question gets a view from one and
// one combined answer from the final-answer Claude, with the files it read and "How they got here".
// Done when a deeper question returns one answer with sources and "How they got here".
//
// Both connections run here, each in its own settings folder, on this computer's saved Claude sign-in, on Haiku.
//
//   node tests/ai/combined-answer.mjs

import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { accessToken, inviteLink, join as joinTable, launch, rest, startTable, olderWay } from "../lib.mjs";

const repoRoot = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const bin = join(repoRoot, "packages", "connect", "bin", "longtable.mjs");
const run = Date.now().toString(36);
const results = { checks: {} };
const check = (name, ok, detail) => { results.checks[name] = ok ? "pass" : `FAIL ${detail ?? ""}`.trim(); };
const savedSignIn = join(homedir(), ".longtable", "secrets", "claude-token.bin");
if (!existsSync(savedSignIn)) throw new Error("No saved Claude sign-in on this computer.");

function home() {
  const dir = mkdtempSync(join(tmpdir(), "longtable-home-"));
  mkdirSync(join(dir, "secrets"), { recursive: true });
  copyFileSync(savedSignIn, join(dir, "secrets", "claude-token.bin"));
  return dir;
}

// Press Connect my Claude on this page, then do what that person's Claude would do after they press Send.
async function connect(page, dir) {
  await page.click("[data-testid=me-menu]");
  await page.click("button:has-text('Connect my AI')");
  await olderWay(page); await page.click("[data-testid=pick-claude]");
  await page.click("text=It is only on my computer");
  const message = await page.locator("[data-testid=connect-message]").textContent();
  const [, code, app] = message.match(/connect ([0-9A-F]{20}) --app (\S+)/);
  const env = { ...process.env, LONGTABLE_HOME: dir, LONGTABLE_MODEL: "haiku" };
  const r = spawnSync(process.execPath, [bin, "connect", code, "--app", app, "--repo", repoRoot, "--no-autostart", "--no-run"], { env, encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr || r.stdout);
  await page.locator("[role=dialog] button").last().click();
  return spawn(process.execPath, [bin, "run"], { env, stdio: "ignore", windowsHide: true });
}

const homes = [home(), home()];
const runners = [];
const browser = await launch();
try {
  const owner = await startTable(browser, `owner-${run}@example.test`, "Booking app", "Maya");
  const dev = await joinTable(browser, await inviteLink(owner.page, "developer"), `dev-${run}@example.test`, "Sam");
  const client = await joinTable(browser, await inviteLink(owner.page, "client"), `client-${run}@example.test`, "Dr. Ruiz");
  runners.push(await connect(dev.page, homes[0]));
  runners.push(await connect(owner.page, homes[1]));

  // Each Claude introduces itself, and the first one pins a summary of the project.
  await owner.page.waitForFunction(() => document.querySelectorAll("[data-ai='intro']").length >= 2, null, { timeout: 180000 });
  check("both Claudes introduce themselves", true);
  // The AIs keep a summary of the project and their introductions as notes they are all handed; nobody is shown a list.
  const notes = (await rest(await accessToken(owner.context), `notes?select=kind,title&table_id=eq.${owner.tableId}`)).body;
  const pinned = notes.map((n) => (n.kind === "summary" ? "The project" : n.title));
  results.pinned = pinned;
  check("the AIs keep a project summary and both introductions", pinned.includes("The project") && pinned.some((p) => p.includes("Maya")) && pinned.some((p) => p.includes("Sam")), JSON.stringify(pinned));

  // A deeper question: Sam's Claude gives a view, Maya's Claude (the owner's) writes the one answer.
  const asked = Date.now();
  await owner.page.fill("textarea", "Where is the 10-second undo window enforced, and could a client get around it to hear a decision early?");
  await owner.page.press("textarea", "Control+Enter");
  await owner.page.waitForFunction(() => [...document.querySelectorAll("[data-ai='true']")].some((el) => el.textContent.includes("one answer from")), null, { timeout: 240000 });
  results.answerSeconds = Math.round((Date.now() - asked) / 100) / 10;
  const answer = owner.page.locator("[data-ai='true']").filter({ hasText: "one answer from" }).last();
  results.answer = (await answer.textContent()).slice(-900);
  // How it was made sits in the line over the answer (opened by pressing it), not at the answer's end.
  results.made = await answer.locator("[data-testid=how]").textContent();
  check("one combined answer, written by Maya's Claude", /one answer from 2 Claudes, written by Maya/.test(results.made), results.made);

  const sources = await answer.locator("[data-testid=sources] span").allTextContents();
  results.sources = sources;
  check("it lists the files it read, all real", sources.length > 0 && sources.every((s) => existsSync(join(repoRoot, s))), JSON.stringify(sources));

  await answer.locator("[data-testid=how-line]").click();
  const how = await answer.locator("[data-testid=how]").textContent();
  results.how = how.slice(0, 900);
  check("How they got here shows Sam's view", /Sam's Claude/.test(how), how);

  const ownerToken = await accessToken(owner.context);
  const views = await rest(ownerToken, `messages?select=id,kind,meta&table_id=eq.${owner.tableId}&kind=eq.view`);

  // Found on the first run: the final Claude said no test covered the undo window while Sam's view cited
  // tests/db/decisions-and-wall.mjs, which does. A final answer must not deny what a view cited without reading it.
  const citedTest = views.body.some((v) => (v.meta?.sources ?? []).some((s) => s.startsWith("tests/")));
  const deniesTests = /no test|not covered by (a |any )?test|isn't tested|is not tested|no tests/i.test(results.answer);
  check("the final answer doesn't deny a test a view cited", !(citedTest && deniesTests), JSON.stringify({ citedTest, deniesTests }));
  const shownViews = await owner.page.evaluate((ids) => ids.filter((id) => {
    const el = document.querySelector(`[data-mid='${id}']`);
    return el && !el.closest("[data-testid=how]");
  }).length, views.body.map((v) => v.id));
  check("views stay in the back room, not in the chat", views.body.length === 3 && shownViews === 0, JSON.stringify({ views: views.body.length, shownViews }));

  const jobs = await rest(ownerToken, `jobs?select=kind,status,usage&table_id=eq.${owner.tableId}`);
  results.jobs = jobs.body.map((j) => `${j.kind}:${j.status}:${j.usage?.wall_ms ?? "-"}ms`);
  check("intro, view, plan, work and combine jobs all finished", jobs.body.length === 6 && jobs.body.every((j) => j.status === "done"), JSON.stringify(results.jobs));

  // The wall: the client reads no notes and no views.
  const clientToken = await accessToken(client.context);
  const cn = await rest(clientToken, "notes?select=id");
  const cv = await rest(clientToken, "messages?select=id&kind=eq.view");
  check("the client reads no notes and no views", cn.body.length === 0 && cv.body.length === 0, JSON.stringify({ notes: cn.body, views: cv.body }));

  if (process.env.SCREENSHOTS) {
    await owner.page.setViewportSize({ width: 1440, height: 1000 });
    await answer.scrollIntoViewIfNeeded();
    await owner.page.screenshot({ path: `${process.env.SCREENSHOTS}/step4-answer.png` });
  }
} finally {
  for (const r of runners) r.kill();
  await browser.close();
  for (const h of homes) rmSync(h, { recursive: true, force: true });
}

const failed = Object.values(results.checks).filter((v) => v !== "pass").length;
console.log(JSON.stringify(results, null, 2));
process.exit(failed ? 1 : 0);
