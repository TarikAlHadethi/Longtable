#!/usr/bin/env node
// The permission prompts of a person's full Claude Code at the table, brought to them in Longtable. Claude Code starts
// this as an MCP server and calls its one tool, "approve", whenever it wants to do something the person's own rules
// do not already allow (--permission-prompt-tool). The request goes to Longtable; the person allows or denies it on
// their own screen; the answer comes back here and decides. Nobody else at the table can answer. It waits for them as
// Claude Code at home does, for as long as the job runs; when the job ends (stopped, finished, its computer gone), the
// request ends with it.
//
// It is given, through its environment: Longtable's address and public key, a key for this one job (never the
// connection's device token: a key that can only ask about this job, and dies when it ends), and the file where this
// person's "always allow" answers are kept on this computer.

import { appendFileSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";
import { basename, delimiter, dirname, extname, join, resolve, sep } from "node:path";
import { refused } from "./pointed.mjs";
import { videoLinks, watchLink } from "./media.mjs";
import { watchedLine } from "./extras.mjs";
import { hideSecrets, home } from "./store.mjs";
import { printPage, printProblems, printScale } from "./print.mjs";
import { client } from "./api.mjs";
import { askFor, NeedsInstall, whyNot } from "./installs.mjs";

const NL = String.fromCharCode(10);
const rpc = client({ supabaseUrl: process.env.LT_SUPABASE_URL, publishableKey: process.env.LT_KEY });
const key = process.env.LT_JOB_KEY;
const alwaysFile = process.env.LT_ALWAYS;
// No limit unless a test sets one.
const WAIT_MS = Number(process.env.LT_WAIT_MS || 0);
const POLL_MS = Number(process.env.LT_POLL_MS || 1500);
// A run that is not its person's own (a teammate's request, locked): files and PDFs only, nobody to ask anything.
const LOCKED = process.env.LT_LOCKED === "1";

// What the person is asked: exactly what would be done. A command is shown whole; any other tool shows its whole
// input. Nothing is ever cut short: a request too long to show in full is refused instead (null).
export const SHOW_MAX = 2000;
// The tools that run a command: Bash, and on Windows Claude Code's PowerShell. Each is shown, explained and remembered alike.
export const SHELLS = ["Bash", "PowerShell"];
export function describe(tool, input) {
  const i = input && typeof input === "object" ? input : {};
  let text = "";
  if (SHELLS.includes(tool)) {
    // The command, and anything else it asks for that changes what it may do: never hidden behind the command.
    text = String(i.command || "");
    if (i.dangerouslyDisableSandbox) text += "\n(outside the sandbox)";
    if (i.run_in_background) text += "\n(keeps running in the background)";
  }
  else { try { text = JSON.stringify(i, null, 1); } catch { text = ""; } }
  return text.length > SHOW_MAX ? null : text;
}

// Why it is wanted, in one plain line, so a person who reads no commands can still answer: what Claude Code wrote for
// the command, or the file it would change.
export function whyOf(tool, input) {
  const i = input && typeof input === "object" ? input : {};
  // Only a command's own description: another tool's "description" field is what it would write, not why.
  const said = SHELLS.includes(tool) && typeof i.description === "string" ? i.description.replace(/\s+/g, " ").trim() : "";
  if (said) return said.slice(0, 1000);
  const file = String(i.file_path || i.notebook_path || "").split(/[\\/]/).pop();
  if (["Edit", "Write", "MultiEdit", "NotebookEdit"].includes(tool) && file) return `Change ${file}`;
  if (tool === "share_file" && i.file) return `Put ${String(i.file).split(/[\\/]/).pop()} on its answer for the team`;
  return null;
}

// The rule an "always allow" answer adds: one command, exactly as it was asked for, and nothing broader. Never a
// whole tool, and never a command Claude Code could read as a pattern or that chains other commands.
const PLAIN = /^[^*()\r\n;&|`$<>]{1,500}$/;
export function ruleFor(tool, input) {
  const command = String(input?.command || "").trim();
  // Not for a command that asks to leave the sandbox or keep running: those are asked about every time.
  if (input?.dangerouslyDisableSandbox || input?.run_in_background) return null;
  return SHELLS.includes(tool) && PLAIN.test(command) ? `${tool}(${command})` : null;
}

// The rules kept on this computer, checked every time they are read: anything that is not one plain command is
// dropped, so nothing written into the file by anyone else can widen what runs unasked.
export function alwaysRules(file) {
  try {
    const list = JSON.parse(readFileSync(file, "utf8"));
    return Array.isArray(list) ? list.filter((r) => typeof r === "string" && /^(Bash|PowerShell)\(.+\)$/.test(r) && PLAIN.test(r.slice(r.indexOf("(") + 1, -1))) : [];
  } catch { return []; }
}

function remember(rule) {
  if (!alwaysFile || !rule) return;
  const list = alwaysRules(alwaysFile);
  if (list.includes(rule)) return;
  mkdirSync(dirname(alwaysFile), { recursive: true });
  writeFileSync(alwaysFile, JSON.stringify([...list, rule].slice(-200), null, 2));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function decide(tool, input) {
  const summary = describe(tool, input);
  if (summary === null) return { behavior: "deny", message: "This was too long to show the person in full, so it was not asked and not done. Break it into smaller steps." };
  let id;
  try {
    id = await rpc("runner_ask_approval", { key, tool, summary, why: whyOf(tool, input) });
  } catch (e) {
    return { behavior: "deny", message: `Longtable could not ask the person (${e.message}), so this was not done.` };
  }
  for (const end = WAIT_MS ? Date.now() + WAIT_MS : Infinity; Date.now() < end;) {
    await sleep(POLL_MS);
    let r;
    try { r = await rpc("runner_approval", { key, a: id }); } catch (e) {
      // The job ended and its key with it: nobody will answer now.
      if (/not for a running job|no such request/i.test(e.message)) break;
      continue;
    }
    if (r?.status === "allowed") {
      if (r.always) remember(ruleFor(tool, input));
      return { behavior: "allow", updatedInput: input };
    }
    if (r?.status === "denied") return { behavior: "deny", message: "The person said no to this in Longtable. Do not try it another way; say what you would have done instead." };
    if (r?.status === "expired") break;
  }
  return { behavior: "deny", message: "This work ended before the person answered in Longtable, so it was not done. Say what you would have done, and the person can ask again." };
}

// A question with choices for the person, as Claude Code's own question tool asks at home: a card in Longtable with a
// button for each choice and room for their own words. It waits for them as long as the job runs.
const ASK_ABOUT = "Ask your person a question with choices, the way you would at home: they see it in Longtable as a card with a button for each choice, and can answer in their own words. It waits for their answer. Use it when you need their decision to go on.";
async function askPerson(question, options) {
  const opts = (Array.isArray(options) ? options : []).map((o) => ({ label: String(o?.label ?? "").slice(0, 400), about: String(o?.description ?? o?.about ?? "").slice(0, 1000) }));
  let id;
  try { id = await rpc("runner_ask_question", { key, question: String(question ?? "").slice(0, 4000), options: opts }); }
  catch (e) { return `Longtable could not ask the person (${e.message}). Carry on with the safest choice and say which you took.`; }
  for (const end = WAIT_MS ? Date.now() + WAIT_MS : Infinity; Date.now() < end;) {
    await sleep(POLL_MS);
    let r;
    try { r = await rpc("runner_approval", { key, a: id }); } catch (e) {
      if (/not for a running job|no such request/i.test(e.message)) break;
      continue;
    }
    if (r?.status === "allowed" && r.answer) return `They answered: ${r.answer}`;
    if (r?.status && r.status !== "waiting") break;
  }
  return "This work ended before the person answered. Say what you would have needed to know.";
}

// A file or picture for its answer, as Claude in the app can send one: uploaded into the table's attachments (only into
// this job's own place) and shown on the answer. Never a secret file Longtable would refuse to open, never a folder,
// never over 15 MB.
const SHARE_ABOUT = "Put a file or a picture into your answer, the way you would send one in the Claude app: a screenshot you took, a spreadsheet or report you made. Give its path; it shows on your answer in Longtable for the team. A file outside the folder you work in (one you made in a temporary folder, say) is shown to your person first and goes on only if they say yes. Never keys or secret files.";
const MIME = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml",
  ".pdf": "application/pdf", ".html": "text/html", ".htm": "text/html", ".csv": "text/csv", ".json": "application/json", ".md": "text/markdown",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation", ".xls": "application/vnd.ms-excel", ".doc": "application/msword",
  ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime", ".mp3": "audio/mpeg", ".wav": "audio/wav", ".m4a": "audio/mp4", ".ogg": "audio/ogg",
  ".zip": "application/zip", ".gz": "application/gzip", ".tar": "application/x-tar" };
// Code and plain-text files of every kind go up as text, so they open as text on the site (never as a video: Windows
// calls a .ts file one).
export const TEXT_NAME = /(\.(txt|text|log|md|markdown|rst|adoc|tex|bib|csv|tsv|json|jsonl|ndjson|geojson|ipynb|ya?ml|toml|ini|cfg|conf|env\.example|properties|xml|xsd|xsl|plist|sql|graphql|gql|prisma|proto|js|mjs|cjs|jsx|ts|mts|cts|tsx|vue|svelte|astro|py|pyi|rb|go|rs|java|kt|kts|scala|groovy|gradle|swift|m|mm|c|h|cc|cpp|cxx|hpp|hh|cs|fs|vb|php|pl|pm|r|jl|lua|dart|ex|exs|erl|hs|clj|elm|ml|nim|zig|sol|v|sv|vhd|asm|s|sh|bash|zsh|fish|ps1|psm1|bat|cmd|awk|sed|css|scss|sass|less|styl|lock|diff|patch|srt|vtt|ics|vcf)|(^|[\/])(dockerfile|makefile|procfile|gemfile|rakefile|vagrantfile|readme|license|changelog|\.gitignore|\.gitattributes|\.dockerignore|\.editorconfig|\.prettierrc|\.eslintrc|\.npmrc|\.nvmrc))$/i;
export function mimeOf(name) {
  const n = String(name || "").toLowerCase();
  return MIME[extname(n)] || (TEXT_NAME.test(n) ? "text/plain; charset=utf-8" : "application/octet-stream");
}
async function shareFile(path) {
  const where = resolve(String(path || ""));
  let st;
  try { st = statSync(where); } catch { return `There is no file at ${path}.`; }
  if (!st.isFile()) return "That is not a file: share one file at a time.";
  // Longtable's own folders (what it laid beside the job, its sign-ins) are never shared as they are; a picture made
  // there is shared by copying it into the folder it works in first.
  const fold0 = (p) => (process.platform === "win32" ? p.toLowerCase() : p);
  const own = realpathSync(home);
  if (fold0(realpathSync(where)).startsWith(fold0(own.endsWith(sep) ? own : own + sep))) return "Files in Longtable's own folder are never shared from there. If you made it (a screenshot, a report), copy it into the folder you work in and share the copy.";
  if (refused(where) || refused(realpathSync(where))) return "That file is one Longtable never shares (keys, passwords, sign-ins). Say so instead.";
  // From the folder it works in or a screenshot it took, as it is. Anything else on the computer (a PDF it rendered in a
  // temporary folder, a file elsewhere) goes in front of the team only once the person says yes to that file.
  const real = realpathSync(where);
  const fold = (p) => (process.platform === "win32" ? p.toLowerCase() : p);
  const roots = String(process.env.LT_SHARE_ROOTS || "").split(delimiter).filter(Boolean).map((r) => { try { return realpathSync(r); } catch { return resolve(r); } });
  if (/[\\/]\.longtable-yours([\\/]|$)/.test(real)) return "Those are your person's own notes laid beside the job: they are never shared.";
  if (!roots.some((r) => fold(real).startsWith(fold(r.endsWith(sep) ? r : r + sep)))) {
    if (LOCKED) return "Only a file from the folder you work in, or a PDF you made with make_pdf, can go on your answer here. Say where the file is instead.";
    const asked = await decide("share_file", { file: real });
    if (asked.behavior !== "allow") return asked.message;
  }
  if (st.size > 15 * 1024 * 1024) return "That file is over 15 MB, too big to put in the answer. Say where it is instead.";
  const name = basename(where).replace(/[^\w.\- ()]/g, "_").slice(0, 120) || "file";
  let prefix;
  try { prefix = await rpc("runner_upload_slot", { key }); } catch (e) { return `Longtable could not take the file (${e.message}). Say where it is instead.`; }
  const object = `${prefix}${randomUUID()}-${name}`;
  const res = await fetch(`${process.env.LT_SUPABASE_URL}/storage/v1/object/attachments/${object.split("/").map(encodeURIComponent).join("/")}`, {
    method: "POST", headers: { apikey: process.env.LT_KEY, "Content-Type": mimeOf(name), "x-upsert": "false" },
    body: readFileSync(where),
  }).catch((e) => ({ ok: false, status: e.message }));
  if (!res.ok) return `The file could not be uploaded (${res.status}). Say where it is instead.`;
  try { await rpc("runner_attach", { key, path: object, name }); } catch (e) { return `The file was not kept (${e.message}). Say where it is instead.`; }
  // Noted beside the job, so the connection knows the answer really carries a file when it says so.
  if (process.env.LT_OUT) { try { mkdirSync(process.env.LT_OUT, { recursive: true }); appendFileSync(join(process.env.LT_OUT, "shared.log"), `${name}\n`); } catch { /* only a note */ } }
  return `${name} is on your answer: the team sees it there.`;
}

// A file it writes, put on its answer in one go: the .py, the HTML, the CSV or the config someone asked for, as Claude
// in the app hands over a file. Written beside the job (never into a project), keys hidden as in anything posted, then
// shared like any other file. Text only: a spreadsheet or a Word file is made with its own tools and shared by path.
const ATTACH_ABOUT = "Attach a file you write to your answer, the way Claude in the app hands over a file: give its `name` (with its extension: report.md, convert.py, index.html, data.csv, config.yaml) and its whole `content`. It shows on your answer in Longtable, where the team opens or saves it. Use it whenever someone asks for a file, and whenever a file is what they will actually use (a script to run, a page, data to open); not for a short snippet that reads fine in the answer itself. For a file that already exists, use share_file with its path.";
export async function attachFile(name, content) {
  if (!process.env.LT_OUT) return "Files cannot be attached in this run. Put it in your answer instead.";
  if (typeof content !== "string") return "Give the file's whole content as text.";
  if (Buffer.byteLength(content) > 15 * 1024 * 1024) return "That file is over 15 MB, too big to put in the answer.";
  const clean = basename(String(name || "").replace(/\\/g, "/")).replace(/[^\w.\- ()]/g, "_").replace(/^\.+$/, "").trim().slice(0, 120);
  if (!clean) return "Give the file a name, with its extension.";
  const at = join(process.env.LT_OUT, "files", randomUUID().slice(0, 8), clean);
  if (refused(at)) return "That is a name Longtable never shares (keys, passwords, sign-ins). Name it something else, and never put keys in it.";
  mkdirSync(dirname(at), { recursive: true });
  writeFileSync(at, hideSecrets(content));
  return shareFile(at);
}

// Watching a video from its link, as the connection does for links typed in the chat: for one it finds anywhere else
// (an older message, or written in a picture). Fetched only from the known video sites, into a folder beside the job.
// A PDF of a page in the folder it works in, printed by the computer's own Chrome or Edge with no window and a
// profile of its own (never the person's): the one thing a run that cannot run commands needs to hand over a PDF.
const PDF_ABOUT = "Make a PDF, printed as a browser prints it (colours kept, no headers or footers): give `html`, a whole HTML page you write (a guide, a report, a handout's page), with `name` for the file, or `path`, an HTML or SVG file in the folder you work in. Returns the PDF's path; put it on your answer with share_file. It checks the page as it prints: when it says text is cut off or the page was shrunk to fit, fix the page and make the PDF again before sharing it.";
// Every Chrome-family browser on the computer, in order. One that is mid-update (Edge keeps its files in a version
// folder that is missing while it updates) starts and exits at once, so printing goes on to the next.
export function findBrowser(env = process.env, exists) { return findBrowsers(env, exists)[0] || null; }
export function findBrowsers(env = process.env, exists = (p) => { try { return statSync(p).isFile(); } catch { return false; } }) {
  const list = process.platform === "win32"
    ? [join(env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "Microsoft", "Edge", "Application", "msedge.exe"), join(env.ProgramFiles || "C:\\Program Files", "Microsoft", "Edge", "Application", "msedge.exe"),
      join(env.ProgramFiles || "C:\\Program Files", "Google", "Chrome", "Application", "chrome.exe"), join(env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "Google", "Chrome", "Application", "chrome.exe"),
      join(env.LOCALAPPDATA || "", "Google", "Chrome", "Application", "chrome.exe"),
      join(env.ProgramFiles || "C:\\Program Files", "BraveSoftware", "Brave-Browser", "Application", "brave.exe"), join(env.LOCALAPPDATA || "", "BraveSoftware", "Brave-Browser", "Application", "brave.exe")]
    : process.platform === "darwin"
      ? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge", "/Applications/Chromium.app/Contents/MacOS/Chromium"]
      : ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/microsoft-edge", "/snap/bin/chromium"];
  return [...new Set(list)].filter(exists);
}
function insideRoots(real) {
  const fold = (p) => (process.platform === "win32" ? p.toLowerCase() : p);
  const roots = String(process.env.LT_SHARE_ROOTS || "").split(delimiter).filter(Boolean).map((r) => { try { return realpathSync(r); } catch { return resolve(r); } });
  return roots.some((r) => fold(real).startsWith(fold(r.endsWith(sep) ? r : r + sep)));
}
export async function makePdf(path, html = null, name = null) {
  if (typeof html === "string" && html.trim()) {
    if (!process.env.LT_OUT) return "PDFs cannot be made in this run. Say so instead.";
    if (html.length > 2_000_000) return "That page is too big to print.";
    const page = join(process.env.LT_OUT, "pages", (String(name || "page").replace(/\.pdf$/i, "").replace(/[^\w .-]+/g, "").trim().slice(0, 80) || "page") + ".html");
    mkdirSync(dirname(page), { recursive: true });
    writeFileSync(page, html);
    path = page;
  }
  const where = resolve(String(path || ""));
  let real;
  try { real = realpathSync(where); } catch { return `There is no file at ${path}.`; }
  if (!/\.(html?|svg)$/i.test(real)) return "Only an HTML or SVG file can be made into a PDF here.";
  if (!insideRoots(real) || /[\\/]\.longtable-yours([\\/]|$)/.test(real)) return "Only a file in the folder you work in can be made into a PDF.";
  const out = process.env.LT_OUT;
  if (!out) return "PDFs cannot be made in this run. Say so instead.";
  const browsers = findBrowsers();
  if (!browsers.length) return "This computer has no Chrome or Edge to print a PDF with. Say so instead.";
  mkdirSync(out, { recursive: true });
  const pdf = join(out, basename(real).replace(/\.(html?|svg)$/i, "") + ".pdf");
  let checked = null, why = "";
  const clear = async (profile) => { for (let i = 0; i < 5; i++) { try { rmSync(profile, { recursive: true, force: true }); return; } catch { await new Promise((r) => setTimeout(r, 300)); } } };
  // Printed and checked (print.mjs) by the first browser that can be spoken to; every browser is tried that way before
  // any prints the plain way, unchecked, which shrinks a page with screen-reader text on it (a browser mid-update
  // refuses the pipe now and then).
  for (const browser of browsers) {
    const profile = join(out, `.profile-${randomUUID()}`);
    try {
      checked = await printPage(browser, pathToFileURL(real).href, profile);
      writeFileSync(pdf, checked.pdf);
    } catch (e) {
      checked = null;
      process.stderr.write(`make_pdf: ${basename(browser)} could not print with checks: ${String(e?.message || e).slice(0, 200)}\n`);
    }
    await clear(profile);
    if (checked) break;
  }
  if (!checked) {
    const { spawnSync } = await import("node:child_process");
    for (const browser of browsers) {
      const profile = join(out, `.profile-${randomUUID()}`);
      const r = spawnSync(browser, ["--headless=new", "--disable-gpu", "--no-first-run", "--no-pdf-header-footer", `--user-data-dir=${profile}`, "--virtual-time-budget=15000",
        `--print-to-pdf=${pdf}`, pathToFileURL(real).href], { timeout: 90 * 1000, windowsHide: true, encoding: "utf8" });
      why = String(r.error?.message || r.stderr || "").slice(0, 300);
      await clear(profile);
      let printed = false;
      try { printed = statSync(pdf).size > 0; } catch {}
      if (printed) {
        // Unchecked for cut-off text, but how much it was shrunk can still be read from the file.
        try { checked = { cut: [], scale: printScale(readFileSync(pdf)) }; } catch {}
        break;
      }
      process.stderr.write(`make_pdf: ${basename(browser)} could not print${why ? `: ${why}` : ""}; trying the next browser\n`);
    }
  }
  let made = false;
  try { made = statSync(pdf).size > 0; } catch {}
  if (!made) {
    process.stderr.write(`make_pdf: ${why}\n`);
    return "The PDF could not be made. Say so instead.";
  }
  const wrong = checked ? printProblems(checked) : "";
  if (wrong) return `Made ${pdf}, but it is not right yet: ${wrong}. Fix the page (less on it, smaller type, or another page) and make the PDF again before you share it. Never tell anyone it looks right while make_pdf says this.`;
  return `Made ${pdf}. Put it on your answer with share_file.`;
}

const WATCH_ABOUT = "Watch a video from its link (YouTube, Vimeo, Loom, TikTok, Instagram, X, Facebook and the like): it is fetched and made into pictures, one a second, and the words said in it written out with their times, for you to open with Read. Use it for a video link you find anywhere: in an older message, or written in a picture or screenshot (type the address out exactly as it reads there). One link a call; it can take a minute or two.";
export async function watchVideo(url) {
  const link = videoLinks(String(url || ""))[0];
  if (!link) return "That is not a link to a video on a site Longtable fetches from (YouTube, Vimeo, Loom, TikTok, Instagram, X, Facebook, Dailymotion, Streamable, Twitch, Wistia). Say so instead.";
  const into = process.env.LT_WATCH_INTO;
  if (!into) return "Videos cannot be fetched in this run. Say so instead.";
  try {
    let got;
    try { got = await watchLink(link, join(into, String(Date.now()))); }
    catch (e) {
      // What it takes to watch a video is not on this computer: its person is asked on a card, as for anything else.
      if (!(e instanceof NeedsInstall) || !key) throw e;
      const ok = await askFor(e.feature, { wait: true, every: POLL_MS,
        ask: (about) => rpc("runner_ask_install_job", { key, feature: e.feature, about }),
        answer: (id) => rpc("runner_install_answer_job", { key, a: id }) });
      if (!ok) return `${whyNot(e.feature)}. Say so instead.`.replace(/^./, (c) => c.toUpperCase());
      got = await watchLink(link, join(into, String(Date.now())));
    }
    return watchedLine({ kind: "video", from: "Someone", link, name: got.title || link, by: got.by, watched: got.watched }, (p) => p).replace(/^- Someone shared a link to a video/, "The video");
  } catch (e) {
    process.stderr.write(`watch_video: ${e.message}\n`);
    return `The video could not be fetched: ${String(e.message).slice(0, 180)}. Say so instead.`;
  }
}

// The MCP side: JSON-RPC over stdin and stdout, one message a line.
function serve() {
  let buf = "";
  const send = (m) => process.stdout.write(JSON.stringify(m) + NL);
  process.stdin.setEncoding("utf8");
  // Claude Code gone (its pipe closed): nobody is left to answer for, so it stops instead of polling on.
  process.stdin.on("end", () => process.exit(0));
  process.stdin.on("data", (d) => {
    buf += d;
    let at;
    while ((at = buf.indexOf(NL)) >= 0) {
      const line = buf.slice(0, at);
      buf = buf.slice(at + 1);
      if (!line.trim()) continue;
      let m;
      try { m = JSON.parse(line); } catch { continue; }
      const reply = (result) => send({ jsonrpc: "2.0", id: m.id, result });
      if (m.method === "initialize") {
        reply({ protocolVersion: m.params?.protocolVersion || "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "longtable", version: "1" } });
      } else if (m.method === "tools/list") {
        const pdfTool = { name: "make_pdf", description: PDF_ABOUT, inputSchema: { type: "object", properties: { html: { type: "string", description: "A whole HTML page to print." }, name: { type: "string", description: "The PDF's name, without .pdf." }, path: { type: "string", description: "Or: an HTML file's path." } } } };
        const shareTool = { name: "share_file", description: SHARE_ABOUT, inputSchema: { type: "object", properties: { path: { type: "string", description: "The file's path." } }, required: ["path"] } };
        const attachTool = { name: "attach_file", description: ATTACH_ABOUT, inputSchema: { type: "object", properties: { name: { type: "string", description: "The file's name, with its extension." }, content: { type: "string", description: "The file's whole content." } }, required: ["name", "content"] } };
        if (LOCKED) { reply({ tools: [shareTool, attachTool, pdfTool] }); continue; }
        reply({ tools: [{ name: "approve", description: "Asks the person in Longtable whether their Claude may do this.",
          inputSchema: { type: "object", properties: { tool_name: { type: "string" }, input: { type: "object" }, tool_use_id: { type: "string" } }, required: ["tool_name", "input"] } },
        { name: "ask", description: ASK_ABOUT,
          inputSchema: { type: "object", properties: { question: { type: "string", description: "The question, in plain words." },
            options: { type: "array", minItems: 2, maxItems: 6, items: { type: "object", properties: { label: { type: "string", description: "A short choice." }, description: { type: "string", description: "One line on what choosing it means." } }, required: ["label"] } } },
          required: ["question", "options"] } },
        { name: "share_file", description: SHARE_ABOUT,
          inputSchema: { type: "object", properties: { path: { type: "string", description: "The file's path." } }, required: ["path"] } },
        { name: "watch_video", description: WATCH_ABOUT,
          inputSchema: { type: "object", properties: { url: { type: "string", description: "The video's address." } }, required: ["url"] } }, attachTool, pdfTool] });
      } else if (m.method === "tools/call" && m.params?.name === "make_pdf") {
        makePdf(m.params?.arguments?.path, m.params?.arguments?.html, m.params?.arguments?.name).then(
          (text) => reply({ content: [{ type: "text", text }] }),
          () => reply({ content: [{ type: "text", text: "The PDF could not be made. Say so instead." }] }));
      } else if (m.method === "tools/call" && m.params?.name === "attach_file") {
        attachFile(m.params?.arguments?.name, m.params?.arguments?.content).then(
          (text) => reply({ content: [{ type: "text", text }] }),
          () => reply({ content: [{ type: "text", text: "The file could not be attached. Put it in your answer instead." }] }));
      } else if (m.method === "tools/call" && LOCKED && m.params?.name !== "share_file") {
        reply({ content: [{ type: "text", text: "Not in this run." }] });
      } else if (m.method === "tools/call" && m.params?.name === "watch_video") {
        watchVideo(m.params?.arguments?.url).then(
          (text) => reply({ content: [{ type: "text", text }] }),
          () => reply({ content: [{ type: "text", text: "The video could not be fetched. Say so instead." }] }));
      } else if (m.method === "tools/call" && m.params?.name === "share_file") {
        shareFile(m.params?.arguments?.path).then(
          (text) => reply({ content: [{ type: "text", text }] }),
          () => reply({ content: [{ type: "text", text: "The file could not be shared. Say where it is instead." }] }));
      } else if (m.method === "tools/call" && m.params?.name === "ask") {
        const a = m.params?.arguments || {};
        askPerson(a.question, a.options).then(
          (text) => reply({ content: [{ type: "text", text }] }),
          () => reply({ content: [{ type: "text", text: "Longtable could not ask the person. Carry on with the safest choice and say which you took." }] }));
      } else if (m.method === "tools/call") {
        const a = m.params?.arguments || {};
        decide(String(a.tool_name || "a tool"), a.input || {}).then(
          (out) => reply({ content: [{ type: "text", text: JSON.stringify(out) }] }),
          () => reply({ content: [{ type: "text", text: JSON.stringify({ behavior: "deny", message: "Longtable could not ask the person, so this was not done." }) }] }));
      } else if (m.id !== undefined) {
        reply({});
      }
    }
  });
}

if (process.argv[1] && process.argv[1].endsWith("approve-server.mjs")) serve();
