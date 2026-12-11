#!/bin/sh
# Longtable's start-up check on macOS, Linux and Windows with Git Bash (Claude Code's shell there). With Node.js 20 or
# later it hands over to start.mjs, which starts setup in the background and prints nothing. Without it, it prints
# no-node.txt for Claude, who offers once to install Node.js; for a week after the person said not now
# (~/.longtable/node-not-now, written by the skill), it prints nothing. It never downloads or installs anything itself.
root="${CLAUDE_PLUGIN_ROOT:-$(cd "$(dirname "$0")/.." && pwd)}"
if command -v node >/dev/null 2>&1 && node -e "process.exit(+process.versions.node.split('.')[0] < 20 ? 1 : 0)" >/dev/null 2>&1; then
  exec node "$root/hooks/start.mjs"
fi
if [ -n "$(find "$HOME/.longtable/node-not-now" -mtime -7 2>/dev/null)" ]; then exit 0; fi
cat "$root/hooks/no-node.txt"
exit 0
