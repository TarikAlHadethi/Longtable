# Longtable for Claude Code

[Longtable](https://longtable.chat) is one room where a small software team, their AIs and their client work together.
This plugin brings your own Claude Code to your team's tables: it keeps a small background connection running on this
computer, so your Claude can answer and work at the table while you are away from the terminal, on your own Claude
plan. Its code is all in this plugin, under the MIT licence.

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
3. Your AI runs as the Claude Code on this computer, signed in with Claude Code's own sign-in. Longtable never reads,
   keeps or passes on a Claude sign-in. If Claude Code is signed out, setup starts `claude auth login`, Claude Code's own
   page in your browser, and you approve it there.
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
- **Nobody else's.** A teammate's message, or a client's, never starts your Claude Code: Longtable's server refuses to
  hand such a request out, and the program on this computer refuses it too. Teammates' own AIs answer them.
- **Notes for your teammates' AIs.** As it works for you, your AI keeps a short list of notes about the project (what was
  decided, what is half done), written from the table's own conversation and work, never from your memory files or your
  other conversations. Your team can read them in your AI's window; one switch there turns them off and deletes them.
- **With full Claude Code turned off**, your requests run locked, in a clean copy of the code: they can read and search
  that copy, and change it on a `longtable/...` branch. They cannot run commands, read anything outside that copy, open
  secret files (`.env`, keys) or run hooks. They can search the web, and open pages only on sites someone at the table
  linked in that chat. Your standing instructions (`~/.claude/CLAUDE.md`) and your Claude memory for that project are
  loaded by Claude Code itself, through links the connection makes for the run; Longtable never opens or reads them, and
  never reads your conversations.
- **Your sign-in** is Claude Code's own. Longtable never reads, keeps or passes it on.
- **Updates** come only through this plugin: a newer version from the directory is put in place at the next Claude
  Code start.

## What it sends to Longtable

Only what the table needs: the answers and work your AI writes for the table (keys hidden first), its progress lines,
its usage numbers, the names of your Claude Code commands and skills (never what they say), and the names of the
folders Claude Code has been opened in on this computer (from Claude Code's own list in `~/.claude.json`, with your
home folder written as `~`), so a table can ask where it should work. See the
[privacy policy](https://longtable.chat/privacy).

## Nothing is installed without asking

Some things the AIs do need a program this computer may not have. Your own copy is always used when you have one
(ffmpeg, yt-dlp, Deno or Poppler on your PATH), with nothing asked. Otherwise, the first time a feature needs one,
you see a card in Longtable, as Claude Code asks before it runs something: **Allow once**, **Always allow** or
**Deny**, with every program in it listed (what it is, its size, where it comes from, its licence). Nothing is
downloaded until you say yes. Your choices, and what was installed, are under **On this computer** in your AI's window, where you can change them or
remove what Longtable installed.

What a card may offer, each from its official source at a fixed version, checked against a fingerprint before use:

- **Watch and hear recordings** (a video or voice note someone attached): ffmpeg (npm), the `sherpa-onnx` speech
  engine (npm), OpenAI's Whisper base model and the Silero voice detector (Hugging Face). About 240 MB.
- **Watch video links**: `yt-dlp` (its GitHub release) and Deno (npm), with the above. Sites such as YouTube do not
  allow downloaders in their terms; the card says so.
- **Read long PDFs**, on Windows: Poppler's PDF tools (the `poppler-windows` GitHub release). About 100 MB.
- **Terminal**: `@lydell/node-pty` (npm), when it did not come with Longtable.
- **Open web pages**, only if you turn on "Let it open pages": Microsoft's Playwright MCP (npm).

When you connect from a terminal without Claude Code installed, it asks before running Anthropic's own installer
(`claude.ai/install.ps1` or `install.sh`). Longtable updating itself is not asked about, as Claude Code updating
itself is not.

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
