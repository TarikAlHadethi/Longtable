"use client";

import { CopyButton } from "@/components/copy-button";
import { Chevron } from "@/components/icons";
import { Mark } from "@/components/mark";
import { Inline, Prose } from "@/lib/inline";
import { Time } from "@/components/time";
import { AI_NAME, AiLogo } from "@/components/ai-logo";
import { kindOfModel } from "./table-view";
import type { Member, Message, Page } from "./types";
import { PageCard } from "./page-window";
import { fileLink } from "@/lib/file-links.mjs";
import styles from "./room.module.css";

// An answer from the table: one AI's, or one combined from several. Every answer speaks as the table; whose AI wrote
// it, what it read and the back-room views are behind the one line over it.
export function Answer({ m, members, views, again, follows = false, pages = [], onOpenPage, files = null, repo = null, onRun }: { m: Message; members: Map<string, Member>; views: Message[]; again?: boolean; follows?: boolean; pages?: Page[]; onOpenPage?: (id: string) => void; files?: React.ReactNode; repo?: string | null; onRun?: (line: string) => void }) {
  const who = members.get(m.member_id);
  const name = who?.display_name ?? "Someone";
  const parts = m.meta?.parts ?? [];
  // An answer whose round heard nobody else (every view timed out) is still one AI's own.
  const combined = !!m.meta?.round && (parts.length > 0 || views.length > 0);
  // The table speaking for itself: its quick word, with no code read and nobody's own AI behind it.
  const quick = m.meta?.part === "reply" || m.meta?.part === "status";
  const sources = m.meta?.sources ?? [];
  // Whose AI it is: Claude or ChatGPT, read from the model that wrote it.
  const ai = AI_NAME[kindOfModel(m.meta?.model)];
  const allSame = views.every((v) => kindOfModel(v.meta?.model) === kindOfModel(m.meta?.model));
  const many = allSame ? `${ai}s` : "AIs";

  // An AI arriving is one quiet line between two rules. What it learned of the project is kept for the AIs, not shown.
  if (m.kind === "intro") {
    // It arrived once. Connecting again later is not said again.
    if (again) return null;
    return (
      <div className={styles.joined} data-mid={m.id} data-ai="intro">
        <AiLogo kind={kindOfModel(m.meta?.model)} size={15} />
        <span>{name}&apos;s {ai} joined the table</span>
      </div>
    );
  }
  const read = m.meta?.read ?? "";
  const changed = read.startsWith("changed ");

  const author = `${name}'s ${ai}`;
  const heard = combined && parts.length > 0;
  // What was done, in one line over the answer, as Claude shows its own steps; pressing it opens the rest.
  const did = [heard ? "talked it over" : "", changed ? read.match(/^changed \d+ files?/)?.[0] ?? "changed files" : sources.length || !heard && read ? "read the code" : ""].filter(Boolean).join(", ");
  const line = `${heard ? `${parts.length + 1} ${many}` : author} ${did || "answered"}`;
  const more = combined || sources.length > 0 || !!read;

  return (
    <div className={`${styles.message} ${styles.aiMessage} ${follows ? styles.follow : ""}`} data-mid={m.id} data-ai="true" data-follows={follows || undefined}>
      <div className={`${styles.aiAvatar} ${follows ? styles.unseen : ""}`} aria-hidden={follows || undefined}>
        <Mark size={22} />
      </div>
      <div className={styles.messageBody}>
        {!follows && (
          <div className={styles.messageMeta}>
            <span className={styles.messageName}>The table</span>
          </div>
        )}
        {!quick && !more && <div className={styles.steps}>{line}</div>}
        {!quick && more && (
          <details className={styles.steps}>
            <summary data-testid="how-line">{line}<Chevron size={13} /></summary>
            <div className={styles.howBody} data-testid="how">
              {combined && <div className={styles.howFact}>one answer from {parts.length + 1} {many}, written by {author}</div>}
              {m.meta?.how && <p className={styles.howText}><Inline text={m.meta.how} /></p>}
              {views.map((v) => {
                const vw = members.get(v.member_id);
                return (
                  <div key={v.id} className={styles.view}>
                    <div className={styles.viewHead}>
                      <span className={styles.viewDot} style={{ background: vw?.color ?? "var(--faint)" }} />
                      {vw?.display_name ?? "Someone"}&apos;s {AI_NAME[kindOfModel(v.meta?.model)]}
                      {v.meta?.part === "work" ? <span className={styles.viewConfidence}>{v.meta.changed ? "did the work" : "worked on it"}</span>
                        : v.meta?.part === "review" ? <span className={styles.viewConfidence}>{v.meta.ok === false ? "found a problem" : "looked it over"}</span>
                        : v.meta?.confidence && <span className={styles.viewConfidence}>{v.meta.confidence} confidence</span>}
                    </div>
                    <div className={styles.viewText}><Inline text={v.body} /></div>
                    {(v.meta?.sources ?? []).length > 0 && (
                      <div className={styles.sources}>{(v.meta?.sources ?? []).map((s) => <span key={s} className={styles.source}>{s}</span>)}</div>
                    )}
                  </div>
                );
              })}
              {combined && views.length === 0 && <div className="note">No views came in, so {author} answered alone.</div>}
              {read && <div className={styles.howFact}>{read.replace(/^changed \d+ files? ?/, "") || read}</div>}
              {sources.length > 0 && (
                <div className={styles.sources} data-testid="sources">{sources.map((src) => <span key={src} className={styles.source}>{src}</span>)}</div>
              )}
            </div>
          </details>
        )}
        {/* A file it names links to that file in the team's repository, at what it read. */}
        <div className={`${styles.messageText} ${styles.aiText}`}><Prose text={m.body} link={repo ? fileLink(repo, m.meta?.read, m.meta?.sources) : undefined} onRun={onRun} /></div>
        {/* Files and pictures its AI put on the answer, shown like anything attached in the chat. */}
        {files}
        {pages.map((p) => <PageCard key={p.id} page={p} onOpen={() => onOpenPage?.(p.id)} />)}
        {/* Copy and the time, there when you point at the answer. They sit in the gap under it and keep no room of their own. */}
        <div className={styles.aiFoot}><CopyButton text={m.body} /><span><Time iso={m.created_at} /></span></div>
      </div>
    </div>
  );
}
