// A person's own computer from their own page: the bridge serves only Longtable's own site, sent to this computer by
// name, with that table's key and only for a table Longtable allowed; the terminal is their real shell in a real
// terminal (keys as typed, a colour terminal, its size, Ctrl+C, a "!" line, the screen kept for a page opened later,
// the shell living on, several at once, each closed on its own). No database, no AI.
//
//   node tests/unit/bridge.mjs

import { request } from "node:http";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { forkBridge, startBridge, fromPage, keyOk, bridgeKey } from "../../packages/connect/src/local.mjs";
import { shellFor, termEnv } from "../../packages/connect/src/terminal.mjs";

const results = {};
const check = (name, ok, detail) => { results[name] = ok ? "pass" : `FAIL ${JSON.stringify(detail ?? "").slice(0, 400)}`; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 10000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(100); } return v; };
const win = process.platform === "win32";

// The rules on their own.
check("only Longtable's own site, sent here by name", fromPage({ host: "127.0.0.1:5000", origin: "https://longtable.chat" }, { port: 5000, app: "https://longtable.chat" })
  && fromPage({ host: "localhost:5000", origin: "https://longtable.chat" }, { port: 5000, app: "https://longtable.chat" })
  && !fromPage({ host: "evil.example:5000", origin: "https://longtable.chat" }, { port: 5000, app: "https://longtable.chat" })
  && !fromPage({ host: "127.0.0.1:5000", origin: "https://evil.example" }, { port: 5000, app: "https://longtable.chat" })
  && !fromPage({ host: "127.0.0.1:5000", origin: undefined }, { port: 5000, app: "https://longtable.chat" }));
const k = bridgeKey();
check("a key of the shape Longtable keeps", /^[A-Za-z0-9_-]{32,64}$/.test(k));
check("the key must match exactly", keyOk(`Bearer ${k}`, k) && !keyOk(`Bearer ${k.slice(1)}x`, k) && !keyOk("", k) && !keyOk(`Bearer ${k}`, null));
check("PowerShell 7 on Windows when it is there, else Windows PowerShell", shellFor("win32", { PATH: "C:\\tools" }, (p) => p.endsWith("pwsh.exe") && p.includes("PowerShell")).cmd.endsWith("pwsh.exe")
  && shellFor("win32", { PATH: "C:\\tools" }, () => false).cmd === "powershell.exe");
check("their own login shell elsewhere", true && shellFor("linux", { SHELL: "/bin/zsh" }).cmd === "/bin/zsh" && shellFor("linux", { SHELL: "/bin/zsh" }).args[0] === "-l");
check("the connection's own settings stay out of the terminal, and it is a colour terminal", !("LONGTABLE_HOME" in termEnv({ LONGTABLE_HOME: "x", PATH: "p" })) && !("LT_JOB_KEY" in termEnv({ LT_JOB_KEY: "y" }))
  && termEnv({ PATH: "p" }).PATH === "p" && termEnv({ NO_COLOR: "1" }).NO_COLOR === undefined && termEnv({}).TERM === "xterm-256color");

// The bridge itself.
const APP = "https://longtable.chat";
const scratch = mkdtempSync(join(tmpdir(), "longtable-bridge-"));
const folder = join(scratch, "project");
mkdirSync(join(folder, "src"), { recursive: true });
const seats = [
  { table_id: "11111111-1111-1111-1111-111111111111", local: { key: bridgeKey(), allowed: true }, terminalFolder: folder },
  { table_id: "22222222-2222-2222-2222-222222222222", local: { key: bridgeKey(), allowed: false }, terminalFolder: folder },
];
const [mine, notAllowed] = seats;
let woken = 0;
const bridge = await startBridge({ app: APP, seats, home: scratch, log: () => {}, onWake: () => { woken++; } });
const raw = (path, { method = "GET", host = `127.0.0.1:${bridge.port}`, origin = APP, key, body } = {}) => new Promise((done) => {
  const req = request({ host: "127.0.0.1", port: bridge.port, path, method, headers: { Host: host, ...(origin ? { Origin: origin } : {}), ...(key ? { Authorization: `Bearer ${key}` } : {}), "Content-Type": "application/json" } }, (res) => {
    let s = "";
    res.setEncoding("utf8");
    res.on("data", (d) => { s += d; });
    res.on("end", () => done({ status: res.statusCode, body: s, headers: res.headers }));
  });
  req.on("error", (e) => done({ status: 0, body: e.message }));
  if (body) req.write(JSON.stringify(body));
  req.end();
});
const t = (seat) => `?t=${seat.table_id}`;
const post = (path, seat, body) => raw(`${path}${t(seat)}`, { method: "POST", key: seat.local.key, body }).then((r) => JSON.parse(r.body || "{}"));

check("another site is turned away", (await raw(`/term${t(mine)}`, { origin: "https://evil.example", key: mine.local.key })).status === 403);
check("a name made to point here is turned away", (await raw(`/term${t(mine)}`, { host: "evil.example", key: mine.local.key })).status === 403);
check("no key, no terminal", (await raw(`/term${t(mine)}`, { method: "POST", body: { line: "echo no" } })).status === 401);
check("another table's key does not open this one", (await raw(`/term${t(mine)}`, { method: "POST", key: notAllowed.local.key, body: { line: "echo no" } })).status === 401);
check("a table Longtable did not allow is closed, even with its key", (await raw(`/term${t(notAllowed)}`, { method: "POST", key: notAllowed.local.key, body: { line: "echo no" } })).status === 401);
// Pressing Send wakes the connection at once; only its own page, with its key, can.
check("Send on its own page wakes the connection", (await post("/wake", mine, {})).ok === true && woken === 1, woken);
check("no key, no waking", (await raw(`/wake${t(mine)}`, { method: "POST", body: {} })).status === 401 && (await raw(`/wake${t(mine)}`, { method: "POST", origin: "https://evil.example", key: mine.local.key, body: {} })).status === 403 && woken === 1, woken);
check("no key, no listening to what was said", (await raw(`/hear${t(mine)}`, { method: "POST", body: { x: 1 } })).status === 401);
check("another site cannot send a recording to be heard", (await raw(`/hear${t(mine)}`, { method: "POST", origin: "https://evil.example", key: mine.local.key, body: { x: 1 } })).status === 403);
const pre = await raw(`/term${t(mine)}`, { method: "OPTIONS" });
check("the page's preflight is answered for Longtable only", pre.status === 204 && pre.headers["access-control-allow-origin"] === APP && pre.headers["access-control-allow-private-network"] === "true");

// Listen to the terminal the way the page does: what it printed so far, then everything it prints.
const listen = (cols = 100, rows = 30, id = "1") => {
  const got = { text: "", events: [] };
  const req = request({ host: "127.0.0.1", port: bridge.port, path: `/term${t(mine)}&id=${id}&cols=${cols}&rows=${rows}`, headers: { Host: `127.0.0.1:${bridge.port}`, Origin: APP, Authorization: `Bearer ${mine.local.key}` } }, (res) => {
    let buf = "";
    res.setEncoding("utf8");
    res.on("data", (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (l) { const e = JSON.parse(l); got.events.push(e); if (e.data) got.text += e.data; } }
    });
  });
  req.end();
  got.close = () => req.destroy();
  return got;
};
// What a command printed, told apart from the command as typed: its words are joined only when it runs.
// A cursor moved to the start of a row is a new line: Windows' console draws one that way instead of a newline.
const plain = (s) => s.replace(/\x1b\[\d+;1H/g, "\n").replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "").replace(/\x1b\][^\x07]*\x07/g, "");
const shows = (got, word) => until(() => plain(got.text).split(/\r?\n/).some((l) => l.trim().endsWith(word) && !l.includes("+") && !l.includes("'")), 15000);
const typeIn = (data) => post("/term", mine, { data });
const term = listen();
check("opening the terminal starts with the screen as it was (empty at first)", await until(() => term.events[0]?.all === true && term.events[0].data === ""));
await sleep(1500);
await typeIn(win ? `echo ('hello'+'-pty')\r` : `echo 'hello''-pty'\r`);
check("keys go to their real shell, and what it prints comes back", await shows(term, "hello-pty"), term.text.slice(-300));
await typeIn(win ? `echo ('term-'+$env:TERM)\r` : `echo 'term-'"$TERM"\r`);
check("it is a colour terminal", await shows(term, "term-xterm-256color"), term.text.slice(-300));
await post("/term/size", mine, { cols: 120, rows: 40 });
await sleep(500);
await typeIn(win ? `echo ('cols-'+$Host.UI.RawUI.WindowSize.Width)\r` : `echo 'cols-'"$(tput cols)"\r`);
check("it takes the size of the page's terminal", await shows(term, "cols-120"), term.text.slice(-300));
await typeIn(win ? "Start-Sleep -Seconds 60\r" : "sleep 60\r");
await sleep(1500);
await typeIn("\x03");
await sleep(800);
await typeIn(win ? `echo ('after'+'-stop')\r` : `echo 'after''-stop'\r`);
check("Ctrl+C stops what runs, and the shell carries on", await shows(term, "after-stop"), term.text.slice(-300));
await post("/term", mine, { line: win ? "echo ('from'+'-the-chat')" : "echo 'from''-the-chat'" });
check("a \"!\" line from the chat runs in it", await shows(term, "from-the-chat"), term.text.slice(-300));
const later = listen();
check("a page opened later sees the screen as it was", await until(() => later.events[0]?.all === true && later.events[0].data.includes("from-the-chat")));
later.close();
term.close();

// Several terminals, each its own shell, listed for a page that opens later; closing one ends only that one.
const second = listen(100, 30, "two");
await sleep(1500);
await raw(`/term${t(mine)}&id=two`, { method: "POST", key: mine.local.key, body: { data: win ? "echo ('second'+'-shell')\r" : "echo 'second''-shell'\r" } });
check("a second terminal is a shell of its own", await shows(second, "second-shell") && !plain(second.text).includes("hello-pty"), plain(second.text).slice(-200));
const listed = JSON.parse((await raw(`/terms${t(mine)}`, { key: mine.local.key })).body);
check("the terminals running are listed for a page opened later", listed.map((x) => x.id).sort().join(",") === "1,two", listed);
await raw(`/term/close${t(mine)}&id=two`, { method: "POST", key: mine.local.key, body: {} });
second.close();
await sleep(500);
const after = JSON.parse((await raw(`/terms${t(mine)}`, { key: mine.local.key })).body);
check("closing a terminal's tab ends that shell only", after.map((x) => x.id).join(",") === "1", after);
check("a terminal name that is not one is refused", (await raw(`/term${t(mine)}&id=..%2Fx`, { method: "POST", key: mine.local.key, body: { data: "x" } })).status === 500);

bridge.close();
await sleep(500);

// The bridge in a process of its own, as the connection runs it: closed until the connection says a table is allowed,
// and still answering while the connection itself is busy (a git fetch blocks the connection's own process).
const forked = await forkBridge({ app: APP, seats: [{ ...mine, local: { key: mine.local.key } }], home: scratch });
const fraw = (key) => new Promise((done) => {
  const req = request({ host: "127.0.0.1", port: forked.port, path: `/terms${t(mine)}`, headers: { Host: `127.0.0.1:${forked.port}`, Origin: APP, Authorization: `Bearer ${key}` } }, (res) => { res.resume(); res.on("end", () => done(res.statusCode)); });
  req.on("error", () => done(0));
  req.end();
});
check("the bridge's own process serves nothing before the connection allows it", (await fraw(mine.local.key)) === 401);
forked.allow(mine.table_id, true);
check("and serves the table once allowed", await until(async () => (await fraw(mine.local.key)) === 200, 5000));
// Another program asks half a second in, while this process is held up for two and a half seconds.
const asker = spawn(process.execPath, ["-e", `setTimeout(()=>{const s=Date.now();require("http").get({host:"127.0.0.1",port:${forked.port},path:"/terms${t(mine)}",headers:{Host:"127.0.0.1:${forked.port}",Origin:"${APP}",Authorization:"Bearer ${mine.local.key}"}},(r)=>{r.resume();r.on("end",()=>console.log(r.statusCode,Date.now()-s))})},500)`], { stdio: ["ignore", "pipe", "ignore"] });
let answer = "";
asker.stdout.on("data", (d) => { answer += d; });
const askerDone = new Promise((r) => asker.on("exit", r));
Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2500); // held up, as the connection is by a slow git fetch
await askerDone;
const [code, took] = answer.trim().split(" ").map(Number);
check("the terminal answers while the connection's own process is held up", code === 200 && took < 1000, answer);
const ended = new Promise((r) => forked.child.once("exit", () => r(true)));
forked.close();
check("letting go of the bridge ends its process", await Promise.race([ended, sleep(5000).then(() => false)]));
const again = await forkBridge({ app: APP, seats: [{ ...mine, local: { key: mine.local.key } }], home: scratch, port: forked.port });
check("a bridge started again listens where it did, so a page already open still reaches it", again.port === forked.port, { was: forked.port, now: again.port });
again.close();
await sleep(500);
try { rmSync(scratch, { recursive: true, force: true }); } catch {}

const failed = Object.entries(results).filter(([, v]) => v !== "pass");
for (const [name, v] of Object.entries(results)) console.log(`${v === "pass" ? "pass" : "FAIL"}  ${name}${v === "pass" ? "" : "  " + v.slice(5)}`);
console.log(`\n${Object.keys(results).length - failed.length} of ${Object.keys(results).length} passed`);
process.exit(failed.length ? 1 : 0);
