"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useClosing, useEscape } from "@/components/use-escape";
import { Cross, DownloadIcon, External } from "@/components/icons";
import s from "./pages.module.css";
import p from "./pdf.module.css";

// A PDF opened in Longtable's own window, like a handout: its pages drawn by pdf.js (the engine of Firefox's own PDF
// reader) with their words selectable, zoom, the page you are on, and the browser's own reader one press away.

type Pdf = { numPages: number; getPage: (n: number) => Promise<PdfPage> };
type PdfPage = {
  getViewport: (o: { scale: number }) => { width: number; height: number };
  render: (o: { canvas: HTMLCanvasElement; viewport: unknown; transform?: number[] }) => { promise: Promise<void>; cancel: () => void };
  streamTextContent: () => ReadableStream;
};
type Lib = { TextLayer: new (o: { textContentSource: ReadableStream; container: HTMLElement; viewport: unknown }) => { render: () => Promise<void>; cancel: () => void } };

const ZOOMS = [0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];

export function PdfWindow({ url, name, saveUrl, onClose }: { url: string; name: string; saveUrl: string; onClose: () => void }) {
  const [shut, close] = useClosing(onClose);
  useEscape(close);
  const [doc, setDoc] = useState<{ pdf: Pdf; lib: Lib; sizes: { w: number; h: number }[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [zoom, setZoom] = useState<number | null>(null);
  const [at, setAt] = useState(1);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let off = false;
    // The loading task, not the document, is what lets pdf.js go (its worker and memory) when the window closes.
    let task: { promise: Promise<unknown>; destroy: () => Promise<void> } | null = null;
    (async () => {
      const lib = await import("pdfjs-dist");
      lib.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
      task = lib.getDocument({ url }) as unknown as { promise: Promise<unknown>; destroy: () => Promise<void> };
      const pdf = (await task.promise) as Pdf;
      const sizes = [];
      for (let n = 1; n <= pdf.numPages; n++) { const v = (await pdf.getPage(n)).getViewport({ scale: 1 }); sizes.push({ w: v.width, h: v.height }); }
      if (off) return;
      // Opens at the width of the window, never larger than one and a half times its own size.
      const room = (scroller.current?.clientWidth ?? 900) - 48;
      fit.current = Math.min(1.5, Math.max(0.5, room / Math.max(...sizes.map((z) => z.w))));
      setZoom(fit.current);
      setDoc({ pdf, lib: lib as unknown as Lib, sizes });
    })().catch((e) => { console.error("pdf: could not be opened", e?.message); if (!off) setFailed(true); });
    return () => { off = true; task?.destroy().catch(() => {}); };
  }, [url]);

  // The page you are on is the one crossing the middle of the window.
  useEffect(() => {
    const el = scroller.current;
    if (!el || !doc) return;
    const on = () => {
      const mid = el.getBoundingClientRect().top + el.clientHeight / 2;
      const pages = el.querySelectorAll<HTMLElement>("[data-page]");
      for (const pg of pages) { const r = pg.getBoundingClientRect(); if (r.bottom >= mid) { setAt(Number(pg.dataset.page)); return; } }
    };
    el.addEventListener("scroll", on, { passive: true });
    return () => el.removeEventListener("scroll", on);
  }, [doc]);

  // Zooming keeps the spot it was asked about where it is: the pointer for the wheel, else the middle of the window.
  const anchor = useRef<{ x: number; y: number; from: number } | null>(null);
  const fit = useRef(1);
  const zoomTo = useCallback((next: (z: number) => number, at?: { x: number; y: number }) => setZoom((z) => {
    if (z === null) return z;
    const to = next(z);
    const el = scroller.current;
    if (to !== z && el) {
      const r = el.getBoundingClientRect();
      anchor.current = { x: at ? at.x - r.left : el.clientWidth / 2, y: at ? at.y - r.top : el.clientHeight / 2, from: z };
    }
    return to;
  }), []);
  const step = useCallback((d: number, at?: { x: number; y: number }) => zoomTo((z) => {
    const i = d > 0 ? ZOOMS.findIndex((v) => v > z + 0.001) : ZOOMS.findLastIndex((v) => v < z - 0.001);
    return i < 0 ? z : ZOOMS[i];
  }, at), [zoomTo]);
  useLayoutEffect(() => {
    const el = scroller.current;
    const a = anchor.current;
    anchor.current = null;
    if (!el || !a || zoom === null) return;
    const k = zoom / a.from;
    el.scrollLeft = (el.scrollLeft + a.x) * k - a.x;
    el.scrollTop = (el.scrollTop + a.y) * k - a.y;
  }, [zoom]);

  // While a PDF is open, the browser's own zoom keys and Ctrl + wheel zoom the PDF, never the whole page.
  useEffect(() => {
    let last = 0;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      if (Date.now() - last < 70) return;
      last = Date.now();
      step(e.deltaY < 0 ? 1 : -1, { x: e.clientX, y: e.clientY });
    };
    const key = (e: KeyboardEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      if (e.key === "=" || e.key === "+") { e.preventDefault(); step(1); }
      else if (e.key === "-" || e.key === "_") { e.preventDefault(); step(-1); }
      else if (e.key === "0") { e.preventDefault(); zoomTo(() => fit.current); }
    };
    window.addEventListener("wheel", wheel, { passive: false, capture: true });
    window.addEventListener("keydown", key, true);
    return () => { window.removeEventListener("wheel", wheel, true); window.removeEventListener("keydown", key, true); };
  }, [step, zoomTo]);

  return createPortal(
    <div className={`${s.back} ${shut ? s.closing : ""}`} onClick={close}>
      <div className={s.window} onClick={(e) => e.stopPropagation()} role="dialog" aria-label={name} data-testid="pdf-window">
        <div className={s.top}>
          <span className={s.topIcon}><PdfIcon /></span>
          <span className={`${s.title} ${p.name}`} title={name}>{name}</span>
          {doc && <span className={p.pages} data-testid="pdf-at">{at} of {doc.pdf.numPages}</span>}
          <span className={s.spacer} />
          {zoom !== null && <span className={p.zoom}>
            <button className={s.tool} onClick={() => step(-1)} disabled={zoom <= ZOOMS[0]} title="Zoom out" aria-label="Zoom out" data-testid="pdf-zoom-out"><Svg d="M5 12h14" /></button>
            <span className={p.percent} data-testid="pdf-zoom">{Math.round(zoom * 100)}%</span>
            <button className={s.tool} onClick={() => step(1)} disabled={zoom >= ZOOMS.at(-1)!} title="Zoom in" aria-label="Zoom in" data-testid="pdf-zoom-in"><Svg d="M12 5v14M5 12h14" /></button>
          </span>}
          <a className={s.tool} href={url} target="_blank" rel="noopener noreferrer" title="Open in browser" aria-label="Open in browser" data-testid="pdf-browser"><External size={18} /></a>
          <a className={s.tool} href={saveUrl} download={name} title="Save" aria-label="Save" data-testid="pdf-save"><DownloadIcon size={18} /></a>
          <button className={s.tool} onClick={close} title="Close" aria-label="Close"><Cross size={18} /></button>
        </div>
        <div className={s.body}>
          <div ref={scroller} className={p.scroll} data-testid="pdf-pages">
            {failed ? <div className={s.loading}>This PDF could not be opened here. Open it in the browser or save it.</div>
              : !doc || zoom === null ? <div className={s.loading}>Opening…</div>
              : doc.sizes.map((z, i) => <PdfPageView key={i} n={i + 1} doc={doc} size={z} zoom={zoom} root={scroller} />)}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

// One page: its place is kept at its size from the start, and it is drawn only when it comes near the window.
function PdfPageView({ n, doc, size, zoom, root }: { n: number; doc: { pdf: Pdf; lib: Lib }; size: { w: number; h: number }; zoom: number; root: React.RefObject<HTMLDivElement | null> }) {
  const box = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) setNear(true); }, { root: root.current, rootMargin: "800px 0px" });
    if (box.current) io.observe(box.current);
    return () => io.disconnect();
  }, [root]);
  useEffect(() => {
    const el = box.current;
    if (!near || !el) return;
    let off = false;
    let task: { cancel: () => void } | null = null;
    let words: { cancel: () => void } | null = null;
    (async () => {
      const page = await doc.pdf.getPage(n);
      if (off) return;
      const viewport = page.getViewport({ scale: zoom });
      const dpr = window.devicePixelRatio || 1;
      const canvas = document.createElement("canvas");
      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.className = p.canvas;
      const r = page.render({ canvas, viewport, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined });
      task = r;
      await r.promise;
      if (off) return;
      const text = document.createElement("div");
      text.className = `textLayer ${p.text}`;
      text.style.setProperty("--total-scale-factor", String(zoom));
      text.style.setProperty("--scale-factor", String(zoom));
      el.replaceChildren(canvas, text);
      const t = new doc.lib.TextLayer({ textContentSource: page.streamTextContent(), container: text, viewport });
      words = t;
      await t.render();
    })().catch((e) => { if (!off && e?.name !== "RenderingCancelledException") console.error(`pdf: page ${n} could not be drawn`, e?.message); });
    return () => { off = true; task?.cancel(); words?.cancel(); };
  }, [near, zoom, doc, n]);
  return <div ref={box} className={p.page} style={{ width: size.w * zoom, height: size.h * zoom }} data-page={n} data-testid="pdf-page" />;
}

function Svg({ d }: { d: string }) {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden><path d={d} /></svg>;
}
function PdfIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M14 3.5H7.5A2 2 0 0 0 5.5 5.5v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8z" /><path d="M14 3.5V8h4.5" /><path d="M9 13h6M9 16.5h4" />
    </svg>
  );
}
