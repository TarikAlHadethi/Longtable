// A real video and a real voice note made readable on this computer: a spoken clip is made with the system's voice
// (Windows) and a test picture, then fetched as an attachment, made into pictures and words, and fetched again from
// what was kept. The first run fetches the speech model (about 160 MB) into a test folder.
//
//   node tests/local/media.mjs              the computer's own ffmpeg, if it has one
//   LONGTABLE_FFMPEG=fetch node tests/local/media.mjs   the ffmpeg fetched from the registry
import { execFileSync } from "node:child_process";
import http from "node:http";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// These fetch what they need on purpose; the asking itself is tested in unit/installs.
process.env.LONGTABLE_INSTALLS ??= "allow";

if (process.platform !== "win32") { console.log("skipped: the spoken clip is made with Windows' own voice"); process.exit(0); }
const dir = mkdtempSync(join(tmpdir(), "lt-media-local-"));
process.env.LONGTABLE_HOME = join(dir, "home");
const { ffmpegPath, hearClip } = await import("../../packages/connect/src/media.mjs");
const { attachedPrompt, fetchAttachments } = await import("../../packages/connect/src/extras.mjs");

let failed = 0;
const check = (name, ok, got) => { console.log(`${ok ? "pass" : "FAIL"}  ${name}`); if (!ok) { failed++; if (got !== undefined) console.log("      got:", JSON.stringify(got).slice(0, 600)); } };
try {
  const wav = join(dir, "say.wav");
  execFileSync("powershell", ["-NoProfile", "-Command", `Add-Type -AssemblyName System.Speech; $t = New-Object System.Speech.Synthesis.SpeechSynthesizer; $t.SetOutputToWaveFile('${wav}'); $t.Speak('Hello team. The checkout button is too small on phones. Please make it bigger.'); $t.Dispose()`]);
  const ffmpeg = await ffmpegPath();
  const clip = join(dir, "clip.webm");
  execFileSync(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=640x360:rate=25", "-i", wav, "-shortest", "-c:a", "libvorbis", clip]);
  const T = "11111111-1111-1111-1111-111111111111";
  const srv = http.createServer((q, r) => r.end(readFileSync(q.url.includes("say") ? wav : clip))).listen(0);
  const base = `http://127.0.0.1:${srv.address().port}`;
  const list = [{ name: "clip.webm", kind: "video", size: 1, from: "Maya", url: `/storage/v1/object/sign/attachments/${T}/m/clip.webm?t=x` },
    { name: "Voice note.wav", kind: "audio", size: 1, from: "Sam", url: `/storage/v1/object/sign/attachments/${T}/m/say.wav?t=x` }];
  let t = Date.now();
  const got = await fetchAttachments(base, T, list, join(dir, "job"));
  const first = Date.now() - t;
  t = Date.now();
  const again = await fetchAttachments(base, T, list, join(dir, "job2"));
  const second = Date.now() - t;
  srv.close();
  const v = got.here.find((a) => a.kind === "video")?.watched;
  const a = got.here.find((x) => x.kind === "audio")?.watched;
  check("both were made readable", got.here.length === 2 && !got.not.length, got.not);
  const words = v?.transcript ? readFileSync(v.transcript, "utf8") : "";
  check("what is said in the video is written out, with times", /checkout button is too small/i.test(words) && /^\[0:0\d - 0:\d\d\]/.test(words), words);
  check("the video gave a picture a second, named by its time", v?.count >= 6 && existsSync(join(v.frames, "at-0m00s.jpg")) && existsSync(join(v.frames, "at-0m05s.jpg")), v && readdirSync(v.frames));
  check("the voice note is written out and has no pictures", /bigger/i.test(a?.transcript ? readFileSync(a.transcript, "utf8") : "") && !a.frames);
  check("the AI is told where they are", attachedPrompt(got, join(dir, "job")).includes("attached/1-clip.webm-seen/what-is-said.txt"));
  check("the second time comes from what was kept", second < 2000 && again.here.length === 2, { first, second });
  console.log(`first ${first} ms, again ${second} ms`);
  // Talking into the message box (16 Dec 2026): a short recording as a browser makes it, its words as plain text.
  const spoken = join(dir, "spoken.webm");
  execFileSync(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", "-i", wav, "-c:a", "libopus", spoken]);
  t = Date.now();
  const heard = await hearClip(spoken).catch((e) => `error: ${e.message}`);
  check("a recording from the box comes back as its words, with no times", /checkout button is too small/i.test(heard) && !/\[\d/.test(heard), heard);
  console.log(`heard in ${Date.now() - t} ms`);
} catch (e) { check("the run did not crash", false, e.stack || e.message); }
rmSync(dir, { recursive: true, force: true });
console.log(`\n${failed ? `${failed} failed` : "all passed"}`);
process.exit(failed ? 1 : 0);
