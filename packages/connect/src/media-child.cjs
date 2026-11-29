// Writes out what is said in a video or recording, in a process of its own: the speech model is a native library
// that works for a while without pausing, and the connection must keep listening meanwhile. A fault here ends only
// this process. Prints one line of JSON: { lines: [{ start, end, text }] } or { error }.
const { spawn } = require("node:child_process");
const { join } = require("node:path");

const RATE = 16000;
const { ffmpeg, file, lib, model } = JSON.parse(process.argv[2] || "{}");
const say = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);

(async () => {
  const so = require(lib);
  // The sound alone, as 16 kHz mono numbers, which is what the model hears.
  const raw = await new Promise((resolve, reject) => {
    const chunks = [];
    const p = spawn(ffmpeg, ["-hide_banner", "-loglevel", "error", "-i", file, "-vn", "-ac", "1", "-ar", String(RATE), "-f", "f32le", "-"], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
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
  // Only the stretches where someone speaks are heard, each on its own, so each line carries its own time.
  const vad = new so.Vad({ sileroVad: { model: join(model, "silero_vad.onnx"), threshold: 0.5, minSpeechDuration: 0.25, minSilenceDuration: 0.5, maxSpeechDuration: 20, windowSize: 512 }, sampleRate: RATE, debug: false, numThreads: 1 }, 60);
  const lines = [];
  const take = () => {
    while (!vad.isEmpty()) {
      const seg = vad.front();
      vad.pop();
      const stream = recognizer.createStream();
      stream.acceptWaveform({ samples: seg.samples, sampleRate: RATE });
      recognizer.decode(stream);
      const text = String(recognizer.getResult(stream).text || "").trim();
      if (text) lines.push({ start: seg.start / RATE, end: (seg.start + seg.samples.length) / RATE, text });
    }
  };
  for (let i = 0; i + 512 <= samples.length; i += 512) { vad.acceptWaveform(samples.subarray(i, i + 512)); take(); }
  vad.flush();
  take();
  say({ lines });
})().catch((e) => { say({ error: String((e && e.message) || e).split("\n")[0].slice(0, 300) }); process.exit(1); });
