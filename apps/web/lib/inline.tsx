import { Fragment, type ReactNode } from "react";
import { CodeBox } from "@/components/code-box";
import { splitFences } from "./fences.mjs";
import { filePath } from "./file-links.mjs";

// Opens a file an answer names on the reader's own computer (their connection checks it is in their folder); `href` is
// where it is on GitHub when known, the way back when it is not on this computer.
export type OpenFile = (path: string, line: number | null, href: string | null) => void;

// A small, safe formatter for chat text: `code`, **bold**, *italic*, [links](https://...) and bare web addresses, nothing
// else. It builds React elements from plain
// text, so nothing in a message is ever treated as HTML.
// `link`, when given, turns a `code` piece into a link when it names something it can point at (a file in the team's
// repository); the address is built by the caller, never taken from the text.
// `pings`, when given, are first names whose @ is set apart, so a ping stands out in the message.
export function Inline({ text, link, pings, open }: { text: string; link?: (code: string) => string | null; pings?: string[]; open?: OpenFile }) {
  const out: ReactNode[] = [];
  const names = (pings ?? []).filter((n) => n.length > 1).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const at = names.length ? new RegExp(`(?<![\\p{L}\\p{N}])@(?:${names.join("|")})(?![\\p{L}\\p{N}])`, "giu") : null;
  const plain = (part: string) => {
    if (!at || !part.includes("@")) return out.push(<Fragment key={key++}>{part}</Fragment>);
    let from = 0;
    for (const p of part.matchAll(at)) {
      if (p.index! > from) out.push(<Fragment key={key++}>{part.slice(from, p.index)}</Fragment>);
      out.push(<span key={key++} className="ping">{p[0]}</span>);
      from = p.index! + p[0].length;
    }
    if (from < part.length) out.push(<Fragment key={key++}>{part.slice(from)}</Fragment>);
  };
  const pattern = /(`[^`\n]+`|\[[^\]\n]+\]\((?:https?:\/\/|mailto:)[^\s)]+\)|\*\*[^*\n]+\*\*|(?<![\p{L}\p{N}*])\*(?=\S)[^*\n]+?(?<=\S)\*(?![\p{L}\p{N}*])|(?<![\p{L}\p{N}_])_(?=\S)[^_\n]+?(?<=\S)_(?![\p{L}\p{N}_])|https?:\/\/[^\s<>]+)/gu;
  let last = 0;
  let key = 0;
  for (const m of text.matchAll(pattern)) {
    if (m.index! > last) plain(text.slice(last, m.index));
    const token = m[0];
    if (token.startsWith("`")) {
      const inner = token.slice(1, -1);
      const href = link?.(inner) ?? null;
      const file = open ? filePath(inner) : null;
      if (file) out.push(<a key={key++} href={href ?? "#"} className="code-link" data-testid="file-path" title="Open in your editor" onClick={(e) => { e.preventDefault(); open!(file.path, file.line, href); }}><code className="inline-code">{inner}</code></a>);
      else out.push(href ? <a key={key++} href={href} target="_blank" rel="noreferrer" className="code-link"><code className="inline-code">{inner}</code></a> : <code key={key++} className="inline-code">{inner}</code>);
    }
    else if (token.startsWith("**")) out.push(<strong key={key++}>{token.slice(2, -2)}</strong>);
    else if (token.startsWith("[")) {
      // Only web and mail addresses become links (the pattern allows nothing else), opened in a new tab.
      const [, words, href] = token.match(/^\[([^\]]+)\]\((.+)\)$/)!;
      out.push(<a key={key++} href={href} target="_blank" rel="noopener noreferrer" className="text-link">{words}</a>);
    } else if (token.startsWith("http")) {
      // A bare address: the full stop or bracket that ends a sentence is not part of it.
      const href = token.replace(/[.,;:!?'")\]]+$/, "");
      out.push(<a key={key++} href={href} target="_blank" rel="noopener noreferrer" className="text-link">{href}</a>);
      if (href.length < token.length) plain(token.slice(href.length));
    }
    else out.push(<em key={key++}>{token.slice(1, -1)}</em>);
    last = m.index! + token.length;
  }
  if (last < text.length) plain(text.slice(last));
  return <>{out}</>;
}

// A person's own message: as Inline, with a fenced block in it shown as a code box.
export function Said({ text, pings }: { text: string; pings?: string[] }) {
  if (!text.includes("```")) return <Inline text={text} pings={pings} />;
  return <>{splitFences(text).map((p, i) => p.code !== undefined ? <CodeBox key={i} code={p.code} info={p.info} /> : <Inline key={i} text={p.text} pings={pings} />)}</>;
}

// An AI's answer, set like a page: paragraphs with air between them, real bullets and numbers, small headings, code and
// messages to send in boxes of their own. The same safety as Inline: every piece is a React element built from plain
// text. `onRun`, when given, puts Run on a shell command.
export function Prose({ text, link, onRun, open }: { text: string; link?: (code: string) => string | null; onRun?: (line: string) => void; open?: OpenFile }) {
  return <>{splitFences(text).map((p, i) => p.code !== undefined ? <CodeBox key={i} code={p.code} info={p.info} onRun={onRun} /> : <Page key={i} text={p.text} link={link} open={open} />)}</>;
}

function Page({ text, link, open }: { text: string; link?: (code: string) => string | null; open?: OpenFile }) {
  const blocks: ReactNode[] = [];
  const lines = text.split("\n");
  let para: string[] = [];
  let list: { ordered: boolean; start: number; items: string[] } | null = null;
  let key = 0;
  const endPara = () => { if (para.length) blocks.push(<p key={key++}><Inline text={para.join("\n")} link={link} open={open} /></p>); para = []; };
  const endList = () => {
    if (!list) return;
    const items = list.items.map((it, i) => <li key={i}><Inline text={it} link={link} open={open} /></li>);
    blocks.push(list.ordered ? <ol key={key++} start={list.start}>{items}</ol> : <ul key={key++}>{items}</ul>);
    list = null;
  };
  // A table: a row of cells between bars, a line of dashes under the first, then the rows.
  let table: string[][] | null = null;
  const cells = (row: string) => row.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
  const endTable = () => {
    if (!table) return;
    const [head, ...rows] = table;
    blocks.push(<div key={key++} className="table-wrap"><table>
      <thead><tr>{head.map((c, i) => <th key={i}><Inline text={c} link={link} open={open} /></th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i}>{head.map((_, j) => <td key={j}><Inline text={r[j] ?? ""} link={link} open={open} /></td>)}</tr>)}</tbody>
    </table></div>);
    table = null;
  };
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n];
    if (table) {
      if (/^\s*\|.*\|\s*$/.test(line)) { table.push(cells(line)); continue; }
      endTable();
    }
    if (/^\s*\|.*\|\s*$/.test(line) && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[n + 1] ?? "")) {
      endPara(); endList();
      table = [cells(line)];
      n++;
      continue;
    }
    const bullet = line.match(/^\s*[-*•]\s+(.*)$/);
    const number = line.match(/^\s*(\d{1,3})[.)]\s+(.*)$/);
    const head = line.match(/^#{1,4}\s+(.*)$/);
    if (bullet || number) {
      endPara();
      const ordered = !bullet;
      if (list && list.ordered !== ordered) endList();
      // A numbered list starts at the number it was written with: a blank line or a bullet under an item ends one
      // list and begins the next, and the next must carry on counting, not start again at 1.
      list ??= { ordered, start: number ? Number(number[1]) : 1, items: [] };
      list.items.push(bullet ? bullet[1] : number![2]);
    } else if (head) {
      endPara(); endList();
      blocks.push(<p key={key++}><strong>{head[1].replace(/\*\*/g, "")}</strong></p>);
    } else if (!line.trim()) {
      endPara(); endList();
    } else if (list && /^\s{2,}\S/.test(line)) {
      list.items[list.items.length - 1] += "\n" + line.trim();
    } else {
      endList();
      para.push(line);
    }
  }
  endPara(); endList(); endTable();
  return <>{blocks}</>;
}
