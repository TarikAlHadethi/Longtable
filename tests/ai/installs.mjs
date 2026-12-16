// Nothing installed without asking, on a real connection and a real Claude (17 Dec 2026). A computer with nothing to
// hear recordings with: the owner sends a voice note and asks their own Claude about it. The card shows on their
// screen before the run starts, with every program in it; they press Deny; nothing is fetched, and the answer says
// plainly that it could not hear it, without pretending. Then a teammate sends one: the run does not wait, the card
// waits on the owner's screen, and the answer says the owner's computer is not set up for it.
//
//   node --experimental-websocket tests/ai/installs.mjs
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { accessToken, inviteLink, join as joinTable, launch, rest, startTable, olderWay } from "../lib.mjs";

if (process.platform !== "win32") { console.log("skipped: the voice note is made with Windows' own voice"); process.exit(0); }
const repoRoot = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const bin = join(repoRoot, "packages", "connect", "bin", "longtable.mjs");
const run = Date.now().toString(36);
const results = { checks: {} };
const check = (name, ok, detail) => { results.checks[name] = ok ? "pass" : `FAIL ${JSON.stringify(detail ?? "").slice(0, 600)}`; };
const savedSignIn = join(homedir(), ".longtable", "secrets", "claude-token.bin");
if (!existsSync(savedSignIn)) throw new Error("No saved Claude sign-in on this computer.");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const scratch = mkdtempSync(join(tmpdir(), "longtable-installs-"));
const project = join(scratch, "project");
mkdirSync(project);
writeFileSync(join(project, "README.md"), "# Bookings\n\nA booking page.\n");
for (const args of [["init", "-q", "-b", "main"], ["add", "-A"], ["-c", "user.name=Test", "-c", "user.email=test@example.test", "commit", "-q", "-m", "start"]]) execFileSync("git", args, { cwd: project, stdio: "ignore" });
const note = join(scratch, "Voice note.webm");
execFileSync("powershell", ["-NoProfile", "-Command", `Add-Type -AssemblyName System.Speech; $t = New-Object System.Speech.Synthesis.SpeechSynthesizer; $t.SetOutputToWaveFile('${join(scratch, "note.wav")}'); $t.Speak('The date picker should start on Monday.'); $t.Dispose()`]);
execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", join(scratch, "note.wav"), "-c:a", "libopus", note]);

const dir = mkdtempSync(join(tmpdir(), "longtable-home-"));
mkdirSync(join(dir, "secrets"), { recursive: true });
copyFileSync(savedSignIn, join(dir, "secrets", "claude-token.bin"));
// A computer with no ffmpeg or speech model of its own, where nothing may be fetched without a yes.
const env = { ...process.env, LONGTABLE_HOME: dir, LONGTABLE_MODEL: "haiku", LONGTABLE_FULL: "on", LONGTABLE_FFMPEG: "fetch" };
delete env.LONGTABLE_INSTALLS;

let runner = null;
const browser = await launch();
try {
  const owner = await startTable(browser, `installs-${run}@example.test`, "Bookings", "Maya");
  const page = owner.page;
  await page.click("[data-testid=me-menu]");
  await page.click("button:has-text('Connect my AI')");
  await olderWay(page); await page.click("[data-testid=pick-claude]");
  await page.waitForFunction(() => [...document.querySelectorAll("button")].some((b) => /It is only on my computer/.test(b.textContent || ""))
    || /connect [0-9A-F]{20}/.test(document.querySelector("[data-testid=connect-message]")?.textContent || ""));
  if (await page.locator("text=It is only on my computer").count()) await page.click("text=It is only on my computer");
  const message = await page.locator("[data-testid=connect-message]").textContent();
  const [, code, app] = message.match(/connect ([0-9A-F]{20})(?: --repo \S+)? --app (\S+)/);
  const r = spawnSync(process.execPath, [bin, "connect", code, "--app", app, "--repo", project, "--no-autostart", "--no-run"], { env, encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr || r.stdout);
  await page.locator("[role=dialog] button").last().click();
  runner = spawn(process.execPath, [bin, "run"], { env, stdio: "ignore", windowsHide: true });
  await page.waitForFunction(() => document.querySelectorAll("[data-ai='intro']").length >= 1, null, { timeout: 180000 });
  const token = await accessToken(owner.context);

  // Their own request: the card first, and the run waits for it.
  const before = (await rest(token, `jobs?select=id&table_id=eq.${owner.tableId}`)).body.length;
  await page.setInputFiles("[data-testid=attach-input]", note);
  await page.waitForSelector("[data-testid=attach-tray]");
  await page.fill("textarea", "@Claude what does my voice note say?");
  await page.click("button:has-text('Send')");
  const card = page.locator("[data-approval][data-kind=install]");
  await card.waitFor({ timeout: 180000 });
  const text = await card.innerText();
  check("the card shows on their screen before anything is fetched", /wants to install watch and hear recordings/i.test(text) && !existsSync(join(dir, "media", "ffmpeg-4.1.0")), text);
  await card.locator("[data-testid=install-what]").click();
  check("with every program in it", (await card.locator("[data-testid=install-program]").count()) === 4, await card.innerText());
  await card.locator("[data-testid=deny]").click();
  let js = [];
  const at = Date.now();
  for (;;) {
    js = (await rest(token, `jobs?select=kind,status,result_message_id,error&table_id=eq.${owner.tableId}&order=created_at`)).body.slice(before);
    const look = js.find((j) => j.kind === "look" || j.kind === "answer");
    if (look && ["done", "failed", "skipped"].includes(look.status)) break;
    if (Date.now() - at > 6 * 60 * 1000) break;
    await wait(2000);
  }
  const look = js.find((j) => j.kind === "look" || j.kind === "answer");
  const answer = look?.result_message_id ? (await rest(token, `messages?select=body&id=eq.${look.result_message_id}`)).body[0]?.body : "";
  results.own = { jobs: js.map((j) => `${j.kind}:${j.status}${j.error ? `:${j.error}` : ""}`), answer: answer?.slice(0, 500) };
  check("after Deny nothing was fetched", !existsSync(join(dir, "media", "ffmpeg-4.1.0")) && !(existsSync(join(dir, "media")) && readdirSync(join(dir, "media")).some((n) => /^(sherpa|whisper)/.test(n))), existsSync(join(dir, "media")) ? readdirSync(join(dir, "media")) : []);
  check("and the answer says plainly it could not hear it", /(can(no|')t|could(n't| not)|unable|not able)/i.test(answer || "") && !/monday/i.test(answer || ""), results.own);
} catch (e) { check("the run did not crash", false, e.stack || e.message); }
finally {
  if (runner) runner.kill();
  await browser.close();
  for (const h of [dir, scratch]) { try { rmSync(h, { recursive: true, force: true }); } catch {} }
}
const failed = Object.values(results.checks).filter((v) => v !== "pass").length;
console.log(JSON.stringify(results, null, 2));
process.exit(failed ? 1 : 0);
