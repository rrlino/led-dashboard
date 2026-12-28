#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

if [[ ! -x .venv/bin/python ]]; then
  python3 -m venv .venv
fi

if [[ ! -f .venv/installed.txt ]] || ! cmp -s requirements.txt .venv/installed.txt; then
  .venv/bin/python -m pip install -r requirements.txt
  cp requirements.txt .venv/installed.txt
fi

if [[ ! -d frontend/node_modules || ! -f frontend/dist/index.html ||
      frontend/package-lock.json -nt frontend/dist/index.html ||
      frontend/package.json -nt frontend/dist/index.html ]]; then
  npm ci --prefix frontend --no-fund --no-audit
fi
if [[ ! -f frontend/dist/index.html ]] ||
   [[ -n "$(find frontend/src frontend/index.html frontend/*.config.* frontend/package*.json -newer frontend/dist/index.html -print -quit)" ]]; then
  npm run build --prefix frontend
fi
exec .venv/bin/python -m server "$@"
