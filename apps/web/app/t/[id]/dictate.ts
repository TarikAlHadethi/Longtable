"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Local } from "./computer";

// Talking into the message box, as in Claude's own app: the microphone, and the words land in the box to read over
// before sending. On the computer the person's AI runs on, their own connection writes the words out (the speech model
// it already keeps for recordings), so their voice never leaves that computer. Elsewhere, the browser's own dictation
// where it has one (phones, Chrome, Edge, Safari). Brave turns that off, and there the microphone stays a voice note.

type Recognition = { lang: string; continuous: boolean; interimResults: boolean; start: () => void; stop: () => void; abort: () => void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null };

const browserDictation = (): (new () => Recognition) | null => {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition; navigator: { brave?: unknown } };
  if (w.navigator.brave) return null;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};

export type Dictate = ReturnType<typeof useDictate>;

export function useDictate({ local, table, write }: { local: Local | null; table: string; write: (words: string, final: boolean) => void }) {
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [seconds, setSeconds] = useState(0);
  const [live, setLive] = useState<(new () => Recognition) | null>(null);
  useEffect(() => { setLive(() => browserDictation()); }, []);
  const mode: "local" | "live" | null = local ? "local" : live ? "live" : null;
  const rec = useRef<{ r: MediaRecorder; chunks: Blob[]; stream: MediaStream; tick: ReturnType<typeof setInterval> } | null>(null);
  const heard = useRef<Recognition | null>(null);
  const writeRef = useRef(write);
  writeRef.current = write;

  const stop = useCallback((keep = true) => {
    setOn(false);
    setSeconds(0);
    if (heard.current) { const h = heard.current; heard.current = null; if (keep) h.stop(); else { h.abort(); writeRef.current("", true); } return; }
    const cur = rec.current;
    if (!cur) return;
    rec.current = null;
    clearInterval(cur.tick);
    cur.r.onstop = async () => {
      cur.stream.getTracks().forEach((t) => t.stop());
      if (!keep || !cur.chunks.length || !local) return;
      setBusy(true);
      try {
        const res = await fetch(`http://127.0.0.1:${local.port}/hear?t=${encodeURIComponent(table)}`, {
          method: "POST", headers: { Authorization: `Bearer ${local.key}`, "Content-Type": cur.r.mimeType || "audio/webm" }, body: new Blob(cur.chunks),
        });
        const out = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(res.status === 404 ? "Your connection is updating. Try again in a few minutes." : out.error || `your computer said no (${res.status})`);
        if (out.text) writeRef.current(out.text, true);
        else setError("Nothing was heard. Try again a little closer to the microphone.");
      } catch (e) {
        console.warn("[dictate]", (e as Error).message);
        setError(/fetch/i.test((e as Error).message) ? "Longtable could not reach your computer. Use it on the computer your Claude runs on." : (e as Error).message);
      } finally { setBusy(false); }
    };
    try { cur.r.stop(); } catch { cur.stream.getTracks().forEach((t) => t.stop()); }
  }, [local, table]);

  const start = useCallback(async () => {
    if (on || busy || !mode) return;
    setError("");
    if (mode === "live" && live) {
      const h = new live();
      h.lang = navigator.language || "en-US";
      h.continuous = true;
      h.interimResults = true;
      let done = "";
      h.onresult = (e) => {
        let now = "";
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const r = e.results[i];
          if (r.isFinal) done += r[0].transcript; else now += r[0].transcript;
        }
        writeRef.current((done + now).trim(), false);
      };
      h.onerror = (e) => { if (e.error !== "aborted" && e.error !== "no-speech") setError(e.error === "not-allowed" ? "The microphone is not allowed here. Allow it for this site in your browser, then try again." : "Dictation stopped. Try again."); };
      h.onend = () => { if (heard.current === h) { heard.current = null; setOn(false); } writeRef.current(done.trim(), true); };
      heard.current = h;
      try { h.start(); setOn(true); } catch { heard.current = null; setError("Dictation could not start here."); }
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") return setError("This browser cannot record sound.");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const r = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      r.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      r.start();
      // Five minutes at most: past that it is a voice note, not a message.
      const tick = setInterval(() => setSeconds((n) => { if (n >= 299) { stop(true); return 0; } return n + 1; }), 1000);
      rec.current = { r, chunks, stream, tick };
      setOn(true);
    } catch {
      setError("The microphone is not allowed here. Allow it for this site in your browser, then try again.");
    }
  }, [on, busy, mode, live, stop]);

  useEffect(() => () => { heard.current?.abort(); if (rec.current) { clearInterval(rec.current.tick); rec.current.stream.getTracks().forEach((t) => t.stop()); } }, []);
  return { mode, on, busy, error, setError, seconds, start, stop };
}
