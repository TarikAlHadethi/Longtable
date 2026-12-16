// Documents an AI can always open. Claude Code reads a big PDF a few pages at a time only through poppler's
// `pdftoppm`, which most Windows computers do not have, so a 400-slide PDF attached at the table could not be opened
// at all. Here:
//   - poppler: the computer's own when it is on PATH, else on Windows the poppler-windows release build, pinned and
//     checked against its sha256, fetched once into ~/.longtable/poppler-<version>. Its folder goes on the PATH of
//     every Claude run, so Claude Code's own Read can turn any page into a picture.
//   - every PDF is also laid as text, page by page (pdftotext), so the AI can read hundreds of slides at once and
//     open a page as a picture only where a drawing matters.
//   - Office files (.pptx, .docx, .xlsx) are zip files of text and pictures, read here with no program at all:
//     slide by slide (with speaker notes), paragraph by paragraph, sheet by sheet, and their pictures laid beside.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, normalize, sep } from "node:path";
import { home, log } from "./store.mjs";
import { mayFetch, NeedsInstall, register } from "./installs.mjs";
import { readZip } from "./zip.mjs";

const PLATFORM = `${process.platform}-${process.arch}`;
export const POPPLER = "26.09.0";
const POPPLER_BUILDS = {
  "win32-x64": { url: `https://github.com/oschwartz10612/poppler-windows/releases/download/v${POPPLER}-0/Release-${POPPLER}-0.zip`, sha256: "7a6f256a0ddf7536182246a5733331bf4677cbcc34f4663774947ad34556c8d0", top: `poppler-${POPPLER}/`, bin: "Library/bin", keep: ["Library/bin/", "share/poppler/"] },
};
const exe = (name) => (process.platform === "win32" ? `${name}.exe` : name);
const popplerHome = () => join(home, `poppler-${POPPLER}`);

let popplerAt;
// The folder holding pdftoppm and pdftotext, "" when they are on PATH already, or null when there is none to be had.
// Never fetches: that is getPoppler's job.
export function popplerDir() {
  if (popplerAt !== undefined) return popplerAt;
  if (process.env.LONGTABLE_POPPLER !== "fetch" && spawnSync(exe("pdftoppm"), ["-v"], { windowsHide: true, timeout: 15000 }).status === 0) return (popplerAt = "");
  const build = POPPLER_BUILDS[PLATFORM];
  const dir = build ? join(popplerHome(), ...build.bin.split("/")) : null;
  if (dir && existsSync(join(dir, exe("pdftoppm")))) return (popplerAt = dir);
  return null;
}

let fetching = null;
// Makes sure poppler is here, fetching it once when this computer has none. Returns popplerDir(), or null with the
// reason logged.
export function getPoppler() {
  const now = popplerDir();
  if (now !== null) return Promise.resolve(now);
  const build = POPPLER_BUILDS[PLATFORM];
  if (!build) { log(`documents: no pdftoppm on this computer and no build of poppler for ${PLATFORM}; PDFs are read as text only`); return Promise.resolve(null); }
  try { mayFetch("poppler"); } catch (e) { return Promise.reject(e); }
  fetching ??= (async () => {
    log(`documents: fetching poppler ${POPPLER} for this computer (about 44 MB, once)`);
    const res = await fetch(build.url, { signal: AbortSignal.timeout(10 * 60 * 1000) });
    if (!res.ok) throw new Error(`could not download poppler (${res.status})`);
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length > 120 * 1024 * 1024) throw new Error("poppler's download is far bigger than it should be");
    if (createHash("sha256").update(bytes).digest("hex") !== build.sha256) throw new Error("poppler's download does not match its fingerprint");
    const next = `${popplerHome()}-next`;
    rmSync(next, { recursive: true, force: true });
    for (const f of readZip(bytes)) {
      if (!f.name.startsWith(build.top)) continue;
      const rel = f.name.slice(build.top.length);
      // Only the programs and the data they read; not the headers and libraries for building against it.
      if (!build.keep.some((k) => rel.startsWith(k))) continue;
      const to = normalize(join(next, ...rel.split("/")));
      if (!to.startsWith(next + sep)) continue;
      mkdirSync(dirname(to), { recursive: true });
      writeFileSync(to, f.data());
    }
    if (!existsSync(join(next, ...build.bin.split("/"), exe("pdftoppm")))) throw new Error("poppler came without pdftoppm");
    rmSync(popplerHome(), { recursive: true, force: true });
    renameSync(next, popplerHome());
    popplerAt = undefined;
    return popplerDir();
  })().catch((e) => { fetching = null; log(`documents: poppler could not be fetched: ${e.message}`); return null; });
  return fetching;
}

// PATH for a Claude run, with poppler's folder first when it was fetched.
export function withPoppler(env) {
  const dir = popplerDir();
  if (!dir) return env;
  const key = Object.keys(env).find((k) => k.toUpperCase() === "PATH") || "PATH";
  // Last on the path: a program of the person's own with the same name always comes first.
  return { ...env, [key]: `${env[key] ? `${env[key]}${process.platform === "win32" ? ";" : ":"}` : ""}${dir}` };
}

const xmlText = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, "&");
// The words of one Office XML part: each paragraph on its own line.
function partText(xml, run, para) {
  return xml.split(para).map((p) => [...p.matchAll(run)].map((m) => xmlText(m[1])).join("")).map((l) => l.trim()).filter(Boolean).join("\n");
}
const byNumber = (re) => (a, b) => Number(a.name.match(re)[1]) - Number(b.name.match(re)[1]);
const PICTURE = /\.(png|jpe?g|gif|bmp|webp|emf|wmf|tiff?)$/i;

// Text and pictures out of an Office file, laid in `into`. Returns { text, pictures } (paths or null).
export function officeReadable(file, into) {
  // An Office file of 25 MB at most unpacks to a few times that; one that claims far more is refused, not unpacked.
  const entries = readZip(readFileSync(file), { entryMax: 64 * 1024 * 1024, totalMax: 300 * 1024 * 1024 });
  const get = (name) => entries.find((e) => e.name === name);
  const parts = [];
  if (get("ppt/presentation.xml")) {
    const slides = entries.filter((e) => /^ppt\/slides\/slide(\d+)\.xml$/.test(e.name)).sort(byNumber(/slide(\d+)\.xml$/));
    for (const s of slides) {
      const n = s.name.match(/slide(\d+)\.xml$/)[1];
      const words = partText(s.data().toString("utf8"), /<a:t>([^<]*)<\/a:t>/g, /<\/a:p>/);
      const note = get(`ppt/notesSlides/notesSlide${n}.xml`);
      const said = note ? partText(note.data().toString("utf8"), /<a:t>([^<]*)<\/a:t>/g, /<\/a:p>/).split("\n").filter((l) => !/^\d+$/.test(l)).join("\n") : "";
      parts.push(`--- slide ${n} ---\n${words}${said ? `\n[speaker notes]\n${said}` : ""}`);
    }
  } else if (get("word/document.xml")) {
    parts.push(partText(get("word/document.xml").data().toString("utf8"), /<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g, /<\/w:p>/));
  } else if (get("xl/workbook.xml")) {
    const strings = get("xl/sharedStrings.xml") ? [...get("xl/sharedStrings.xml").data().toString("utf8").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => [...m[1].matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map((t) => xmlText(t[1])).join("")) : [];
    const names = [...get("xl/workbook.xml").data().toString("utf8").matchAll(/<sheet [^>]*name="([^"]*)"/g)].map((m) => xmlText(m[1]));
    const sheets = entries.filter((e) => /^xl\/worksheets\/sheet(\d+)\.xml$/.test(e.name)).sort(byNumber(/sheet(\d+)\.xml$/));
    sheets.forEach((s, i) => {
      const rows = [...s.data().toString("utf8").matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)].map((r) => [...r[1].matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)].map((c) => {
        const v = (c[2] || "").match(/<v>([^<]*)<\/v>/)?.[1] ?? (c[2] || "").match(/<t[^>]*>([^<]*)<\/t>/)?.[1] ?? "";
        const cell = /t="s"/.test(c[1]) ? strings[Number(v)] ?? "" : xmlText(v);
        return /[",\n]/.test(cell) ? `"${cell.replace(/"/g, "\"\"")}"` : cell;
      }).join(","));
      parts.push(`--- sheet ${names[i] || i + 1} ---\n${rows.join("\n")}`);
    });
  } else {
    return { text: null, pictures: null };
  }
  mkdirSync(into, { recursive: true });
  const text = join(into, "text.txt");
  writeFileSync(text, parts.join("\n\n"));
  const media = entries.filter((e) => /^(ppt|word|xl)\/media\//.test(e.name) && PICTURE.test(e.name));
  let pictures = null;
  if (media.length) {
    pictures = join(into, "pictures");
    mkdirSync(pictures, { recursive: true });
    for (const m of media.slice(0, 400)) { try { writeFileSync(join(pictures, m.name.split("/").pop()), m.data()); } catch (e) { log(`a picture in ${basename(file)} was not unpacked: ${e.message}`); break; } }
  }
  return { text, pictures };
}

// A PDF's text, page by page, laid in `into`. Returns { text, pages } or null when there is no pdftotext.
export function pdfReadable(file, into) {
  const dir = popplerDir();
  if (dir === null) return null;
  mkdirSync(into, { recursive: true });
  const raw = join(into, "raw.txt");
  const run = spawnSync(dir ? join(dir, exe("pdftotext")) : exe("pdftotext"), ["-layout", "-enc", "UTF-8", file, raw], { windowsHide: true, timeout: 5 * 60 * 1000 });
  if (run.status !== 0 || !existsSync(raw)) { log(`documents: pdftotext could not read a PDF (${String(run.stderr || run.error?.message || "").split(/\r?\n/)[0].slice(0, 160)})`); return null; }
  const pages = readFileSync(raw, "utf8").split("\f");
  if (pages.length && !pages[pages.length - 1].trim()) pages.pop();
  const text = join(into, "text.txt");
  writeFileSync(text, pages.map((p, i) => `--- page ${i + 1} ---\n${p.replace(/[ \t]+$/gm, "").trim()}`).join("\n\n"));
  rmSync(raw, { force: true });
  return { text, pages: pages.length };
}

export const OFFICE = /\.(pptx|docx|xlsx)$/i;
export const isPdf = (name) => /\.pdf$/i.test(name);

// What can be laid beside an attached file so the AI can read it, kept in `into` (made once per file).
export async function readable(file, name, into) {
  try {
    if (isPdf(name)) {
      // Without Poppler (not allowed yet), the PDF is handed as it is: Claude reads a short one itself.
      await getPoppler().catch((e) => { if (!(e instanceof NeedsInstall)) throw e; });
      if (existsSync(join(into, "text.txt"))) return { text: join(into, "text.txt"), pages: Number(readFileSync(join(into, "pages"), "utf8")) || null, pictures: popplerDir() !== null };
      const got = pdfReadable(file, into);
      if (got) writeFileSync(join(into, "pages"), String(got.pages));
      return got ? { ...got, pictures: true } : { text: null, pages: null, pictures: false };
    }
    if (OFFICE.test(name)) {
      if (existsSync(join(into, "text.txt"))) return { text: join(into, "text.txt"), pictures: existsSync(join(into, "pictures")) ? join(into, "pictures") : null };
      return officeReadable(file, into);
    }
  } catch (e) {
    log(`documents: "${name}" could not be laid as text: ${e.message}`);
  }
  return null;
}

// How big a file is, or 0.
export const sizeOf = (p) => { try { return statSync(p).size; } catch { return 0; } };

register("poppler", {
  present: () => { const d = popplerDir(); return d === "" ? "own" : d ? "ours" : null; },
  available: () => !!POPPLER_BUILDS[PLATFORM],
  paths: () => { popplerAt = undefined; return [popplerHome()]; },
});
