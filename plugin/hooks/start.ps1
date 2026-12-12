# Longtable's start-up check on Windows when Claude Code's shell is PowerShell (no Git Bash). The same as start.sh: with
# Node.js 20 or later it hands over to start.mjs, which starts setup in the background and prints nothing; without it,
# it prints no-node.txt for Claude, except for a week after the person said not now (~/.longtable/node-not-now). Under
# Git Bash, start.sh has already run, so this ends at once, as it does on a Mac or Linux computer that has PowerShell. It
# never downloads or installs anything itself.
if ($env:MSYSTEM -or ($PSVersionTable.PSEdition -eq 'Core' -and -not $IsWindows)) { exit 0 }
if (Get-Command node -CommandType Application -ErrorAction SilentlyContinue) {
  & node -e "process.exit(+process.versions.node.split('.')[0] < 20 ? 1 : 0)" 2>$null
  if ($LASTEXITCODE -eq 0) { & node (Join-Path $PSScriptRoot 'start.mjs'); exit 0 }
}
$mark = Join-Path $HOME '.longtable\node-not-now'
if ((Test-Path $mark) -and (((Get-Date) - (Get-Item $mark).LastWriteTime).TotalDays -lt 7)) { exit 0 }
Get-Content -Raw -Encoding UTF8 (Join-Path $PSScriptRoot 'no-node.txt')
exit 0
