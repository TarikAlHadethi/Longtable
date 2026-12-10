"use client";

// A file sent in a chat stays usable by the AIs however old it is. The address an AI fetches it from is signed for a
// day; when someone opens or writes in a chat, their page asks which of its addresses run out soon, signs them afresh
// with its own sign-in (the team may read the table's files) and stores them, so whatever the AIs are asked next
// finds every file of the chat still reachable.

import { useCallback, useEffect, useRef } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";

export function useFreshLinks(supabase: SupabaseClient, chatId: string | undefined) {
  // One at a time: a send while one is under way waits for that one rather than asking again.
  const going = useRef<Promise<void> | null>(null);
  const renewNow = useCallback(async () => {
    if (!chatId) return;
    const { data, error } = await supabase.rpc("stale_attachment_links", { c: chatId });
    if (error) return console.warn("[files] could not ask which links run out:", error.code);
    const rows = (data || []) as { id: string; path: string }[];
    if (!rows.length) return;
    const { data: signed, error: signError } = await supabase.storage.from("attachments").createSignedUrls(rows.map((r) => r.path), 60 * 60 * 24);
    if (signError || !signed) return console.warn("[files] could not sign the chat's files afresh:", signError?.message);
    const links = rows.map((r, i) => ({ id: r.id, url: signed[i]?.signedUrl })).filter((l) => l.url);
    if (!links.length) return;
    const { error: keepError } = await supabase.rpc("renew_attachment_links", { links });
    if (keepError) console.warn("[files] could not keep the fresh links:", keepError.code);
  }, [supabase, chatId]);
  const renew = useCallback(() => {
    if (!going.current) going.current = renewNow().catch((e) => console.warn("[files] could not renew the chat's links:", e)).finally(() => { going.current = null; });
    return going.current;
  }, [renewNow]);
  useEffect(() => { renew(); }, [renew]);
  return renew;
}
