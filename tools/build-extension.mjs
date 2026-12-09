// Builds the Longtable extension for Claude (a .mcpb: a zip with manifest.json at its root) into
// apps/web/public/longtable.mcpb, where the "Add Longtable to Claude" button downloads it from. It carries the
// connection's own code (packages/connect: bin, src, package.json) and the one pure-JS package its Claude sign-in
// reads the screen with (@xterm/headless); everything native is fetched and checked on the person's computer.
// Built the same way every time (fixed dates, fixed order), so --check can tell whether the file kept in the
// repository is the one this code makes.
//
//   node tools/build-extension.mjs           build it
//   node tools/build-extension.mjs --check   fail if the kept file is out of date

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateRawSync } from "node:zlib";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "apps", "web", "public", "longtable.mcpb");
const connect = join(root, "packages", "connect");
const version = JSON.parse(readFileSync(join(connect, "package.json"), "utf8")).version;

const files = [];
// Text with plain line ends, whatever the checkout did to them, so the same code makes the same file everywhere.
const add = (name, data) => {
  let b = Buffer.isBuffer(data) ? data : Buffer.from(data);
  if (!/\.png$/.test(name)) b = Buffer.from(b.toString("utf8").replace(/\r\n/g, "\n"));
  files.push({ name, data: b });
};
const walk = (dir, under) => {
  for (const f of readdirSync(dir).sort()) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, `${under}/${f}`);
    else add(`${under}/${f}`, readFileSync(p));
  }
};

const manifest = JSON.parse(readFileSync(join(root, "packages", "extension", "manifest.json"), "utf8"));
manifest.version = version;
add("manifest.json", JSON.stringify(manifest, null, 2) + "\n");
add("server/index.js", readFileSync(join(root, "packages", "extension", "server", "index.js")));
add("server/connect/package.json", readFileSync(join(connect, "package.json")));
walk(join(connect, "bin"), "server/connect/bin");
walk(join(connect, "src"), "server/connect/src");
const xterm = join(root, "node_modules", "@xterm", "headless");
if (!existsSync(xterm)) throw new Error("@xterm/headless is not installed: run npm install at the repository's root");
add("server/connect/node_modules/@xterm/headless/package.json", readFileSync(join(xterm, "package.json")));
add("server/connect/node_modules/@xterm/headless/lib-headless/xterm-headless.js", readFileSync(join(xterm, "lib-headless", "xterm-headless.js")));
const icon = join(root, "packages", "extension", "icon.png");
if (existsSync(icon)) add("icon.png", readFileSync(icon));

// A plain zip: deflated entries, one fixed date (1 Jan 2026), CRC-32 by table.
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;
const parts = [];
const central = [];
let offset = 0;
for (const f of files) {
  const name = Buffer.from(f.name);
  const packed = deflateRawSync(f.data, { level: 9 });
  const crc = crc32(f.data);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(8, 8);
  local.writeUInt16LE(0, 10); local.writeUInt16LE(DATE, 12); local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(f.data.length, 22); local.writeUInt16LE(name.length, 26); local.writeUInt16LE(0, 28);
  parts.push(local, name, packed);
  const c = Buffer.alloc(46);
  c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(8, 10);
  c.writeUInt16LE(0, 12); c.writeUInt16LE(DATE, 14); c.writeUInt32LE(crc, 16); c.writeUInt32LE(packed.length, 20); c.writeUInt32LE(f.data.length, 24);
  c.writeUInt16LE(name.length, 28); c.writeUInt32LE(0, 30); c.writeUInt32LE(0, 34); c.writeUInt32LE(0, 38); c.writeUInt32LE(offset, 42);
  central.push(c, name);
  offset += 30 + name.length + packed.length;
}
const dir = Buffer.concat(central);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
const zip = Buffer.concat([...parts, dir, end]);

const sha = (b) => createHash("sha256").update(b).digest("hex");
if (process.argv.includes("--check")) {
  const kept = existsSync(out) ? readFileSync(out) : Buffer.alloc(0);
  if (sha(kept) !== sha(zip)) { console.error(`${relative(root, out)} is out of date: run node tools/build-extension.mjs`); process.exit(1); }
  console.log(`${relative(root, out)} is current (${version})`);
} else {
  writeFileSync(out, zip);
  console.log(`built ${relative(root, out)} (${version}, ${files.length} files, ${Math.round(zip.length / 1024)} KB)`);
}
