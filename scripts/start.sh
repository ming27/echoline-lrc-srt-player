#!/usr/bin/env bash
set -euo pipefail

# EchoLine Web — One-Click Local Deploy & Start Script (macOS / Linux)
# Usage:
#   ./scripts/start.sh              # Install, build (if needed), and start on http://localhost:3000
#   PORT=8080 ./scripts/start.sh    # Start on a custom port
#   ./scripts/start.sh --rebuild    # Force a fresh production rebuild
#   ./scripts/start.sh --no-open    # Do not auto-open the browser

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

REBUILD=false
AUTO_OPEN=true
for arg in "$@"; do
  case "$arg" in
    --rebuild) REBUILD=true ;;
    --no-open) AUTO_OPEN=false ;;
    -h|--help)
      echo "EchoLine Web Local Launcher"
      echo "Usage: ./scripts/start.sh [--rebuild] [--no-open]"
      echo "Environment variables: PORT (default: 3000), HOSTNAME (default: 127.0.0.1)"
      exit 0
      ;;
  esac
done

# 1. Verify Node.js >= 24
if ! command -v node >/dev/null 2>&1; then
  echo "[Error] Node.js is not installed. Please install Node.js 24+ (24 LTS recommended) from https://nodejs.org/" >&2
  exit 1
fi

NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]")"
if [ "$NODE_MAJOR" -lt 24 ]; then
  echo "[Error] Node.js 24+ (24 LTS recommended) is required (found $(node -v)). Please upgrade Node.js." >&2
  exit 1
fi

# 2. Load optional .env.local / .env
if [ -f ".env.local" ]; then
  set -a
  # shellcheck disable=SC1091
  source ".env.local"
  set +a
elif [ -f ".env" ]; then
  set -a
  # shellcheck disable=SC1091
  source ".env"
  set +a
fi

PORT="${PORT:-3000}"
BIND_HOST="${HOST:-127.0.0.1}"

# Keep local translation & pronunciation caches inside ./.cache by default
mkdir -p "$ROOT_DIR/.cache/speak-cache"
export TRANSLATE_CACHE_FILE="${TRANSLATE_CACHE_FILE:-$ROOT_DIR/.cache/translate-cache.json}"
export SPEAK_CACHE_DIR="${SPEAK_CACHE_DIR:-$ROOT_DIR/.cache/speak-cache}"

# 3. Install dependencies if node_modules is missing
if [ ! -d "node_modules" ]; then
  echo "==> Installing dependencies..."
  if [ -f "package-lock.json" ]; then
    npm ci
  else
    npm install
  fi
fi

# 4. Build production bundle if needed
if [ "$REBUILD" = true ] || [ ! -f ".next/BUILD_ID" ]; then
  echo "==> Building EchoLine Web..."
  npm run build
fi

URL="http://localhost:${PORT}"
echo ""
echo "=================================================="
echo "  EchoLine Web is starting at: ${URL}"
echo "  Press Ctrl+C to stop."
echo "=================================================="
echo ""

# Open browser after a short delay in the background (best-effort)
if [ "$AUTO_OPEN" = true ]; then
  (
    sleep 2
    if command -v open >/dev/null 2>&1; then
      open "$URL" >/dev/null 2>&1 || true
    elif command -v xdg-open >/dev/null 2>&1; then
      xdg-open "$URL" >/dev/null 2>&1 || true
    fi
  ) &
fi

exec npx next start -H "$BIND_HOST" -p "$PORT"
