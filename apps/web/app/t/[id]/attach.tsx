"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { FileRef } from "./types";
import type { Dictate } from "./dictate";
import { PersonalError } from "@/lib/report.mjs";
import { createPortal } from "react-dom";
import { useClosing } from "@/components/use-escape";
import { Chevron, Cross as CloseIcon, DownloadIcon, External } from "@/components/icons";
import { FRAME_SANDBOX, frameDoc } from "@/lib/page-frame.mjs";
import { PdfWindow } from "./pdf-window";
import { useFrameStays } from "@/components/frame-stays";
import s from "./attach.module.css";
import { Install } from "./approvals";

// Things attached to a message before it is sent: pictures, files, video, a voice note. They are uploaded when the
// message is sent, into the sender's own folder at this table, and the message carries what each one is.

export type Pending = { id: string; file: File; kind: FileRef["kind"]; preview: string | null };
export type Uploaded = { path: string; name: string; mime: string; size: number; url: string };

const MAX_BYTES = 25 * 1024 * 1024;
const MAX_FILES = 10;
const kindOf = (mime: string): FileRef["kind"] => (mime.startsWith("image/") ? "image" : mime.startsWith("video/") ? "video" : mime.startsWith("audio/") ? "audio" : "file");
// Code and plain-text files of every kind (the same list the connection uses for what its AIs attach). Uploaded as text
// whatever the browser calls them (Windows calls a .ts file a video), so they reach the AIs as files and open as text.
const TEXT = /(\.(txt|text|log|md|markdown|rst|adoc|tex|bib|csv|tsv|json|jsonl|ndjson|geojson|ipynb|ya?ml|toml|ini|cfg|conf|env\.example|properties|xml|xsd|xsl|plist|sql|graphql|gql|prisma|proto|js|mjs|cjs|jsx|ts|mts|cts|tsx|vue|svelte|astro|py|pyi|rb|go|rs|java|kt|kts|scala|groovy|gradle|swift|m|mm|c|h|cc|cpp|cxx|hpp|hh|cs|fs|vb|php|pl|pm|r|jl|lua|dart|ex|exs|erl|hs|clj|elm|ml|nim|zig|sol|v|sv|vhd|asm|s|sh|bash|zsh|fish|ps1|psm1|bat|cmd|awk|sed|css|scss|sass|less|styl|lock|diff|patch|srt|vtt|ics|vcf)|(^|[\/])(dockerfile|makefile|procfile|gemfile|rakefile|vagrantfile|readme|license|changelog|\.gitignore|\.gitattributes|\.dockerignore|\.editorconfig|\.prettierrc|\.eslintrc|\.npmrc|\.nvmrc))$/i;
export const mimeFor = (name: string, type: string) =>
  TEXT.test(name) && !/^text\/|^application\/(json|xml)/.test(type) ? "text/plain" : type || "application/octet-stream";
// A name that is safe as part of a storage path and still reads as itself.
const safe = (name: string) => name.normalize("NFKD").replace(/[^A-Za-z0-9._ -]/g, "_").replace(/\s+/g, " ").trim().slice(0, 120) || "file";
export const bytes = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(n >= 10485760 ? 0 : 1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`);

export function useAttach(supabase: SupabaseClient, tableId: string, folder: string) {
  const [pending, setPending] = useState<Pending[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const rec = useRef<{ r: MediaRecorder; chunks: Blob[]; stream: MediaStream; tick: ReturnType<typeof setInterval> } | null>(null);

  const add = useCallback((list: FileList | File[] | null) => {
    if (!list) return;
    // Taken now: the browser empties the list it handed over as soon as the box is cleared or the drop ends.
    const files = Array.from(list);
    if (!files.length) return;
    setError("");
    setPending((prev) => {
      const next = [...prev];
      for (const file of files) {
        if (next.length >= MAX_FILES) { setError(`Up to ${MAX_FILES} things in one message.`); break; }
        if (file.size > MAX_BYTES) { setError(`"${file.name}" is over 25 MB, which is the most one attachment can be.`); continue; }
        if (file.size === 0) continue;
        const kind = kindOf(mimeFor(file.name, file.type || ""));
        next.push({ id: crypto.randomUUID(), file, kind, preview: kind === "image" ? URL.createObjectURL(file) : null });
      }
      return next;
    });
  }, []);
  const remove = useCallback((id: string) => setPending((prev) => {
    const gone = prev.find((p) => p.id === id);
    if (gone?.preview) URL.revokeObjectURL(gone.preview);
    return prev.filter((p) => p.id !== id);
  }), []);
  const clear = useCallback(() => setPending((prev) => { for (const p of prev) if (p.preview) URL.revokeObjectURL(p.preview); return []; }), []);

  // Sends every pending thing to storage and says where each went. Nothing is kept if one of them fails.
  const upload = useCallback(async (): Promise<Uploaded[] | null> => {
    if (!pending.length) return [];
    setBusy(true);
    setError("");
    const done: Uploaded[] = [];
    try {
      for (const p of pending) {
        const path = `${tableId}/${folder}/${crypto.randomUUID()}-${safe(p.file.name)}`;
        const mime = mimeFor(p.file.name, p.file.type || "");
        // Sent under its right type: storage takes a file's own type over the one it is told.
        const up = await supabase.storage.from("attachments").upload(path, p.file.slice(0, p.file.size, mime), { contentType: mime, upsert: false });
        if (up.error) throw new PersonalError(`"${p.file.name}" could not be uploaded.`);
        // The address an AI at this table fetches it from. People are shown a fresh one each time they look.
        const signed = await supabase.storage.from("attachments").createSignedUrl(path, 60 * 60 * 24);
        if (signed.error || !signed.data?.signedUrl) throw new PersonalError(`"${p.file.name}" could not be uploaded.`);
        done.push({ path, name: p.file.name.slice(0, 200), mime, size: p.file.size, url: signed.data.signedUrl });
      }
      return done;
    } catch (e) {
      if (done.length) await supabase.storage.from("attachments").remove(done.map((d) => d.path)).catch(() => {});
      setError(e instanceof Error ? e.message : "That could not be uploaded.");
      return null;
    } finally {
      setBusy(false);
    }
  }, [pending, supabase, tableId, folder]);

  // A voice note: the microphone, recorded here, attached like any file.
  const stopRecording = useCallback((keep = true) => {
    const cur = rec.current;
    if (!cur) return;
    rec.current = null;
    clearInterval(cur.tick);
    cur.r.onstop = () => {
      cur.stream.getTracks().forEach((t) => t.stop());
      if (keep && cur.chunks.length) {
        const type = cur.r.mimeType || "audio/webm";
        const ext = type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : "webm";
        const at = new Date();
        const name = `Voice note ${at.getHours() % 12 || 12}.${String(at.getMinutes()).padStart(2, "0")} ${at.getHours() < 12 ? "am" : "pm"}.${ext}`;
        add([new File(cur.chunks, name, { type: type.split(";")[0] })]);
      }
    };
    try { cur.r.stop(); } catch { cur.stream.getTracks().forEach((t) => t.stop()); }
    setRecording(false);
    setSeconds(0);
  }, [add]);
  const asking = useRef(false);
  const startRecording = useCallback(async () => {
    if (rec.current || asking.current) return;
    setError("");
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") return setError("This browser cannot record sound.");
    asking.current = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      asking.current = false;
      const r = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      r.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      r.start();
      const tick = setInterval(() => setSeconds((n) => { if (n >= 599) { stopRecording(true); return 0; } return n + 1; }), 1000);
      rec.current = { r, chunks, stream, tick };
      setRecording(true);
    } catch {
      asking.current = false;
      setError("The microphone is not allowed here. Allow it for this site in your browser, then try again.");
    }
  }, [stopRecording]);
  useEffect(() => () => { if (rec.current) { clearInterval(rec.current.tick); rec.current.stream.getTracks().forEach((t) => t.stop()); } }, []);

  return { pending, add, remove, clear, upload, busy, error, setError, recording, seconds, startRecording, stopRecording };
}
export type Attach = ReturnType<typeof useAttach>;

const Clip = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M20 11.500l-8.300 8.300a5 5 0 0 1-7.100-7.100l8.500-8.500a3.300 3.300 0 0 1 4.700 4.700l-8.500 8.500a1.700 1.700 0 0 1-2.400-2.400l7.800-7.800" />
  </svg>
);
const Mic = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.500 11a6.500 6.500 0 0 0 13 0M12 17.500V21" />
  </svg>
);

const Cross = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
);
const Stop = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="2.500" /></svg>
);

// The two buttons beside the message box: attach, and the microphone. With dictation (`talk`), the microphone writes what
// is said into the box; without it, it records a voice note.
export function AttachButtons({ a, disabled, talk }: { a: Attach; disabled?: boolean; talk?: Dictate }) {
  const input = useRef<HTMLInputElement>(null);
  const clock = `${Math.floor(a.seconds / 60)}:${String(a.seconds % 60).padStart(2, "0")}`;
  return (
    <div className={s.buttons}>
      <input ref={input} type="file" multiple hidden data-testid="attach-input" onChange={(e) => { a.add(e.target.files); e.target.value = ""; }} />
      {a.recording ? (
        <>
          <span className={s.recording} role="status"><i className={s.recDot} />{clock}</span>
          <button type="button" className={s.icon} onClick={() => a.stopRecording(false)} aria-label="Throw the recording away" title="Throw away"><Cross /></button>
          <button type="button" className={`${s.icon} ${s.iconOn}`} onClick={() => a.stopRecording(true)} aria-label="Stop and attach the recording" title="Stop and attach" data-testid="attach-stop"><Stop /></button>
        </>
      ) : (
        <>
          <button type="button" className={s.icon} disabled={disabled} onClick={() => input.current?.click()} aria-label="Attach a picture, a file or a video" title="Attach" data-testid="attach-button"><Clip /></button>
          {talk?.mode
            // Talking: the same button, lit, with a small wave over it while it listens, as in Claude's own app. Pressed
            // again, it stops and the last words settle into the box.
            ? <span className={s.talkAt}>
                {talk.needs && <span className={s.talkAsk} data-testid="talk-install"><Install card={talk.needs} onAnswer={(allow, always) => { void talk.answerNeeds(allow, always); }} /></span>}
                {(talk.on || talk.busy) && !talk.needs && <span className={s.wave} aria-hidden data-testid="talk-wave">{talk.levels.map((l, i) => <i key={i} style={{ "--l": talk.busy ? 0 : l } as React.CSSProperties} />)}</span>}
                <button type="button" className={`${s.icon} ${talk.on || talk.busy ? s.talkOn : ""} ${talk.busy ? s.talkBusy : ""}`} disabled={disabled || talk.busy}
                  onClick={talk.on ? talk.stop : talk.start} aria-pressed={talk.on} aria-label={talk.on ? "Stop talking" : talk.busy ? "Writing out the last words" : "Talk to write"}
                  title={talk.on ? "Stop" : "Talk to write"} data-testid={talk.on ? "talk-stop" : talk.busy ? "talk-busy" : "talk"}><Mic /></button>
              </span>
            : <button type="button" className={s.icon} disabled={disabled} onClick={a.startRecording} aria-label="Record a voice note" title="Record a voice note" data-testid="attach-record"><Mic /></button>}
        </>
      )}
    </div>
  );
}

// What is waiting to go with the message.
export function AttachTray({ a }: { a: Attach }) {
  // One taken off is shown leaving first, and only then dropped from what is waiting.
  const [leaving, setLeaving] = useState<string[]>([]);
  if (!a.pending.length && !a.error) return null;
  return (
    <div className={`${s.tray} ${a.busy ? s.trayBusy : ""}`} data-testid="attach-tray">
      {a.pending.map((p) => (
        <div key={p.id} className={`${s.chip} ${leaving.includes(p.id) ? s.chipOut : ""}`}
          onAnimationEnd={(e) => { if (e.target === e.currentTarget && leaving.includes(p.id)) { setLeaving((l) => l.filter((id) => id !== p.id)); a.remove(p.id); } }}>
          {p.preview ? <img className={s.thumb} src={p.preview} alt="" /> : <span className={s.kind}>{p.kind === "audio" ? "Voice" : p.kind === "video" ? "Video" : "File"}</span>}
          <span className={s.chipName}>{p.file.name}</span>
          <span className={s.chipSize}>{bytes(p.file.size)}</span>
          <button type="button" className={s.chipRemove} onClick={() => setLeaving((l) => [...l, p.id])} aria-label={`Remove ${p.file.name}`}><Cross /></button>
        </div>
      ))}
      {a.busy && <span className={s.note} role="status"><i />Uploading…</span>}
      {a.error && <span className={s.error} role="alert">{a.error}</span>}
    </div>
  );
}

// Drop and paste, for whatever box wraps the composer. While files are held over it the box is marked, so the
// stylesheet can show where they will land; the mark is the element's own, not state, so nothing redraws.
export function dropHandlers(a: Attach) {
  return {
    onDragOver: (e: React.DragEvent<HTMLElement>) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); e.currentTarget.dataset.drop = "1"; } },
    onDragLeave: (e: React.DragEvent<HTMLElement>) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) delete e.currentTarget.dataset.drop; },
    onDrop: (e: React.DragEvent<HTMLElement>) => { delete e.currentTarget.dataset.drop; if (e.dataTransfer.files.length) { e.preventDefault(); a.add(e.dataTransfer.files); } },
    onPaste: (e: React.ClipboardEvent) => {
      if (!e.clipboardData.files.length) return;
      a.add(e.clipboardData.files);
      if (!e.clipboardData.getData("text/plain")) e.preventDefault();
    },
  };
}

// Files held anywhere over the page: the whole page dims and blurs under a card saying they can be let go, as other
// sites do, and they are attached wherever they are dropped. A drop on the box itself is taken by the box first.
const UpArrow = () => (
  <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 16V4M6.5 9.500L12 4l5.500 5.500M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
  </svg>
);
export function DropOverlay({ add, off }: { add: Attach["add"]; off?: boolean }) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (off) { setOn(false); return; }
    // Entering a child of the page fires before leaving its parent, so a count says when the files really left.
    let depth = 0;
    const files = (e: DragEvent) => !!e.dataTransfer && Array.from(e.dataTransfer.types).includes("Files");
    const enter = (e: DragEvent) => { if (!files(e)) return; depth++; setOn(true); };
    const over = (e: DragEvent) => { if (!files(e)) return; e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = "copy"; };
    const leave = (e: DragEvent) => { if (!files(e)) return; depth = Math.max(0, depth - 1); if (!depth) setOn(false); };
    const drop = (e: DragEvent) => {
      if (!files(e)) return;
      depth = 0;
      setOn(false);
      if (e.defaultPrevented) return;
      e.preventDefault();
      add(e.dataTransfer?.files ?? null);
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
    };
  }, [add, off]);
  return (
    <div className={s.dropOverlay} data-on={on ? "" : undefined} data-testid="drop-overlay" aria-hidden={!on}>
      <div className={s.dropCard}>
        <span className={s.dropIcon}><UpArrow /></span>
        <strong>Drop to attach</strong>
        <span>Pictures, videos, voice notes or any file, up to 25 MB each</span>
      </div>
    </div>
  );
}

// Addresses to show attachments by, asked for once per file and kept for the life of the page.
const shown = new Map<string, { url: string; until: number }>();
function useShown(supabase: SupabaseClient, files: FileRef[]) {
  const [, bump] = useState(0);
  // Each address lasts an hour and is kept for fifty minutes; looking again every ten keeps every picture showing on
  // a page left open all day, where before they all broke after the first hour.
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 10 * 60 * 1000);
    return () => clearInterval(t);
  }, []);
  const key = files.map((f) => f.path).join("|");
  useEffect(() => {
    const need = files.filter((f) => { const have = shown.get(f.path); return !have || have.until < Date.now(); }).map((f) => f.path);
    if (!need.length) return;
    let off = false;
    supabase.storage.from("attachments").createSignedUrls(need, 3600).then(({ data }) => {
      if (off || !data) return;
      for (const d of data) if (d.path && d.signedUrl) shown.set(d.path, { url: d.signedUrl, until: Date.now() + 50 * 60 * 1000 });
      bump((n) => n + 1);
    });
    return () => { off = true; };
  }, [key, supabase, tick]);
  return (path: string) => shown.get(path)?.url ?? null;
}

// What a message carries, shown under its words: pictures as pictures, sound and video to play, files to open.
// A message sent with files and no words is stored with the files' names as its words (a message is never empty):
// shown, it is only the files, and the names appear only when a file is saved.
export function onlyFileNames(body: string | null | undefined, files?: { name: string }[] | null) {
  if (!files?.length) return false;
  const names = files.map((f) => f.name).join(", ");
  const words = (body ?? "").trim();
  return !words || words === names || words === names.slice(0, 500);
}

export function Files({ supabase, files }: { supabase: SupabaseClient; files?: FileRef[] | null }) {
  const list = files ?? [];
  const at = useShown(supabase, list);
  const [open, setOpen] = useState<number | null>(null);
  const [pdf, setPdf] = useState<FileRef | null>(null);
  if (!list.length) return null;
  // Everything that can be read on the site opens there: a PDF in its own window, like a handout; pictures, pages and
  // text in one viewer the arrows go through.
  const pictures = list.filter((f) => { const as = shownAs(f); return as !== null && as !== "pdf"; });
  return (
    <div className={s.files} data-testid="files">
      {list.map((f) => {
        const url = at(f.path);
        if (f.kind === "image") return url
          ? <button key={f.id} type="button" className={s.picture} onClick={() => setOpen(pictures.indexOf(f))} aria-label={`Open ${f.name}`} data-testid="picture"><img src={url} alt={f.name} loading="lazy" /></button>
          : <span key={f.id} className={s.loading}>{f.name}</span>;
        if (f.kind === "video") return url ? <video key={f.id} className={s.video} src={url} controls preload="metadata" /> : <span key={f.id} className={s.loading}>{f.name}</span>;
        if (f.kind === "audio") return (
          <div key={f.id} className={s.audio}>
            <span className={s.audioName}>{f.name}</span>
            {url ? <audio src={url} controls preload="metadata" /> : <span className={s.loading}>…</span>}
          </div>
        );
        if (shownAs(f)) return (
          <button key={f.id} type="button" className={s.file} onClick={() => (shownAs(f) === "pdf" ? setPdf(f) : setOpen(pictures.indexOf(f)))} aria-label={`Open ${f.name}`} data-testid="file-open">
            <span className={s.fileName}>{f.name}</span>
            <span className={s.fileSize}>{bytes(f.size)}</span>
          </button>
        );
        return (
          <a key={f.id} className={s.file} href={url ? downloading(url, f.name) : undefined} download={f.name}>
            <span className={s.fileName}>{f.name}</span>
            <span className={s.fileSize}>{bytes(f.size)}</span>
          </a>
        );
      })}
      {pdf && at(pdf.path) && <PdfWindow url={at(pdf.path)!} saveUrl={downloading(at(pdf.path)!, pdf.name)} name={pdf.name} onClose={() => setPdf(null)} />}
      {open !== null && pictures[open] && (
        <Viewer pictures={pictures} at={at} index={open} onPick={setOpen} onClose={() => setOpen(null)} />
      )}
    </div>
  );
}

// How a file opens on the site: a picture zooms, a PDF opens in its own window (pdf-window.tsx), a page runs in the locked frame
// handouts use, and text reads as text. Anything else (a Word file, a zip) is saved instead.
export function shownAs(f: { name: string; mime: string; kind: FileRef["kind"] }): "image" | "pdf" | "page" | "text" | null {
  if (f.kind === "image") return "image";
  if (f.mime === "application/pdf" || /\.pdf$/i.test(f.name)) return "pdf";
  if (f.mime === "text/html" || /\.html?$/i.test(f.name)) return "page";
  if (f.mime.startsWith("text/") || f.mime === "application/json" || TEXT.test(f.name)) return "text";
  return null;
}

// A page or text file read from storage, once per opening.
function useText(url: string | null) {
  const [text, setText] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!url) return;
    let off = false;
    setText(null); setFailed(false);
    fetch(url).then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status))))).then((t) => { if (!off) setText(t.slice(0, 2_000_000)); }, (e) => {
      if (off) return;
      console.error("attachment: could not be read", e?.message);
      setFailed(true);
    });
    return () => { off = true; };
  }, [url]);
  return { text, failed };
}

function Opened({ f, url }: { f: FileRef; url: string }) {
  const as = shownAs(f);
  const { text, failed } = useText(as === "page" || as === "text" ? url : null);
  const [key] = useState(() => crypto.randomUUID());
  const frame = useRef<HTMLIFrameElement>(null);
  const doc = useMemo(() => (text === null ? null : frameDoc(text, { key, me: "" })), [text, key]);
  const stays = useFrameStays(frame, key, doc);
  if (as === "image") return <Zoomable key={f.path} url={url} name={f.name} />;
  if (failed) return <p className={s.viewerNote} onClick={(e) => e.stopPropagation()}>This file could not be opened here. Save it or open it in the browser.</p>;
  if (text === null) return <p className={s.viewerNote}>Opening...</p>;
  if (as === "page") return <iframe key={`${f.path}-${stays.again}`} ref={frame} onLoad={stays.loaded} className={s.viewerSheet} sandbox={FRAME_SANDBOX} srcDoc={doc ?? ""} referrerPolicy="no-referrer" title={f.name} data-testid="viewer-page" onClick={(e) => e.stopPropagation()} />;
  return <div className={`${s.viewerSheet} ${s.viewerText}`} data-testid="viewer-text" onClick={(e) => e.stopPropagation()}>{text}</div>;
}

// A stored file's address that saves it instead of opening it: the storage server sends it as a download by name.
function downloading(url: string, name: string) {
  return `${url}${url.includes("?") ? "&" : "?"}download=${encodeURIComponent(name)}`;
}

// An opened picture that zooms like any picture viewer: a press zooms in on the spot pressed (to its full size, at least
// twice), a drag moves it around, a press zooms back out, and the wheel zooms in steps on the spot under the pointer.
const MAX_ZOOM = 8;
function Zoomable({ url, name }: { url: string; name: string }) {
  const img = useRef<HTMLImageElement>(null);
  const [view, setView] = useState({ s: 1, x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const press = useRef<{ x: number; y: number; ox: number; oy: number; moved: boolean } | null>(null);
  // Screen units per CSS pixel of the picture as drawn at fit size (the site zooms itself on wide screens).
  const unit = () => { const el = img.current!; return el.getBoundingClientRect().width / (el.offsetWidth * view.s) || 1; };
  // Never lets the picture leave a gap at an edge it could cover.
  const kept = (s: number, x: number, y: number) => {
    const el = img.current!;
    const room = el.parentElement!.getBoundingClientRect();
    const k = unit();
    const mx = Math.max(0, (el.offsetWidth * s - room.width / k) / 2);
    const my = Math.max(0, (el.offsetHeight * s - room.height / k) / 2);
    return { s, x: Math.min(mx, Math.max(-mx, x)), y: Math.min(my, Math.max(-my, y)) };
  };
  // Zooms to `s`, keeping the point under the pointer where it is.
  const zoomAt = (s: number, cx: number, cy: number) => {
    const el = img.current!;
    const r = el.getBoundingClientRect();
    const k = unit();
    const ux = (cx - (r.left + r.width / 2)) / k / view.s;
    const uy = (cy - (r.top + r.height / 2)) / k / view.s;
    const next = Math.min(MAX_ZOOM, Math.max(1, s));
    setView(next === 1 ? { s: 1, x: 0, y: 0 } : kept(next, view.x + (view.s - next) * ux, view.y + (view.s - next) * uy));
  };
  const full = () => { const el = img.current!; return Math.min(MAX_ZOOM, Math.max(2, el.naturalWidth / el.offsetWidth)); };
  return (
    <img
      ref={img}
      className={s.viewerPicture}
      src={url}
      alt={name}
      draggable={false}
      data-testid="viewer-picture"
      data-zoom={view.s.toFixed(2)}
      data-state={view.s > 1 ? (dragging ? "dragging" : "zoomed") : undefined}
      style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.s})` }}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        press.current = { x: e.clientX, y: e.clientY, ox: view.x, oy: view.y, moved: false };
      }}
      onPointerMove={(e) => {
        const p = press.current;
        if (!p) return;
        if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > 4) p.moved = true;
        if (!p.moved || view.s === 1) return;
        setDragging(true);
        const k = unit();
        setView(kept(view.s, p.ox + (e.clientX - p.x) / k, p.oy + (e.clientY - p.y) / k));
      }}
      onPointerUp={(e) => {
        const p = press.current;
        press.current = null;
        setDragging(false);
        if (!p || p.moved) return;
        if (view.s > 1) setView({ s: 1, x: 0, y: 0 });
        else zoomAt(full(), e.clientX, e.clientY);
      }}
      onPointerCancel={() => { press.current = null; setDragging(false); }}
      onWheel={(e) => zoomAt(view.s * Math.exp(-e.deltaY * 0.0025), e.clientX, e.clientY)}
    />
  );
}

// A picture or file opened on the site, over everything, as large as the screen allows: the arrows (and the keys) go through the
// message's other pictures, Escape or a press outside it closes it, and it can be saved from here.
function Viewer({ pictures, at, index, onPick, onClose }: {
  pictures: FileRef[]; at: (path: string) => string | null; index: number; onPick: (i: number) => void; onClose: () => void;
}) {
  const [shut, close] = useClosing(onClose);
  const f = pictures[index];
  const url = at(f.path);
  const many = pictures.length > 1;
  const go = useCallback((d: number) => onPick((index + d + pictures.length) % pictures.length), [index, pictures.length, onPick]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); close(); }
      else if (many && e.key === "ArrowRight") go(1);
      else if (many && e.key === "ArrowLeft") go(-1);
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [close, go, many]);
  return createPortal(
    <div className={`${s.viewer}${shut ? ` ${s.viewerShut}` : ""}`} onClick={close} role="dialog" aria-modal="true" aria-label={f.name} data-testid="viewer">
      <div className={s.viewerBar} onClick={(e) => e.stopPropagation()}>
        <span className={s.viewerName}>{f.name}{many && <span className={s.viewerCount}>{index + 1} of {pictures.length}</span>}</span>
        {url && <a className={s.viewerTool} href={url} target="_blank" rel="noopener noreferrer" aria-label="Open in browser" title="Open in browser" data-testid="viewer-browser"><External size={18} /></a>}
        {url && <a className={s.viewerTool} href={downloading(url, f.name)} download={f.name} aria-label="Save" title="Save" data-testid="viewer-save"><DownloadIcon size={18} /></a>}
        <button type="button" className={s.viewerTool} onClick={close} aria-label="Close" title="Close" data-testid="viewer-close"><CloseIcon size={18} /></button>
      </div>
      {url && <Opened key={f.path} f={f} url={url} />}
      {many && <>
        <button type="button" className={`${s.viewerTool} ${s.viewerPrev}`} onClick={(e) => { e.stopPropagation(); go(-1); }} aria-label="Previous" data-testid="viewer-prev"><Chevron size={20} /></button>
        <button type="button" className={`${s.viewerTool} ${s.viewerNext}`} onClick={(e) => { e.stopPropagation(); go(1); }} aria-label="Next" data-testid="viewer-next"><Chevron size={20} /></button>
      </>}
    </div>,
    document.body,
  );
}
