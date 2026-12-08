"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { openOutside } from "@/lib/page-frame.mjs";

// A handout's frame (or a page file's) must only ever show that page. The bridge inside it already keeps links from
// moving it; this is the second wall: a frame that loads again without being asked (a script set its location, a link
// the bridge never saw) has left its page and is put back, at most three times an opening so a page that keeps leaving
// cannot loop. It also opens the web and mail links the bridge passes out, in a new tab.
// `doc` is the page being shown: a new one loading is not leaving.
export function useFrameStays(frame: React.RefObject<HTMLIFrameElement | null>, key: string, doc: unknown) {
  const [again, setAgain] = useState(0);
  const loads = useRef(0);
  const leaves = useRef(0);
  useLayoutEffect(() => { loads.current = 0; }, [again, doc]);
  useEffect(() => {
    const on = (e: MessageEvent) => {
      const d = e.data as { lt?: string; op?: string; a?: unknown } | null;
      if (!frame.current || e.source !== frame.current.contentWindow || !d || d.lt !== key || d.op !== "open") return;
      openOutside(d.a);
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, [frame, key]);
  // Returns true on the page's own load (the caller then talks to it), false when it had left and is being put back.
  const loaded = () => {
    loads.current += 1;
    if (loads.current === 1) return true;
    if (leaves.current < 3) {
      leaves.current += 1;
      console.error("tripwire: a page left its frame and was put back");
      import("@sentry/nextjs").then((S) => S.captureMessage("tripwire: a page left its frame and was put back")).catch(() => {});
      setAgain((n) => n + 1);
    }
    return false;
  };
  return { again, loaded };
}
