// Files open on the site like pictures and handouts (8 Dec 2026, his words: "u should be able to open it in longtable
// like artifacts and also be able to open in browser button"): a PDF in the browser's own reader, a page in the
// handouts' locked frame, text as text, each with Open in browser and Save; a Word file is still saved.
//
//   node tests/db/file-viewer.mjs

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { makePdf } from "../../packages/connect/src/approve-server.mjs";
import { tmpdir } from "node:os";
import { join as path } from "node:path";
import { launch, sleep, startTable } from "../lib.mjs";

const run = Date.now().toString(36);
const results = { checks: {} };
const check = (name, ok, detail) => { results.checks[name] = ok ? "pass" : `FAIL ${JSON.stringify(detail ?? "").slice(0, 400)}`; };
const stuff = mkdtempSync(path(tmpdir(), "lt-files-"));
// The smallest real PDF: one page.
const pdf = path(stuff, "upload", "guide.pdf");
mkdirSync(path(stuff, "upload"));
// A real two-page PDF, printed the way an AI at the table prints one (make_pdf: the computer's own Chrome or Edge).
process.env.LT_OUT = stuff;
process.env.LT_SHARE_ROOTS = stuff;
const made = await makePdf(null, '<h1>Week one guide</h1><p>Read chapter two.</p><h1 style="break-before: page">Week two</h1>', "guide");
writeFileSync(pdf, readFileSync((made.match(/^Made (.+\.pdf)\./) || [])[1]));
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
  const said = [];
  p.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") said.push(m.text().slice(0, 200)); });
  const crashes = [];
  p.on("pageerror", (e) => crashes.push(String(e).slice(0, 200)));
  await p.waitForSelector("[data-testid=attach-button]");
  await p.setInputFiles("[data-testid=attach-input]", [pdf, notes, page, word]);
  await p.fill("textarea", "the files");
  await p.press("textarea", "Enter");
  await p.waitForFunction(() => document.querySelectorAll("[data-testid=file-open]").length === 3, null, { timeout: 20000 });
  check("a PDF, a page and a text file open on the site; a Word file is still a download", (await p.$$eval("[data-testid=files] a[download]", (a) => a.map((x) => x.textContent))).join().includes("brief.docx"));

  const tabs = owner.context.pages().length;
  await p.click("[data-testid=file-open] >> nth=0");
  await p.waitForSelector("[data-testid=pdf-window] [data-testid=pdf-page] canvas", { timeout: 15000 });
  const shown = await p.$eval("[data-testid=pdf-window]", (w) => ({ pages: w.querySelectorAll("[data-testid=pdf-page]").length, at: w.querySelector("[data-testid=pdf-at]")?.textContent, ink: (() => { const c = w.querySelector("canvas"); const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let dark = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 128) dark++; return dark; })() }));
  check("a PDF opens in Longtable's own window, its pages drawn there, with no new tab", owner.context.pages().length === tabs && shown.pages === 2 && shown.at === "1 of 2" && shown.ink > 50, shown);
  await p.waitForFunction(() => document.querySelector("[data-testid=pdf-page] .textLayer span"), null, { timeout: 10000 }).catch(() => {});
  check("its words lie over the page to be picked and copied", /Week one guide/.test(await p.$eval("[data-testid=pdf-page]", (d) => d.textContent)), { html: await p.$eval("[data-testid=pdf-page]", (d) => d.innerHTML.slice(0, 300)), said });
  const z0 = await p.$eval("[data-testid=pdf-zoom]", (z) => z.textContent);
  await p.click("[data-testid=pdf-zoom-in]");
  await sleep(300);
  const z1 = await p.$eval("[data-testid=pdf-zoom]", (z) => z.textContent);
  check("it zooms in", parseInt(z1) > parseInt(z0), { z0, z1 });
  const src = await p.$eval("[data-testid=pdf-browser]", (a) => a.getAttribute("href"));
  const head = await fetch(src).then((r) => ({ type: r.headers.get("content-type"), disp: r.headers.get("content-disposition") }));
  const open = await p.$eval("[data-testid=pdf-browser]", (a) => a.getAttribute("target"));
  check("Open in browser opens the file itself in a new tab, for the browser's own reader", open === "_blank" && /pdf/.test(head.type || "") && !/attachment/.test(head.disp || ""), head);
  check("it can still be saved by its name", /download=guide\.pdf/.test(await p.$eval("[data-testid=pdf-save]", (a) => a.getAttribute("href")) || ""));
  await p.keyboard.press("Escape");
  await p.waitForSelector("[data-testid=pdf-window]", { state: "detached", timeout: 3000 }).catch(() => {});
  check("Escape closes the PDF", !(await p.$("[data-testid=pdf-window]")));
  await sleep(300);
  check("closing it leaves the chat whole, with nothing broken", crashes.length === 0 && (await p.$$("[data-testid=file-open]")).length === 3, crashes);
  await p.click("[data-testid=file-open] >> nth=1");
  await p.waitForSelector("[data-testid=viewer]");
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
