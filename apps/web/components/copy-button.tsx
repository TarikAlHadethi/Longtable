"use client";

import { useEffect, useState } from "react";
import { Check, Copy } from "./icons";

// A small button that copies `text`: the icon turns into a tick for a moment, and says so when the browser refused.
export function CopyButton({ text, label = "Copy", size = 15 }: { text: string; label?: string; size?: number }) {
  const [state, setState] = useState<"" | "copied" | "failed">("");
  useEffect(() => {
    if (!state) return;
    const t = setTimeout(() => setState(""), 1600);
    return () => clearTimeout(t);
  }, [state]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
    } catch (e) {
      console.warn("[copy] the browser refused:", (e as Error).name);
      setState("failed");
    }
  }
  const words = state === "copied" ? "Copied" : state === "failed" ? "Couldn't copy" : label;
  return (
    <button type="button" className="icon-tool" onClick={copy} aria-label={words} title={words} data-testid="copy" data-state={state || undefined}>
      {state === "copied" ? <Check size={size} /> : <Copy size={size} />}
    </button>
  );
}
