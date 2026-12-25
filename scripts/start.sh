#!/usr/bin/env bash
# Start Myat Kaung Accounting after the first setup.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

if [[ ! -f server/.env ]] || [[ ! -d server/node_modules ]] || [[ ! -d web/node_modules ]]; then
  echo "ပထမဆုံးအကြိမ် ဖြစ်နေသည်။ setup ကို ခေါ်ပါမည်။"
  exec npm run setup
fi

if [[ -f /run/ostree-booted ]] && command -v podman >/dev/null 2>&1; then
  if podman container exists myat-kaung-pg >/dev/null 2>&1; then
    podman start myat-kaung-pg >/dev/null || true
  fi
fi

cleanup() {
  if [[ -n "${API_PID:-}" ]]; then kill "$API_PID" >/dev/null 2>&1 || true; fi
  if [[ -n "${WEB_PID:-}" ]]; then kill "$WEB_PID" >/dev/null 2>&1 || true; fi
}
trap cleanup EXIT INT TERM

echo "API နှင့် Web ဖွင့်နေသည်။ ရပ်ရန် Ctrl+C နှိပ်ပါ။"
npm run dev --prefix server &
API_PID=$!
npm run dev --prefix web &
WEB_PID=$!

echo "Web: http://localhost:5173"
wait
