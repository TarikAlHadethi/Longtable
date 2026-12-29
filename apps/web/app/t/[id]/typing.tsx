"use client";

import { useEffect, useState } from "react";
import type { Member } from "./types";
import styles from "./room.module.css";

export type Typer = { who: string; since: number };

// Whoever else is typing in this chat, just above the box: three bars each in the exact colour of their own picture, bouncing
// one by one. They rise into view from behind the box's edge, side by side in the order people started; someone who
// stops sinks straight down, and then the rest slide left into the place. Nobody sees their own, and with nobody typing nothing is drawn.
export function TypingBars({ typers, members }: { typers: Typer[]; members: Member[] }) {
  const [shown, setShown] = useState<(Typer & { out?: boolean })[]>([]);
  useEffect(() => {
    setShown((prev) => {
      const now = new Map(typers.map((t) => [t.who, t]));
      // Those still shown keep their places (one leaving keeps its place until it has gone); newcomers join at the end.
      const kept = prev.map((p) => (now.has(p.who) ? { ...now.get(p.who)!, out: false } : { ...p, out: true }));
      const fresh = typers.filter((t) => !prev.some((p) => p.who === t.who)).sort((a, b) => a.since - b.since);
      return [...kept, ...fresh];
    });
  }, [typers]);
  // One that has sunk away is taken out of the page.
  useEffect(() => {
    if (!shown.some((s) => s.out)) return;
    const t = setTimeout(() => setShown((prev) => prev.filter((s) => !s.out)), 560);
    return () => clearTimeout(t);
  }, [shown]);
  if (!shown.length) return null;
  const name = (id: string) => members.find((m) => m.id === id)?.display_name.split(/\s+/)[0] ?? "Someone";
  const live = shown.filter((s) => !s.out).map((s) => name(s.who));
  const said = live.length === 0 ? "" : live.length === 1 ? `${live[0]} is typing` : `${live.slice(0, -1).join(", ")} and ${live.at(-1)} are typing`;
  return (
    <div className={styles.typingRow}>
      <div className={styles.typing} role="status" aria-label={said} title={said} data-testid="typing">
        {shown.map((s) => (
          <span key={s.who} className={`${styles.typer} ${s.out ? styles.typerOut : ""}`} style={{ color: members.find((m) => m.id === s.who)?.color ?? "var(--faint)" }}
            data-typer={s.who} data-out={s.out || undefined}>
            <i /><i /><i />
          </span>
        ))}
      </div>
    </div>
  );
}
