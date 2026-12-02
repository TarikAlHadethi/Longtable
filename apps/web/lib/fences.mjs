// Fenced blocks in chat text, found the same way for an AI's answer and a person's bubble. A block opens with three or
// more backticks on a line of their own, with what it is after them ("```powershell", "```message to Elena"), and ends
// with at least as many and nothing after them; one left open at the end is still a block.

// { text } for words, { code, info } for a block, in order.
export function splitFences(text) {
  const out = [];
  let words = [];
  let open = null;
  const endWords = () => { if (words.join("").trim()) out.push({ text: words.join("\n") }); words = []; };
  for (const line of String(text ?? "").replace(/\r/g, "").split("\n")) {
    const mark = line.match(/^(\s*)(`{3,})\s*([^`]*)$/);
    if (open) {
      if (mark && mark[2].length >= open.ticks && !mark[3].trim()) { out.push({ code: open.lines.join("\n"), info: open.info }); open = null; }
      // A block inside a list item is indented as a whole: that much comes off every line.
      else open.lines.push(line.startsWith(open.indent) ? line.slice(open.indent.length) : line.trimStart());
    } else if (mark) {
      endWords();
      open = { indent: mark[1], ticks: mark[2].length, info: mark[3].trim(), lines: [] };
    } else words.push(line);
  }
  if (open) out.push({ code: open.lines.join("\n"), info: open.info });
  endWords();
  return out;
}

const SHELLS = new Set(["powershell", "pwsh", "ps1", "bash", "sh", "shell", "zsh", "cmd", "console", "terminal"]);

// The one line a Run button may hand to the person's terminal: a block marked as a shell's, a single line, and nothing in
// it that does not show on screen (a control or direction character can make a line read as something it is not).
export function runnable(code, info) {
  const lang = String(info ?? "").split(/\s+/)[0].toLowerCase();
  const line = String(code ?? "").trim();
  return SHELLS.has(lang) && line && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(line) ? line : "";
}

// Words written for someone to send: "message" or "message to Elena" after the backticks. Its heading, or "" for code.
export function messageTitle(info) {
  const m = String(info ?? "").match(/^message\b\s*(.*)$/i);
  if (!m) return "";
  const to = m[1].trim().slice(0, 60);
  return to ? `Message ${to}` : "Message";
}
