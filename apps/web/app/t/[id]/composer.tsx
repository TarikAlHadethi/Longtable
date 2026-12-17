"use client";

import { Fragment, useMemo, useRef, useState, type Dispatch, type ReactNode, type RefObject, type SetStateAction } from "react";
import { firstName } from "@/lib/names";
import { CODEX_NAMES, SLASH, slashEntry } from "@/lib/slash.mjs";
import { continueList } from "@/lib/lists.mjs";
import { AttachButtons, type useAttach } from "./attach";
import type { Dictate } from "./dictate";
import type { Chat, Command, Connection, Member } from "./types";
import styles from "./room.module.css";

// The AIs a message can tag. A tagged message is always answered by an AI (the listener cannot leave it).
export const AI_TAGS = [
  { kind: "claude", name: "Claude", about: "An AI answers, every time" },
  { kind: "codex", name: "ChatGPT", about: "An AI answers, every time" },
];

// Names both Claude Code and Codex have: shown for a Claude too.
const CLAUDE_ALSO: Record<string, true> = { model: true, status: true, effort: true, usage: true, rename: true, color: true, compact: true, mcp: true };

// Whether a "/" name is one their own AI runs here: theirs, or one the table does in its own words.
export const runsHere = (myCommands: Command[], name: string) => myCommands.some((c) => c.name.toLowerCase() === name.toLowerCase() && (c.kind !== "builtin" || !!c.about));

// The box a person writes in, with their own "/" commands and the team's people to ping offered as they type.
export function Composer({ draft, setDraft, inputRef, grow, attach, myConnection, myCommands, members, me, chat, aiWord, send, askTable, doSlash, pastedRef, onType, ais = [], history = [], talk }: {
  draft: string; setDraft: Dispatch<SetStateAction<string>>; inputRef: RefObject<HTMLTextAreaElement | null>; grow: () => void;
  attach: ReturnType<typeof useAttach>; myConnection: Connection | undefined; myCommands: Command[]; members: Member[]; me: Pick<Member, "id">;
  chat: Chat | undefined; aiWord: (id: string) => string; send: () => void; askTable: () => void; doSlash: (body: string) => boolean; pastedRef: RefObject<string[]>;
  // Told of every key typed, so the others see this person typing.
  onType?: (text: string) => void;
  // The kinds of AI connected at the table (claude, codex): each can be tagged, and a tagged message is always answered.
  ais?: string[];
  // What this person sent in this chat, oldest first: the up arrow in an empty box brings them back, as in Claude Code.
  history?: string[];
  // Talking into the box, where this browser or their own computer can write it out.
  talk?: Dictate;
}) {
  // Which of their sent messages the box holds now, while it is unchanged (null: none).
  const [recall, setRecall] = useState<number | null>(null);
  // Where the caret is: "@" and "/" open their menus for the word just before it, wherever that is in the box.
  const [caret, setCaret] = useState<number | null>(null);
  const at = Math.min(caret ?? draft.length, draft.length);
  const before = draft.slice(0, at);
  const after = draft.slice(at);
  // A word that already carries on after the caret into a whole name is a finished tag, not one being typed.
  const carriesOn = after.match(/^[\p{L}\p{N}]*/u)![0];
  // Puts the chosen name in place of the word before the caret, keeping everything after it.
  function putWord(word: RegExp, put: string) {
    const head = before.replace(word, put);
    const text = head + (put.endsWith(" ") && after.startsWith(" ") ? after.slice(1) : after);
    setDraft(text);
    setCaret(head.length);
    requestAnimationFrame(() => { const box = inputRef.current; box?.focus(); box?.setSelectionRange(head.length, head.length); grow(); });
  }
  const putBack = (i: number | null) => {
    const box = inputRef.current;
    const text = i === null ? "" : history[i];
    setRecall(i); setDraft(text); setCaret(text.length);
    requestAnimationFrame(() => { box?.setSelectionRange(text.length, text.length); grow(); });
  };
  const [slashAt, setSlashAt] = useState(0);
  const mirrorRef = useRef<HTMLDivElement>(null);
  // The names a tag in the box is drawn for, as it will be in the chat: the AIs and the team's people.
  const tagWords = useMemo(() => [...AI_TAGS.filter((t) => ais.includes(t.kind)).map((t) => t.name),
    ...members.filter((p) => p.role !== "client" && !p.test && p.id !== me.id).map((p) => firstName(p.display_name))], [ais, members, me.id]);
  // Their own AI's commands and skills, offered while a "/" and the start of a name are being typed: at the start of
  // the box or as a word of its own anywhere in it, as Claude Code's own box does for skills.
  // A message brought back with the up arrow opens no list: the arrows keep going through what was sent.
  const browsing = recall !== null && draft === history[recall];
  const slashWord = browsing ? undefined : before.match(/(?:^|\s)\/([A-Za-z0-9:_-]*)$/)?.[1];
  const slashAlone = /^\/[A-Za-z0-9:_-]*$/.test(draft);
  const slashAll = useMemo(() => {
    if (!myConnection) return [] as Command[];
    const own = myCommands.filter((c) => c.kind !== "builtin" || c.about);
    const have = new Set(own.map((c) => c.name.toLowerCase()));
    const told = myCommands.filter((c) => c.kind === "builtin" && !c.about).map((c) => c.name);
    // Claude Code's own names, from this person's connection, and the ones the table knows even before it says.
    const rest = [...new Set([...(myConnection.kind === "claude" ? Object.keys(SLASH).filter((n) => !CODEX_NAMES.includes(n) || n in CLAUDE_ALSO) : CODEX_NAMES), ...told])].filter((n) => !have.has(n.toLowerCase()))
      .map((name) => ({ name, about: slashEntry(name, false).about, kind: "builtin" as const }));
    return [...own, ...rest];
  }, [myConnection, myCommands]);
  const runnable = (name: string) => runsHere(myCommands, name);
  const slash = slashWord === undefined ? [] : slashAll.filter((c) => c.name.toLowerCase().includes(slashWord.toLowerCase()))
    .sort((x, y) => slashRank(x) - slashRank(y)
      || Number(y.name.toLowerCase().startsWith(slashWord.toLowerCase())) - Number(x.name.toLowerCase().startsWith(slashWord.toLowerCase())) || x.name.localeCompare(y.name));
  // Their own first; then the ones their Claude runs here in the table's own words; then the rest of Claude Code's,
  // which Longtable's screens carry out or explain. Each group under a line saying so.
  function slashRank(c: Command) { return c.kind !== "builtin" ? 0 : c.about && runnable(c.name) ? 1 : 2; }
  const slashBuiltAt = slash.findIndex((c) => slashRank(c) === 1);
  const slashOwnAt = slash.findIndex((c) => slashRank(c) === 2);
  const slashIndex = Math.min(slashAt, Math.max(0, slash.length - 1));
  // "@" and the start of a name offers the team's people to ping; picking one sounds a chime for them when it is sent.
  const atTyped = slash.length || browsing ? undefined : before.match(/(?:^|\s)@([\p{L}\p{N}]*)$/u)?.[1];
  const pingable = members.filter((p) => p.role !== "client" && !p.test && p.id !== me.id);
  // The AIs come first: tagging one means an AI answers, every time.
  const aiTags = AI_TAGS.filter((t) => ais.includes(t.kind)).map((t) => ({ id: `ai:${t.kind}`, display_name: t.name, ai: true, about: t.about }));
  const atWord = atTyped !== undefined && carriesOn && tagWords.some((n) => n.toLowerCase() === (atTyped + carriesOn).toLowerCase()) ? undefined : atTyped;
  const atList = atWord === undefined ? [] : [
    ...aiTags.filter((t) => t.display_name.toLowerCase().startsWith(atWord.toLowerCase())),
    ...pingable.filter((p) => firstName(p.display_name).toLowerCase().startsWith(atWord.toLowerCase())
      || p.display_name.toLowerCase().includes(atWord.toLowerCase())).map((p) => ({ id: p.id, display_name: p.display_name, ai: false, about: `${p.display_name}${p.role === "owner" ? ", owner" : ""}` })),
  ].slice(0, 8);
  const atIndex = Math.min(slashAt, Math.max(0, atList.length - 1));
  function pickAt(p: { display_name: string; ai: boolean }) {
    setSlashAt(0);
    putWord(/@[\p{L}\p{N}]*$/u, `@${p.ai ? p.display_name : firstName(p.display_name)} `);
  }
  function pickSlash(name: string) {
    setSlashAt(0);
    const e = slashEntry(name, runnable(name));
    // Ones that need nothing more are done at once when they are the whole message; the rest wait for what comes after.
    if (slashAlone && (e.act === "say" || (e.act === "open" && ["ai", "usage", "profile", "schedule"].includes(e.where)))) { setDraft(""); doSlash(`/${name}`); return; }
    putWord(/\/[A-Za-z0-9:_-]*$/, `/${name} `);
  }

  return (
    <>
      {slash.length > 0 && (
        <div className={styles.slash} role="listbox" aria-label={`Your ${aiWord(me.id)}'s own commands`} data-testid="slash-menu">
          {slash.map((c, i) => (
            <Fragment key={c.name}>
              {i === slashBuiltAt && i > 0 && <div className={styles.slashHead} role="presentation">Built in</div>}
              {i === slashOwnAt && i > 0 && <div className={styles.slashHead} role="presentation">Claude Code&apos;s own</div>}
              <button type="button" role="option" aria-selected={i === slashIndex} className={`${styles.slashItem} ${i === slashIndex ? styles.slashOn : ""}`} style={{ "--i": i } as React.CSSProperties}
                ref={i === slashIndex ? (el) => { el?.scrollIntoView({ block: "nearest" }); } : undefined}
                onMouseMove={() => { if (i !== slashIndex) setSlashAt(i); }} onMouseDown={(e) => { e.preventDefault(); pickSlash(c.name); }}>
                <b>/{c.name}</b><span>{c.about || (c.kind === "builtin" ? "Built in" : c.kind === "skill" ? "A skill of yours" : "A command of yours")}</span>
              </button>
            </Fragment>
          ))}
        </div>
      )}
      {atList.length > 0 && (
        <div className={styles.slash} role="listbox" aria-label="Ping someone" data-testid="at-menu">
          {atList.map((p, i) => (
            <button key={p.id} type="button" role="option" aria-selected={i === atIndex} className={`${styles.slashItem} ${i === atIndex ? styles.slashOn : ""}`} style={{ "--i": i } as React.CSSProperties}
              onMouseMove={() => { if (i !== atIndex) setSlashAt(i); }} onMouseDown={(e) => { e.preventDefault(); pickAt(p); }}>
              <b>@{p.ai ? p.display_name : firstName(p.display_name)}</b><span>{p.about}</span>
            </button>
          ))}
        </div>
      )}
      <form className={styles.composer} data-composer onSubmit={(e) => { e.preventDefault(); send(); }}>
        <div className={`${styles.inputWrap} ${talk?.on || talk?.busy ? styles.hearing : ""}`}>
        {recall !== null && <span className={styles.historyAt} data-testid="history-at">History {recall + 1}/{history.length}</span>}
        <div ref={mirrorRef} className={styles.mirror} aria-hidden data-testid="mirror">{marked(draft, tagWords)}{"\n"}</div>
        <textarea
          ref={inputRef}
          className={styles.input}
          rows={1}
          maxLength={8000}
          value={draft}
          readOnly={talk?.on || talk?.busy}
          placeholder={`Message ${chat?.name ?? "the table"}`}
          aria-label="Message the table"
          onPaste={(e) => {
            const t = e.clipboardData.getData("text/plain");
            if (t && (t.length >= 150 || (t.match(/\n/g) || []).length >= 2)) pastedRef.current.push(t);
          }}
          onChange={(e) => { setDraft(e.target.value); setCaret(e.target.selectionStart); setSlashAt(0); setRecall(null); grow(); onType?.(e.target.value); }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onScroll={(e) => { if (mirrorRef.current) mirrorRef.current.scrollTop = e.currentTarget.scrollTop; }}
          onKeyDown={(e) => {
            // With the list of their own commands open, the arrows move through it and Enter or Tab takes one.
            if (slash.length > 0) {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); return setSlashAt((slashIndex + (e.key === "ArrowDown" ? 1 : slash.length - 1)) % slash.length); }
              if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") { e.preventDefault(); return pickSlash(slash[slashIndex].name); }
              if (e.key === "Escape") { e.preventDefault(); return putWord(/\/[A-Za-z0-9:_-]*$/, ""); }
            }
            if (atList.length > 0) {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); return setSlashAt((atIndex + (e.key === "ArrowDown" ? 1 : atList.length - 1)) % atList.length); }
              if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") { e.preventDefault(); return pickAt(atList[atIndex]); }
            }
            // Up in an empty box brings back what they last sent here, and again for the one before; Down goes forward again,
            // and past the newest empties the box. Only while the box holds nothing of theirs, so typing is never lost.
            const held = recall !== null && draft === history[recall];
            if (e.key === "ArrowUp" && !e.shiftKey && !e.altKey && (draft === "" || held) && history.length) {
              const at = held ? recall! - 1 : history.length - 1;
              if (at >= 0) { e.preventDefault(); putBack(at); }
              return;
            }
            if (e.key === "ArrowDown" && !e.shiftKey && !e.altKey && held) {
              e.preventDefault();
              putBack(recall! + 1 < history.length ? recall! + 1 : null);
              return;
            }
            // Shift+Enter on a line of a list carries the list on, as in Claude: the next number or bullet comes by itself,
            // and on an empty item the list ends.
            if (e.key === "Enter" && e.shiftKey && !e.nativeEvent.isComposing) {
              const box = e.currentTarget;
              const next = continueList(draft, box.selectionStart, box.selectionEnd);
              if (next) {
                e.preventDefault();
                setDraft(next.text);
                requestAnimationFrame(() => { box.setSelectionRange(next.caret, next.caret); grow(); });
                return;
              }
            }
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (e.ctrlKey || e.metaKey) askTable();
              else send();
            }
          }}
        />
        </div>
        <AttachButtons a={attach} talk={talk} />
        <button className="btn" disabled={(!draft.trim() && attach.pending.length === 0) || attach.busy || attach.recording}>Send</button>
      </form>
    </>
  );
}

// The box's words drawn again under the (see-through) box, with every finished tag set apart as it will be in the chat.
// Only colour changes: a bolder face would take more room and the caret would no longer sit on the words.
function marked(text: string, names: string[]) {
  const safe = names.filter((n) => n.length > 1).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!safe.length || !text.includes("@")) return text;
  const tag = new RegExp(`(?<![\\p{L}\\p{N}])@(?:${safe.join("|")})(?![\\p{L}\\p{N}])`, "giu");
  const out: ReactNode[] = [];
  let from = 0;
  for (const m of text.matchAll(tag)) {
    if (m.index! > from) out.push(text.slice(from, m.index));
    out.push(<mark key={m.index} className={styles.tagged}>{m[0]}</mark>);
    from = m.index! + m[0].length;
  }
  out.push(text.slice(from));
  return out;
}
