"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { browserClient } from "@/lib/supabase/browser";
import type { Message } from "./types";

// How many messages wait in each chat for this person: read from the table when the room opens and on every catch-up,
// then counted here from the messages the room already hears live, so a number goes up the moment someone (or an AI)
// writes. The chat open on a visible screen counts as read, and the table keeps where they read to (every device).
const COUNTED = new Set(["chat", "answer", "client", "github"]);

export function useUnread({ supabase, tableId, meId, openChat }: {
  supabase: ReturnType<typeof browserClient>;
  tableId: string;
  meId: string;
  // The chat on screen, or null when the room shows something else.
  openChat: string | null;
}) {
  const [unread, setUnread] = useState<Record<string, number>>({});
  const openRef = useRef(openChat);
  openRef.current = openChat;
  const seen = useRef(new Set<string>());
  const showing = () => typeof document !== "undefined" && document.visibilityState === "visible";

  const markRead = useCallback((chat: string, upto?: string) => {
    setUnread((prev) => (prev[chat] ? { ...prev, [chat]: 0 } : prev));
    supabase.rpc("chat_read", { c: chat, upto: upto ?? new Date().toISOString() })
      .then(({ error }: { error: { code?: string } | null }) => { if (error) console.warn("[unread] could not be marked read:", error.code); });
  }, [supabase]);

  const read = useCallback(async () => {
    const { data, error } = await supabase.rpc("chats_unread", { t: tableId });
    if (error) return console.warn("[unread] could not be read:", error.code);
    const next = Object.fromEntries(((data as { chat: string; n: number }[] | null) ?? []).map((r) => [r.chat, r.n]));
    // The chat being read right now is read, whatever the table counted a moment before.
    if (openRef.current && showing()) next[openRef.current] = 0;
    setUnread(next);
  }, [supabase, tableId]);
  useEffect(() => { read(); }, [read]);

  // A message heard live: counted for its chat unless it is this person's own or they are reading that chat now.
  const heard = useCallback((m: Message) => {
    if (seen.current.has(m.id)) return;
    seen.current.add(m.id);
    if (!COUNTED.has(m.kind ?? "chat") || (m.member_id === meId && !m.by_ai) || m.meta?.hidden) return;
    if (m.chat_id === openRef.current && showing()) return markRead(m.chat_id, m.created_at);
    setUnread((prev) => ({ ...prev, [m.chat_id]: Math.min(100, (prev[m.chat_id] ?? 0) + 1) }));
  }, [meId, markRead]);

  // Opening a chat, or coming back to the tab with one open, reads it.
  useEffect(() => {
    if (!openChat) return;
    if (showing()) markRead(openChat);
    const onShow = () => { if (showing() && openRef.current) markRead(openRef.current); };
    document.addEventListener("visibilitychange", onShow);
    return () => document.removeEventListener("visibilitychange", onShow);
  }, [openChat, markRead]);

  return { unread, heard, readUnread: read };
}
