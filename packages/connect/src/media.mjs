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
import { fetchChecked } from "./update.mjs";

const media = () => join(home, "media");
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

// ffmpeg: the computer's own, else the one fetched for it.
export function ffmpegPath() {
  return memo("ffmpeg", async () => {
    // LONGTABLE_FFMPEG=fetch skips the computer's own, for the tests of the fetched one.
    const own = process.env.LONGTABLE_FFMPEG === "fetch" ? null : spawnSync("ffmpeg", ["-hide_banner", "-version"], { windowsHide: true, timeout: 15000 });
    if (own?.status === 0) return "ffmpeg";
    const version = FFMPEG[PLATFORM];
    if (!version) throw new Error(`there is no ffmpeg build for ${PLATFORM}`);
    const dir = join(media(), `ffmpeg-${version}`);
    const bin = join(dir, process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg");
    if (!existsSync(bin)) { log(`media: fetching ffmpeg ${version} for this computer`); await lay(`@ffmpeg-installer/${PLATFORM}`, version, dir); }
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

// The speech-to-text library and its model.
export function speechReady() {
  return memo("speech", async () => {
    const root = join(media(), `sherpa-${SHERPA}`, "node_modules");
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
function runIt(cmd, args, { env, timeoutMs = 10 * 60 * 1000 } = {}) {
  return new Promise((resolve) => {
    let out = "";
    let err = "";
    const p = spawn(cmd, args, { env: env || process.env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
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

const working = new Map();
// Turns one video or recording into pictures and words in `into`. Returns what was made, or throws with why not.
export async function watchMedia(file, into) {
  const key = createHash("sha256").update(readFileSync(file)).digest("hex").slice(0, 32);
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
  const done = JSON.parse(readFileSync(join(kept, "done.json"), "utf8"));
  mkdirSync(into, { recursive: true });
  cpSync(kept, into, { recursive: true, filter: (src) => !src.endsWith("done.json") });
  return {
    ...done,
    frames: done.frames ? join(into, "frames") : null,
    count: done.frames,
    transcript: done.heard ? join(into, "what-is-said.txt") : null,
  };
}
