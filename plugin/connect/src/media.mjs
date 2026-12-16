// Videos and voice notes, made into something an AI can take in. No AI can watch a video or hear a recording, so a
// video becomes pictures taken from it (one a second, fewer for a long one) and both become what is said in them,
// written out with the time it was said. The AI reads the words and opens the pictures it needs, as a person
// skimming the video would.
//
// Two programs do it, both kept in ~/.longtable/media and fetched once, the first time something is attached:
// ffmpeg (the computer's own when it has one, else the build for this system from the npm registry, checked against
// the registry's fingerprint) and a speech-to-text model run on this computer (sherpa-onnx from the npm registry,
// checked the same way, with OpenAI's Whisper "base" model and a voice detector, each checked against its sha256).
// Nothing is sent anywhere to be heard: it all runs here.

import { createHash } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { home, log } from "./store.mjs";
import { mayFetch, onPath, register } from "./installs.mjs";
import { fetchChecked } from "./update.mjs";

const media = () => join(home, "media");
const ownFfmpeg = () => process.env.LONGTABLE_FFMPEG !== "fetch" && onPath("ffmpeg", ["-hide_banner", "-version"]);
const ownDeno = () => process.env.LONGTABLE_DENO !== "fetch" && onPath("deno", ["--version"]);
const ownYtdlp = () => process.env.LONGTABLE_YTDLP !== "fetch" && onPath("yt-dlp", ["--version"]);
const PLATFORM = `${process.platform}-${process.arch}`;

// The exact builds of ffmpeg on npm, one for each system they are made for.
const FFMPEG = { "win32-x64": "4.1.0", "win32-ia32": "4.1.0", "darwin-x64": "4.1.0", "darwin-arm64": "4.1.5", "linux-x64": "4.1.0", "linux-arm64": "4.1.4" };
const SHERPA = "2.0.0";
const SHERPA_PLATFORM = `sherpa-onnx-${process.platform === "win32" ? "win" : process.platform}-${process.arch}`;
// Pinned to one commit, each file checked against the sha256 its host lists for it.
const WHISPER = "https://huggingface.co/csukuangfj/sherpa-onnx-whisper-base/resolve/bb53ee204431c90d314c1cc08d28d23e5b7927cc";
const VAD = "https://huggingface.co/csukuangfj/vad/resolve/fba88cd2e921609e7675c3aaf51e0b9b295da4bc";
export const MODEL_FILES = [
  { name: "base-encoder.int8.onnx", from: WHISPER, sha256: "0b8fb1304b6109976038efff5ace81720e00386f3ff6b54ee8c75291ca0a1e11" },
  { name: "base-decoder.int8.onnx", from: WHISPER, sha256: "9759d217388a01b3a4c7c15533201067b48ae819c4daafc8624e64b9409dc02d" },
  { name: "base-tokens.txt", from: WHISPER, sha256: "b34b360dbb493e781e479794586d661700670d65564001f23024971d1f2fa126" },
  { name: "silero_vad.onnx", from: VAD, sha256: "a35ebf52fd3ce5f1469b2a36158dba761bc47b973ea3382b3186ca15b1f5af28" },
];
const MODEL_DIR = () => join(media(), "whisper-base");

// Only plain paths inside a package.
function rel(name) {
  if (!name.startsWith("package/")) return null;
  const r = name.slice("package/".length);
  if (!r || r.includes("\\") || r.includes("\0") || r.split("/").some((p) => p === ".." || p === "." || p === "")) return null;
  return r;
}
// One package from the registry, laid out in a folder of its own, put in place only once it is whole.
async function lay(name, version, dir) {
  const files = await fetchChecked(name, version, 160 * 1024 * 1024);
  const next = `${dir}-next`;
  rmSync(next, { recursive: true, force: true });
  for (const f of files) {
    const r = rel(f.name);
    if (!r) continue;
    const to = normalize(join(next, ...r.split("/")));
    if (!to.startsWith(next + sep)) throw new Error("a file would land outside its folder");
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, f.data);
    if (f.exec && process.platform !== "win32") chmodSync(to, 0o755);
  }
  if (!existsSync(join(next, "package.json"))) throw new Error(`${name} came without its package`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dirname(dir), { recursive: true });
  renameSync(next, dir);
}

const once = new Map();
const memo = (key, make) => {
  if (!once.has(key)) once.set(key, make().catch((e) => { once.delete(key); throw e; }));
  return once.get(key);
};

const ffmpegDir = () => join(media(), `ffmpeg-${FFMPEG[PLATFORM]}`);
const ffmpegBin = () => join(ffmpegDir(), process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg");
// ffmpeg: the computer's own, else the one fetched for it.
export function ffmpegPath() {
  return memo("ffmpeg", async () => {
    // LONGTABLE_FFMPEG=fetch skips the computer's own, for the tests of the fetched one.
    if (ownFfmpeg()) return "ffmpeg";
    const version = FFMPEG[PLATFORM];
    if (!version) throw new Error(`there is no ffmpeg build for ${PLATFORM}`);
    const bin = ffmpegBin();
    if (!existsSync(bin)) { mayFetch("ffmpeg"); log(`media: fetching ffmpeg ${version} for this computer`); await lay(`@ffmpeg-installer/${PLATFORM}`, version, ffmpegDir()); }
    return bin;
  });
}

async function download(url, to, sha256) {
  const res = await fetch(url, { signal: AbortSignal.timeout(10 * 60 * 1000) });
  if (!res.ok) throw new Error(`could not download ${url.split("/").pop()} (${res.status})`);
  const bytes = Buffer.from(await res.arrayBuffer());
  if (createHash("sha256").update(bytes).digest("hex") !== sha256) throw new Error(`${url.split("/").pop()} does not match its fingerprint`);
  writeFileSync(`${to}.part`, bytes);
  renameSync(`${to}.part`, to);
}
const hasModel = () => MODEL_FILES.every((f) => existsSync(join(MODEL_DIR(), f.name)));
const sherpaRoot = () => join(media(), `sherpa-${SHERPA}`, "node_modules");
const hasSherpa = () => existsSync(join(sherpaRoot(), "sherpa-onnx-node", "package.json")) && existsSync(join(sherpaRoot(), SHERPA_PLATFORM, "package.json"));

// The speech-to-text library and its model.
export function speechReady() {
  return memo("speech", async () => {
    const root = sherpaRoot();
    if (!hasSherpa()) mayFetch("speech");
    if (!hasModel()) { mayFetch("whisper"); mayFetch("vad"); }
    if (!existsSync(join(root, "sherpa-onnx-node", "package.json"))) { log(`media: fetching sherpa-onnx ${SHERPA}`); await lay("sherpa-onnx-node", SHERPA, join(root, "sherpa-onnx-node")); }
    if (!existsSync(join(root, SHERPA_PLATFORM, "package.json"))) { log(`media: fetching ${SHERPA_PLATFORM} ${SHERPA}`); await lay(SHERPA_PLATFORM, SHERPA, join(root, SHERPA_PLATFORM)); }
    if (!hasModel()) {
      log("media: fetching the speech model (about 160 MB, once)");
      mkdirSync(MODEL_DIR(), { recursive: true });
      await Promise.all(MODEL_FILES.filter((f) => !existsSync(join(MODEL_DIR(), f.name))).map((f) => download(`${f.from}/${f.name}`, join(MODEL_DIR(), f.name), f.sha256)));
    }
    return { lib: join(root, "sherpa-onnx-node"), native: join(root, SHERPA_PLATFORM), model: MODEL_DIR() };
  });
}

// Runs a program to its end, keeping at most a little of what it says.
function runIt(cmd, args, { env, cwd, timeoutMs = 10 * 60 * 1000 } = {}) {
  return new Promise((resolve) => {
    let out = "";
    let err = "";
    const p = spawn(cmd, args, { env: env || process.env, cwd, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    const t = setTimeout(() => { try { p.kill(); } catch {} }, timeoutMs);
    p.stdout.on("data", (d) => { if (out.length < 4_000_000) out += d; });
    p.stderr.on("data", (d) => { if (err.length < 200_000) err += d; });
    p.on("error", (e) => { clearTimeout(t); resolve({ code: -1, out, err: err + e.message }); });
    p.on("close", (code) => { clearTimeout(t); resolve({ code, out, err }); });
  });
}

// How long it is and what it holds, read from ffmpeg's own description of the file.
export function describe(text) {
  const d = String(text).match(/Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/);
  return {
    seconds: d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : null,
    video: /Stream #[^\n]*: Video:/.test(text) && !/Stream #[^\n]*: Video: (mjpeg|png)[^\n]*\(attached pic\)/.test(text),
    audio: /Stream #[^\n]*: Audio:/.test(text),
  };
}
// One picture a second, and never more than 120 in all: a longer video is spread over 120.
export const MAX_FRAMES = 120;
export const frameEvery = (seconds) => (!seconds || seconds <= MAX_FRAMES ? 1 : Math.ceil(seconds / MAX_FRAMES));
export const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
export function transcriptText(lines) {
  if (!lines.length) return "(nothing is said in it)\n";
  return lines.map((l) => `[${clock(l.start)} - ${clock(l.end)}] ${l.text}`).join("\n") + "\n";
}

const CHILD = join(dirname(fileURLToPath(import.meta.url)), "media-child.cjs");

// Made once for each file (by what is in it), kept a week, shared by every job that needs it.
const seen = () => join(media(), "seen");
function tidySeen() {
  try {
    for (const name of readdirSync(seen())) {
      const at = join(seen(), name);
      if (Date.now() - statSync(at).mtimeMs > 7 * 24 * 3600 * 1000) rmSync(at, { recursive: true, force: true });
    }
  } catch {}
}

async function make(file, out) {
  const ffmpeg = await ffmpegPath();
  const probe = await runIt(ffmpeg, ["-hide_banner", "-i", file], { timeoutMs: 60000 });
  const what = describe(probe.err);
  if (!what.video && !what.audio) throw new Error("ffmpeg could not read it as a video or a recording");
  const done = { seconds: what.seconds, frames: 0, every: null, speech: null, heard: false, why: null };
  mkdirSync(out, { recursive: true });
  if (what.video) {
    const every = frameEvery(what.seconds);
    const frames = join(out, "frames");
    mkdirSync(frames, { recursive: true });
    const r = await runIt(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", "-i", file, "-vf", `fps=1/${every},scale='min(1280,iw)':-2`, "-frames:v", String(MAX_FRAMES), "-q:v", "4", join(frames, "n%04d.jpg")]);
    if (r.code !== 0) throw new Error(`ffmpeg could not take pictures from it: ${r.err.trim().split("\n").pop()}`);
    const names = readdirSync(frames).filter((n) => /^n\d+\.jpg$/.test(n)).sort();
    // Named by the time they are from, so the words and the pictures can be matched up.
    names.forEach((n, i) => renameSync(join(frames, n), join(frames, `at-${clock(i * every).replace(":", "m")}s.jpg`)));
    done.frames = names.length;
    done.every = every;
  }
  if (what.audio) {
    try {
      const speech = await speechReady();
      const env = { ...process.env };
      const key = process.platform === "darwin" ? "DYLD_LIBRARY_PATH" : process.platform === "linux" ? "LD_LIBRARY_PATH" : null;
      if (key) env[key] = [speech.native, env[key]].filter(Boolean).join(":");
      const r = await runIt(process.execPath, [CHILD, JSON.stringify({ ffmpeg, file, ...speech })], { env });
      const said = JSON.parse(r.out.trim().split("\n").pop() || "null");
      if (r.code !== 0 || !said || !Array.isArray(said.lines)) throw new Error((said && said.error) || r.err.trim().split("\n").pop() || "the speech model stopped");
      writeFileSync(join(out, "what-is-said.txt"), transcriptText(said.lines));
      done.speech = said.lines.length;
      done.heard = true;
    } catch (e) {
      done.why = e.message;
      log(`media: what is said could not be written out: ${e.message}`);
    }
  }
  writeFileSync(join(out, "done.json"), JSON.stringify(done));
  return done;
}

// What is said in a short recording, as plain words: the person talking into their own message box (16 Dec 2026). The
// same speech model as for recordings in a chat, on this computer, so their voice never leaves it.
export async function hearClip(file) {
  return (await hearLines(file)).map((l) => l.text).join(" ").replace(/\s+/g, " ").trim();
}

// What is said in a recording from `from` seconds in, a stretch at a time: [{ start, end, text }], times from the start
// of the whole recording. Talking into the box asks about once a second for what is not yet settled, so the speech
// model stays loaded in one process of its own between asks, and goes after three quiet minutes.
let hearer = null;
export async function hearLines(file, from = 0) {
  if (!hearer) {
    const ffmpeg = await ffmpegPath();
    const speech = await speechReady();
    const env = { ...process.env };
    const key = process.platform === "darwin" ? "DYLD_LIBRARY_PATH" : process.platform === "linux" ? "LD_LIBRARY_PATH" : null;
    if (key) env[key] = [speech.native, env[key]].filter(Boolean).join(":");
    if (!hearer) {
      const child = spawn(process.execPath, [CHILD, JSON.stringify({ ffmpeg, serve: true, ...speech })], { env, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
      const h = { child, waiting: new Map(), next: 1, idle: null, err: "" };
      let buf = "";
      child.stdout.on("data", (d) => {
        buf += d;
        let at;
        while ((at = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, at); buf = buf.slice(at + 1);
          let said; try { said = JSON.parse(line); } catch { continue; }
          const w = h.waiting.get(said.id);
          if (!w) continue;
          h.waiting.delete(said.id);
          if (Array.isArray(said.lines)) w.ok(said.lines); else w.no(new Error(said.error || "the speech model stopped"));
        }
      });
      child.stderr.on("data", (d) => { h.err = (h.err + d).slice(-2000); });
      const gone = () => {
        if (hearer === h) hearer = null;
        clearTimeout(h.idle);
        for (const w of h.waiting.values()) w.no(new Error(h.err.trim().split("\n").pop() || "the speech model stopped"));
        h.waiting.clear();
      };
      child.on("exit", gone);
      child.on("error", gone);
      child.stdin.on("error", () => {});
      hearer = h;
    }
  }
  const h = hearer;
  clearTimeout(h.idle);
  h.idle = setTimeout(() => { if (!h.waiting.size) h.child.kill(); }, 3 * 60 * 1000);
  const id = h.next++;
  return new Promise((ok, no) => {
    const timer = setTimeout(() => { h.waiting.delete(id); no(new Error("the speech model took too long")); }, 60 * 1000);
    h.waiting.set(id, { ok: (v) => { clearTimeout(timer); ok(v); }, no: (e) => { clearTimeout(timer); no(e); } });
    h.child.stdin.write(`${JSON.stringify({ id, file, from: Math.max(0, Number(from) || 0) })}\n`);
  });
}

const working = new Map();
// Turns one video or recording into pictures and words in `into`. Returns what was made, or throws with why not.
export async function watchMedia(file, into) {
  const key = createHash("sha256").update(readFileSync(file)).digest("hex").slice(0, 32);
  await makeOnce(key, file);
  return fromSeen(key, into);
}
async function makeOnce(key, file) {
  const kept = join(seen(), key);
  if (!existsSync(join(kept, "done.json"))) {
    if (!working.has(key)) {
      tidySeen();
      working.set(key, (async () => {
        const next = `${kept}-${process.pid}-${Date.now()}`;
        try {
          await make(file, next);
          rmSync(kept, { recursive: true, force: true });
          renameSync(next, kept);
        } finally { rmSync(next, { recursive: true, force: true }); }
      })().finally(() => working.delete(key)));
    }
    await working.get(key);
  }
}
function fromSeen(key, into) {
  const kept = join(seen(), key);
  const done = JSON.parse(readFileSync(join(kept, "done.json"), "utf8"));
  mkdirSync(into, { recursive: true });
  cpSync(kept, into, { recursive: true, filter: (src) => !src.endsWith("done.json") });
  return {
    ...done,
    frames: done.frames ? join(into, "frames") : null,
    count: done.frames,
    transcript: done.heard ? join(into, "what-is-said.txt") : null,
    key,
  };
}

// Links to a video on the sites people share videos from. Only these: an address anyone at the table writes is never
// fetched for its own sake (it could name a machine on this computer's own network).
const VIDEO_SITES = [
  [/^(www\.|m\.|music\.)?youtube\.com$/, /^\/(watch|shorts\/|live\/|embed\/)/],
  [/^youtu\.be$/, /^\/[\w-]{6,}/],
  [/^(www\.|player\.)?vimeo\.com$/, /^\/(video\/)?\d+/],
  [/^(www\.)?loom\.com$/, /^\/(share|embed)\//],
  [/^(www\.|m\.|vm\.|vt\.)?tiktok\.com$/, /^\/(@[^/]+\/video\/|t\/|\w{6,})/],
  [/^(www\.)?instagram\.com$/, /^\/(reel|reels|p|tv)\//],
  [/^(www\.|mobile\.)?(x|twitter)\.com$/, /^\/[^/]+\/status\/\d+/],
  [/^(www\.|m\.)?facebook\.com$/, /^\/(watch|reel|[^/]+\/videos)\b/],
  [/^fb\.watch$/, /^\/\w+/],
  [/^(www\.)?dailymotion\.com$/, /^\/video\//],
  [/^(www\.)?streamable\.com$/, /^\/\w+/],
  [/^(www\.|clips\.)?twitch\.tv$/, /^\/(videos\/\d+|[^/]+\/clip\/|\w+$)/],
  [/^[\w-]+\.wistia\.com$/, /^\/medias\//],
];
// The video links in some words, in the order they are written, each once.
export function videoLinks(text) {
  const out = [];
  for (const m of String(text || "").matchAll(/https?:\/\/[^\s<>()"'`\][]+/gi)) {
    let url;
    try { url = new URL(m[0].replace(/[.,;:!?*_]+$/, "")); } catch { continue; }
    if (url.username || url.password || url.port) continue;
    const host = url.hostname.toLowerCase();
    if (!VIDEO_SITES.some(([h, p]) => h.test(host) && p.test(url.pathname))) continue;
    url.protocol = "https:";
    url.hash = "";
    if (!out.includes(url.href)) out.push(url.href);
  }
  return out;
}

// yt-dlp, which fetches the video behind a link, pinned to one release and checked against the sha256 it is
// published with. YouTube now asks for a little JavaScript to be run before it hands a video over, which yt-dlp does
// with Deno (the computer's own, else the build for this system from the npm registry, checked like ffmpeg).
const YTDLP = "2026.11.23";
const YTDLP_BUILDS = {
  "win32-x64": ["yt-dlp.exe", "622ed48023cac1daa52a3bf3a6ac38f03514de214b5f0fa069389fd0f6d17e5c"],
  "win32-arm64": ["yt-dlp_arm64.exe", "9bb324203d02970b70dab6c9f6a48bd5ff185db7859d562cdacd1dc655ccb72a"],
  "win32-ia32": ["yt-dlp_x86.exe", "7761097c234a9b21126dcc586e22c563680978223a94b401cc6fe71eca02463c"],
  "darwin-x64": ["yt-dlp_macos", "57654854886d0398a798895aadf5173e2749fbb5e249b9f3728022ab376e11fb"],
  "darwin-arm64": ["yt-dlp_macos", "57654854886d0398a798895aadf5173e2749fbb5e249b9f3728022ab376e11fb"],
  "linux-x64": ["yt-dlp_linux", "249ddb058234276bc449b9cd9492aad9f133bda5923c61a9e39983ae114ef17d"],
  "linux-arm64": ["yt-dlp_linux_aarch64", "fb847a2e4a9ddc8cf5fcfb4bb7f42ba8969ecf72068def0278074f9d300bd13c"],
};
const DENO = "2.9.6";
const DENO_BUILDS = { "win32-x64": "@deno/win32-x64", "win32-arm64": "@deno/win32-arm64", "darwin-x64": "@deno/darwin-x64", "darwin-arm64": "@deno/darwin-arm64", "linux-x64": "@deno/linux-x64-glibc", "linux-arm64": "@deno/linux-arm64-glibc" };

const ytdlpBin = () => join(media(), `yt-dlp-${YTDLP}`, process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp");
const denoDir = () => join(media(), `deno-${DENO}`);
const denoBin = () => join(denoDir(), process.platform === "win32" ? "deno.exe" : "deno");
export function ytdlpPath() {
  return memo("ytdlp", async () => {
    const build = YTDLP_BUILDS[PLATFORM];
    if (!build) throw new Error(`there is no yt-dlp build for ${PLATFORM}`);
    // The computer's own yt-dlp first, as for ffmpeg and Deno; ours only with the person's yes.
    if (ownYtdlp()) return "yt-dlp";
    const bin = ytdlpBin();
    if (!existsSync(bin)) {
      mayFetch("ytdlp");
      log(`media: fetching yt-dlp ${YTDLP} for this computer`);
      mkdirSync(dirname(bin), { recursive: true });
      await download(`https://github.com/yt-dlp/yt-dlp/releases/download/${YTDLP}/${build[0]}`, bin, build[1]);
      if (process.platform !== "win32") chmodSync(bin, 0o755);
    }
    return bin;
  });
}
export function denoPath() {
  return memo("deno", async () => {
    // LONGTABLE_DENO=fetch skips the computer's own, for the tests of the fetched one.
    if (ownDeno()) return "deno";
    const pkg = DENO_BUILDS[PLATFORM];
    if (!pkg) throw new Error(`there is no Deno build for ${PLATFORM}`);
    const dir = denoDir();
    const bin = denoBin();
    if (!existsSync(bin)) { mayFetch("deno"); log(`media: fetching Deno ${DENO} for this computer`); await lay(pkg, DENO, dir); }
    if (!existsSync(bin)) throw new Error("Deno came without its program");
    return bin;
  });
}

// What yt-dlp is asked for: one video, small enough to take pictures from, never a playlist or a live stream, never
// with the person's own yt-dlp settings or browser sign-ins.
export const LONGEST = 60 * 60;
export function ytdlpArgs({ ffmpeg, deno, cache, url }) {
  return [
    "--ignore-config", "--no-playlist", "--no-progress", "--no-mtime",
    "--cache-dir", cache,
    ...(deno ? ["--js-runtimes", deno === "deno" ? "deno" : `deno:${deno}`] : []),
    ...(ffmpeg && ffmpeg !== "ffmpeg" ? ["--ffmpeg-location", ffmpeg] : []),
    // H.264 first: the ffmpeg fetched for a computer is old enough not to read AV1. Kept as .mkv, which takes any sound.
    "-f", "bv*[height<=480][vcodec^=avc1]+ba/bv*[height<=480]+ba/b[height<=480]/wv*+ba/w",
    "--merge-output-format", "mkv",
    "--max-filesize", "400M",
    "--match-filter", `!is_live & duration <=? ${LONGEST}`,
    "--socket-timeout", "30", "--retries", "3",
    "-o", "video.%(ext)s",
    "-j", "--no-simulate",
    "--", url,
  ];
}

const links = () => join(media(), "links");
function tidyLinks() {
  try {
    for (const name of readdirSync(links())) {
      const at = join(links(), name);
      if (Date.now() - statSync(at).mtimeMs > 7 * 24 * 3600 * 1000) rmSync(at, { recursive: true, force: true });
    }
  } catch {}
}
// Why a link could not be fetched, in a few plain words from what yt-dlp said.
export function linkTrouble(said) {
  const t = String(said || "");
  if (/does not pass filter/i.test(t)) return `it is a live stream or longer than ${LONGEST / 60} minutes`;
  if (/larger than max-filesize|File is larger/i.test(t)) return "the video is too large to fetch";
  if (/Private video|members-only|Join this channel/i.test(t)) return "the video is private";
  if (/Sign in to confirm|confirm your age|log ?in|cookies/i.test(t)) return "the site wants someone signed in to show it";
  if (/Video unavailable|video is unavailable|has been removed|does not exist|HTTP Error 404/i.test(t)) return "the video is not there any more";
  if (/Unsupported URL/i.test(t)) return "there is no video at that address";
  const lines = t.trim().split(/\r?\n/);
  const last = lines.filter((l) => /ERROR/.test(l)).pop() || lines.pop() || "";
  return `the site would not hand it over${last ? ` (${last.replace(/^ERROR:\s*/, "").slice(0, 140)})` : ""}`;
}

const fetching = new Map();
// The video behind a link, fetched once (kept a week by its address), made into pictures and words in `into`.
export async function watchLink(url, into) {
  const id = createHash("sha256").update(url).digest("hex").slice(0, 32);
  const dir = join(links(), id);
  const infoAt = join(dir, "info.json");
  const known = () => { try { const i = JSON.parse(readFileSync(infoAt, "utf8")); return /^[0-9a-f]{32}$/.test(i.key) && existsSync(join(seen(), i.key, "done.json")) ? i : null; } catch { return null; } };
  if (!known()) {
    if (!fetching.has(id)) {
      tidyLinks();
      fetching.set(id, (async () => {
        const next = `${dir}-${process.pid}-${Date.now()}`;
        mkdirSync(next, { recursive: true });
        try {
          const [ytdlp, ffmpeg, deno] = await Promise.all([ytdlpPath(), ffmpegPath(), denoPath().catch((e) => { log(`media: no Deno, so some YouTube videos may not come: ${e.message}`); return null; })]);
          const cache = join(media(), "yt-dlp-cache");
          mkdirSync(cache, { recursive: true });
          const r = await runIt(ytdlp, ytdlpArgs({ ffmpeg, deno, cache, url }), { timeoutMs: 15 * 60 * 1000, cwd: next });
          const file = readdirSync(next).find((n) => /^video\.(mp4|webm|mkv|mov|m4a|mp3|ogg|opus)$/.test(n));
          if (!file) throw new Error(linkTrouble(r.err));
          let meta = {};
          try { meta = JSON.parse(r.out.trim().split("\n").pop()); } catch {}
          const watched = await watchMedia(join(next, file), join(next, "seen"));
          const info = { url, title: String(meta.title || "").slice(0, 200), by: String(meta.uploader || meta.channel || "").slice(0, 100), seconds: Number(meta.duration) || watched.seconds || null, key: watched.key };
          rmSync(dir, { recursive: true, force: true });
          mkdirSync(dir, { recursive: true });
          writeFileSync(infoAt, JSON.stringify(info));
        } finally { rmSync(next, { recursive: true, force: true }); }
      })().finally(() => fetching.delete(id)));
    }
    await fetching.get(id);
  }
  const info = known();
  if (!info) throw new Error("it could not be kept");
  return { ...info, watched: fromSeen(info.key, into) };
}

// Where each of these is, for the cards that ask before anything is fetched and the list in the person's AI window.
register("ffmpeg", { present: () => (ownFfmpeg() ? "own" : existsSync(ffmpegBin()) ? "ours" : null), available: () => !!FFMPEG[PLATFORM], paths: () => [ffmpegDir()] });
register("speech", { present: () => (hasSherpa() ? "ours" : null), paths: () => [join(media(), `sherpa-${SHERPA}`)] });
register("whisper", { present: () => (MODEL_FILES.filter((f) => f.name.startsWith("base-")).every((f) => existsSync(join(MODEL_DIR(), f.name))) ? "ours" : null), paths: () => MODEL_FILES.filter((f) => f.name.startsWith("base-")).map((f) => join(MODEL_DIR(), f.name)) });
register("vad", { present: () => (existsSync(join(MODEL_DIR(), "silero_vad.onnx")) ? "ours" : null), paths: () => [join(MODEL_DIR(), "silero_vad.onnx")] });
register("ytdlp", { present: () => (ownYtdlp() ? "own" : existsSync(ytdlpBin()) ? "ours" : null), available: () => !!YTDLP_BUILDS[PLATFORM], paths: () => [dirname(ytdlpBin()), join(media(), "yt-dlp-cache")] });
register("deno", { present: () => (ownDeno() ? "own" : existsSync(denoBin()) ? "ours" : null), available: () => !!DENO_BUILDS[PLATFORM], paths: () => [denoDir()] });
