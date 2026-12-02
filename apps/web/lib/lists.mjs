// What Shift+Enter does on a line of a numbered or bulleted list in the message box, as in Claude: a new line with the
// next number (or the same bullet) at the same indent; on an item with nothing written in it, the list ends there and
// its marker goes. Null on any other line, where Shift+Enter is a plain new line.
export function continueList(text, start, end) {
  if (start !== end) return null;
  const lineStart = text.lastIndexOf("\n", start - 1) + 1;
  const line = text.slice(lineStart, start);
  const m = line.match(/^([ \t]*)(?:(\d{1,3})([.)])|([-*•]))[ \t]+(.*)$/);
  if (!m) return null;
  const [, indent, num, dot, bullet, rest] = m;
  if (!rest.trim() && text.slice(start).split("\n")[0].trim() === "") {
    return { text: text.slice(0, lineStart) + indent + text.slice(start), caret: lineStart + indent.length };
  }
  const add = `\n${indent}${num ? `${Number(num) + 1}${dot}` : bullet} `;
  return { text: text.slice(0, start) + add + text.slice(end), caret: start + add.length };
}
