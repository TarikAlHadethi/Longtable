// A file an answer names opens in the person's own editor at its line, through their connection's bridge, and only a
// file inside the folder their AI works in: never one outside it, a secret, .git, a folder, or from another site.
// No database, no AI; nothing is really opened (LONGTABLE_OPEN_LOG writes down what would be).
//
//   node tests/unit/open-file.mjs
import { realpathSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { request } from "node:http";

const scratch = mkdtempSync(join(tmpdir(), "longtable-open-"));
process.env.LONGTABLE_OPEN_LOG = join(scratch, "opened.log");
const { startBridge, bridgeKey, fileToOpen } = await import("../../packages/connect/src/local.mjs");
const { findEditor, openCommand } = await import("../../packages/connect/src/editor.mjs");
const { filePath } = await import("../../apps/web/lib/file-links.mjs");

const results = {};
const check = (name, ok, detail) => { results[name] = ok ? "pass" : `FAIL ${JSON.stringify(detail ?? "").slice(0, 300)}`; };

const folder = join(scratch, "project");
mkdirSync(join(folder, "src"), { recursive: true });
mkdirSync(join(folder, ".git"), { recursive: true });
writeFileSync(join(folder, "src", "app.ts"), "export const a = 1;\n");
writeFileSync(join(folder, ".env"), "KEY=1\n");
writeFileSync(join(folder, ".git", "config"), "[core]\n");
writeFileSync(join(scratch, "outside.txt"), "no\n");

// Which code pieces in an answer are files.
check("a path with a line is a file", JSON.stringify(filePath("src/app.ts:12")) === JSON.stringify({ path: "src/app.ts", line: 12 }), filePath("src/app.ts:12"));
check("a whole Windows path is a file", filePath("C:\\x\\a.ts")?.path === "C:\\x\\a.ts", filePath("C:\\x\\a.ts"));
check("a command, a version or ../ is not", [filePath("npm test"), filePath("v0.1.95"), filePath("1.2.3"), filePath("../x.ts")].every((x) => x === null));

// Only files inside their folder.
const seat = { folder };
check("a file in the folder opens", fileToOpen(seat, "src/app.ts") === realpathSync.native(join(folder, "src", "app.ts")), fileToOpen(seat, "src/app.ts"));
check("written whole, still in the folder", fileToOpen(seat, join(folder, "src", "app.ts")) !== null);
check("never outside the folder", fileToOpen(seat, "../outside.txt") === null && fileToOpen(seat, join(scratch, "outside.txt")) === null);
check("never a secret or .git", fileToOpen(seat, ".env") === null && fileToOpen(seat, ".git/config") === null);
check("never a folder or a file that is not there", fileToOpen(seat, "src") === null && fileToOpen(seat, "src/nope.ts") === null);
check("no folder, nothing opens", fileToOpen({ folder: null }, "src/app.ts") === null);

// How it is opened: an editor with -g file:line, else the system's own opener, never a shell.
const fake = (have) => (p) => have.some((h) => p.replace(/\\/g, "/").endsWith(h));
check("VS Code found on Windows", findEditor({ platform: "win32", env: { LOCALAPPDATA: "C:\\U\\AppData\\Local", PATH: "" }, exists: fake(["Microsoft VS Code/Code.exe"]) })?.endsWith("Code.exe"));
check("Cursor found on a Mac", findEditor({ platform: "darwin", env: { PATH: "" }, exists: fake(["Cursor.app/Contents/Resources/app/bin/cursor"]) })?.includes("Cursor.app"));
check("an editor gets the line", JSON.stringify(openCommand("/p/a.ts", 12, { editor: "/bin/code" })) === JSON.stringify(["/bin/code", ["-g", "/p/a.ts:12"]]));
check("no editor: the system opens it", openCommand("C:\\p\\a.ts", 3, { platform: "win32", editor: null })[0] === "explorer.exe" && openCommand("/p/a.ts", 3, { platform: "darwin", editor: null })[0] === "/usr/bin/open");

// Through the bridge, as the page asks.
const APP = "https://longtable.chat";
const mine = { table_id: "11111111-1111-1111-1111-111111111111", local: { key: bridgeKey(), allowed: true }, terminalFolder: folder, folder };
const bridge = await startBridge({ app: APP, seats: [mine], home: scratch, log: () => {} });
const post = (body, { origin = APP, key = mine.local.key } = {}) => new Promise((done) => {
  const data = JSON.stringify(body);
  const r = request({ host: "127.0.0.1", port: bridge.port, path: `/open?t=${mine.table_id}`, method: "POST", headers: { Origin: origin, Host: `127.0.0.1:${bridge.port}`, Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) } },
    (res) => { let s = ""; res.on("data", (d) => (s += d)); res.on("end", () => done({ status: res.statusCode, body: s })); });
  r.end(data);
});
const ok = await post({ path: "src/app.ts", line: 7 });
const opened = existsSync(process.env.LONGTABLE_OPEN_LOG) ? readFileSync(process.env.LONGTABLE_OPEN_LOG, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];
check("the page opens a file at its line", ok.status === 200 && opened.length === 1 && opened[0].args.join(" ").includes("app.ts") && (opened[0].args.includes("-g") ? opened[0].args[1].endsWith(":7") : true), { ok, opened });
check("outside the folder is refused", (await post({ path: "../outside.txt" })).status === 404);
check("a secret is refused", (await post({ path: ".env" })).status === 404);
check("another site cannot open files", (await post({ path: "src/app.ts" }, { origin: "https://evil.example" })).status === 403);
check("without the key nothing opens", (await post({ path: "src/app.ts" }, { key: "x" })).status === 401);
const after = readFileSync(process.env.LONGTABLE_OPEN_LOG, "utf8").trim().split("\n").length;
check("only the one allowed file was ever opened", after === 1, after);
bridge.close?.();
try { rmSync(scratch, { recursive: true, force: true }); } catch {}

const failed = Object.entries(results).filter(([, v]) => v !== "pass");
for (const [name, v] of Object.entries(results)) console.log(`${v === "pass" ? "pass" : "FAIL"}  ${name}${v === "pass" ? "" : "  " + v.slice(5)}`);
console.log(`\n${Object.keys(results).length - failed.length} of ${Object.keys(results).length} passed`);
process.exit(failed.length ? 1 : 0);
