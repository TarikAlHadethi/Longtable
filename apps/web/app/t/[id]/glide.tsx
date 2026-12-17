"use client";

import { useLayoutEffect, useRef } from "react";

// The newest letters of a forming answer fade in from left to right, like Claude's own app: a soft wash in the page's
// own colour sits over the last few letters and moves on with them. Drawn over the words, never inside them, so the
// words themselves stay plain text that React owns.
const FADE = 56;

function backgroundOf(el: HTMLElement | null) {
  for (let e = el; e; e = e.parentElement) {
    const c = getComputedStyle(e).backgroundColor;
    if (c && c !== "transparent" && !/rgba\(.*,\s*0\)$/.test(c)) return c;
  }
  return getComputedStyle(document.body).backgroundColor;
}

export function Glide({ active, children }: { active: boolean; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const wash = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const b = box.current, w = wash.current;
    if (!b || !w) return;
    // Caught up with what has arrived: the wash fades away where it is, so the last letters settle in too.
    w.style.opacity = active ? "1" : "0";
    if (!active) return;
    // The last letter drawn: the end of the last text in the words.
    const walk = document.createTreeWalker(b, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (w.contains(n) || !n.textContent?.trim() ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
    let last: Text | null = null;
    for (let n = walk.nextNode(); n; n = walk.nextNode()) last = n as Text;
    if (!last) { w.style.display = "none"; return; }
    const end = last.textContent!.replace(/\s+$/, "").length;
    if (!end) { w.style.display = "none"; return; }
    const r = document.createRange();
    r.setStart(last, end - 1);
    r.setEnd(last, end);
    const rect = r.getBoundingClientRect();
    const at = b.getBoundingClientRect();
    // The page may be drawn larger than its own units (body zoom): positions are in the page's units.
    const zoom = at.width / (b.offsetWidth || at.width) || 1;
    const bg = backgroundOf(b);
    w.style.display = "block";
    w.style.left = `${(rect.right - at.left) / zoom - FADE}px`;
    w.style.top = `${(rect.top - at.top) / zoom}px`;
    w.style.height = `${rect.height / zoom}px`;
    w.style.width = `${FADE + 2}px`;
    w.style.background = `linear-gradient(to right, transparent, ${bg} 92%)`;
  });
  return (
    <div ref={box} style={{ position: "relative" }}>
      {children}
      <span ref={wash} aria-hidden style={{ position: "absolute", display: "none", pointerEvents: "none", transition: "opacity 0.25s ease-out" }} />
    </div>
  );
}
