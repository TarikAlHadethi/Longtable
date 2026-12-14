# Longtable for Claude Code

[Longtable](https://longtable.chat) is one room where a small software team, their AIs and their client work together.
This plugin brings your own Claude Code to your team's tables: it keeps a small background connection running on this
computer, so your Claude can answer and work at the table while you are away from the terminal, on your own Claude
plan. It is open source: [github.com/TarikAlHadethi/Longtable](https://github.com/TarikAlHadethi/Longtable).

## Install

In Claude Code:

```
/plugin install longtable --marketplace TarikAlHadethi/Longtable
```

## What happens when you install it

1. The next time Claude Code starts, the plugin's start-up hook (Node.js running `hooks/start.mjs`) runs Longtable's
   setup in the background. It prints nothing, adds nothing to your conversation, takes well under a second and leaves
   nothing running; when several sessions start at once, only one setup runs.
   - **No Node.js on this computer?** Claude Code then shows "SessionStart hook failed ... node" when it starts. Tell
     Claude "set up Longtable" (or ask about that line) and it offers to install Node.js for you: with winget on Windows,
     Homebrew or Node's own installer on macOS, or Node's official download (checked against its published checksum)
     into your home folder on Linux. Nothing is installed unless you say yes and approve the command.
2. If this computer is not linked to your Longtable account yet, a page opens in your browser: **Link this computer?**
   Linking needs you, signed in to longtable.chat, to press Link.
3. The background connection gets its own Claude sign-in, through Claude Code's own `claude setup-token` page in your
   browser (you approve it there). It is kept on this computer only (encrypted for
   your user on Windows; on macOS and Linux, in a file only your user can read), handed only to Claude Code itself, and
   never sent to Longtable.
4. The connection starts with the computer from then on (Windows Task Scheduler, a macOS LaunchAgent, or a systemd
   user service), with no window.
5. On longtable.chat, each table asks **Where should it work?** and lists your Claude Code environments. You pick one.

Setup does nothing more once everything is in place, so later Claude Code starts are not slowed.

## Try it

- "Is Longtable set up on this computer?"
- "Link this computer to my Longtable account."
- "Which folders can Longtable work in here?"

## What it runs and where

- **Your own requests** at a table run as your own Claude Code in the folder you picked, with your settings, rules,
  skills and MCP servers, as at home. Anything your settings do not already allow is sent to you in Longtable to
  approve or deny. The permission mode (Manual, Accept edits, Auto, Plan, Bypass) is yours to pick in your AI's window
  at the table; nothing changes your Claude Code settings.
- **A teammate's request** that your AI helps with runs locked, in a clean copy of the code: it can read and search
  that copy, and change it only for work the table asked for, on a `longtable/...` branch. It cannot run commands, read
  anything outside that copy, open secret files (`.env`, keys) or run hooks. It can search the web, and open pages only
  on sites someone at the table linked in that chat. Your standing instructions
  (`~/.claude/CLAUDE.md`) and your Claude memory for that project are loaded by Claude Code itself, through links the
  connection makes for the run; Longtable never opens or reads them, and never reads your conversations.
- **Updates** come only through this plugin: a newer version from the directory is put in place at the next Claude
  Code start.

## What it sends to Longtable

Only what the table needs: the answers and work your AI writes for the table (keys hidden first), its progress lines,
its usage numbers, the names of your Claude Code commands and skills (never what they say), and the names of the
folders Claude Code has been opened in on this computer (from Claude Code's own list in `~/.claude.json`, with your
home folder written as `~`), so a table can ask where it should work. See the
[privacy policy](https://longtable.chat/privacy).

## What it may fetch, and only when needed

Each comes from its official source at a fixed version, and is checked against a fingerprint before it is used.

- **Claude Code**, if it is not on this computer: Anthropic's own installer (`claude.ai/install.ps1` or `install.sh`).
- **The terminal library** (`@lydell/node-pty` from npm), the first time you open the terminal at a table, and for the
  Claude sign-in page.
- **To watch a video or hear a voice note** someone attached or linked at the table: ffmpeg (from npm), the
  `sherpa-onnx` speech engine (npm) and its Whisper model (Hugging Face), and for video links `yt-dlp` (its GitHub
  release) with Deno (npm).
- **To read a PDF someone attached**, on Windows when the computer has none: Poppler's PDF tools (the
  `poppler-windows` GitHub release, about 44 MB once). On a Mac or Linux the computer's own are used when present.
- **A browser for your AI**, only if you turn on "Let it open pages": Microsoft's Playwright MCP from npm.

## How much room it takes

Longtable keeps one copy of each project's code on this computer however many tables use it, made from your own
repository where you have one (on a disk that can clone files, those copies take almost no room). It tidies itself and
stays under 10 GB; `longtable storage 20` sets another limit, and `longtable storage` says how much it uses.

## Requirements

Claude Code, on Windows, macOS or Linux. Longtable runs on Node.js 20 or later; without it, Claude offers to install it
(see above).

## Troubleshooting

Ask Claude "Is Longtable set up on this computer?". The background connection writes what it does to
`~/.longtable/runner.log`. To remove Longtable from this computer, ask Claude to stop Longtable here (it takes your AI
off every table and unlinks the computer), then uninstall the plugin.

## Support

hello@longtable.chat, or an issue at [github.com/TarikAlHadethi/Longtable](https://github.com/TarikAlHadethi/Longtable/issues).
Security reports: see [SECURITY.md](https://github.com/TarikAlHadethi/Longtable/blob/main/SECURITY.md).
