// Talking into the message box (16 Dec 2026, from his list of what Claude Code has and Longtable lacks): on the
// computer their AI runs on, the microphone records, their own connection's bridge writes the words out with the speech
// model it keeps, and the words land in the box after what was already written, never sent by themselves. Throwing it
// away leaves the box as it was. The bridge is the connection's real one, started here; the microphone is a recording
// of Windows' own voice played into Chrome. No AI.
//
//   node --experimental-websocket tests/db/talk.mjs

import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { accessToken, API, APP, KEY, launch, rpc, sleep, startTable } from "../lib.mjs";
import { bridgeKey, startBridge } from "../../packages/connect/src/local.mjs";

if (process.platform !== "win32") { console.log("skipped: the spoken clip is made with Windows' own voice"); process.exit(0); }
const run = Date.now().toString(36);
const results = {};
const check = (name, ok, detail) => { results[name] = ok ? "pass" : `FAIL ${JSON.stringify(detail ?? "").slice(0, 300)}`; };
const anon = async (fn, args) => {
  const res = await fetch(`${API}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: KEY, "Content-Type": "application/json" }, body: JSON.stringify(args) });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(300); } return v; };

const scratch = mkdtempSync(join(tmpdir(), "longtable-talk-"));
const wav = join(scratch, "say.wav");
execFileSync("powershell", ["-NoProfile", "-Command", `Add-Type -AssemblyName System.Speech; $t = New-Object System.Speech.Synthesis.SpeechSynthesizer; $t.SetOutputToWaveFile('${wav}'); $t.Speak('Please make the checkout button bigger on phones.'); $t.Dispose()`]);
const browser = await launch({ args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${wav}`] });
let bridge = null;
try {
  const owner = await startTable(browser, `talk-${run}@example.test`, "Talk", "Maya Stone");
  const T = owner.tableId;
  const tok = await accessToken(owner.context);
  await owner.context.grantPermissions(["microphone"], { origin: APP });
  const code = (await rpc(tok, "start_pairing", { t: T, ai_kind: "claude" })).body;
  const device = (await anon("pair_connection", { code, device_label: "talk" })).body.token;
  await anon("runner_hello", { token: device });
  const seat = { table_id: T, local: { key: bridgeKey(), allowed: true }, terminalFolder: scratch };
  bridge = await startBridge({ app: APP, seats: [seat], home: scratch, log: () => {} });
  check("the bridge is allowed", (await anon("runner_local", { token: device, port: bridge.port, key: seat.local.key })).body === true);
  const page = owner.page;
  // Here the browser's own dictation is there too: the test asks for the person's own computer, as Brave has it.
  await page.addInitScript(() => { window.__ltHearLocal = true; });
  page.on("console", (m) => { if (/dictate/.test(m.text())) console.log("page:", m.text()); });
  await page.reload();
  const box = page.locator("textarea").first();
  await box.fill("Hi team.");

  check("the microphone offers to write, not to record a note", await until(() => page.locator("[data-testid=talk]").count()));
  await page.click("[data-testid=talk]");
  check("while it listens it is the same button, lit, with a wave over it", await until(() => page.locator("[data-testid=talk-wave] i").count(), 5000) === 14 && await page.locator("[data-testid=talk-stop]").getAttribute("aria-pressed") === "true");
  // 16 Dec 2026, his words: "it should write that out live just like how claude does it": the words arrive while it
  // still listens, greyed, and the box cannot be typed in meanwhile.
  const began = Date.now();
  const early = await until(async () => { const v = await box.inputValue(); return /checkout/i.test(v) && v; }, 30000);
  // The clip says it within its first three seconds; the words follow within about two more.
  check("and soon after they are said", Date.now() - began < 9000, Date.now() - began);
  check("the words arrive while it still listens", !!early && (await page.locator("[data-testid=talk-stop]").count()) === 1, early);
  check("greyed while it listens", await page.evaluate(() => getComputedStyle(document.querySelector("[data-testid=mirror]")).color !== getComputedStyle(document.body).color));
  check("and the box is not typed in meanwhile", await box.evaluate((b) => b.readOnly));
  await page.click("[data-testid=talk-stop]");
  const words = await until(async () => (await page.locator("[data-testid=talk-stop], [data-testid=talk-busy]").count()) === 0 && await box.inputValue(), 60000);
  check("what was said stays in the box after what was written", /^Hi team\. .*checkout button/i.test(words || ""), words);
  check("with none of the speech model's own bracketed words", !/[()[\]]/.test(words || ""), words);
  check("then it can be typed in again", !(await box.evaluate((b) => b.readOnly)));
  check("and it is not sent by itself", !(await page.evaluate(() => [...document.querySelectorAll("[data-mid]")].some((m) => /checkout/i.test(m.textContent)))));
} finally {
  bridge?.close();
  await browser.close();
  rmSync(scratch, { recursive: true, force: true });
}
const failed = Object.entries(results).filter(([, v]) => v !== "pass");
for (const [k, v] of Object.entries(results)) console.log(`${v === "pass" ? "pass" : "FAIL"}  ${k}${v === "pass" ? "" : "  " + v.slice(5)}`);
console.log(`\n${Object.keys(results).length - failed.length} of ${Object.keys(results).length} passed`);
process.exit(failed.length ? 1 : 0);
