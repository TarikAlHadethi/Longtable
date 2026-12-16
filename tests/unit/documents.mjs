// Documents an AI can always open (documents.mjs, zip.mjs) and attachments kept by upload (extras.mjs): the zip reader
// (and that nothing leaves its folder), Office files read as text with their pictures, PDFs laid as text page by page
// with poppler (the computer's own, or the build fetched on Windows), one download however many requests use a file,
// a file attached twice handed once, and what the AI is told.
import http from "node:http";
import { deflateRawSync } from "node:zlib";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// These fetch what they need on purpose; the asking itself is tested in unit/installs.
process.env.LONGTABLE_INSTALLS ??= "allow";

const home = mkdtempSync(join(tmpdir(), "lt-docs-"));
process.env.LONGTABLE_HOME = home;
const { readZip, plainName } = await import("../../packages/connect/src/zip.mjs");
const { officeReadable, readable, getPoppler, popplerDir, withPoppler } = await import("../../packages/connect/src/documents.mjs");
const { attachedPrompt, fetchAttachments, filesHome, tidyFiles } = await import("../../packages/connect/src/extras.mjs");

let failed = 0;
const check = (name, ok, got) => { console.log(`${ok ? "pass" : "FAIL"}  ${name}`); if (!ok) { failed++; if (got !== undefined) console.log("      got:", JSON.stringify(got).slice(0, 400)); } };

// A zip, written here the way Office writes one (deflated entries, a central directory at the end).
function zip(files) {
  const locals = [], centrals = [];
  let at = 0;
  for (const [name, text, stored] of files) {
    const data = Buffer.isBuffer(text) ? text : Buffer.from(text);
    const body = stored ? data : deflateRawSync(data);
    const n = Buffer.from(name);
    const l = Buffer.alloc(30);
    l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4); l.writeUInt16LE(stored ? 0 : 8, 8);
    l.writeUInt32LE(body.length, 18); l.writeUInt32LE(data.length, 22); l.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(stored ? 0 : 8, 10);
    c.writeUInt32LE(body.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    locals.push(l, n, body); centrals.push(c, n);
    at += 30 + n.length + body.length;
  }
  const dir = Buffer.concat(centrals);
  const e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(files.length, 8); e.writeUInt16LE(files.length, 10);
  e.writeUInt32LE(dir.length, 12); e.writeUInt32LE(at, 16);
  return Buffer.concat([...locals, dir, e]);
}

// The zip reader.
const z = readZip(zip([["a/b.txt", "hello"], ["../evil.txt", "x"], ["C:/win.txt", "x"], ["/abs.txt", "x"], ["plain.bin", "raw bytes", true], ["folder/", ""]]));
check("a zip's files come out with their contents, deflated or stored", z.find((f) => f.name === "a/b.txt")?.data().toString() === "hello" && z.find((f) => f.name === "plain.bin")?.data().toString() === "raw bytes", z.map((f) => f.name));
check("a name that would leave its folder, a drive or an absolute path is left out", z.length === 2, z.map((f) => f.name));
check("plain names stay plain; a backslash is a separator", plainName("x\\y.txt") === "x/y.txt" && plainName("a/../b") === null && plainName("./a") === "a");
let notZip = "";
try { readZip(Buffer.from("not a zip at all")); } catch (e) { notZip = e.message; }
check("something that is not a zip says so", notZip === "not a zip file", notZip);

// A zip bomb: a small file that unpacks to far more than any Office file holds is refused, never unpacked.
const bomb = zip([["ppt/media/a.bin", Buffer.alloc(80 * 1024 * 1024)]]);
let boom = "";
try { readZip(bomb, { entryMax: 64 * 1024 * 1024 })[0].data(); } catch (e) { boom = e.message; }
check("a small zip that would unpack past the limit is refused", bomb.length < 1024 * 1024 && /too big to unpack/.test(boom), { size: bomb.length, boom });
const lies = Buffer.from(bomb);
const dirAt = lies.lastIndexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
lies.writeUInt32LE(10, dirAt + 24);
let lied = "";
try { readZip(lies, { entryMax: 64 * 1024 * 1024 })[0].data(); } catch (e) { lied = e.message; }
check("and one that claims to be small but is not stops at what it claimed", lied !== "", lied);

// Office files.
const out = join(home, "office");
const slide = (words) => `<p:sld><p:txBody>${words.map((w) => `<a:p><a:r><a:t>${w}</a:t></a:r></a:p>`).join("")}</p:txBody></p:sld>`;
const pptx = join(home, "deck.pptx");
writeFileSync(pptx, zip([["ppt/presentation.xml", "<p/>"], ["ppt/slides/slide10.xml", slide(["Ten"])], ["ppt/slides/slide2.xml", slide(["Gauss &amp; Jordan", "Pivoting"])], ["ppt/slides/slide1.xml", slide(["Chapter 2"])],
  ["ppt/notesSlides/notesSlide2.xml", slide(["Say why pivoting matters", "2"])], ["ppt/media/image1.png", Buffer.from([137, 80, 78, 71])]]));
const deck = officeReadable(pptx, join(out, "deck"));
const deckText = readFileSync(deck.text, "utf8");
check("a deck is read slide by slide, in slide order (2 before 10)", deckText.indexOf("--- slide 1 ---") < deckText.indexOf("--- slide 2 ---") && deckText.indexOf("--- slide 2 ---") < deckText.indexOf("--- slide 10 ---"), deckText);
check("its words, entities read, and its speaker notes (without the slide number)", deckText.includes("Gauss & Jordan\nPivoting") && deckText.includes("[speaker notes]\nSay why pivoting matters") && !/notes\]\nSay why pivoting matters\n2/.test(deckText), deckText);
check("its pictures are laid beside it", deck.pictures && readdirSync(deck.pictures).includes("image1.png"));
const docx = join(home, "notes.docx");
writeFileSync(docx, zip([["word/document.xml", `<w:document><w:body><w:p><w:r><w:t>First line</w:t></w:r></w:p><w:p><w:r><w:t xml:space="preserve">Second </w:t></w:r><w:r><w:t>line</w:t></w:r></w:p></w:body></w:document>`]]));
check("a Word file is read paragraph by paragraph", readFileSync(officeReadable(docx, join(out, "doc")).text, "utf8") === "First line\nSecond line");
const xlsx = join(home, "marks.xlsx");
writeFileSync(xlsx, zip([["xl/workbook.xml", `<workbook><sheets><sheet name="Marks" sheetId="1"/></sheets></workbook>`], ["xl/sharedStrings.xml", "<sst><si><t>Name</t></si><si><t>Score, final</t></si><si><t>Ibrahim</t></si></sst>"],
  ["xl/worksheets/sheet1.xml", `<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>97</v></c></row></sheetData></worksheet>`]]));
check("a spreadsheet is read sheet by sheet, as rows", readFileSync(officeReadable(xlsx, join(out, "xl")).text, "utf8") === "--- sheet Marks ---\nName,\"Score, final\"\nIbrahim,97", readFileSync(officeReadable(xlsx, join(out, "xl2")).text, "utf8"));
writeFileSync(join(home, "x.zip"), zip([["readme.txt", "hi"]]));
check("an ordinary zip is not read as an Office file", officeReadable(join(home, "x.zip"), join(out, "plain")).text === null);

// A PDF of two pages, written here.
function pdf(pages) {
  const objs = ["<< /Type /Catalog /Pages 2 0 R >>", `<< /Type /Pages /Kids [${pages.map((_, i) => `${3 + i * 2} 0 R`).join(" ")}] /Count ${pages.length} >>`];
  const font = 3 + pages.length * 2;
  pages.forEach((p, i) => {
    const stream = `BT /F1 24 Tf 72 700 Td (${p}) Tj ET`;
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${4 + i * 2} 0 R >>`);
    objs.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  });
  objs.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  let body = "%PDF-1.4\n";
  const at = [];
  objs.forEach((o, i) => { at.push(body.length); body += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = body.length;
  body += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((a) => `${String(a).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  return Buffer.from(body, "latin1");
}
const slides = join(home, "slides.pdf");
writeFileSync(slides, pdf(["Bisection method", "Newton Raphson"]));
check("poppler goes first on the PATH of a run once it is here, and nowhere when it is not", (() => {
  const d = popplerDir();
  const env = withPoppler({ PATH: "/usr/bin" });
  return d ? env.PATH.startsWith(d) : env.PATH === "/usr/bin" || d === "";
})());
const fetched = process.platform === "win32" || popplerDir() !== null ? await getPoppler() : null;
if (fetched !== null) {
  const got = await readable(slides, "slides.pdf", join(out, "pdf"));
  const text = got?.text ? readFileSync(got.text, "utf8") : "";
  check("a PDF is laid as text, page by page, with its page count", got?.pages === 2 && text.includes("--- page 1 ---\nBisection method") && text.includes("--- page 2 ---\nNewton Raphson"), { got, text });
  check("and Claude Code can make a picture of any page", got?.pictures === true);
  const t = Date.now();
  const again = await readable(slides, "slides.pdf", join(out, "pdf"));
  check("a PDF already laid as text is not read again", again?.pages === 2 && Date.now() - t < 500);
} else {
  console.log("skip  no poppler on this computer and none to fetch: PDFs are read only by Claude Code itself");
}

// Attachments, kept by where they are stored.
const T = "11111111-2222-3333-4444-555555555555";
const hits = {};
const srv = http.createServer((q, r) => {
  const path = decodeURIComponent(q.url.split("?")[0]);
  hits[path] = (hits[path] || 0) + 1;
  if (path.endsWith("gone.pdf")) { r.statusCode = 400; return r.end("expired"); }
  r.end(path.endsWith(".pptx") ? readFileSync(pptx) : path.endsWith(".pdf") ? readFileSync(slides) : Buffer.from("plain text"));
}).listen(0);
const base = `http://127.0.0.1:${srv.address().port}`;
const at = (p) => `/storage/v1/object/sign/attachments/${T}/${p}?token=x`;
const list = [
  { name: "Part 1.pptx", kind: "file", size: 2000, from: "Ibrahim", url: at("m/a-Part 1.pptx") },
  { name: "Part 1.pptx", kind: "file", size: 2000, from: "Ibrahim", url: at("m/b-Part 1.pptx") },
  { name: "slides.pdf", kind: "file", size: 2000, from: "Ibrahim", url: at("m/c-slides.pdf") },
  { name: "big.pdf", kind: "file", size: 26 * 1024 * 1024, from: "Ibrahim", url: at("m/d-big.pdf") },
  { name: "old.pdf", kind: "file", size: 100, from: "Ibrahim", url: at("m/gone.pdf") },
];
const job1 = join(home, "job1");
const got1 = await fetchAttachments(base, T, list, job1);
check("a file attached twice (the same bytes, the same name) is handed once", got1.here.filter((a) => a.name === "Part 1.pptx").length === 1, got1.here.map((a) => a.name));
check("anything up to 25 MB is handed over, as people may attach; over it, the AI is told", got1.not.some((a) => a.name === "big.pdf" && /25 MB/.test(a.why)) && !got1.not.some((a) => a.name === "slides.pdf"), got1.not);
check("a link that ran out is said to have run out", got1.not.some((a) => a.name === "old.pdf" && /run out/.test(a.why)));
const deckHere = got1.here.find((a) => a.name === "Part 1.pptx");
check("an attached deck comes with its text and its pictures beside it, inside the job's folder", deckHere?.text?.startsWith(job1) && readFileSync(deckHere.text, "utf8").includes("Gauss & Jordan") && readdirSync(deckHere.pictures).includes("image1.png"), deckHere);
const job2 = join(home, "job2");
const got2 = await fetchAttachments(base, T, list, job2);
check("a second request downloads nothing again", hits[`/storage/v1/object/sign/attachments/${T}/m/a-Part 1.pptx`] === 1 && hits[`/storage/v1/object/sign/attachments/${T}/m/c-slides.pdf`] === 1 && got2.here.length === got1.here.length, hits);
const one = got2.here.find((a) => a.name === "Part 1.pptx");
check("the job's file is a link to the kept one where the disk allows it, not a second copy", statSync(one.at).nlink >= 2, statSync(one.at).nlink);
const said = attachedPrompt(got2, job2);
check("the AI is told where the text is and where the pictures are", said.includes("Its text is at attached/1-Part 1.pptx.txt") && said.includes("pictures inside it are in attached/1-Part 1.pptx-pictures"), said);
if (fetched !== null) check("and for a PDF: read the text first, open a page as a picture only where it matters", /Its text, page by page \(2 pages\), is at attached\/\d-slides\.pdf\.txt: read that first, and open a page as a picture \(Read with pages/.test(said), said);
srv.close();

// Kept files a week unused go; ones in use stay.
const kept = readdirSync(filesHome());
const old = join(filesHome(), kept[0], "used");
const weekAgo = new Date(Date.now() - 8 * 24 * 3600 * 1000);
utimesSync(old, weekAgo, weekAgo);
tidyFiles();
check("an attachment unused for a week is tidied away, the rest kept", !existsSync(join(filesHome(), kept[0])) && kept.slice(1).every((k) => existsSync(join(filesHome(), k))), readdirSync(filesHome()));

rmSync(home, { recursive: true, force: true, maxRetries: 3 });
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
