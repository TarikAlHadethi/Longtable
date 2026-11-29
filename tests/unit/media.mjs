// Videos and recordings made readable for an AI (media.mjs): how ffmpeg's description is read, how many pictures a
// video gives, how what is said is written out, and what the AI is told, including when this computer cannot do it.
// No download, no ffmpeg needed: the real run is tests/local/media.mjs.
import http from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "lt-media-"));
process.env.LONGTABLE_HOME = home;
process.env.LONGTABLE_FFMPEG = "fetch";
process.env.LONGTABLE_REGISTRY = "http://127.0.0.1:9";
const { MAX_FRAMES, MODEL_FILES, clock, describe, frameEvery, transcriptText } = await import("../../packages/connect/src/media.mjs");
const { attachedPrompt, fetchAttachments } = await import("../../packages/connect/src/extras.mjs");

let failed = 0;
const check = (name, ok, got) => { console.log(`${ok ? "pass" : "FAIL"}  ${name}`); if (!ok) { failed++; if (got !== undefined) console.log("      got:", JSON.stringify(got).slice(0, 400)); } };

const mp4 = `Input #0, mov,mp4, from 'clip.mp4':\n  Duration: 00:01:05.50, start: 0.000000, bitrate: 106 kb/s\n    Stream #0:0(und): Video: h264 (High), yuv420p, 640x360, 25 fps\n    Stream #0:1(und): Audio: aac (LC), 44100 Hz, mono, fltp`;
check("a video with sound is read as both, with its length", JSON.stringify(describe(mp4)) === JSON.stringify({ seconds: 65.5, video: true, audio: true }), describe(mp4));
const m4a = `  Duration: 00:00:11.36, start: 0.000000\n    Stream #0:0: Audio: aac, 44100 Hz\n    Stream #0:1: Video: mjpeg (Baseline), yuvj420p, 300x300, 90k tbr (attached pic)`;
check("a recording's cover picture is not a video", describe(m4a).video === false && describe(m4a).audio === true, describe(m4a));
check("something that is not media is neither", ((d) => !d.video && !d.audio && d.seconds === null)(describe("Invalid data found when processing input")));
check("one picture a second up to two minutes", frameEvery(13) === 1 && frameEvery(MAX_FRAMES) === 1);
check("a long video is spread over at most 120 pictures", frameEvery(600) === 5 && Math.ceil(601 / frameEvery(601)) <= MAX_FRAMES);
check("times read as minutes and seconds", clock(0) === "0:00" && clock(65.9) === "1:05" && clock(600) === "10:00");
check("what is said is written with its times", transcriptText([{ start: 1.7, end: 4.2, text: "The checkout button is too small." }]) === "[0:01 - 0:04] The checkout button is too small.\n");
check("nothing said is said plainly", transcriptText([]) === "(nothing is said in it)\n");
check("every model file is pinned to a fingerprint", MODEL_FILES.length === 4 && MODEL_FILES.every((f) => /^[0-9a-f]{64}$/.test(f.sha256) && /\/resolve\/[0-9a-f]{40}$/.test(f.from)));

const base = "/job";
const said = attachedPrompt({ here: [{ name: "clip.mp4", from: "Maya", kind: "video", at: "/job/attached/1-clip.mp4", watched: { seconds: 65, every: 1, count: 65, frames: "/job/attached/1-clip.mp4-seen/frames", transcript: "/job/attached/1-clip.mp4-seen/what-is-said.txt" } }], not: [] }, base);
check("the AI is told where the words and the pictures are", said.includes("attached/1-clip.mp4-seen/what-is-said.txt") && said.includes("65 pictures") && said.includes("1:05 long"), said);
check("and to read the words, then several pictures", /Read the words first, then open the pictures/.test(said) && /never only the first/.test(said));
const voice = attachedPrompt({ here: [{ name: "Voice note.webm", from: "Sam", kind: "audio", at: "/job/attached/2-v", watched: { seconds: 11, frames: null, count: 0, transcript: "/job/attached/2-v-seen/what-is-said.txt" } }], not: [] }, base);
check("a recording has words and no pictures", voice.includes("what-is-said.txt") && !/pictures/.test(voice) && /what you heard/.test(voice), voice);
const deaf = attachedPrompt({ here: [{ name: "clip.mp4", from: "Maya", kind: "video", at: "/job/a", watched: { seconds: 5, every: 1, count: 5, frames: "/job/a-seen/frames", transcript: null, why: "the speech model stopped" } }], not: [] }, base);
check("words that could not be written out are said to be missing", /could not be written out \(the speech model stopped\)/.test(deaf), deaf);

// This computer cannot get the programs: the AI is told so, and why, instead of the job failing.
const T = "11111111-1111-1111-1111-111111111111";
const srv = http.createServer((q, r) => r.end(Buffer.alloc(2000, 1))).listen(0);
const at = `http://127.0.0.1:${srv.address().port}`;
const got = await fetchAttachments(at, T, [{ name: "clip.mp4", kind: "video", size: 2000, from: "Maya", url: `/storage/v1/object/sign/attachments/${T}/m/clip.mp4?token=x` },
  { name: "huge.mp4", kind: "video", size: 40 * 1024 * 1024, from: "Maya", url: `/storage/v1/object/sign/attachments/${T}/m/huge.mp4?token=x` }], join(home, "job"));
srv.close();
check("a video this computer cannot make readable is told as not here, with why", got.here.length === 0 && /could not make it into pictures and words/.test(got.not[0]?.why || ""), got);
check("a video over 30 MB is not fetched", /larger than 30 MB/.test(got.not[1]?.why || ""), got.not[1]);

rmSync(home, { recursive: true, force: true });
console.log(`\n${failed ? `${failed} failed` : "all passed"}`);
process.exit(failed ? 1 : 0);
