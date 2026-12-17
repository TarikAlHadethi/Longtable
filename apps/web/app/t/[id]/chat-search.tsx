"use client";

import { useEffect, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { MESSAGE_COLUMNS, type Member, type Message } from "./types";
import { firstName } from "@/lib/names";
import styles from "./room.module.css";

// Searching the open chat, the whole of it (not only what is on screen): the matches newest first, each with who said
// it, when and the words around it; picking one brings it into view. The database's own rules decide what is read, so
// a chat someone cannot see is never searched.
export function ChatSearch({ supabase, tableId, chatId, chatName, chats, members, onPick, onClose }: {
  supabase: SupabaseClient; tableId: string; chatId: string; chatName: string; chats: { id: string; name: string }[]; members: Member[];
  onPick: (m: Message) => void; onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Message[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [at, setAt] = useState(0);
  // Every chat at the table that this person may see, or the open one only.
  const [everywhere, setEverywhere] = useState(false);
  const where = everywhere ? "all chats" : `#${chatName}`;
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => {
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) onClose(); };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [onClose]);

  useEffect(() => {
    const words = q.trim();
    if (words.length < 2) { setFound(null); return; }
    let gone = false;
    const t = setTimeout(async () => {
      const like = `%${words.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      const base = supabase.from("messages").select(MESSAGE_COLUMNS);
      const { data, error } = await (everywhere ? base.eq("table_id", tableId) : base.eq("chat_id", chatId)).neq("kind", "view")
        .ilike("body", like).order("created_at", { ascending: false }).limit(50);
      if (gone) return;
      if (error) { console.warn("[search] could not be read:", error.code); setFailed(true); return; }
      setFailed(false);
      setFound(data as Message[]);
      setAt(0);
    }, 220);
    return () => { gone = true; clearTimeout(t); };
  }, [q, supabase, chatId, tableId, everywhere]);

  const who = (m: Message) => {
    const p = members.find((x) => x.id === m.member_id);
    return m.by_ai ? (m.kind === "answer" ? "The table" : `${p ? firstName(p.display_name) : "Someone"}'s AI`) : p ? firstName(p.display_name) : "Someone";
  };
  // The words around the match, with the match set apart.
  const around = (body: string) => {
    const words = q.trim();
    const i = body.toLowerCase().indexOf(words.toLowerCase());
    if (i < 0) return <>{body.slice(0, 140)}</>;
    const from = Math.max(0, i - 50);
    return <>{from > 0 && "…"}{body.slice(from, i)}<mark>{body.slice(i, i + words.length)}</mark>{body.slice(i + words.length, i + words.length + 90)}</>;
  };
  const when = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" }) + ", "
    + new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

  return (
    <div ref={box} className={`${styles.meMenu} ${styles.searchCard}`} role="dialog" aria-label={`Search ${where}`} data-testid="chat-search">
      <div className={styles.searchWhere} role="tablist">
        {([false, true] as const).map((all) => (
          <button key={String(all)} type="button" role="tab" aria-selected={everywhere === all} className={everywhere === all ? styles.searchOn : ""}
            data-testid={all ? "search-all" : "search-this"} onClick={() => { setEverywhere(all); input.current?.focus(); }}>{all ? "All chats" : `#${chatName}`}</button>
        ))}
      </div>
      <input ref={input} className="field" value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${where}`} aria-label={`Search ${where}`}
        onKeyDown={(e) => {
          if (e.key === "Escape") { e.preventDefault(); onClose(); }
          if (!found?.length) return;
          if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setAt((n) => (n + (e.key === "ArrowDown" ? 1 : found.length - 1)) % found.length); }
          if (e.key === "Enter") { e.preventDefault(); onPick(found[at]); }
        }} />
      {failed && <div className={styles.searchNone} role="alert">Search could not be read. Try again.</div>}
      {found && !failed && (found.length === 0
        ? <div className={styles.searchNone}>Nothing in {where} says that.</div>
        : <div className={styles.searchList} role="listbox">
          {found.map((m, i) => (
            <button key={m.id} type="button" role="option" aria-selected={i === at} className={`${styles.searchHit} ${i === at ? styles.searchOn : ""}`}
              onMouseEnter={() => setAt(i)} onClick={() => onPick(m)} data-testid="search-hit">
              <span className={styles.searchWho}><b>{who(m)}</b>{everywhere && <> in #{chats.find((c) => c.id === m.chat_id)?.name ?? "a chat"}</>} {when(m.created_at)}</span>
              <span className={styles.searchWords}>{around(m.body)}</span>
            </button>
          ))}
        </div>)}
    </div>
  );
}
