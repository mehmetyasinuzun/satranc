#!/usr/bin/env bash
# Satranç Analiz ve Antrenman — yerel sunucuyu başlatır.
set -euo pipefail
cd "$(dirname "$0")"

if [ ! -x .venv/bin/python ]; then
  echo "Sanal ortam yok. Kurulum:"
  echo "  python3.12 -m venv .venv && .venv/bin/pip install -r requirements.txt"
  exit 1
fi

if ! command -v stockfish >/dev/null 2>&1 && [ -z "${STOCKFISH_PATH:-}" ]; then
  echo "Stockfish bulunamadı. Kurulum:  brew install stockfish"
  exit 1
fi

PORT="${SATRANC_PORT:-${PORT:-8733}}"
echo "Sunucu:  http://127.0.0.1:${PORT}"
exec .venv/bin/python -m uvicorn web.app:app --host 127.0.0.1 --port "${PORT}" "$@"
