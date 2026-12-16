"use client";

import { useEffect, useRef } from "react";

// The Longtable mark: a table with three seats on each side, drawn to the brand's proportions.
const CLAY = "oklch(0.62 0.09 30)";
const SLATE = "oklch(0.62 0.09 250)";
const HEATHER = "oklch(0.62 0.09 310)";
const SAGE = "oklch(0.58 0.08 170)";

// live: the table lays down and the seats arrive one by one (the opening screen).
export function Mark({ size = 24, ink = "var(--table)", live = false }: { size?: number; ink?: string; live?: boolean }) {
  const s = size;
  const w = s * 0.78;
  const h = s * 0.3;
  const d = Math.max(2, s * 0.13);
  const xs = [0, 1, 2].map((i) => s * 0.28 + i * s * 0.22);
  const top = [CLAY, SLATE, HEATHER];
  const bottom = [HEATHER, SAGE, CLAY];
  const yTop = s / 2 - h / 2 - d * 1.05;
  const yBottom = s / 2 + h / 2 + d * 1.05;
  return (
    <svg width={s} height={s} viewBox={`0 0 ${s} ${s}`} aria-hidden="true" focusable="false" className={live ? "mark-live" : undefined}>
      <rect x={(s - w) / 2} y={(s - h) / 2} width={w} height={h} rx={h / 2} fill={ink} />
      {xs.map((x, i) => (
        <circle key={`t${i}`} cx={x} cy={yTop} r={d / 2} fill={top[i]} style={{ "--i": i } as React.CSSProperties} />
      ))}
      {xs.map((x, i) => (
        <circle key={`b${i}`} cx={x} cy={yBottom} r={d / 2} fill={bottom[i]} style={{ "--i": i + 3 } as React.CSSProperties} />
      ))}
    </svg>
  );
}

export function Wordmark({ size = 16 }: { size?: number }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
      <Mark size={Math.round(size * 1.75)} />
      <span style={{ fontWeight: 600, fontSize: size, letterSpacing: "-0.01em" }}>Longtable</span>
    </span>
  );
}

// While something is being worked out (the table thinking): the Longtable loader from the design file, the very same
// animation (the six seats ride round the table clockwise, keeping their spacing, 1.5 s moving, 1 s resting), only
// scaled so its 32 by 20 box fits `size` wide.
const SEAT_COLOURS = [HEATHER, SLATE, CLAY, HEATHER, SAGE, CLAY];
const X = 6, Y = 8;
const AR = Math.PI * Y, PER = 4 * X + 2 * AR;
const HOME = [0, X, 2 * X, PER / 2, PER / 2 + X, PER / 2 + 2 * X];
const MOVE = 1500, PAUSE = 1000;
function atLen(L: number): [number, number] {
  L = ((L % PER) + PER) % PER;
  if (L < 2 * X) return [X - L, -Y];
  L -= 2 * X;
  if (L < AR) { const a = L / Y; return [-X - Y * Math.sin(a), -Y * Math.cos(a)]; }
  L -= AR;
  if (L < 2 * X) return [-X + L, Y];
  L -= 2 * X;
  const a = L / Y;
  return [X + Y * Math.sin(a), Y * Math.cos(a)];
}
const ease = (u: number) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);

// Two beats bring the seats back to where they started, so those 5 seconds are worked out once, as keyframes, and
// handed to the browser to play on a loop: nothing runs in the page per frame, however many marks are showing.
const LOOP = 2 * (MOVE + PAUSE);
const STEPS = 48;
const FRAMES: [number, number][][] = HOME.map((home) => {
  const out: [number, number][] = [];
  for (let b = 0; b < 2; b++) for (let i = 0; i <= STEPS; i++) out.push([(b * (MOVE + PAUSE) + (i / STEPS) * MOVE) / LOOP, b + ease(i / STEPS)]);
  return out.map(([at, p]) => [at, home - (p * PER) / 2]);
});

export function WorkingMark({ size = 18 }: { size?: number }) {
  const seats = useRef<(SVGCircleElement | null)[]>([]);
  useEffect(() => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const runs = seats.current.map((el, k) => {
      if (!el || !el.animate) return null;
      const frames = FRAMES[k].map(([offset, L]) => { const [x, y] = atLen(L); return { offset, transform: `translate(${x}px,${y}px)` }; });
      const [x, y] = atLen(HOME[k] - PER);
      frames.push({ offset: 1, transform: `translate(${x}px,${y}px)` });
      return el.animate(frames, { duration: LOOP, iterations: Infinity });
    });
    return () => runs.forEach((r) => r?.cancel());
  }, []);
  // Drawn in the design's own 32 by 20 units and scaled as one picture: placed one by one in the page, each seat and the
  // table were rounded to the screen's pixels on their own, so the seats above sat a pixel closer than those below.
  return (
    <svg width={size} height={(size * 20) / 32} viewBox="0 0 32 20" aria-hidden="true" focusable="false" style={{ display: "inline-block", flex: "none", overflow: "visible" }} data-testid="working-mark">
      <rect x={6} y={6} width={20} height={8} rx={4} fill="var(--table)" />
      {SEAT_COLOURS.map((c, k) => {
        const [x, y] = atLen(HOME[k]);
        return <circle key={k} ref={(el) => { seats.current[k] = el; }} cx={16} cy={10} r={2} fill={c} style={{ transform: `translate(${x}px,${y}px)`, willChange: "transform" }} />;
      })}
    </svg>
  );
}
