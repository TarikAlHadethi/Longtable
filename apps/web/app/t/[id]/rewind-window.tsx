"use client";

import { useClosing, useEscape } from "@/components/use-escape";
import type { Message } from "./types";
import styles from "./room.module.css";

// Rewinding asks first, in a window of its own: what goes, and, when the AI changed files in your folder after it,
// whether to put those back too (as Claude Code's rewind asks about the conversation and the code).
export function RewindWindow({ m, chat, undoable, onRewind, onClose }: {
  m: Message; chat: string; undoable: boolean; onRewind: (m: Message, undo: boolean) => void; onClose: () => void;
}) {
  const [shut, close] = useClosing(onClose);
  useEscape(close);
  const go = (undo: boolean) => { close(); onRewind(m, undo); };
  return (
    <div className={`${styles.modalBack} ${shut ? styles.closing : ""}`} onClick={close}>
      <div className={styles.modal} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Rewind the chat" data-testid="rewind-ask">
        <div className={styles.modalTitle}>Rewind to before this message?</div>
        <div className={styles.rewindQuote} data-bubble="stone">{m.body}</div>
        <p className="note" style={{ margin: 0 }}>
          This message and everything after it in #{chat} are removed for everyone, and its words come back to your box.
          {undoable && " Your AI changed files in your folder after it: you can put those back too. A file you changed since stays as it is."}
        </p>
        <div className={styles.modalActions}>
          <button type="button" className="btn btn-quiet" onClick={close}>Cancel</button>
          {undoable && <button type="button" className="btn btn-quiet" data-testid="rewind-chat-only" onClick={() => go(false)}>Chat only</button>}
          <button type="button" className="btn" data-testid="rewind-yes" onClick={() => go(undoable)} autoFocus>{undoable ? "Chat and its changes" : "Rewind"}</button>
        </div>
      </div>
    </div>
  );
}
