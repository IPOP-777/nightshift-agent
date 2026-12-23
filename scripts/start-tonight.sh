#!/usr/bin/env bash
# Start the >=6h unattended Night Shift run. Run before 19:30 CST 2026-12-23.
# Usage: bash scripts/start-tonight.sh [hours]
set -euo pipefail
cd "$(dirname "$0")/.."
HOURS="${1:-6}"
export PATH="$HOME/.local/bin:$PATH"
export MODEL_BASE_URL="${MODEL_BASE_URL:-http://127.0.0.1:8000/v1}"
export OPENAI_API_KEY="${OPENAI_API_KEY:-dummy-local-proxy}"
export OPENAI_BASE_URL="$MODEL_BASE_URL"

# 1. Ensure local Go proxy is up (injects OpenCode Go credential via surrogate)
if ! curl -sf "$MODEL_BASE_URL/models" >/dev/null 2>&1; then
  echo "[start] proxy not up, starting go_proxy on 8000"
  setsid nohup python3 "$HOME/workspace/custom-connectors/custom.opencode-go/bin/go_proxy.py" 8000 \
    > /tmp/go_proxy.log 2>&1 < /dev/null &
  sleep 3
fi
curl -sf "$MODEL_BASE_URL/models" >/dev/null && echo "[start] proxy OK"

mkdir -p runs reports
echo "[start] $(date -Is) launching ${HOURS}h night run (patrol hourly + Omega crew check each cycle)"
# 2. Night run loop (patrol hourly, checkpointed, resumable)
setsid nohup bash scripts/night-run.sh "$HOURS" >> "runs/night-$(date +%F).log" 2>&1 < /dev/null &
echo "[start] night-run pid $!"
echo "[start] logs: runs/night-$(date +%F).log  runs/$(date +%F).jsonl  runs/latest.md"
echo "[start] morning report after run: node scripts/morning-report.mjs"
