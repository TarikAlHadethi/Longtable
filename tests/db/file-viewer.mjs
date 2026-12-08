// Files open on the site like pictures and handouts (8 Dec 2026, his words: "u should be able to open it in longtable
// like artifacts and also be able to open in browser button"): a PDF in the browser's own reader, a page in the
// handouts' locked frame, text as text, each with Open in browser and Save; a Word file is still saved.
//
//   node tests/db/file-viewer.mjs

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join as path } from "node:path";
import { launch, sleep, startTable } from "../lib.mjs";

const run = Date.now().toString(36);
const results = { checks: {} };
const check = (name, ok, detail) => { results.checks[name] = ok ? "pass" : `FAIL ${JSON.stringify(detail ?? "").slice(0, 400)}`; };
const stuff = mkdtempSync(path(tmpdir(), "lt-files-"));
// The smallest real PDF: one page.
const pdf = path(stuff, "guide.pdf");
writeFileSync(pdf, "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 300]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n");
const notes = path(stuff, "notes.md");
writeFileSync(notes, "# Week one\nRead chapter two.");
const page = path(stuff, "study.html");
writeFileSync(page, "<h1 id=t>Study guide</h1><script>document.getElementById('t').textContent += ' ran'; try { parent.document.title; document.body.append(' reached'); } catch { document.body.append(' walled'); }</script>");
const word = path(stuff, "brief.docx");
writeFileSync(word, "PK not really a word file");

const browser = await launch();
try {
  const owner = await startTable(browser, `files-${run}@example.test`, "Files", "Maya");
  const p = owner.page;
  await p.waitForSelector("[data-testid=attach-button]");
  await p.setInputFiles("[data-testid=attach-input]", [pdf, notes, page, word]);
  await p.fill("textarea", "the files");
  await p.press("textarea", "Enter");
  await p.waitForFunction(() => document.querySelectorAll("[data-testid=file-open]").length === 3, null, { timeout: 20000 });
  check("a PDF, a page and a text file open on the site; a Word file is still a download", (await p.$$eval("[data-testid=files] a[download]", (a) => a.map((x) => x.textContent))).join().includes("brief.docx"));

  const tabs = owner.context.pages().length;
  await p.click("[data-testid=file-open] >> nth=0");
  await p.waitForSelector("[data-testid=viewer-pdf]", { timeout: 5000 });
  const src = await p.$eval("[data-testid=viewer-pdf]", (f) => f.getAttribute("src"));
  const got = await (await fetch(src)).arrayBuffer().then((b) => Buffer.from(b).subarray(0, 5).toString());
  check("a PDF opens on the site, in the browser's own reader, with no new tab", owner.context.pages().length === tabs && got === "%PDF-", got);
  const head = await fetch(src).then((r) => ({ type: r.headers.get("content-type"), disp: r.headers.get("content-disposition"), frame: r.headers.get("x-frame-options") }));
  check("storage serves it to be shown, not saved, and lets it be framed", /pdf/.test(head.type || "") && !/attachment/.test(head.disp || "") && !head.frame, head);
  const open = await p.$eval("[data-testid=viewer-browser]", (a) => ({ href: a.getAttribute("href"), target: a.getAttribute("target") }));
  check("Open in browser opens the file itself in a new tab", open.target === "_blank" && open.href === src, open);
  check("it can still be saved by its name", /download=guide\.pdf/.test(await p.$eval("[data-testid=viewer-save]", (a) => a.getAttribute("href")) || ""));

  await p.keyboard.press("ArrowRight");
  await p.waitForSelector("[data-testid=viewer-text]", { timeout: 5000 });
  check("the arrows go on to the text file, shown as its words", /Read chapter two/.test(await p.$eval("[data-testid=viewer-text]", (d) => d.textContent)));

  await p.keyboard.press("ArrowRight");
  await p.waitForSelector("[data-testid=viewer-page]", { timeout: 5000 });
  await sleep(800);
  const frame = await (await p.$("[data-testid=viewer-page]")).contentFrame();
  const body = await frame.$eval("body", (b) => `${b.querySelector("h1").textContent}|${b.lastChild.textContent}`);
  check("a page runs in the handouts' locked frame, walled off from the site", body === "Study guide ran| walled", body);
  check("the frame is sandboxed without the site's origin", !/allow-same-origin/.test(await p.$eval("[data-testid=viewer-page]", (f) => f.getAttribute("sandbox"))));

  await p.keyboard.press("Escape");
  await p.waitForSelector("[data-testid=viewer]", { state: "detached", timeout: 3000 }).catch(() => {});
  check("Escape closes it", !(await p.$("[data-testid=viewer]")));
} catch (e) {
  results.error = String(e?.stack || e).slice(0, 800);
} finally {
  await browser.close();
  rmSync(stuff, { recursive: true, force: true });
}
console.log(JSON.stringify(results, null, 2));
const failed = Object.values(results.checks).filter((v) => v !== "pass").length + (results.error ? 1 : 0);
console.log(`${Object.keys(results.checks).length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
