"use client";

import { useEffect, useRef, useState } from "react";
import { Dots, Gear, Lock, Pencil, Plus, Trash } from "@/components/icons";
import type { Chat } from "./types";
import styles from "./room.module.css";

// The chats in the sidebar. A chat opens with a click. Its name is changed by double-clicking it while it is open,
// or from the menu behind the dots that show when the pointer is over it; the same menu deletes it.
// The "+" opens the window that sets a new chat up (who is in it, notes, how the AIs answer); the same window changes
// a chat later, from its menu, for whoever made it or an owner. A private chat carries a lock.
export function ChatList({ chats, activeId, unread = {}, canDelete, canSetUp, onOpen, onNew, onSetUp, onRename, onDelete }: {
  chats: Chat[];
  activeId: string | null;
  // Messages waiting in each chat for this person, shown at the row's end.
  unread?: Record<string, number>;
  canDelete: (c: Chat) => boolean;
  canSetUp: (c: Chat) => boolean;
  onOpen: (id: string) => void;
  onNew: () => void;
  onSetUp: (c: Chat) => void;
  onRename: (id: string, name: string) => Promise<string | null>;
  onDelete: (id: string) => Promise<string | null>;
}) {
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [sure, setSure] = useState(false);
  const [leaving, setLeaving] = useState<string | null>(null);
  const [error, setError] = useState("");
  const list = useRef<HTMLDivElement>(null);
  // While a new chat is being made it is the one shown as open, so the highlight moves once, straight to it.
  const making = chats.some((c) => c.pending);

  useEffect(() => {
    if (!menu) return;
    const away = (e: MouseEvent) => { if (!(e.target as HTMLElement).closest("[data-chat-menu]")) setMenu(null); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setMenu(null); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [menu]);
  useEffect(() => { if (!menu) setSure(false); }, [menu]);

  const startRename = (c: Chat) => { setMenu(null); setError(""); setDraft(c.name); setEditing(c.id); };
  async function finishRename(c: Chat) {
    const name = draft.trim();
    setEditing(null);
    if (!name || name === c.name) return;
    const problem = await onRename(c.id, name);
    if (problem) setError(problem);
  }
  // The row folds away at once while the table deletes it; if that fails, it comes back with the reason.
  async function remove(c: Chat) {
    setMenu(null);
    setError("");
    setLeaving(c.id);
    const [problem] = await Promise.all([onDelete(c.id), new Promise((r) => setTimeout(r, 260))]);
    setLeaving(null);
    if (problem) setError(problem);
  }

  return (
    <div className={styles.section} ref={list}>
      <div className={styles.sectionHead}>
        <div className={styles.sectionTitle}>Chats</div>
        <button className={styles.plus} title="New chat" aria-label="New chat"
          onMouseDown={(e) => e.preventDefault()} onClick={() => { setError(""); setEditing(null); onNew(); }} data-testid="new-chat">
          <Plus size={14} />
        </button>
      </div>
      {[...chats].sort((a, b) => Number(b.is_general) - Number(a.is_general) || a.created_at.localeCompare(b.created_at)).map((c) => (
        <div key={c.local_key ?? c.id} className={`${styles.chatRow} ${c.id === activeId ? styles.chatRowOn : ""} ${menu === c.id ? styles.chatRowMenu : ""} ${leaving === c.id ? styles.chatRowOut : ""} ${c.local_key ? styles.chatRowMade : ""} ${c.pending ? styles.chatRowPending : ""}`} data-chat={c.name}>
          {editing === c.id ? (
            <input className={`field ${styles.chatEdit}`} autoFocus maxLength={60} value={draft} aria-label="The chat's name"
              onChange={(e) => setDraft(e.target.value)} onFocus={(e) => e.target.select()} onBlur={() => finishRename(c)}
              onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") setEditing(null); }} />
          ) : (
            <>
              <button className={`${styles.chat} ${(c.id === activeId && !making) || c.pending ? styles.chatActive : ""}`} onClick={() => { if (!c.pending) onOpen(c.id); }}
                onDoubleClick={() => { if (c.id === activeId) startRename(c); }} title={c.id === activeId ? "Double-click to rename" : undefined}>
                <span className={styles.chatName}><span className={styles.chatHash} aria-hidden="true">#</span>{c.name}</span>
                {c.private && <span className={styles.chatLock} title="Private: only its people see it" aria-label="Private"><Lock size={13} /></span>}
              </button>
              {/* Keyed on the number, so each new one pops in. */}
              {!!unread[c.id] && c.id !== activeId && <span key={unread[c.id]} className={styles.unread} data-testid="chat-unread" data-n={unread[c.id] > 99 ? "99+" : unread[c.id]}
                aria-label={`${unread[c.id]} new`}>{unread[c.id] > 99 ? "99+" : unread[c.id]}</span>}
              {!c.pending && <button className={styles.chatMore} aria-label={`More for ${c.name}`} aria-haspopup="menu" aria-expanded={menu === c.id} data-chat-menu
                onClick={() => setMenu(menu === c.id ? null : c.id)}>
                <Dots size={16} />
              </button>}
              {menu === c.id && (
                <div className={styles.chatMenu} role="menu" data-chat-menu>
                  {sure ? (
                    // One quiet question before anything goes: what will be deleted, and two plain choices.
                    <div className={styles.chatSure} data-testid="delete-chat-sure">
                      <div className={styles.chatSureText}>Delete <b># {c.name}</b>?</div>
                      <div className={styles.chatSureRow}>
                        <button className="btn btn-quiet" onClick={() => setSure(false)}>Cancel</button>
                        <button className={`btn ${styles.chatSureDelete}`} onClick={() => remove(c)}>Delete</button>
                      </div>
                    </div>
                  ) : (
                    <>
                      {canSetUp(c) && <button role="menuitem" className={styles.meItem} onClick={() => { setMenu(null); onSetUp(c); }}><Gear size={15} />Set up</button>}
                      <button role="menuitem" className={styles.meItem} onClick={() => startRename(c)}><Pencil size={15} />Rename</button>
                      {canDelete(c) && <button role="menuitem" className={`${styles.meItem} ${styles.danger}`} onClick={() => setSure(true)}><Trash size={15} />Delete</button>}
                    </>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      ))}
      {error && <div className="error" style={{ padding: "4px 8px", fontSize: 13 }}>{error}</div>}
    </div>
  );
}
