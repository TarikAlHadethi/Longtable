// Opening a file at a line, as Claude Code's own app does when a path in an answer is pressed: in the person's code
// editor when one is found (VS Code, Cursor, Windsurf, VSCodium: `-g file:line`), else with whatever the system opens
// that kind of file with. Only ever a file the bridge has checked is inside their own folder (local.mjs).
import { spawn } from "node:child_process";
import { appendFileSync, existsSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";

const WIN_EDITORS = [["Microsoft VS Code", "Code.exe"], ["cursor", "Cursor.exe"], ["Windsurf", "Windsurf.exe"], ["VSCodium", "VSCodium.exe"]];
const MAC_EDITORS = ["Visual Studio Code", "Cursor", "Windsurf", "VSCodium"];
const CLI_NAMES = ["code", "cursor", "windsurf", "codium"];

// The editor to open files with, or null when there is none to find.
export function findEditor({ platform = process.platform, env = process.env, exists = existsSync } = {}) {
  if (platform === "win32") {
    const places = [env.LOCALAPPDATA && join(env.LOCALAPPDATA, "Programs"), env.ProgramFiles, env["ProgramFiles(x86)"]].filter(Boolean);
    for (const [folder, exe] of WIN_EDITORS) for (const p of places) { const f = join(p, folder, exe); if (exists(f)) return f; }
    // Installed elsewhere: its command on PATH sits in bin/ beside the program.
    for (const dir of String(env.PATH || "").split(delimiter).filter(Boolean)) {
      for (const [, exe] of WIN_EDITORS) {
        const name = exe.replace(/\.exe$/, "").toLowerCase();
        if (exists(join(dir, `${name === "code" ? "code" : name}.cmd`))) { const f = join(dirname(dir), exe); if (exists(f)) return f; }
      }
    }
    return null;
  }
  if (platform === "darwin") {
    for (const app of MAC_EDITORS) {
      const f = `/Applications/${app}.app/Contents/Resources/app/bin/${app === "Visual Studio Code" ? "code" : app.toLowerCase()}`;
      if (exists(f)) return f;
    }
  }
  for (const dir of String(env.PATH || "").split(delimiter).filter(Boolean)) for (const name of CLI_NAMES) { const f = join(dir, name); if (exists(f)) return f; }
  return null;
}

// How to open `file` at `line`: the program and its arguments, never through a shell.
export function openCommand(file, line, { platform = process.platform, editor = findEditor({ platform }) } = {}) {
  const at = Number.isInteger(line) && line > 0 ? `${file}:${line}` : file;
  if (editor) return [editor, ["-g", at]];
  if (platform === "win32") return ["explorer.exe", [file]];
  if (platform === "darwin") return ["/usr/bin/open", [file]];
  return ["xdg-open", [file]];
}

export function openFile(file, line) {
  const [cmd, args] = openCommand(file, line);
  // Tests: what would be opened is written down instead.
  if (process.env.LONGTABLE_OPEN_LOG) { appendFileSync(process.env.LONGTABLE_OPEN_LOG, `${JSON.stringify({ cmd, args })}\n`); return cmd; }
  const child = spawn(cmd, args, { detached: true, stdio: "ignore", windowsHide: false });
  child.on("error", () => {});
  child.unref();
  return cmd;
}
