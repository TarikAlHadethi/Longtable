// Writes out what is said in a video or recording, in a process of its own: the speech model is a native library
// that works for a while without pausing, and the connection must keep listening meanwhile. A fault here ends only
// this process. Prints one line of JSON: { lines: [{ start, end, text }] } or { error }.
const { spawn } = require("node:child_process");
const { join } = require("node:path");

const RATE = 16000;
const { ffmpeg, file, lib, model, from: skip = 0 } = JSON.parse(process.argv[2] || "{}");
const say = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);

(async () => {
  const so = require(lib);
  // The sound alone, as 16 kHz mono numbers, which is what the model hears.
  const raw = await new Promise((resolve, reject) => {
    const chunks = [];
    const p = spawn(ffmpeg, ["-hide_banner", "-loglevel", "error", ...(skip > 0 ? ["-ss", String(skip)] : []), "-i", file, "-vn", "-ac", "1", "-ar", String(RATE), "-f", "f32le", "-"], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let err = "";
    p.stdout.on("data", (d) => chunks.push(d));
    p.stderr.on("data", (d) => { err += d; });
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error(`ffmpeg could not read its sound: ${err.trim().split("\n").pop()}`))));
  });
  const samples = new Float32Array(raw.buffer, raw.byteOffset, Math.floor(raw.length / 4));
  const recognizer = new so.OfflineRecognizer({
    featConfig: { sampleRate: RATE, featureDim: 80 },
    modelConfig: {
      whisper: { encoder: join(model, "base-encoder.int8.onnx"), decoder: join(model, "base-decoder.int8.onnx"), language: "", task: "transcribe" },
      tokens: join(model, "base-tokens.txt"), numThreads: 2, provider: "cpu", debug: 0,
    },
  });
  // The voice detector is asked only where someone might be speaking, and kept generous: under background noise it
  // loses words a stricter one would call silence. Stretches close together are heard as one (up to 25 seconds, as
  // Whisper hears at most 30), with a little either side, so a sentence is never cut; only long silences are left out.
  const vad = new so.Vad({ sileroVad: { model: join(model, "silero_vad.onnx"), threshold: 0.15, minSpeechDuration: 0.2, minSilenceDuration: 0.3, maxSpeechDuration: 20, windowSize: 512 }, sampleRate: RATE, debug: false, numThreads: 1 }, 60);
  const found = [];
  const drain = () => { while (!vad.isEmpty()) { const seg = vad.front(); vad.pop(); found.push([seg.start, seg.start + seg.samples.length]); } };
  for (let i = 0; i + 512 <= samples.length; i += 512) { vad.acceptWaveform(samples.subarray(i, i + 512)); drain(); }
  vad.flush();
  drain();
  const GAP = 3 * RATE, LONGEST = 25 * RATE, PAD = Math.round(0.6 * RATE);
  const stretches = [];
  for (const [a, b] of found) {
    const last = stretches[stretches.length - 1];
    if (last && a - last[1] <= GAP && b - last[0] <= LONGEST) last[1] = b;
    else stretches.push([a, b]);
  }
  const lines = [];
  for (const [a, b] of stretches) {
    const from = Math.max(0, a - PAD), to = Math.min(samples.length, b + PAD);
    const stream = recognizer.createStream();
    stream.acceptWaveform({ samples: samples.subarray(from, to), sampleRate: RATE });
    recognizer.decode(stream);
    const text = String(recognizer.getResult(stream).text || "").trim();
    if (text) lines.push({ start: skip + a / RATE, end: skip + b / RATE, text });
  }
  say({ lines });
})().catch((e) => { say({ error: String((e && e.message) || e).split("\n")[0].slice(0, 300) }); process.exit(1); });
