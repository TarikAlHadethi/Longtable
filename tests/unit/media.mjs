// Videos and recordings made readable for an AI (media.mjs): how ffmpeg's description is read, how many pictures a
// video gives, how what is said is written out, and what the AI is told, including when this computer cannot do it.
// No download, no ffmpeg needed: the real run is tests/local/media.mjs.
import http from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// These fetch what they need on purpose; the asking itself is tested in unit/installs.
process.env.LONGTABLE_INSTALLS ??= "allow";

const home = mkdtempSync(join(tmpdir(), "lt-media-"));
process.env.LONGTABLE_HOME = home;
process.env.LONGTABLE_FFMPEG = "fetch";
process.env.LONGTABLE_REGISTRY = "http://127.0.0.1:9";
const { MAX_FRAMES, MODEL_FILES, clock, describe, frameEvery, linkTrouble, transcriptText, videoLinks, ytdlpArgs } = await import("../../packages/connect/src/media.mjs");
const { attachedPrompt, fetchAttachments, linksIn } = await import("../../packages/connect/src/extras.mjs");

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

// Links to videos.
const linked = videoLinks("look https://www.youtube.com/watch?v=jNQXAC9IVRw, and https://youtu.be/jNQXAC9IVRw. also https://vimeo.com/76979871 https://www.loom.com/share/abc123 https://www.tiktok.com/@a/video/123 https://x.com/a/status/1 https://www.youtube.com/watch?v=jNQXAC9IVRw#t=3");
check("video links on the sites people share them from are found, each once, without their ending stop", JSON.stringify(linked) === JSON.stringify(["https://www.youtube.com/watch?v=jNQXAC9IVRw", "https://youtu.be/jNQXAC9IVRw", "https://vimeo.com/76979871", "https://www.loom.com/share/abc123", "https://www.tiktok.com/@a/video/123", "https://x.com/a/status/1"]), linked);
const refused = videoLinks("http://192.168.1.2/clip.mp4 http://localhost:3000/watch https://example.com/video.mp4 https://youtube.com.evil.test/watch?v=x https://user:pw@www.youtube.com/watch?v=x https://www.youtube.com:8443/watch?v=x https://www.youtube.com/ https://www.youtube.com/@channel file:///C:/x.mp4");
check("anything else is never fetched: own network, other sites, a sign-in or port in the address, a channel page", refused.length === 0, refused);
check("a link written as http is fetched as https", videoLinks("http://vimeo.com/1234")[0] === "https://vimeo.com/1234");
const args = ytdlpArgs({ ffmpeg: "/x/ffmpeg", deno: "/x/deno", cache: "/c", url: "https://youtu.be/abc123" });
check("yt-dlp ignores the person's own settings, takes one video, never a live one, and the address comes last after --", args.includes("--ignore-config") && args.includes("--no-playlist") && !args.some((a) => /cookies/.test(a)) && /!is_live/.test(args[args.indexOf("--match-filter") + 1]) && args.at(-2) === "--" && args.at(-1) === "https://youtu.be/abc123", args);
check("yt-dlp is pointed at the fetched ffmpeg and Deno", args[args.indexOf("--ffmpeg-location") + 1] === "/x/ffmpeg" && args[args.indexOf("--js-runtimes") + 1] === "deno:/x/deno");
check("the computer's own ffmpeg needs no pointing", !ytdlpArgs({ ffmpeg: "ffmpeg", deno: "deno", cache: "/c", url: "u" }).includes("--ffmpeg-location"));
check("why a link failed is said in plain words", /private/.test(linkTrouble("ERROR: [youtube] x: Private video. Sign in if you've been granted access")) && /not there any more/.test(linkTrouble("ERROR: [youtube] aaaaaaaaaaa: This video is unavailable")) && /longer than 60 minutes/.test(linkTrouble("[info] x: does not pass filter (!is_live & duration <=? 3600), skipping ..")));
const now = Date.parse("2026-11-29T12:00:00Z");
const job = { asker: "Maya", question: "Can you both watch https://youtu.be/AAAAAAAAAAA?", history: [
  { name: "Daniel", body: "old one https://vimeo.com/111", created_at: "2026-11-27T12:00:00Z" },
  { name: "Daniel", body: "you guys need to check it https://www.youtube.com/watch?v=BBBBBBBBBBB", created_at: "2026-11-29T09:00:00Z" },
  { name: "Sam", by_ai: true, body: "about https://vimeo.com/222", created_at: "2026-11-29T10:00:00Z" },
  { name: "Sam", body: "and https://vimeo.com/333 https://vimeo.com/444 https://vimeo.com/555", created_at: "2026-11-29T11:00:00Z" },
] };
const ls = linksIn(job, now);
check("the request's own link always comes, then the latest from people that day; never an AI's, never older; three at most", ls.length === 3 && ls.at(-1).url === "https://youtu.be/AAAAAAAAAAA" && ls.at(-1).from === "Maya" && !ls.some((l) => /111|222/.test(l.url)), ls);
const older = { question: "yeah but look at the link inspo he wanted to show me", history: [
  { name: "Daniel", body: "this is cheqroom https://www.youtube.com/watch?v=PXj65Y4pjAa", created_at: "2026-11-23T12:00:00Z" },
  { name: "Tariq", body: "ahhh ok we'll get on it", created_at: "2026-11-28T12:00:00Z" },
  { name: "The table", by_ai: true, body: "about https://vimeo.com/999", created_at: "2026-11-29T11:00:00Z" },
] };
const back = linksIn(older, now);
check("asked about the link or video with none in sight, the newest one a person sent comes, however old", back.length === 1 && /PXj65Y4pjA/.test(back[0].url) && back[0].from === "Daniel", back);
check("a request not about a video never reaches back for an old link", linksIn({ ...older, question: "can you fix the booking page" }, now).length === 0);
check("a request with no links fetches nothing", linksIn({ question: "hi", history: [] }, now).length === 0);
const told = attachedPrompt({ here: [{ kind: "video", from: "Daniel", link: "https://youtu.be/BBBBBBBBBBB", name: "Cheqroom demo", by: "Cheqroom", watched: { seconds: 125, transcript: join(home, "j", "links", "1", "what-is-said.txt"), frames: join(home, "j", "links", "1", "frames"), count: 120, every: 2 } }], not: [{ kind: "video", from: "Sam", link: "https://vimeo.com/333", name: "https://vimeo.com/333", why: "the video could not be fetched: the video is private" }] }, join(home, "j"));
check("the AI is told a linked video's words and pictures are there, and which link could not come", /Daniel shared a link to a video, https:\/\/youtu\.be\/BBBBBBBBBBB, "Cheqroom demo" by Cheqroom \(a video, 2:05 long\)/.test(told) && /links\/1\/what-is-said\.txt/.test(told) && /Sam shared a link to a video, https:\/\/vimeo\.com\/333, which is NOT here for you: the video could not be fetched: the video is private/.test(told), told);

rmSync(home, { recursive: true, force: true });
console.log(`\n${failed ? `${failed} failed` : "all passed"}`);
process.exit(failed ? 1 : 0);
