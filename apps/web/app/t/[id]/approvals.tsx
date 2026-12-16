"use client";

import { useEffect, useRef, useState } from "react";
import type { Approval, InstallCard } from "./types";
import styles from "./room.module.css";

// The tools that run a command: Bash, and on Windows Claude Code's PowerShell.
const SHELLS = ["Bash", "PowerShell"];

// What a person's own full Claude Code wants to do that their own rules do not already allow: Claude Code's
// permission prompt, brought to them here. Only they see it, wherever they are in the room, and only they answer.
// Allow once, always allow (that command never asks again on their computer), or deny. A question it asks them shows
// the same way, with a button for each choice and room for their own words.
export function ApprovalCards({ items, ai, onAnswer, onReply }: {
  items: Approval[];
  ai: string;
  onAnswer: (a: Approval, allow: boolean, always: boolean) => void;
  onReply: (a: Approval, words: string) => void;
}) {
  // Tucked away while the person looks at what is under them (on a phone they cover the top of the page); a new
  // request brings them back.
  const [tucked, setTucked] = useState(false);
  const seen = useRef(items.length);
  useEffect(() => {
    if (items.length > seen.current) setTucked(false);
    seen.current = items.length;
  }, [items.length]);
  if (!items.length) return null;
  if (tucked) {
    return (
      <div className={styles.asks} role="region" aria-label={`Your ${ai} is asking`} data-testid="approvals">
        <button type="button" className={styles.asksPill} onClick={() => setTucked(false)} data-testid="approvals-show">
          <span className={styles.asksDot} />Your {ai} is asking{items.length > 1 ? ` (${items.length})` : ""}
        </button>
      </div>
    );
  }
  return (
    <div className={styles.asks} role="region" aria-label={`Your ${ai} is asking`} data-testid="approvals">
      <button type="button" className={`${styles.toolLink} ${styles.asksHide}`} onClick={() => setTucked(true)} data-testid="approvals-hide">Hide for now</button>
      {items.map((a) => a.kind === "question"
        ? <Question key={a.id} a={a} ai={ai} onReply={onReply} />
        : a.kind === "install" && a.options && !Array.isArray(a.options)
        ? <div key={a.id} className={`${styles.card} ${styles.ask}`} data-approval={a.id} data-kind="install"><Install card={a.options} onAnswer={(allow, always) => onAnswer(a, allow, always)} /></div>
        : (
          <div key={a.id} className={`${styles.card} ${styles.ask}`} data-approval={a.id}>
            <div className={styles.cardTitle}>Your {ai} wants to {SHELLS.includes(a.tool) ? "run" : a.tool === "Edit" || a.tool === "Write" ? "change" : "use"}</div>
            {/* Why, in the words Claude wrote for it, so it can be answered without reading the command. Marked as
                Claude's own words, quieter than the command itself: the command is what would run. */}
            {a.why && <div className={styles.askWhy} data-testid="approval-why">Claude says: {a.why}</div>}
            <div className={styles.askWhat}>{SHELLS.includes(a.tool) ? a.summary : `${a.tool}${a.summary ? `: ${a.summary}` : ""}`}</div>
            <div className={styles.askRow}>
              <button className="btn" onClick={() => onAnswer(a, true, false)} data-testid="allow">Allow once</button>
              {/* Always only for one plain command, exactly as asked: never a whole tool or a pattern. */}
              {SHELLS.includes(a.tool) && /^[^*()\r\n;&|`$<>]{1,500}$/.test(a.summary.trim()) && (
                <button className="btn btn-quiet" onClick={() => onAnswer(a, true, true)} data-testid="always">Always allow</button>
              )}
              <button className="btn btn-quiet" onClick={() => onAnswer(a, false, false)} data-testid="deny">Deny</button>
            </div>
          </div>
        ))}
    </div>
  );
}

const size = (mb: number) => (mb >= 1000 ? `${(mb / 1000).toFixed(1)} GB` : `${mb} MB`);
// Something a feature needs that this computer does not have, as Claude Code asks before it runs something: what it is
// for, who needed it, how big it is, and, folded, every program in it, so anyone can see exactly what would land on
// their computer before they say yes. Also shown in place (the terminal window) where a feature is opened from the page.
export function Install({ card, onAnswer }: { card: InstallCard; onAnswer: (allow: boolean, always: boolean) => void }) {
  return (
    <>
      <div className={styles.cardTitle}>Longtable wants to install {card.title.charAt(0).toLowerCase() + card.title.slice(1)}</div>
      <div className={styles.askWhy} data-testid="install-why">{card.who ? `${card.who}'s request needs it, ${card.why}.` : `It's needed ${card.why}.`} About {size(card.mb)}, downloaded once.</div>
      <details className={styles.installWhat}>
        <summary data-testid="install-what">What&rsquo;s in it ({card.programs.length})</summary>
        <ul>
          {card.programs.map((p) => (
            <li key={p.name} data-testid="install-program">
              <b>{p.url ? <a href={p.url} target="_blank" rel="noreferrer noopener" className="text-link">{p.name}</a> : p.name}</b>
              <span>{p.what}</span>
              <span className={styles.installMeta}>{size(p.mb)} · from {p.from} · {p.licence}</span>
            </li>
          ))}
        </ul>
      </details>
      <div className={styles.askRow}>
        <button className="btn" onClick={() => onAnswer(true, false)} data-testid="allow">Allow once</button>
        <button className="btn btn-quiet" onClick={() => onAnswer(true, true)} data-testid="always">Always allow</button>
        <button className="btn btn-quiet" onClick={() => onAnswer(false, false)} data-testid="deny">Deny</button>
      </div>
    </>
  );
}

function Question({ a, ai, onReply }: { a: Approval; ai: string; onReply: (a: Approval, words: string) => void }) {
  const [own, setOwn] = useState("");
  return (
    <div className={`${styles.card} ${styles.ask}`} data-approval={a.id} data-kind="question">
      <div className={styles.cardTitle}>Your {ai} asks</div>
      <div className={styles.askQuestion}>{a.summary}</div>
      <div className={styles.askChoices}>
        {(Array.isArray(a.options) ? a.options : []).map((o, i) => (
          <button key={i} className={`btn btn-quiet ${styles.askChoice}`} onClick={() => onReply(a, o.label)} data-testid="choice">
            <b>{o.label}</b>{o.about && <span>{o.about}</span>}
          </button>
        ))}
      </div>
      <form className={styles.askRow} onSubmit={(e) => { e.preventDefault(); if (own.trim()) onReply(a, own.trim()); }}>
        <input className="field" value={own} onChange={(e) => setOwn(e.target.value)} placeholder="Or say it in your own words" maxLength={2000} aria-label="Your own answer" data-testid="answer-own" />
        <button className="btn" disabled={!own.trim()}>Send</button>
      </form>
    </div>
  );
}
