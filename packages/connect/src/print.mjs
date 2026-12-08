// Printing a page to PDF as a browser prints it, and checking it on the way (8 Dec 2026: a cheat sheet came out at 79%
// of its size with its last column cut off, and the AI that made it, unable to see the PDF, said it was fine).
// The computer's own Chrome or Edge, no window, a profile of its own, spoken to over its DevTools pipe (Node 20 has no
// WebSocket). Before printing, text that only screen readers get is taken out (KaTeX's MathML copy, "sr-only" text):
// invisible on paper, but placed outside its box it makes the browser shrink the whole page to fit. Then two checks,
// told to the AI so it fixes the page before anyone gets the file: text a box cuts off (it never reaches the PDF), and
// a page the browser still had to shrink.
import { spawn } from "node:child_process";
import { inflateSync } from "node:zlib";

// Run in the page, in print layout. Returns what is cut off.
const CHECK = `(() => {
  for (const e of document.querySelectorAll("body *")) {
    const s = getComputedStyle(e);
    if ((s.position === "absolute" || s.position === "fixed") && (s.clip !== "auto" || /inset|rect|polygon|circle/.test(s.clipPath))) e.style.setProperty("display", "none", "important");
  }
  const name = (e) => e.tagName.toLowerCase() + (e.id ? "#" + e.id : "") + (typeof e.className === "string" && e.className.trim() ? "." + e.className.trim().split(/\\s+/).slice(0, 2).join(".") : "");
  const seen = new Set(), cut = [];
  for (const e of document.querySelectorAll("body, body *")) {
    const s = getComputedStyle(e);
    if (!/hidden|clip|scroll|auto/.test(s.overflowX + " " + s.overflowY)) continue;
    if (e.clientWidth < 40 || e.clientHeight < 40) continue;
    if (e.scrollHeight <= e.clientHeight + 2 && e.scrollWidth <= e.clientWidth + 2) continue;
    const box = e.getBoundingClientRect();
    const walk = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
    let lost = 0, first = "";
    for (let t; (t = walk.nextNode());) {
      if (seen.has(t) || !t.textContent.trim()) continue;
      const r = document.createRange();
      r.selectNodeContents(t);
      for (const q of r.getClientRects()) {
        if (q.width < 1 || q.height < 1) continue;
        if (q.right > box.right + 3 || q.bottom > box.bottom + 3 || q.left < box.left - 3 || q.top < box.top - 3) {
          seen.add(t); lost += 1;
          if (!first) first = t.textContent.trim().replace(/\\s+/g, " ").slice(0, 50);
          break;
        }
      }
    }
    if (lost) cut.push({ box: name(e), lost, first });
  }
  return JSON.stringify(cut.slice(0, 4));
})()`;

// How much the browser scaled the page to fit the paper, read from the PDF it made: Chrome's and Edge's PDF writer
// starts each page with its points-per-pixel matrix, then the page's own (1 pixel = 0.75 points at full size).
// Null when it cannot tell, which only ever means no warning.
export function printScale(pdf) {
  const s = pdf.toString("latin1");
  for (let i = 0, n = 0; (i = s.indexOf("stream", i)) >= 0 && n < 80; n++) {
    let at = i + 6;
    if (s[at] === "\r") at += 1;
    if (s[at] === "\n") at += 1;
    const end = s.indexOf("endstream", at);
    if (end < 0) break;
    i = end + 9;
    let text;
    try { text = inflateSync(pdf.subarray(at, end)).toString("latin1"); } catch { continue; }
    const m = [...text.matchAll(/(-?[\d.]+) 0 0 (-?[\d.]+) -?[\d.]+ -?[\d.]+ cm/g)].slice(0, 2).map((x) => Math.abs(Number(x[1])));
    if (m.length === 2 && m[0] > 0 && m[0] < 1 && m[1] > 1) return (m[0] * m[1]) / 0.75;
  }
  return null;
}

// Prints `url` (a file:// address) to a PDF. Resolves { pdf: Buffer, cut: [{box, lost, first}], scale }.
export function printPage(browser, url, profile, { timeoutMs = 90 * 1000 } = {}) {
  return new Promise((done, fail) => {
    const proc = spawn(browser, ["--headless=new", "--remote-debugging-pipe", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
      `--user-data-dir=${profile}`, "about:blank"], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"], windowsHide: true });
    let next = 0, buf = "", over = false;
    const waiting = new Map();
    const finish = (err, value) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      for (const w of waiting.values()) w.fail(new Error("closed"));
      try { proc.kill(); } catch {}
      err ? fail(err) : done(value);
    };
    const timer = setTimeout(() => finish(new Error("the browser took too long")), timeoutMs);
    proc.on("error", (e) => finish(e));
    proc.on("exit", () => finish(new Error("the browser closed")));
    proc.stdio[3].on("error", () => {});
    proc.stdio[4].setEncoding("utf8");
    proc.stdio[4].on("data", (d) => {
      buf += d;
      for (let at; (at = buf.indexOf("\0")) >= 0;) {
        const msg = buf.slice(0, at);
        buf = buf.slice(at + 1);
        let m;
        try { m = JSON.parse(msg); } catch { continue; }
        const w = m.id != null && waiting.get(m.id);
        if (!w) continue;
        waiting.delete(m.id);
        m.error ? w.fail(new Error(m.error.message || "DevTools error")) : w.ok(m.result || {});
      }
    });
    const call = (method, params = {}, sessionId) => new Promise((ok, no) => {
      const id = ++next;
      waiting.set(id, { ok, fail: no });
      proc.stdio[3].write(`${JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })}\0`);
    });
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    (async () => {
      const { targetId } = await call("Target.createTarget", { url: "about:blank" });
      const { sessionId } = await call("Target.attachToTarget", { targetId, flatten: true });
      const run = async (expression) => (await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId)).result?.value;
      await call("Emulation.setDeviceMetricsOverride", { width: 816, height: 1056, deviceScaleFactor: 1, mobile: false }, sessionId);
      await call("Page.navigate", { url }, sessionId);
      // Loaded, its fonts in, and a moment for scripts that draw on load (maths, charts).
      for (let i = 0; i < 120 && (await run("document.readyState").catch(() => "")) !== "complete"; i++) await wait(250);
      await run("document.fonts ? document.fonts.ready.then(() => true) : true").catch(() => {});
      await wait(1200);
      await call("Emulation.setEmulatedMedia", { media: "print" }, sessionId);
      let cut = [];
      try { cut = JSON.parse((await run(CHECK)) || "[]"); } catch {}
      const { data } = await call("Page.printToPDF", { printBackground: true, preferCSSPageSize: true, displayHeaderFooter: false }, sessionId);
      const pdf = Buffer.from(data, "base64");
      finish(null, { pdf, cut, scale: printScale(pdf) });
    })().catch((e) => finish(e));
  });
}

// What the AI is told about a PDF that is not right yet, or "" when it is.
export function printProblems({ cut = [], scale = null } = {}) {
  const said = [];
  for (const c of cut) said.push(`text does not fit in ${c.box} and is cut off, so it is missing from the PDF (${c.lost} piece${c.lost === 1 ? "" : "s"} of text, from "${c.first}")`);
  if (scale && scale < 0.97) said.push(`the browser shrank the whole page to ${Math.round(scale * 100)}% to fit the paper, because something on it is wider than the paper`);
  return said.join("; ");
}
