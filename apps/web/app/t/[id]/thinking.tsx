"use client";

import { useEffect, useRef, useState } from "react";
import type { browserClient } from "@/lib/supabase/browser";
import { Chevron } from "@/components/icons";
import styles from "./room.module.css";

// Its thinking, as Claude Code shows it at home: short summaries of what it is thinking, for a person's own requests,
// and only to that person (my_thinking reads nothing else). While it works the newest thought shows under "Thinking";
// pressed, all of it.

type Supabase = ReturnType<typeof browserClient>;

export async function readThinking(supabase: Supabase, ids: string[]) {
  if (!ids.length) return new Map<string, string>();
  const { data, error } = await supabase.rpc("my_thinking", { jobs: ids });
  if (error) { console.warn("[thinking] could not be read:", error.code); return new Map<string, string>(); }
  return new Map(((data ?? []) as { job_id: string; words: string }[]).filter((r) => r.words).map((r) => [r.job_id, r.words]));
}

// The thinking of these jobs (the caller's own AI's), read every second while there are any.
export function useMyThinking(supabase: Supabase, ids: string[]) {
  const [thoughts, setThoughts] = useState<Map<string, string>>(new Map());
  const key = ids.join(",");
  const busy = useRef(false);
  useEffect(() => {
    if (!key) return;
    let gone = false;
    const read = async () => {
      if (busy.current) return;
      busy.current = true;
      try { const m = await readThinking(supabase, key.split(",")); if (!gone) setThoughts(m); } finally { busy.current = false; }
    };
    void read();
    const t = setInterval(read, 1000);
    return () => { gone = true; clearInterval(t); };
  }, [supabase, key]);
  return thoughts;
}

export function Thought({ text, live = false, note }: { text: string; live?: boolean; note?: string }) {
  const [open, setOpen] = useState(false);
  const paras = text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const newest = paras[paras.length - 1] ?? "";
  return (
    <div className={styles.thought} data-testid="thought">
      <details className={styles.stepOpen} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
        <summary>{live ? <span className={styles.thinkingNow}>Thinking</span> : "Thought"}{note && <span className={styles.stepNote}>{note}</span>}<Chevron size={12} /></summary>
        <div className={styles.thoughtAll}>{paras.map((p, i) => <p key={i}>{p}</p>)}</div>
      </details>
      {/* While it works, its newest thought under the word, as Claude shows it. */}
      {live && !open && <div className={styles.thoughtNewest} data-testid="thought-newest">{newest}</div>}
    </div>
  );
}
