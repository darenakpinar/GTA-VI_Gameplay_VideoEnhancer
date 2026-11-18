#!/usr/bin/env bash
# Start the FORGE API and one enhancement worker for local development.
#
#   docker compose up -d        # Redis + PostgreSQL, once
#   scripts/dev-backend.sh
#
# Applies database migrations first. Ctrl-C stops both processes.
set -euo pipefail

cd "$(dirname "$0")/../backend"

if [ ! -x .venv/bin/python ]; then
  echo "backend/.venv is missing. Create it with:" >&2
  echo "  python3.12 -m venv backend/.venv && backend/.venv/bin/pip install -r backend/requirements-dev.txt" >&2
  exit 1
fi
for tool in ffmpeg ffprobe; do
  command -v "$tool" >/dev/null || { echo "$tool is not installed (brew install ffmpeg)." >&2; exit 1; }
done

.venv/bin/alembic upgrade head

PORT="${FORGE_API_PORT:-8000}"
.venv/bin/python -m app.workers.enhancement_worker &
WORKER_PID=$!
.venv/bin/uvicorn app.main:create_app --factory --host 127.0.0.1 --port "$PORT" &
API_PID=$!

stop() { kill "$WORKER_PID" "$API_PID" 2>/dev/null || true; wait 2>/dev/null || true; }
trap stop INT TERM EXIT

# Exit (and stop the other process) as soon as either one dies.
while kill -0 "$WORKER_PID" 2>/dev/null && kill -0 "$API_PID" 2>/dev/null; do sleep 1; done
