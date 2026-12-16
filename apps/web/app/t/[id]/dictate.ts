"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Local } from "./computer";
import type { InstallCard } from "./types";

// Talking into the message box, as in Claude's own app: one button, a small wave while it listens, and the words
// written into the box as they are said, greyed until it stops. The browser's own dictation where it has one (Chrome,
// Edge, Safari, phones): live, and nothing more to allow. Brave turns that off; there the person's own connection hears
// it on their computer (the speech model it keeps for recordings), a few seconds at a time, so their voice never leaves
// that computer. With neither, the microphone stays a voice note.

type Recognition = { lang: string; continuous: boolean; interimResults: boolean; start: () => void; stop: () => void; abort: () => void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null };

const browserDictation = (): (new () => Recognition) | null => {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition; navigator: { brave?: unknown } };
  if (w.navigator.brave) return null;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};

// How many bars the wave has.
export const BARS = 14;
// A stretch of speech followed by this much quiet is finished: its words stop changing.
const SETTLED = 3.2;
type Line = { start: number; end: number; text: string };
type Run = {
  stream: MediaStream; audio: AudioContext; frame: number; started: number;
  heard?: Recognition; rec?: MediaRecorder; chunks: Blob[]; tick?: ReturnType<typeof setInterval>;
  kept: string; keptTo: number; asking: boolean; done: boolean;
};

export type Dictate = ReturnType<typeof useDictate>;

export function useDictate({ local, table, write }: { local: Local | null; table: string; write: (words: string, final: boolean) => void }) {
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Hearing on their computer needs the speech model, which is installed only with their yes: the card for it.
  const [needs, setNeeds] = useState<InstallCard | null>(null);
  const needsRef = useRef<InstallCard | null>(null);
  needsRef.current = needs;
  const [levels, setLevels] = useState<number[]>(() => Array(BARS).fill(0));
  const [live, setLive] = useState<(new () => Recognition) | null>(null);
  useEffect(() => { setLive(() => browserDictation()); }, []);
  // Tests can ask for the person's own computer even where the browser has its own dictation.
  const ownFirst = typeof window !== "undefined" && (window as { __ltHearLocal?: boolean }).__ltHearLocal;
  const mode: "local" | "live" | null = local && (ownFirst || !live) ? "local" : live ? "live" : local ? "local" : null;
  const writeRef = useRef(write);
  writeRef.current = write;
  // What is open while it listens: the microphone, the wave's meter, and one of the two ways of hearing.
  const run = useRef<Run | null>(null);

  const close = (r: Run) => {
    cancelAnimationFrame(r.frame);
    if (r.tick) clearInterval(r.tick);
    r.stream.getTracks().forEach((t) => t.stop());
    r.audio.close().catch(() => {});
    setLevels(Array(BARS).fill(0));
  };

  // Asks their own computer for the words said since `from` (seconds into the recording).
  const hear = useCallback(async (blob: Blob, from: number, type: string): Promise<{ lines: Line[] | null; text: string }> => {
    if (!local) throw new Error("no computer");
    const res = await fetch(`http://127.0.0.1:${local.port}/hear?t=${encodeURIComponent(table)}&from=${from.toFixed(2)}`, {
      method: "POST", headers: { Authorization: `Bearer ${local.key}`, "Content-Type": type || "audio/webm" }, body: blob,
    });
    const out = await res.json().catch(() => ({}));
    if (res.status === 409 && out.needs) throw Object.assign(new Error("needs"), { needs: out.needs as InstallCard });
    if (!res.ok) throw new Error(res.status === 404 ? "Your connection is updating. Try again in a few minutes." : out.error || `your computer said no (${res.status})`);
    return { lines: Array.isArray(out.lines) ? out.lines : null, text: String(out.text ?? "") };
  }, [local, table]);

  // While it listens, every couple of seconds: what has been said so far. Stretches that ended a while ago are kept for
  // good and never asked about again; the rest is written as it stands and may still change.
  const listenOnce = useCallback(async (r: Run, final: boolean) => {
    if (!r.rec || r.asking || !r.chunks.length || (needsRef.current && !final)) { if (final) writeRef.current(r.kept, true); return; }
    r.asking = true;
    const until = (Date.now() - r.started) / 1000;
    try {
      const got = await hear(new Blob(r.chunks, { type: r.rec.mimeType }), r.keptTo, r.rec.mimeType);
      if (r.done && !final) return;
      // An older connection gives only the words, whole each time: written as they stand until it stops.
      const lines = got.lines ?? [{ start: r.keptTo, end: until, text: got.text }];
      let open = "";
      for (const [i, l] of lines.entries()) {
        if (final || (got.lines && (i < lines.length - 1 || until - l.end > SETTLED))) { r.kept = join(r.kept, l.text); r.keptTo = Math.max(r.keptTo, l.end + 0.3); }
        else open = join(open, l.text);
      }
      writeRef.current(join(r.kept, open), final);
    } catch (e) {
      const card = (e as { needs?: InstallCard }).needs;
      if (card) { setNeeds(card); if (final) writeRef.current(r.kept, true); return; }
      console.warn("[dictate]", (e as Error).message);
      setError(/fetch/i.test((e as Error).message) ? "Longtable could not reach your computer. Use it on the computer your Claude runs on." : (e as Error).message);
      if (final) writeRef.current(r.kept, true);
    } finally { r.asking = false; }
  }, [hear]);

  const stop = useCallback(() => {
    const r = run.current;
    if (!r || r.done) return;
    r.done = true;
    setOn(false);
    if (r.heard) { r.heard.stop(); close(r); run.current = null; return; }
    if (!r.rec) { close(r); run.current = null; return; }
    if (r.tick) clearInterval(r.tick);
    setBusy(true);
    r.rec.onstop = async () => {
      close(r);
      // The last words: wait for an ask already on its way, then hear what is left.
      while (r.asking) await new Promise((ok) => setTimeout(ok, 80));
      await listenOnce(r, true);
      if (run.current === r) run.current = null;
      setBusy(false);
    };
    try { r.rec.stop(); } catch { close(r); run.current = null; setBusy(false); }
  }, [listenOnce]);

  const start = useCallback(async () => {
    if (run.current || busy || !mode) return;
    setError("");
    if (!navigator.mediaDevices?.getUserMedia) return setError("This browser cannot use the microphone.");
    let stream: MediaStream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch { return setError("The microphone is not allowed here. Allow it for this site in your browser, then try again."); }
    // The wave: how loud it is right now, a bar at a time, newest on the right.
    const audio = new AudioContext();
    const meter = audio.createAnalyser();
    meter.fftSize = 512;
    audio.createMediaStreamSource(stream).connect(meter);
    const samples = new Uint8Array(meter.fftSize);
    let lastBar = 0;
    const r: Run = { stream, audio, frame: 0, started: Date.now(), chunks: [], kept: "", keptTo: 0, asking: false, done: false };
    const draw = (t: number) => {
      if (t - lastBar > 70) {
        lastBar = t;
        meter.getByteTimeDomainData(samples);
        let sum = 0;
        for (const v of samples) sum += ((v - 128) / 128) ** 2;
        const loud = Math.min(1, Math.sqrt(sum / samples.length) * 5);
        setLevels((prev) => [...prev.slice(1), loud]);
      }
      r.frame = requestAnimationFrame(draw);
    };
    r.frame = requestAnimationFrame(draw);
    run.current = r;

    if (mode === "live" && live) {
      const h = new live();
      h.lang = navigator.language || "en-US";
      h.continuous = true;
      h.interimResults = true;
      let done = "";
      h.onresult = (e) => {
        let now = "";
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const res = e.results[i];
          if (res.isFinal) done += res[0].transcript; else now += res[0].transcript;
        }
        writeRef.current((done + now).trim(), false);
      };
      h.onerror = (e) => { if (e.error !== "aborted" && e.error !== "no-speech") setError(e.error === "not-allowed" ? "The microphone is not allowed here. Allow it for this site in your browser, then try again." : "Dictation stopped. Try again."); };
      h.onend = () => {
        if (run.current === r) { run.current = null; close(r); setOn(false); }
        writeRef.current(done.trim(), true);
      };
      r.heard = h;
      try { h.start(); setOn(true); } catch { close(r); run.current = null; setError("Dictation could not start here."); }
      return;
    }
    if (typeof MediaRecorder === "undefined") { close(r); run.current = null; return setError("This browser cannot record sound."); }
    const rec = new MediaRecorder(stream);
    rec.ondataavailable = (e) => { if (e.data.size) r.chunks.push(e.data); };
    rec.start(500);
    r.rec = rec;
    // Five minutes at most: past that it is a voice note, not a message.
    r.tick = setInterval(() => { if (Date.now() - r.started > 300_000) stop(); else void listenOnce(r, false); }, 900);
    setOn(true);
  }, [busy, mode, live, stop, listenOnce]);

  useEffect(() => () => { const r = run.current; if (r) { r.done = true; r.heard?.abort(); try { r.rec?.stop(); } catch { /* already stopped */ } close(r); } }, []);
  // Their answer on the card: yes, and it listens on (the words come once the model is here); no, and it stops.
  const answerNeeds = useCallback(async (allow: boolean, always: boolean) => {
    const card = needsRef.current;
    setNeeds(null);
    if (!card || !local) return;
    if (!allow) { stop(); return; }
    try {
      const res = await fetch(`http://127.0.0.1:${local.port}/install?t=${encodeURIComponent(table)}`, { method: "POST",
        headers: { Authorization: `Bearer ${local.key}`, "Content-Type": "application/json" }, body: JSON.stringify({ feature: card.feature, always }) });
      if (!res.ok) throw new Error(`your computer said no (${res.status})`);
    } catch (e) { console.warn("[dictate] could not allow it:", (e as Error).message); setError("It could not be allowed. Try again."); stop(); }
  }, [local, table, stop]);

  return { mode, on, busy, error, setError, levels, start, stop, needs, answerNeeds };
}

const join = (a: string, b: string) => [a.trim(), b.trim()].filter(Boolean).join(" ");
