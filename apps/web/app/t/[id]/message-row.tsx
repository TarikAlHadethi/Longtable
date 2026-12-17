"use client";

import { memo, useState } from "react";
import { CopyButton } from "@/components/copy-button";
import { Pencil, Rewind, Trash } from "@/components/icons";
import { Face } from "@/components/face";
import { Time } from "@/components/time";
import { Said, type OpenFile } from "@/lib/inline";
import { firstName } from "@/lib/names";
import type { browserClient } from "@/lib/supabase/browser";
import { Answer } from "./answer";
import { Files, onlyFileNames } from "./attach";
import type { Member, Message, Page, Task } from "./types";
import styles from "./room.module.css";

// One message in the chat. Kept apart and memoised so typing in the box, which redraws the room, does not redraw
// every message: in a long chat that cost tens of milliseconds a key.
export const NONE: never[] = [];
// The first names a message can ping with @: the team's people, never a client.
const pingNames = (members: Map<string, Member>) => [...[...members.values()].filter((p) => p.role !== "client" && !p.test).map((p) => firstName(p.display_name)), "Claude", "ChatGPT"];

export const MessageRow = memo(function MessageRow({ m, who, mine, follows, held, supabase, members, views, pages, onOpenPage, repo, again, onRun, onOpenFile, fresh = false, task, onKeep, onApprove, changeable = false, onEdit, onTakeBack, onRewind, undoable = false }: {
  m: Message; who: Member | undefined; mine: boolean; follows: boolean; held: boolean; supabase: ReturnType<typeof browserClient>;
  members: Map<string, Member>; views: Message[]; pages: Page[]; onOpenPage: (id: string) => void; repo: string | null; again: boolean; onRun?: (line: string) => void; onOpenFile?: OpenFile;
  // Arrived while the chat is open (only these move in; what was there when it opened is simply there).
  fresh?: boolean;
  task?: Task; onKeep?: (taskId: string) => void; onApprove?: (id: string) => void;
  // One's own message that no AI has started on yet can have its words changed, or be taken back.
  changeable?: boolean; onEdit?: (m: Message, words: string) => Promise<boolean>; onTakeBack?: (m: Message) => void;
  onRewind?: (m: Message, undo?: boolean) => void; undoable?: boolean;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [rewinding, setRewinding] = useState(false);
  const arrive = fresh ? styles.fresh : "";
  const name = who?.display_name ?? "Someone";
  if (m.kind === "github") {
    return (
      <div className={styles.githubLine} data-mid={m.id} data-github="true">
        <span className={styles.githubTag}>GitHub</span>
        <span className={styles.githubText}>{m.body}</span>
        <span className={styles.githubWhen}><Time iso={m.created_at} /></span>
      </div>
    );
  }
  if (m.kind === "client") {
    return (
      <div className={`${styles.clientSay} ${follows ? styles.follow : ""} ${held ? styles.held : ""} ${arrive}`} data-mid={m.id} data-request={m.meta?.request ?? ""} data-follows={follows || undefined}>
        {!follows && <div className={styles.sayName} style={{ color: who?.name_color || undefined }}>{name} <span className={styles.clientTag}>client</span> <span className={styles.metaWhen}><Time iso={m.created_at} /></span></div>}
        {m.meta?.answers && m.meta.question && <div className={styles.questionQuote}>Answering: {m.meta.question}</div>}
        <div className={styles.clientRow}>
          <div className={`${styles.messageAvatar} ${follows ? styles.unseen : ""}`} style={{ background: who?.color ?? "var(--faint)" }} aria-hidden={follows || undefined}><Face who={who} name={name} /></div>
          {!onlyFileNames(m.body, m.meta?.files) && <div className={styles.bubble} data-bubble="stone">{m.body}</div>}
        </div>
        {m.meta?.files?.length ? <div className={styles.clientFiles}><Files supabase={supabase} files={m.meta.files} /></div> : null}
        <span className={styles.sayWhen}><Time iso={m.created_at} /></span>
      </div>
    );
  }
  if (m.by_ai) {
    return <Answer m={m} members={members} views={views} follows={follows} pages={pages} onOpenPage={onOpenPage}
      files={m.meta?.files?.length ? <div className={styles.sayFiles}><Files supabase={supabase} files={m.meta.files} /></div> : null}
      repo={repo} again={again} onRun={onRun} onOpenFile={onOpenFile} fresh={fresh} task={task} onKeep={onKeep} onApprove={onApprove} supabase={supabase} />;
  }
  return (
    <div className={`${styles.say} ${mine ? styles.sayMine : ""} ${m.state === "sending" ? styles.pending : ""} ${follows ? styles.follow : ""} ${held ? styles.held : ""} ${arrive}`} data-mid={m.id} data-follows={follows || undefined}>
      {!mine && (
        <div className={`${styles.messageAvatar} ${follows ? styles.unseen : ""}`} style={{ background: who?.color ?? "var(--faint)" }} aria-hidden={follows || undefined}><Face who={who} name={name} /></div>
      )}
      <div className={styles.sayCol}>
        {!mine && !follows && <div className={styles.sayName} style={{ color: who?.name_color || undefined }}>{name} <span className={styles.metaWhen}><Time iso={m.created_at} /></span></div>}
        {/* Only your own words wear your colour; everyone else's sit on the same quiet grey, their colour in their picture. */}
        {editing !== null ? (
          // Changing the words in place, as in Claude: Enter keeps them, Escape leaves them as they were.
          <form className={styles.editBox} data-testid="edit-box" onSubmit={async (e) => { e.preventDefault(); if (await onEdit?.(m, editing)) setEditing(null); }}>
            <textarea autoFocus value={editing} maxLength={8000} rows={Math.min(8, editing.split("\n").length + 1)} aria-label="Change your message"
              onChange={(e) => setEditing(e.target.value)} onFocus={(e) => e.currentTarget.setSelectionRange(e.currentTarget.value.length, e.currentTarget.value.length)}
              onKeyDown={(e) => {
                if (e.key === "Escape") { e.preventDefault(); setEditing(null); }
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); }
              }} />
            <div className={styles.editActions}>
              <button type="button" className="btn btn-quiet" onClick={() => setEditing(null)}>Cancel</button>
              <button className="btn" disabled={!editing.trim()}>Save</button>
            </div>
          </form>
        ) : !onlyFileNames(m.body, m.meta?.files) && <div className={styles.bubble} data-bubble={mine ? who?.bubble ?? "mint" : "stone"}><Said text={m.body} pings={pingNames(members)} /></div>}
        {m.meta?.files?.length ? <div className={styles.sayFiles}><Files supabase={supabase} files={m.meta.files} /></div> : null}
        {editing === null && <div className={`${styles.sayWhen} ${mine && !m.state ? styles.sayTools : ""}`}>
          {m.state === "failed" ? <span className={styles.failed}>Not sent</span> : <>
            {mine && !m.state && <CopyButton text={m.body} size={14} />}
            {changeable && onEdit && !m.meta?.files?.length && <button type="button" className="icon-tool" onClick={() => setEditing(m.body)} aria-label="Edit" title="Edit" data-testid="edit"><Pencil size={14} /></button>}
            {onRewind && !changeable && (rewinding
              ? <span className={styles.rewindAsk} data-testid="rewind-ask">Remove this and everything after it?
                  <button type="button" className="btn btn-quiet" onClick={() => setRewinding(false)}>Cancel</button>
                  {/* Like Claude Code's rewind: the conversation, or the conversation and what the AI changed in your folder. */}
                  {undoable && <button type="button" className="btn btn-quiet" data-testid="rewind-chat-only" onClick={() => { setRewinding(false); onRewind(m, false); }}>Chat only</button>}
                  <button type="button" className="btn" data-testid="rewind-yes" onClick={() => { setRewinding(false); onRewind(m, undoable); }}>{undoable ? "Chat and its changes" : "Rewind"}</button></span>
              : <button type="button" className="icon-tool" onClick={() => setRewinding(true)} aria-label="Rewind to here" title="Rewind the chat to before this message" data-testid="rewind"><Rewind size={14} /></button>)}
            {changeable && onTakeBack && <button type="button" className="icon-tool" onClick={() => onTakeBack(m)} aria-label="Take back" title="Take back" data-testid="take-back"><Trash size={14} /></button>}
            {m.meta?.edited && <span className={styles.edited}>edited</span>}
            <Time iso={m.created_at} />
          </>}
        </div>}
      </div>
    </div>
  );
});

// A message of one's own often arrives live before its send has finished: it takes the place of the stand-in shown while
// sending, never sits beside it, so nothing is ever shown twice.
export function arrived(prev: Message[], fresh: Message[]): Message[] {
  let out = prev;
  for (const m of fresh) {
    const stand = out.findIndex((x) => x.state === "sending" && x.chat_id === m.chat_id && x.member_id === m.member_id && x.body === m.body);
    out = stand >= 0 ? [...out.slice(0, stand), { ...m, local_key: out[stand].local_key ?? out[stand].id }, ...out.slice(stand + 1)] : [...out, m];
  }
  return out;
}
