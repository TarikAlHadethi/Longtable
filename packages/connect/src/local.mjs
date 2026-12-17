import { fork } from "node:child_process";
import { createServer } from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { release, tmpdir } from "node:os";
import { mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Terminal } from "./terminal.mjs";
import { card, grant, NeedsInstall } from "./installs.mjs";
import { openFile } from "./editor.mjs";
import { undoRuns } from "./undo.mjs";
import { isSecretName, refused } from "./pointed.mjs";

// A path from an answer, as the file it names in the folder their AI works in: written relative to it or whole, it must
// be a file inside that folder after links are followed, and never one that is never opened (keys, .env and the like).
export function fileToOpen(seat, path) {
  const root = seat?.folder;
  if (!root || typeof path !== "string" || !path || path.length > 1000 || /[\0\r\n]/.test(path)) return null;
  try {
    const top = realpathSync.native(root);
    const file = realpathSync.native(isAbsolute(path) ? path : resolve(top, path));
    const rel = relative(top, file);
    if (!rel || rel.startsWith("..") || isAbsolute(rel)) return null;
    if (refused(file) || rel.split(/[\\/]/).some((p) => isSecretName(p) || p === ".git")) return null;
    return statSync(file).isFile() ? file : null;
  } catch { return null; }
}


// The bridge: a small server on this computer only (127.0.0.1), which the person's own Longtable page reaches
// directly, for their terminal. Nothing sent through it passes through Longtable, so a password typed into the terminal
// stays on this computer.
// Who may use it: a page on Longtable's own address (the browser says which site a request comes from, and no site can
// pretend), sent to this computer by name (so a web address made to point here cannot reach it), carrying the key of a
// table whose Longtable says this connection may serve it (runner_local: only their own full Claude Code, which can
// already run commands here with their approval). Each table has its own key, handed only to its own person.

// Which system the shell runs on, so the page's terminal draws as that system's terminal does (ConPTY on Windows).
const SYSTEM = { platform: process.platform, build: Number(release().split(".")[2]) || 0 };

export function bridgeKey() { return randomBytes(24).toString("base64url"); }

const same = (a, b) => typeof a === "string" && typeof b === "string" && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

// A request from Longtable's own page, sent to this computer by name.
export function fromPage({ host, origin }, { port, app }) {
  return (host === `127.0.0.1:${port}` || host === `localhost:${port}`) && !!origin && origin === app;
}
// And carrying the table's key.
export const keyOk = (auth, key) => !!key && same(String(auth || "").replace(/^Bearer /, ""), key);

// The bridge in a process of its own (bridge.mjs), so nothing the connection does in its own process (a git fetch,
// listing processes) ever holds up what the person types. It is told each table's key at start and whether this
// computer may serve that table after; it ends with the connection. A bridge started again asks for the port it had, so
// a page already open keeps reaching it. Resolves to { port, child, allow(table, on), close }.
export function forkBridge({ app, seats, home, port = 0, onWake = () => {} }) {
  return new Promise((ok, fail) => {
    const child = fork(fileURLToPath(new URL("./bridge.mjs", import.meta.url)), [], { stdio: ["ignore", "ignore", "ignore", "ipc"], windowsHide: true });
    child.once("error", fail);
    child.once("exit", (code) => fail(new Error(`the bridge stopped as it started (${code})`)));
    // The page saying its person just sent something: the connection looks for the work at once.
    child.on("message", (m) => { if (m?.wake) onWake(); });
    child.once("message", (m) => {
      if (!m?.port) return fail(new Error(m?.error || "the bridge did not say where it listens"));
      ok({
        port: m.port,
        child,
        allow: (table, on) => { if (child.connected) child.send({ allow: { table, on } }); },
        // Letting go is enough: the bridge closes its terminals and ends when the connection lets go of it.
        close: () => { try { child.disconnect(); } catch { /* gone already */ } },
      });
    });
    child.send({ start: { app, home, port, seats: seats.map((s) => ({ table_id: s.table_id, terminalFolder: s.terminalFolder, folder: s.terminalFolder && s.terminalFolder !== home ? s.terminalFolder : null, local: { key: s.local.key, allowed: false } })) } });
  });
}

export function startBridge({ app, seats, home, log, port = 0, onWake = () => {} }) {
  const origin = new URL(app).origin;
  // Each table's terminals, as many as the person opens (tabs on their page), by a name the page gives each.
  const terms = new Map(); // "<table>:<terminal>" -> { term, listeners, id }
  const termId = (url) => { const id = url.searchParams.get("id") || "1"; if (!/^[A-Za-z0-9_-]{1,40}$/.test(id)) throw new Error("not a terminal"); return id; };
  const termFor = (seat, id) => {
    const key = `${seat.table_id}:${id}`;
    let t = terms.get(key);
    if (!t) {
      if ([...terms.keys()].filter((k) => k.startsWith(`${seat.table_id}:`)).length >= 30) throw new Error("thirty terminals are open already");
      const listeners = new Set();
      t = { id, listeners, term: new Terminal(seat.terminalFolder || home, (e) => { for (const l of listeners) l(e); }) };
      terms.set(key, t);
    }
    return t;
  };
  const cors = { "Access-Control-Allow-Origin": origin, Vary: "Origin", "Access-Control-Allow-Headers": "authorization, content-type",
    "Access-Control-Allow-Methods": "GET, POST", "Access-Control-Allow-Private-Network": "true", "Access-Control-Max-Age": "600" };
  const send = (res, status, body) => { res.writeHead(status, { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" }); res.end(JSON.stringify(body)); };
  const body = (req) => new Promise((ok, fail) => {
    let s = "";
    req.setEncoding("utf8");
    req.on("data", (d) => { s += d; if (s.length > 64 * 1024) { fail(new Error("too much")); req.destroy(); } });
    req.on("end", () => { try { ok(s ? JSON.parse(s) : {}); } catch { fail(new Error("not JSON")); } });
    req.on("error", fail);
  });
  // A body of bytes, up to `cap`.
  const raw = (req, cap) => new Promise((ok, fail) => {
    const parts = [];
    let n = 0;
    req.on("data", (d) => { n += d.length; if (n > cap) { fail(new Error("too long")); req.destroy(); } else parts.push(d); });
    req.on("end", () => ok(Buffer.concat(parts)));
    req.on("error", fail);
  });
  // A stream of lines of JSON, kept open with a blank line now and then.
  const stream = (req, res, first, add, remove) => {
    res.writeHead(200, { ...cors, "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" });
    const write = (e) => { res.write(`${JSON.stringify(e)}\n`); };
    const beat = setInterval(() => res.write("\n"), 15000);
    if (first) write(first);
    const done = () => { clearInterval(beat); remove(write); };
    req.on("close", done);
    // A program it needs and may not fetch yet: the page shows the card that asks for it, in place.
    return Promise.resolve(add(write)).catch((e) => { write(e instanceof NeedsInstall ? { needs: card(e.feature) } : { error: e.message }); res.end(); });
  };

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://127.0.0.1");
      const port = server.address().port;
      const seat = seats.find((s) => s.table_id === url.searchParams.get("t") && !s.gone && s.local?.allowed);
      if (!fromPage(req.headers, { port, app: origin })) { res.writeHead(403); return res.end(); }
      if (req.method === "OPTIONS") { res.writeHead(204, cors); return res.end(); }
      if (!seat || !keyOk(req.headers.authorization, seat.local.key)) {
        return send(res, 401, { error: "not yours" });
      }
      const path = url.pathname;
      // The terminal: what it printed so far, then everything it prints. Opening it starts the shell at the page's size.
      // Which terminals this table has running, so a page opened later shows them all as tabs.
      if (req.method === "GET" && path === "/terms") {
        return send(res, 200, [...terms.entries()].filter(([k, t]) => k.startsWith(`${seat.table_id}:`) && t.term.proc).map(([, t]) => ({ id: t.id })));
      }
      if (req.method === "GET" && path === "/term") {
        const t = termFor(seat, termId(url));
        return stream(req, res, { data: t.term.text, all: true, os: SYSTEM }, async (w) => { t.listeners.add(w); await t.term.open(url.searchParams.get("cols"), url.searchParams.get("rows")); },
          (w) => t.listeners.delete(w));
      }
      if (req.method !== "POST") return send(res, 404, { error: "nothing here" });
      // Sent the moment its person presses Send: no waiting for the next look at the table.
      if (path === "/wake") { onWake(); return send(res, 200, { ok: true }); }
      // Talking into the message box: a short recording in, its words out, heard on this computer.
      if (path === "/hear") {
        const audio = await raw(req, 12 * 1024 * 1024);
        const dir = mkdtempSync(join(tmpdir(), "lt-hear-"));
        try {
          const file = join(dir, "said.webm");
          writeFileSync(file, audio);
          const { hearLines } = await import("./media.mjs");
          const lines = await hearLines(file, Number(url.searchParams.get("from")) || 0);
          return send(res, 200, { lines, text: lines.map((l) => l.text).join(" ").replace(/\s+/g, " ").trim() });
        } catch (e) {
          if (e instanceof NeedsInstall) return send(res, 409, { needs: card(e.feature) });
          throw e;
        } finally { rmSync(dir, { recursive: true, force: true }); }
      }
      const b = await body(req);
      // Keys as typed, or a whole command from the chat's "!".
      if (path === "/term") { const t = termFor(seat, termId(url)).term; await (typeof b.line === "string" ? t.run(b.line) : t.write(b.data)); return send(res, 200, { ok: true }); }
      if (path === "/term/size") { termFor(seat, termId(url)).term.resize(b.cols, b.rows); return send(res, 200, { ok: true }); }
      // The person said yes on the card shown in the page (the terminal, talking into the box): allowed here, once or
      // always, and the page asks again.
      if (path === "/install") {
        if (!["recordings", "terminal"].includes(b.feature)) return send(res, 400, { error: "not something the page installs" });
        grant(b.feature, b.always === true);
        return send(res, 200, { ok: true });
      }
      // A file named in an answer, pressed: opened in their editor at the line, but only a file inside the folder their AI
      // works in (or the terminal's), never a secret, never a folder, never outside it however the path is written.
      if (path === "/open") {
        const file = fileToOpen(seat, b.path);
        if (!file) return send(res, 404, { error: "That file is not in your folder on this computer." });
        const line = Number.isInteger(b.line) && b.line > 0 && b.line < 1e7 ? b.line : null;
        openFile(file, line);
        return send(res, 200, { ok: true });
      }
      // A chat rewound with "undo its changes": what their own AI changed in their folder on those requests goes back,
      // file by file, only where the file still holds what it left (undo.mjs). Only in the folder their AI works in.
      if (path === "/undo") {
        if (!seat.folder) return send(res, 404, { error: "Nothing was changed in a folder on this computer." });
        const jobs = Array.isArray(b.jobs) ? b.jobs.slice(0, 200) : [];
        return send(res, 200, undoRuns(seat.folder, jobs));
      }
      // A terminal's tab closed: that shell ends, as closing a tab in a terminal app does.
      if (path === "/term/close") { const key = `${seat.table_id}:${termId(url)}`; terms.get(key)?.term.stop(); terms.delete(key); return send(res, 200, { ok: true }); }
      return send(res, 404, { error: "nothing here" });
    } catch (e) {
      log(`bridge: ${e.message}`);
      if (!res.headersSent) send(res, 500, { error: e.message });
      else res.end();
    }
  });
  const listen = (at) => new Promise((ok, fail) => {
    server.once("error", fail);
    server.listen(at, "127.0.0.1", () => { server.off("error", fail); ok({ port: server.address().port, close: () => { for (const t of terms.values()) t.term.stop(); server.close(); } }); });
  });
  // The port asked for when it is free; any free one when it is not.
  return port ? listen(port).catch(() => listen(0)) : listen(0);
}
