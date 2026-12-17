"use client";

import { useEffect, useRef, useState } from "react";
import { tidy } from "@/lib/reveal-text.mjs";

// Words an AI is writing, shown letter by letter like Claude's own app: a steady glide, never a chunk at once.
// Shared by the answer while it forms and the answer once it lands, so one carries on from the other.

// How many letters of `text` to show now. While it is still being written (`growing`), it keeps about a quarter of a second
// behind what has arrived and eases its speed, so chunks arriving never show as jumps. Once whole, it runs on at a
// steady pace to the end (at most about half a second). `from` is where to start; `onShown` hears each step.
export function useReveal(text: string, on: boolean, { from = 0, growing = false, onShown }: { from?: number; growing?: boolean; onShown?: (n: number) => void } = {}) {
  const [shown, setShown] = useState(on ? Math.min(from, text.length) : text.length);
  const latest = useRef({ text, growing, onShown });
  latest.current = { text, growing, onShown };
  useEffect(() => {
    if (!on) return;
    let raf = 0;
    let last = performance.now();
    let at = Math.min(from, text.length);
    let speed = 0;
    let steady = 0;
    const step = (now: number) => {
      const dt = Math.min(50, now - last) / 1000;
      last = now;
      const { text: t, growing: g, onShown: tell } = latest.current;
      const left = t.length - at;
      if (left > 0) {
        let want: number;
        if (g) { want = Math.max(120, left / 0.25); steady = 0; }
        else { if (!steady) steady = Math.max(300, left / 0.6); want = steady; }
        // Ease towards the wanted speed over about a sixth of a second, so it never lurches.
        speed += (want - speed) * Math.min(1, dt / 0.15);
        at = Math.min(t.length, at + Math.max(speed, 12) * dt);
        const whole = Math.floor(at);
        tell?.(whole);
        setShown(whole);
      } else if (!g) return;
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  // Starts once; what changes is read through the ref.
  // eslint-disable-next-line
  }, [on]);
  return shown >= text.length ? text : tidy(text.slice(0, shown));
}
