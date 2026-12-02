"use client";

import { messageTitle, runnable } from "@/lib/fences.mjs";
import { CopyButton } from "./copy-button";
import { Play } from "./icons";

// A fenced block in a message: code with Copy (and Run, for one shell command from the reader's own AI, in their own
// terminal), or words written for someone to send, as a message of their own with Copy. A command that can be run wraps
// instead of scrolling, so nothing of it is out of sight when Run is pressed.
export function CodeBox({ code, info, onRun }: { code: string; info: string; onRun?: (line: string) => void }) {
  const title = messageTitle(info);
  if (title) {
    return (
      <div className="message-box" data-testid="message-box">
        <div className="message-box-head"><span>{title}</span><CopyButton text={code} /></div>
        <div className="message-box-text">{code}</div>
      </div>
    );
  }
  const line = onRun ? runnable(code, info) : "";
  return (
    <div className="code-box" data-testid="code-box" data-run={line ? "" : undefined}>
      <pre className="code-block"><code>{code}</code></pre>
      <div className="code-tools">
        {line && (
          <button type="button" className="icon-tool" onClick={() => onRun?.(line)} aria-label="Run in your terminal" title="Run in your terminal" data-testid="run"><Play size={15} /></button>
        )}
        <CopyButton text={code} />
      </div>
    </div>
  );
}
