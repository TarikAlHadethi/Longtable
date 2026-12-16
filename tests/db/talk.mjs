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
  await page.reload();
  const box = page.locator("textarea").first();
  await box.fill("Hi team.");

  check("the microphone offers to write, not to record a note", await until(() => page.locator("[data-testid=talk]").count()));
  await page.click("[data-testid=talk]");
  check("while it listens it says so", await until(() => page.locator("[data-testid=talk-on]").count(), 5000));
  await sleep(5000);
  await page.click("[data-testid=talk-stop]");
  const words = await until(async () => { const v = await box.inputValue(); return v !== "Hi team." && v; }, 60000);
  check("what was said lands in the box after what was written", /^Hi team\. .*checkout button/i.test(words || ""), words);
  check("and it is not sent by itself", !(await page.evaluate(() => [...document.querySelectorAll("[data-mid]")].some((m) => /checkout/i.test(m.textContent)))));

  await box.fill("Keep this.");
  await page.click("[data-testid=talk]");
  await until(() => page.locator("[data-testid=talk-on]").count(), 5000);
  await sleep(1500);
  await page.getByRole("button", { name: "Stop and keep none of it" }).click();
  await sleep(3000);
  check("throwing it away leaves the box as it was", (await box.inputValue()) === "Keep this.", await box.inputValue());
} finally {
  bridge?.close();
  await browser.close();
  rmSync(scratch, { recursive: true, force: true });
}
const failed = Object.entries(results).filter(([, v]) => v !== "pass");
for (const [k, v] of Object.entries(results)) console.log(`${v === "pass" ? "pass" : "FAIL"}  ${k}${v === "pass" ? "" : "  " + v.slice(5)}`);
console.log(`\n${Object.keys(results).length - failed.length} of ${Object.keys(results).length} passed`);
process.exit(failed.length ? 1 : 0);
