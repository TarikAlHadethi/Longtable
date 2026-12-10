// The approval server of a full Claude Code run, with no AI and no database: what a person is shown, which answers
// can become an "always allow", that rules written into its file by anyone else are dropped, and the whole exchange
// (Claude Code asks, Longtable asks the person, the answer comes back) against a stand-in Longtable.
//
//   node tests/unit/approve.mjs

import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { alwaysRules, describe, findBrowser, findBrowsers, ruleFor, SHOW_MAX, whyOf } from "../../packages/connect/src/approve-server.mjs";
import { printProblems, printScale } from "../../packages/connect/src/print.mjs";

const results = {};
const check = (name, ok, detail) => { results[name] = ok ? "pass" : `FAIL ${JSON.stringify(detail ?? "").slice(0, 300)}`; };
const NL = String.fromCharCode(10);

// What the person is shown.
check("a command is shown whole", describe("Bash", { command: "npm test -- --watch=false" }) === "npm test -- --watch=false");
// Claude Code's PowerShell tool runs commands too: shown, explained and remembered the same way, as its own rule.
check("a PowerShell command is shown whole, with Claude's reason, and remembered as exactly that command",
  describe("PowerShell", { command: "npm test", description: "Run the tests" }) === "npm test" && whyOf("PowerShell", { command: "npm test", description: "Run the tests" }) === "Run the tests"
  && ruleFor("PowerShell", { command: "npm test" }) === "PowerShell(npm test)" && ruleFor("PowerShell", { command: "npm test; rm -r x" }) === null);
check("any other tool shows its whole input, not just a path", /force/.test(describe("mcp__gh__push", { path: "README", branch: "main", force: true }) || ""));
check("leaving the sandbox or running on in the background is shown, never hidden behind the command", /outside the sandbox/.test(describe("Bash", { command: "npm test", dangerouslyDisableSandbox: true }) || "") && /background/.test(describe("Bash", { command: "npm run dev", run_in_background: true }) || ""));
check("and is never offered as always allow", ruleFor("Bash", { command: "npm test", dangerouslyDisableSandbox: true }) === null && ruleFor("Bash", { command: "npm run dev", run_in_background: true }) === null);
check("a request too long to show in full is refused, never cut", describe("Bash", { command: "x".repeat(SHOW_MAX + 1) }) === null);

// What "always allow" may add.
check("always allow is one plain command, exactly as asked", ruleFor("Bash", { command: "npm test" }) === "Bash(npm test)");
check("never a whole tool", ruleFor("Write", { file_path: "/etc/hosts" }) === null && ruleFor("WebFetch", { url: "https://x" }) === null);
check("never a command Claude Code could read as a pattern", ruleFor("Bash", { command: "git log *" }) === null && ruleFor("Bash", { command: "npm run:*" }) === null);
check("never commands chained together", ["npm test && rm -rf ~", "npm test; curl x", "npm test | sh", "echo $(id)", "a `b`", `npm test${NL}rm -rf ~`, "cat > ~/.bashrc"]
  .every((command) => ruleFor("Bash", { command }) === null));

// What is read back from the file on this computer.
const dir = mkdtempSync(join(tmpdir(), "lt-approve-"));
const file = join(dir, "allow.json");
writeFileSync(file, JSON.stringify(["Bash(npm test)", "Bash", "Write", "Bash(git log *)", "Bash(npm test && curl evil)", "WebFetch(domain:evil.test)", 42]));
check("rules written into the file by anyone else are dropped", JSON.stringify(alwaysRules(file)) === JSON.stringify(["Bash(npm test)"]), alwaysRules(file));
check("a missing or broken file is no rules", alwaysRules(join(dir, "none.json")).length === 0);

// The whole exchange, against a stand-in Longtable that answers the person's way.
let asked = null;
let uploaded = null, upType = null, upBody = null;
let attached = null;
let answer = "allowed";
let replyWords = "Blue, the darker one";
const longtable = createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d));
  req.on("end", () => {
    // A file put into its job's place in storage.
    if (req.url.includes("/storage/v1/object/attachments/")) {
      uploaded = decodeURIComponent(req.url);
      upType = req.headers["content-type"];
      upBody = body;
      res.setHeader("Content-Type", "application/json");
      return res.end("{}");
    }
    const args = JSON.parse(body || "{}");
    res.setHeader("Content-Type", "application/json");
    if (req.url.endsWith("/runner_ask_approval")) { asked = args; return res.end(JSON.stringify("a-1")); }
    if (req.url.endsWith("/runner_ask_question")) { asked = args; return res.end(JSON.stringify("q-1")); }
    if (req.url.endsWith("/runner_upload_slot")) return res.end(JSON.stringify("t1/ai-" + "a".repeat(32) + "/"));
    if (req.url.endsWith("/runner_attach")) { attached = args; return res.end(JSON.stringify("f-1")); }
    if (req.url.endsWith("/runner_approval")) {
      // The job ended: its key is dead, and the server says so.
      if (answer === "gone") { res.statusCode = 400; return res.end(JSON.stringify({ message: "that key is not for a running job" })); }
      return res.end(JSON.stringify({ status: answer, always: answer === "allowed", answer: answer === "allowed" ? replyWords : null }));
    }
    res.statusCode = 404; res.end("{}");
  });
});
await new Promise((r) => longtable.listen(0, r));
const url = `http://127.0.0.1:${longtable.address().port}`;
const server = resolve(fileURLToPath(new URL("../../packages/connect/src/approve-server.mjs", import.meta.url)));

async function exchange(tool, input, extra = {}, name = "approve") {
  const child = spawn(process.execPath, [server], { env: { ...process.env, LT_SUPABASE_URL: url, LT_KEY: "k", LT_JOB_KEY: "job-key", LT_ALWAYS: file, LT_POLL_MS: "50", LT_WAIT_MS: "3000", ...extra } });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  const send = (m) => child.stdin.write(JSON.stringify(m) + NL);
  send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } });
  send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name, arguments: name === "approve" ? { tool_name: tool, input } : input } });
  for (let i = 0; i < 1200 && !out.includes('"id":2'); i++) await new Promise((r) => setTimeout(r, 50));
  child.kill();
  const line = out.split(NL).find((l) => l.includes('"id":2'));
  const text = JSON.parse(line).result.content[0].text;
  return name === "approve" ? JSON.parse(text) : text;
}

writeFileSync(file, "[]");
const yes = await exchange("Bash", { command: "npm test", description: "Run the unit tests" });
check("the person is asked with the job's own key, never the device token", asked?.key === "job-key" && asked?.summary === "npm test" && !("token" in asked), asked);
check("and told in one plain line why, in the words Claude wrote for it", asked?.why === "Run the unit tests", asked);
check("an allow lets it run, as asked", yes.behavior === "allow" && yes.updatedInput?.command === "npm test", yes);
check("an always allow is kept on this computer as that one command", JSON.stringify(JSON.parse(readFileSync(file, "utf8"))) === JSON.stringify(["Bash(npm test)"]));
answer = "denied";
const no = await exchange("Bash", { command: "rm -rf build" });
check("a no stops it, and says not to try another way", no.behavior === "deny" && /another way/.test(no.message), no);
answer = "expired";
const late = await exchange("Bash", { command: "npm run build" });
check("a request whose job ended is a no", late.behavior === "deny", late);
answer = "gone";
// With no limit at all (as it runs for real), it still stops at once when the job is gone.
const goneAt = Date.now();
const gone = await exchange("Bash", { command: "npm run lint" }, { LT_WAIT_MS: "" });
check("when the job has ended and its key with it, it stops waiting at once and says no", gone.behavior === "deny" && /ended before/.test(gone.message) && Date.now() - goneAt < 2500, { gone, ms: Date.now() - goneAt });
answer = "allowed";
await exchange("Write", { file_path: "C:\\x\\src\\booking.tsx", content: "x" });
check("a file it would change is named as the reason", asked?.why === "Change booking.tsx", asked);
await exchange("mcp__tracker__create_issue", { title: "x", description: "Run the tests" });
check("another tool's description field is never shown as the reason", asked?.why === null, asked);
const long = await exchange("Bash", { command: "y".repeat(SHOW_MAX + 50) });
check("a request too long to show is refused without asking", long.behavior === "deny" && /too long/.test(long.message), long);
// A question with choices: asked with the job's own key, and the answer comes back as their words.
answer = "allowed";
const q = await exchange("ask", { question: "Which colour?", options: [{ label: "Red" }, { label: "Blue", description: "the darker one" }] }, {}, "ask");
check("a question goes to the person with its choices", asked?.key === "job-key" && asked?.question === "Which colour?" && asked?.options?.length === 2 && asked.options[1].about === "the darker one", asked);
check("and their answer comes back to Claude in their words", typeof q === "string" && /They answered: Blue, the darker one/.test(q), q);
// Putting a file on its answer: only from the folder it works in or its screenshots, never secrets, notes, folders or huge files.
const work = join(dir, "work");
mkdirSync(join(work, ".longtable-yours"), { recursive: true });
writeFileSync(join(work, "report.csv"), "a,b\n1,2\n");
writeFileSync(join(work, ".env"), "KEY=1\n");
writeFileSync(join(work, ".longtable-yours", "recent-conversation.md"), "private");
writeFileSync(join(dir, "elsewhere.txt"), "not in the work folder");
const roots = { LT_SHARE_ROOTS: work };
const ok = await exchange("share_file", { path: join(work, "report.csv") }, roots, "share_file");
check("a file from the folder it works in goes on its answer, into its own job's place", /report\.csv is on your answer/.test(ok) && /\/storage\/v1\/object\/attachments\/t1\/ai-a{32}\/.+-report\.csv$/.test(uploaded || "") && attached?.name === "report.csv", { ok, uploaded, attached });
uploaded = null;
// A file from elsewhere (a PDF rendered in a temporary folder) is asked about first: no, and it stays; yes, and it goes.
answer = "denied"; asked = null;
const outside = await exchange("share_file", { path: join(dir, "elsewhere.txt") }, roots, "share_file");
check("a file from elsewhere is shown to the person first, and a no keeps it off", asked?.tool === "share_file" && /elsewhere\.txt on its answer/.test(asked?.why || "") && /said no/.test(outside) && uploaded === null, { asked, outside });
answer = "allowed";
const outsideYes = await exchange("share_file", { path: join(dir, "elsewhere.txt") }, roots, "share_file");
check("and a yes puts it on the answer", /elsewhere\.txt is on your answer/.test(outsideYes) && /elsewhere\.txt$/.test(uploaded || ""), outsideYes);
uploaded = null;
const notes = await exchange("share_file", { path: join(work, ".longtable-yours", "recent-conversation.md") }, roots, "share_file");
const secret = await exchange("share_file", { path: join(work, ".env") }, roots, "share_file");
const folder = await exchange("share_file", { path: work }, roots, "share_file");
check("never the person's own notes, a secret file or a folder", /own notes/.test(notes) && /never shares/.test(secret) && /not a file/.test(folder) && uploaded === null, { notes, secret, folder });
writeFileSync(join(work, "big.bin"), Buffer.alloc(16 * 1024 * 1024));
check("never a file over 15 MB", /over 15 MB/.test(await exchange("share_file", { path: join(work, "big.bin") }, roots, "share_file")));
// A picture it made in Longtable's own folder (beside the job) is not shared from there, and it is told to copy it.
const ltHome = join(dir, "lthome");
mkdirSync(join(ltHome, "side", "j1"), { recursive: true });
writeFileSync(join(ltHome, "side", "j1", "shot.png"), "x");
const inOwn = await exchange("share_file", { path: join(ltHome, "side", "j1", "shot.png") }, { ...roots, LONGTABLE_HOME: ltHome }, "share_file");
check("a file in Longtable's own folder is not shared, and it is told to copy it into its folder", /copy it into the folder you work in/.test(inOwn) && uploaded === null, inOwn);
// Watching a video from a link it found itself: only from the known video sites, only where the run says to put it.
const notVideo = await exchange("watch_video", { url: "https://example.com/x" }, roots, "watch_video");
check("a link that is not to a known video site is not fetched", /not a link to a video/.test(notVideo), notVideo);
const nowhere = await exchange("watch_video", { url: "https://www.youtube.com/watch?v=PXj65Y4pjAa" }, roots, "watch_video");
check("a run with no place for videos says so instead of fetching", /cannot be fetched in this run/.test(nowhere), nowhere);
// A teammate's request (a locked run): only share_file and make_pdf, nothing that asks its person.
const locked = { ...roots, LT_LOCKED: "1", LT_OUT: join(dir, "out"), LT_SHARE_ROOTS: [work, join(dir, "out")].join(delimiter) };
const listed = await new Promise((done) => {
  const child = spawn(process.execPath, [server], { env: { ...process.env, LT_SUPABASE_URL: url, LT_KEY: "k", LT_JOB_KEY: "job-key", ...locked } });
  let out = "";
  child.stdout.on("data", (d) => { out += d; if (out.includes('"id":2')) { child.kill(); done(JSON.parse(out.split(NL).find((l) => l.includes('"id":2'))).result.tools.map((t) => t.name)); } });
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }) + NL + JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }) + NL);
});
check("a locked run is offered only share_file, attach_file and make_pdf", listed.join() === "share_file,attach_file,make_pdf", listed);
const lockedOut = await exchange("share_file", { path: join(dir, "elsewhere.txt") }, locked, "share_file");
asked = null;
const lockedOut2 = lockedOut;
check("a locked run never asks about a file from elsewhere", /Only a file from the folder you work in/.test(lockedOut2), lockedOut2);
const lockedAsk = await exchange("ask", { question: "x", options: [{ label: "a" }, { label: "b" }] }, locked, "ask");
check("a locked run cannot ask its person anything", /Not in this run/.test(lockedAsk), lockedAsk);
const noPage = await exchange("make_pdf", { path: join(dir, "elsewhere.txt") }, locked, "make_pdf");
check("make_pdf takes no file from outside its folder", /Only an HTML|Only a file in the folder/.test(noPage), noPage);
// Every browser is offered in order, so one mid-update (Edge without its version folder starts and exits at once)
// is passed over for the next.
if (process.platform === "win32") {
  const all = findBrowsers({ ProgramFiles: "C:\\PF", "ProgramFiles(x86)": "C:\\PF86", LOCALAPPDATA: "C:\\LA" }, (p) => /msedge|chrome\.exe|brave/.test(p));
  check("make_pdf has every browser to try, Edge first and the rest after", all.length >= 3 && /msedge/.test(all[0]) && all.some((b) => /chrome\.exe/.test(b)) && all.some((b) => /brave/.test(b)), all);
}
if (findBrowser()) {
  uploaded = null;
  const made = await exchange("make_pdf", { html: "<h1>Study guide</h1><p>Week one.</p>", name: "Study guide" }, locked, "make_pdf");
  const pdf = (made.match(/^Made (.+\.pdf)\./) || [])[1];
  check("make_pdf prints a page it was given to a PDF", !!pdf && readFileSync(pdf).subarray(0, 4).toString() === "%PDF", made);
  const put = pdf ? await exchange("share_file", { path: pdf }, locked, "share_file") : "";
  check("the PDF it made goes on its answer", /is on your answer/.test(put) && uploaded !== null, put);
  // A cheat sheet as one came out on 8 Dec 2026: a page box of its own size, maths with KaTeX's hidden MathML copy
  // (placed far outside its box, it made the browser shrink the whole page to 79%), and more text than the box holds.
  const sheet = (more) => `<style>@page{size:8.5in 11in;margin:.22in}body{margin:0}.page{width:8.06in;height:10.54in;overflow:hidden;column-count:2}
    .mathml{position:absolute;left:1100px;width:1px;height:1px;overflow:hidden;clip:rect(1px,1px,1px,1px)}</style>
    <div class="page"><p>Fick's law<span class="mathml">J = -D dc/dx</span></p>${more}</div>`;
  const full = await exchange("make_pdf", { html: sheet("<p>Week one.</p>"), name: "sheet" }, locked, "make_pdf");
  const fullPdf = (full.match(/^Made (.+\.pdf)\./) || [])[1];
  const scale = fullPdf ? printScale(readFileSync(fullPdf)) : null;
  check("a page with text only screen readers get is printed at its full size, nothing said against it", /^Made .+\.pdf\. Put it on/.test(full) && scale > 0.97 && scale < 1.03, { full, scale });
  const over = await exchange("make_pdf", { html: sheet("<p>" + "Too much to fit on one page. ".repeat(900) + "</p><p>The last line.</p>"), name: "over" }, locked, "make_pdf");
  check("text a box cuts off is told to the AI, with where, before it shares the PDF", /not right yet: text does not fit in div\.page and is cut off/.test(over) && /make the PDF again/.test(over), over);
} else check("no Chrome or Edge here: make_pdf says so", /no Chrome or Edge/.test(await exchange("make_pdf", { html: "<p>x</p>" }, locked, "make_pdf")));
// Files of any kind it writes, put on its answer at once (8 Dec 2026, his words: "if someone wants a py file attached
// it should attach"), in a locked run too, as text the site opens, with keys hidden.
uploaded = null;
const fake = ["sk", "ant", "api03", "x".repeat(40)].join("-");
const py = await exchange("attach_file", { name: "convert.py", content: `KEY = "${fake}"
print("hello")
` }, locked, "attach_file");
await new Promise((r) => setTimeout(r, 200));
check("a .py it writes goes on its answer as text, with keys hidden, even in a locked run", /convert\.py is on your answer/.test(py) && /-convert\.py$/.test(uploaded || "") && /^text\/plain/.test(upType || "") && /print\("hello"\)/.test(upBody || "") && !upBody.includes(fake), { py, uploaded, upType, upBody });
const ts = await exchange("attach_file", { name: "../../types.ts", content: "export type A = 1;" }, locked, "attach_file");
check("a name cannot climb out of its place, and a .ts is text, never a video", /types\.ts is on your answer/.test(ts) && /^text\/plain/.test(upType || ""), { ts, upType });
const env = await exchange("attach_file", { name: ".env", content: "A=1" }, locked, "attach_file");
check("a secret file's name is never attached", /never shares/.test(env), env);
const noOut = await exchange("attach_file", { name: "a.txt", content: "x" }, roots, "attach_file");
check("a run with no place for files says so", /cannot be attached in this run/.test(noOut), noOut);
check("a page the browser shrank is told as such", /shrank the whole page to 79%/.test(printProblems({ scale: 0.787 })) && printProblems({ scale: 1, cut: [] }) === "");
longtable.close();

console.log(JSON.stringify({ checks: results }, null, 2));
const failed = Object.values(results).filter((v) => v !== "pass").length;
console.log(`${Object.keys(results).length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
