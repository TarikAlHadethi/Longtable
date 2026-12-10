// Reads a zip file: the PDF tool's Windows download comes as one, and so do Office files (.pptx, .docx, .xlsx), which
// are zip files of text and pictures. No program is needed for either: the central directory is read here and each
// entry inflated with Node's own zlib. Only plain names come out; anything that would leave its folder is skipped.

import { inflateRawSync } from "node:zlib";

const MAX_ENTRY = 512 * 1024 * 1024;

// A name inside the zip as plain parts: never absolute, never "..", never a drive.
export function plainName(name) {
  const n = String(name).replace(/\\/g, "/");
  if (!n || n.includes("\0") || n.startsWith("/") || /^[A-Za-z]:/.test(n)) return null;
  const parts = n.split("/").filter((p) => p !== "" && p !== ".");
  if (!parts.length || parts.some((p) => p === "..")) return null;
  return parts.join("/");
}

// Every file in the zip: { name, size, data() }. Folders and unsafe names are left out.
export function readZip(buf, { entryMax = MAX_ENTRY, totalMax = Infinity } = {}) {
  // Unpacked bytes so far: a small zip that claims, or turns out, to unpack to gigabytes stops at the limit.
  let unpacked = 0;
  // The end of central directory record sits in the last 64 KB (plus its own 22 bytes).
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw new Error("not a zip file");
  let count = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  // Zip64: the real count and place are in the zip64 record the locator points at.
  if (count === 0xffff || at === 0xffffffff) {
    const loc = end - 20;
    if (loc < 0 || buf.readUInt32LE(loc) !== 0x07064b50) throw new Error("a zip64 file without its locator");
    const z = Number(buf.readBigUInt64LE(loc + 8));
    if (buf.readUInt32LE(z) !== 0x06064b50) throw new Error("a zip64 file without its record");
    count = Number(buf.readBigUInt64LE(z + 32));
    at = Number(buf.readBigUInt64LE(z + 48));
  }
  const out = [];
  for (let k = 0; k < count; k++) {
    if (buf.readUInt32LE(at) !== 0x02014b50) throw new Error("the zip's list of files is broken");
    const method = buf.readUInt16LE(at + 10);
    let packed = buf.readUInt32LE(at + 20);
    let size = buf.readUInt32LE(at + 24);
    const nameLen = buf.readUInt16LE(at + 28);
    const extraLen = buf.readUInt16LE(at + 30);
    const noteLen = buf.readUInt16LE(at + 32);
    let local = buf.readUInt32LE(at + 42);
    const raw = buf.subarray(at + 46, at + 46 + nameLen).toString("utf8");
    // Zip64 sizes and place, in the order the format gives them, only for the fields that overflowed.
    let x = at + 46 + nameLen;
    const xEnd = x + extraLen;
    while (x + 4 <= xEnd) {
      const id = buf.readUInt16LE(x), len = buf.readUInt16LE(x + 2);
      if (id === 1) {
        let p = x + 4;
        if (size === 0xffffffff) { size = Number(buf.readBigUInt64LE(p)); p += 8; }
        if (packed === 0xffffffff) { packed = Number(buf.readBigUInt64LE(p)); p += 8; }
        if (local === 0xffffffff) { local = Number(buf.readBigUInt64LE(p)); p += 8; }
      }
      x += 4 + len;
    }
    at = xEnd + noteLen;
    const name = plainName(raw);
    if (!name || raw.endsWith("/")) continue;
    out.push({
      name, size,
      data() {
        if (size > entryMax || unpacked + size > totalMax) throw new Error(`${name} is too big to unpack`);
        if (buf.readUInt32LE(local) !== 0x04034b50) throw new Error(`${name} is broken in the zip`);
        const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
        const body = buf.subarray(start, start + packed);
        const room = Math.max(1, Math.min(size, entryMax, totalMax - unpacked));
        let data;
        if (method === 0) data = Buffer.from(body.subarray(0, room));
        else if (method === 8) data = inflateRawSync(body, { maxOutputLength: room });
        else throw new Error(`${name} is packed in a way this cannot read`);
        unpacked += data.length;
        return data;
      },
    });
  }
  return out;
}
