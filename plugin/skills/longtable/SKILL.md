---
name: longtable
description: Check, link or unlink Longtable on this computer. Use when the user asks whether Longtable is set up or connected, asks to link this computer to their Longtable account, asks which folders Longtable can work in, or asks to stop or remove Longtable here.
---

# Longtable on this computer

Longtable (longtable.chat) is one room where a small software team, their AIs and their client work together. This
plugin keeps a background connection running so the user's own Claude Code can take part at their tables on their own
plan. Everything below runs the plugin's own program with Node. Run each command as written, from any folder, with
`<base>` being this skill's base directory.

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

## Stop it on this computer

Only when the user clearly asks to remove or stop Longtable here, and after they confirm: it takes their AI off every
table and unlinks this computer.

```
node "<base>/../../connect/bin/longtable.mjs" disconnect
```

## If something fails

- `node` not found: Longtable needs Node.js 20 or later. Offer to install the current LTS from nodejs.org with the
  user's permission, then start a new Claude Code session.
- The background connection keeps a log at `~/.longtable/runner.log`. Read its last lines to see what went wrong, and
  explain it in plain words.
