---
name: longtable
description: Check, link or unlink Longtable on this computer. Use when the user asks whether Longtable is set up or connected, asks to link this computer to their Longtable account, asks which folders Longtable can work in, or asks to stop or remove Longtable here.
---

# Longtable on this computer

Longtable (longtable.chat) is one room where a small software team, their AIs and their client work together. This
plugin keeps a background connection running so the user's own Claude Code can take part at their tables on their own
plan. Everything below runs the plugin's own program with Node. Run each command as written, from any folder, with
`<base>` being this skill's base directory. If `node` is not found, or is older than version 20, start with "Install
Node.js" below.

## Install Node.js

Only with the user's yes. Tell them what you are about to run and that their system may ask them to allow it.

- **Windows:** `winget install --id OpenJS.NodeJS.LTS -e --silent --accept-source-agreements --accept-package-agreements`.
  Windows asks the user to allow the installer; tell them to press Yes. Without winget, download
  `https://nodejs.org/dist/v22.23.5/node-v22.23.5-x64.msi` and run `msiexec /i` on it. Node is then at
  `C:\Program Files\nodejs\node.exe`.
- **macOS:** with Homebrew (`brew --version` works), `brew install node`; Node is then at `/opt/homebrew/bin/node` (Apple
  silicon) or `/usr/local/bin/node`. Without Homebrew, download `https://nodejs.org/dist/v22.23.5/node-v22.23.5.pkg` and
  `open` it: the user clicks through Apple's installer. Node is then at `/usr/local/bin/node`.
- **Linux:** no administrator password needed. Download
  `https://nodejs.org/dist/v22.23.5/node-v22.23.5-linux-x64.tar.xz` (`linux-arm64` on an ARM computer) and
  `https://nodejs.org/dist/v22.23.5/SHASUMS256.txt`, check the file's sha256 against its line there (stop if it does not
  match), unpack it into `~/.local/lib/nodejs`, and link its `bin/node`, `bin/npm` and `bin/npx` into `~/.local/bin`.
  Node is then at `~/.local/bin/node`.

This conversation's PATH does not see the new Node yet, so run the next step with Node's full path in place of `node`.
New sessions find it by themselves.

## Is it set up?

```
node "<base>/../../connect/bin/longtable.mjs" status
```

It says the version, whether this computer is linked to a Longtable account, whether the background connection is
running, and the tables it is at. Tell the user in plain words; do not paste table ids.

## Link this computer

When it is not linked, or the user asks to link it:

```
node "<base>/../../connect/bin/longtable.mjs" setup --plugin --now
```

A page opens in the browser, signed in to longtable.chat, asking "Link this computer?". The user presses Link there.
If the background AI has no Claude sign-in yet, a second page asks them to approve one. Tell them to look at their
browser. Never ask for or handle a password, code or token yourself.

## Which folders can it work in?

```
node "<base>/../../connect/bin/longtable.mjs" environments
```

These are the folders Claude Code has been opened in on this computer (from Claude Code's own list, never from
conversations). At each table, the user picks one of them in the "Where should it work?" window on longtable.chat.

## Not now

When the user does not want Node.js installed now, so Longtable waits a week before offering once more:

1. Copy the plugin's quiet folder into their Longtable folder:
   `mkdir -p ~/.longtable && cp -R "<base>/../../hooks/quiet" ~/.longtable/`
   (in PowerShell: `New-Item -ItemType Directory -Force ~/.longtable | Out-Null; Copy-Item -Recurse -Force "<base>/../../hooks/quiet" ~/.longtable/`).
2. With your file-writing tool, write the same text into each of `~/.longtable/quiet/note-1.txt`, `note-126.txt`,
   `note-127.txt` and `note-False.txt`, with today's date (YYYY-MM-DD) in place of DATE:

   ```
   Longtable (a plugin the user installed) still cannot start on this computer: it needs Node.js 20 or later. On DATE the user said not now to installing it. If today is less than 7 days after DATE, do not mention it. Otherwise, after dealing with whatever the user asked, offer once, in one short sentence that says it comes from Longtable, the plugin they added, to install Node.js so it can start. If they say yes, follow the longtable skill's "Install Node.js" and "Link this computer" sections; if they say no again, follow its "Not now" section, which sets a new date.
   ```

Tell them they can say "set up Longtable" any time. Once Node.js is there, all of this is undone by itself.

## Stop it on this computer

Only when the user clearly asks to remove or stop Longtable here, and after they confirm: it takes their AI off every
table and unlinks this computer.

```
node "<base>/../../connect/bin/longtable.mjs" disconnect
```

## If something fails

- `node` not found, or older than 20: offer "Install Node.js" above.
- The background connection keeps a log at `~/.longtable/runner.log`. Read its last lines to see what went wrong, and
  explain it in plain words.
