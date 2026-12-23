#!/usr/bin/env bash
# Night Shift hourly patrol runner.
#
# PROXY REMINDER: before a full overnight run, start the local OpenAI-compatible
# proxy on 127.0.0.1:8000 (or set MODEL_BASE_URL) that forwards requests to
# OpenCode Go for model deepseek-v4.1-flash. If the proxy is down, patrol still
# completes and records the model summary as skipped; no real credential belongs
# in this repository (use the dummy key from .env.example locally).
#
# Usage: bash scripts/night-run.sh [hours]   (default 6)
# Runs the first patrol immediately, then hourly for the requested window,
# logging every run with timestamps under runs/night-<YYYY-MM-DD>.log.
# Every patrol is invoked with --resume so restarting this script recovers an
# interrupted patrol checkpoint instead of starting that patrol over.

set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
HOURS="${1:-6}"

if ! [[ "$HOURS" =~ ^[0-9]+$ ]] || [ "$HOURS" -lt 1 ]; then
  echo "usage: bash scripts/night-run.sh [hours]  (positive integer, default 6)" >&2
  exit 2
fi

export MODEL_BASE_URL="${MODEL_BASE_URL:-http://127.0.0.1:8000/v1}"
export MODEL_NAME="${MODEL_NAME:-deepseek-v4.1-flash}"

RUNS_DIR="$ROOT/runs"
mkdir -p "$RUNS_DIR"
RUN_DATE="$(date -u +%F)"
LOG_FILE="$RUNS_DIR/night-${RUN_DATE}.log"
SLEEP_PID=""
COUNT=0
STOPPED=0

timestamp() {
  date -u +%Y-%m-%dT%H:%M:%SZ
}

log() {
  printf '[%s] %s\n' "$(timestamp)" "$*" >> "$LOG_FILE"
}

on_stop() {
  local sig="$1"
  if [ "$STOPPED" -eq 0 ]; then
    STOPPED=1
    if [ -n "$SLEEP_PID" ]; then
      kill "$SLEEP_PID" 2>/dev/null || true
      wait "$SLEEP_PID" 2>/dev/null || true
      SLEEP_PID=""
    fi
    log "night-run stopped by SIG${sig}: completed ${COUNT} patrol(s); checkpoint kept in runs/state.json"
  fi
  if [ "$sig" = "INT" ]; then
    exit 130
  fi
  exit 143
}

trap 'on_stop INT' INT
trap 'on_stop TERM' TERM

sleep_until() {
  local target="$1"
  local now remaining
  now="$(date +%s)"
  remaining="$((target - now))"
  if [ "$remaining" -le 0 ]; then
    return 0
  fi
  sleep "$remaining" &
  SLEEP_PID="$!"
  wait "$SLEEP_PID" || true
  SLEEP_PID=""
}

run_patrol() {
  local number="$1"
  local started rc line
  started="$(date +%s)"
  log "patrol #${number} start: node scripts/patrol.mjs --resume"
  node "$ROOT/scripts/patrol.mjs" --resume 2>&1 | while IFS= read -r line; do
    printf '[%s] %s\n' "$(timestamp)" "$line"
  done >> "$LOG_FILE"
  rc="${PIPESTATUS[0]}"
  log "patrol #${number} exit=${rc} duration=$(( $(date +%s) - started ))s"
  if [ "$rc" -ne 0 ]; then
    log "patrol #${number} warning: non-zero exit (crash); continuing after logging"
  fi
  return 0
}

START="$(date +%s)"
END="$((START + HOURS * 3600))"

log "night-run start: hours=${HOURS} pid=$$ model_base_url=${MODEL_BASE_URL} model=${MODEL_NAME}"
log "proxy reminder: confirm the local proxy is listening at ${MODEL_BASE_URL}"

while :; do
  COUNT=$((COUNT + 1))
  SLOT_START="$((START + (COUNT - 1) * 3600))"
  NOW="$(date +%s)"
  if [ "$NOW" -lt "$SLOT_START" ]; then
    sleep_until "$SLOT_START"
  fi

  run_patrol "$COUNT"

  NEXT_SLOT="$((START + COUNT * 3600))"
  if [ "$NEXT_SLOT" -ge "$END" ]; then
    sleep_until "$END"
    break
  fi
  sleep_until "$NEXT_SLOT"
done

ELAPSED="$(( $(date +%s) - START ))"
log "night-run complete: hours=${HOURS} patrols=${COUNT} elapsed=${ELAPSED}s"
printf '[%s] night-run complete: %s patrol(s) over %s hour(s); log: %s\n' "$(timestamp)" "$COUNT" "$HOURS" "$LOG_FILE"
