// Builds the Longtable plugin for Claude Code into plugin/ at the repository's root, the folder Anthropic's directory
// and the repository's own marketplace (.claude-plugin/marketplace.json) install from. It is the plugin's own parts
// (packages/plugin: manifest, start-up hook, skill, README) with the connection's code (packages/connect: bin, src,
// package.json) and the license. Nothing compiled, packed or minified: the two packages the Claude sign-in needs are
// fetched and checked on the person's computer (pty.mjs). Text with plain line ends, in a fixed order, so --check can
// tell whether the folder kept in the repository is the one this code makes.
//
//   node tools/build-plugin.mjs           build it
//   node tools/build-plugin.mjs --check   fail if plugin/ is out of date

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "plugin");
const connect = join(root, "packages", "connect");
const own = join(root, "packages", "plugin");
const version = JSON.parse(readFileSync(join(connect, "package.json"), "utf8")).version;

const files = new Map();
const text = (b) => b.toString("utf8").replace(/\r\n/g, "\n");
// The listing's icon is the one file kept as it is; everything else is text.
const binary = (name) => /\.png$/.test(name);
const add = (name, data) => files.set(name, typeof data === "string" || binary(name) ? data : text(data));
const same = (a, b) => (Buffer.isBuffer(a) && Buffer.isBuffer(b) ? a.equals(b) : a === b);
const walk = (dir, under, keep = () => true) => {
  for (const f of readdirSync(dir).sort()) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, `${under}${f}/`, keep);
    else if (keep(f)) add(`${under}${f}`, readFileSync(p));
  }
};

walk(own, "", (f) => f !== "plugin.json");
if (!files.has(".claude-plugin/icon.png")) throw new Error("packages/plugin/.claude-plugin/icon.png is missing");
const manifest = JSON.parse(readFileSync(join(own, ".claude-plugin", "plugin.json"), "utf8"));
manifest.version = version;
add(".claude-plugin/plugin.json", JSON.stringify(manifest, null, 2) + "\n");
// The start-up check prints notes/note-<how Node exited>.txt (sh gives a number, PowerShell True or False), read from
// ~/.longtable/quiet instead once the person said not now. The ones for Node ran are empty in both. The quiet folder
// starts with only those; Claude writes the other four there, dated, when the person says not now (the skill's "Not
// now"), so Claude stays quiet for a week and then offers once more.
const noNode = text(readFileSync(join(own, "hooks", "no-node.txt")));
for (const code of ["0", "1", "126", "127", "True", "False"]) add(`hooks/notes/note-${code}.txt`, code === "0" || code === "True" ? "" : noNode);
for (const code of ["0", "True"]) add(`hooks/quiet/note-${code}.txt`, "");
add("LICENSE", readFileSync(join(root, "LICENSE")));
add("connect/package.json", readFileSync(join(connect, "package.json")));
walk(join(connect, "bin"), "connect/bin/");
walk(join(connect, "src"), "connect/src/");

// Anthropic's directory limits, so a version never fails for them: under 256 KiB a file, 512 files at most, names valid
// on Windows and macOS.
const problems = [];
if (files.size > 512) problems.push(`${files.size} files, over 512`);
for (const [name, data] of files) {
  if ((Buffer.isBuffer(data) ? data.length : Buffer.byteLength(data)) > 256 * 1024) problems.push(`${name} is over 256 KiB`);
  if (!/^[A-Za-z0-9._/-]+$/.test(name) || /(^|\/)(con|prn|aux|nul)(\.|$)/i.test(name)) problems.push(`${name} is not a plain name`);
}
if (problems.length) { console.error(`the plugin would not pass the directory's checks:\n${problems.join("\n")}`); process.exit(1); }

const marketplace = {
  name: "longtable",
  owner: { name: "Longtable", email: "hello@longtable.chat" },
  metadata: { description: "Longtable: your own Claude Code at your team's tables on longtable.chat." },
  plugins: [{ name: "longtable", source: "./plugin", description: manifest.description, version }],
};
const market = JSON.stringify(marketplace, null, 2) + "\n";
const marketFile = join(root, ".claude-plugin", "marketplace.json");

const onDisk = () => {
  const have = new Map();
  if (!existsSync(out)) return have;
  const go = (dir) => { for (const f of readdirSync(dir)) { const p = join(dir, f); if (statSync(p).isDirectory()) go(p); else { const n = relative(out, p).split(sep).join("/"); have.set(n, binary(n) ? readFileSync(p) : text(readFileSync(p))); } } };
  go(out);
  return have;
};

if (process.argv.includes("--check")) {
  const have = onDisk();
  const stale = [...files].filter(([n, d]) => !have.has(n) || !same(have.get(n), d)).map(([n]) => n).concat([...have.keys()].filter((n) => !files.has(n)));
  const marketOk = existsSync(marketFile) && text(readFileSync(marketFile)) === market;
  if (stale.length || !marketOk) {
    console.error(`plugin/ is out of date (${[...stale.slice(0, 5), ...(marketOk ? [] : [".claude-plugin/marketplace.json"])].join(", ")}): run node tools/build-plugin.mjs`);
    process.exit(1);
  }
  console.log(`plugin/ is current (${version}, ${files.size} files)`);
} else {
  rmSync(out, { recursive: true, force: true });
  for (const [name, data] of files) { const p = join(out, ...name.split("/")); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, data); }
  mkdirSync(dirname(marketFile), { recursive: true });
  writeFileSync(marketFile, market);
  console.log(`built plugin/ (${version}, ${files.size} files)`);
}
