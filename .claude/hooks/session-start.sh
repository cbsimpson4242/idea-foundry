#!/usr/bin/env bash
# SessionStart hook for Claude Code cloud sessions: make sure dependencies are installed
# and the browser tests can find a Chromium. Does nothing in local sessions.
set -euo pipefail

if [ "${CLAUDE_CODE_REMOTE:-}" != "true" ]; then
  exit 0
fi

cd "${CLAUDE_PROJECT_DIR:-$(cd "$(dirname "$0")/../.." && pwd)}"

# Node.js 22.13 or newer is required (package.json "engines").
if ! command -v node >/dev/null 2>&1; then
  echo "WARNING: node is not installed; Idea Foundry needs Node.js >= 22.13." >&2
else
  version="$(node --version | sed 's/^v//')"
  major="${version%%.*}"
  rest="${version#*.}"
  minor="${rest%%.*}"
  if [ "$major" -lt 22 ] || { [ "$major" -eq 22 ] && [ "$minor" -lt 13 ]; }; then
    echo "WARNING: Node.js $version found; Idea Foundry needs Node.js >= 22.13. npm ci and the tests may fail." >&2
  fi
fi

# Install dependencies only when node_modules is missing or package-lock.json changed.
stamp="node_modules/.package-lock.sha256"
if command -v sha256sum >/dev/null 2>&1; then
  lock_hash="$(sha256sum package-lock.json | cut -d' ' -f1)"
else
  lock_hash="$(shasum -a 256 package-lock.json | cut -d' ' -f1)"
fi
if [ ! -d node_modules ] || [ ! -f "$stamp" ] || [ "$(cat "$stamp")" != "$lock_hash" ]; then
  echo "Installing dependencies with npm ci..."
  npm ci --no-audit --no-fund
  printf '%s\n' "$lock_hash" > "$stamp"
fi

# Point the browser tests at the available Chrome unless CHROMIUM_PATH is already set.
if [ -n "${CLAUDE_ENV_FILE:-}" ] && [ -z "${CHROMIUM_PATH:-}" ]; then
  echo 'export CHROMIUM_PATH="${CHROME_PATH:-/usr/bin/google-chrome}"' >> "$CLAUDE_ENV_FILE"
fi

exit 0
