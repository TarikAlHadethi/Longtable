// A video at a table with two Claudes: the owner attaches a short spoken clip and asks both AIs to watch it. Each
// AI's computer makes it into pictures and the words said in it; the other AI gives its view, the owner's Claude
// answers with it, and both say what the video asks for. Then a voice note on its own. (Windows: the clip is spoken
// by the system's voice.) Then a link to a short YouTube video.
//
//   node --experimental-websocket tests/ai/video.mjs
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { accessToken, inviteLink, join as joinTable, launch, rest, startTable, olderWay } from "../lib.mjs";

if (process.platform !== "win32") { console.log("skipped: the spoken clip is made with Windows' own voice"); process.exit(0); }
const repoRoot = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const bin = join(repoRoot, "packages", "connect", "bin", "longtable.mjs");
const run = Date.now().toString(36);
const results = { checks: {} };
const check = (name, ok, detail) => { results.checks[name] = ok ? "pass" : `FAIL ${JSON.stringify(detail ?? "").slice(0, 600)}`; };
const savedSignIn = join(homedir(), ".longtable", "secrets", "claude-token.bin");
if (!existsSync(savedSignIn)) throw new Error("No saved Claude sign-in on this computer.");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const scratch = mkdtempSync(join(tmpdir(), "longtable-video-"));
const project = join(scratch, "project");
mkdirSync(project);
writeFileSync(join(project, "README.md"), "# Bookings\n\nA booking page with a checkout button.\n");
for (const args of [["init", "-q", "-b", "main"], ["add", "-A"], ["-c", "user.name=Test", "-c", "user.email=test@example.test", "commit", "-q", "-m", "start"]]) execFileSync("git", args, { cwd: project, stdio: "ignore" });
const wav = join(scratch, "say.wav");
execFileSync("powershell", ["-NoProfile", "-Command", `Add-Type -AssemblyName System.Speech; $t = New-Object System.Speech.Synthesis.SpeechSynthesizer; $t.SetOutputToWaveFile('${wav}'); $t.Speak('Hi team. On the booking page, the checkout button is too small on phones. Please make it bigger and make it green.'); $t.Dispose()`]);
const clip = join(scratch, "booking-feedback.mp4");
execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=640x360:rate=25", "-i", wav, "-shortest", "-pix_fmt", "yuv420p", clip]);
const note = join(scratch, "Voice note.webm");
execFileSync("powershell", ["-NoProfile", "-Command", `Add-Type -AssemblyName System.Speech; $t = New-Object System.Speech.Synthesis.SpeechSynthesizer; $t.SetOutputToWaveFile('${join(scratch, "note.wav")}'); $t.Speak('Also, the date picker should start on Monday, not Sunday.'); $t.Dispose()`]);
execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", join(scratch, "note.wav"), "-c:a", "libopus", note]);

function home() {
  const dir = mkdtempSync(join(tmpdir(), "longtable-home-"));
  mkdirSync(join(dir, "secrets"), { recursive: true });
  copyFileSync(savedSignIn, join(dir, "secrets", "claude-token.bin"));
  return dir;
}
async function connect(page, dir) {
  await page.click("[data-testid=me-menu]");
  await page.click("button:has-text('Connect my AI')");
  await olderWay(page); await page.click("[data-testid=pick-claude]");
  await page.waitForFunction(() => [...document.querySelectorAll("button")].some((b) => /It is only on my computer/.test(b.textContent || ""))
    || /connect [0-9A-F]{20}/.test(document.querySelector("[data-testid=connect-message]")?.textContent || ""));
  if (await page.locator("text=It is only on my computer").count()) await page.click("text=It is only on my computer");
  const message = await page.locator("[data-testid=connect-message]").textContent();
  const [, code, app] = message.match(/connect ([0-9A-F]{20})(?: --repo \S+)? --app (\S+)/);
  const env = { ...process.env, LONGTABLE_HOME: dir, LONGTABLE_MODEL: "haiku" };
  const r = spawnSync(process.execPath, [bin, "connect", code, "--app", app, "--repo", project, "--no-autostart", "--no-run"], { env, encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr || r.stdout);
  await page.locator("[role=dialog] button").last().click();
  return spawn(process.execPath, [bin, "run"], { env, stdio: "ignore", windowsHide: true });
}

const homes = [home(), home()];
const runners = [];
const browser = await launch();
try {
  const owner = await startTable(browser, `video-${run}@example.test`, "Bookings", "Maya");
  const dev = await joinTable(browser, await inviteLink(owner.page, "developer"), `video-dev-${run}@example.test`, "Sam");
  runners.push(await connect(dev.page, homes[0]));
  runners.push(await connect(owner.page, homes[1]));
  await owner.page.waitForFunction(() => document.querySelectorAll("[data-ai='intro']").length >= 2, null, { timeout: 180000 });
  const token = await accessToken(owner.context);

  async function ask(words, file) {
    const before = (await rest(token, `jobs?select=id&table_id=eq.${owner.tableId}`)).body.length;
    if (file) {
      await owner.page.setInputFiles("[data-testid=attach-input]", file);
      await owner.page.waitForSelector("[data-testid=attach-tray]");
    }
    await owner.page.fill("textarea", words);
    await owner.page.click("button:has-text('Send')");
    const at = Date.now();
    let js = [];
    for (;;) {
      js = (await rest(token, `jobs?select=kind,status,member_id,round,result_message_id,error&table_id=eq.${owner.tableId}&order=created_at`)).body.slice(before);
      const look = js.find((j) => j.kind === "look");
      if (look && ["done", "failed", "skipped"].includes(look.status)) break;
      if (Date.now() - at > 8 * 60 * 1000) break;
      await wait(2000);
    }
    const body = async (j) => (j?.result_message_id ? (await rest(token, `messages?select=body,meta&id=eq.${j.result_message_id}`)).body[0] : null);
    return { jobs: js.map((j) => `${j.kind}:${j.status}${j.error ? `:${j.error}` : ""}`), look: await body(js.find((j) => j.kind === "look")), view: await body(js.find((j) => j.kind === "view")), viewJob: js.find((j) => j.kind === "view") };
  }

  const v = await ask("Can you both watch this video and tell me what it asks us to change?", clip);
  results.video = { jobs: v.jobs, answer: v.look?.body?.slice(0, 500), view: v.view?.body?.slice(0, 500) };
  check("the other AI watched it and gave its view", v.viewJob?.status === "done" && /checkout/i.test(v.view?.body || "") && /(bigger|larger|size)/i.test(v.view?.body || ""), results.video);
  check("the answer says what the video asks, from both", /checkout/i.test(v.look?.body || "") && /green/i.test(v.look?.body || "") && (v.look?.meta?.parts ?? []).includes(v.viewJob?.member_id), results.video);
  check("nobody said they could not open a video", !/(can(no|')t|unable to|not able to) (open|play|watch|view)/i.test(`${v.look?.body} ${v.view?.body}`), results.video);

  const n = await ask("What does my voice note say?", note);
  results.voice = { jobs: n.jobs, answer: n.look?.body?.slice(0, 400) };
  check("a voice note is heard", /monday/i.test(n.look?.body || "") && /sunday/i.test(n.look?.body || ""), results.voice);

  // A link to a video on YouTube, from a client the way Daniel sent one, then asked about by the team.
  const l = await ask("Can you both watch this and tell me what he says? https://www.youtube.com/watch?v=jNQXAC9IVRw", null);
  results.link = { jobs: l.jobs, answer: l.look?.body?.slice(0, 500), view: l.view?.body?.slice(0, 500) };
  check("a YouTube link is watched by both", /elephant/i.test(l.look?.body || "") && /elephant/i.test(l.view?.body || ""), results.link);
  check("nobody said they could not watch the link", !/(can(no|')t|unable to|not able to) (open|play|watch|view|access)/i.test(`${l.look?.body} ${l.view?.body}`), results.link);
} catch (e) { check("the run did not crash", false, e.stack || e.message); }
finally {
  for (const r of runners) r.kill();
  await browser.close();
  for (const h of [...homes, scratch]) { try { rmSync(h, { recursive: true, force: true }); } catch {} }
}
const failed = Object.values(results.checks).filter((v) => v !== "pass").length;
console.log(JSON.stringify(results, null, 2));
process.exit(failed ? 1 : 0);
