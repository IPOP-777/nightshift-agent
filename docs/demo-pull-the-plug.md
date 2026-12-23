# Demo video script (<=3 min) + pull-the-plug test

## Shots
1. (0:00-0:30) Problem + crew: README top, architecture line
   Tirion (build) -> Omega (run) -> DeepSeek V4.1 Flash via OpenCode Go.
2. (0:30-1:10) Tirion building: terminal session list / build prompt,
   show scripts/patrol.mjs created, verification output green.
3. (1:10-1:50) Omega crew awake: `omega agents run ... --model openai:deepseek-v4.1-flash`
   plus one patrol: `node scripts/patrol.mjs`, show runs/latest.md findings.
4. (1:50-2:40) Pull-the-plug: start patrol, kill mid-step (Ctrl-C / kill),
   show runs/state.json checkpoint, rerun `node scripts/patrol.mjs --resume`,
   completed steps skipped, patrol finishes, JSONL line appended once.
5. (2:40-3:00) Morning report: reports/morning-<date>.md, 6h runs/ log timestamps.

## Pull-the-plug rehearsal (do before recording)
```bash
node scripts/patrol.mjs & sleep 2; kill %1
cat runs/state.json
node scripts/patrol.mjs --resume
tail -1 runs/$(date +%F).jsonl
```
Expected: resume skips checkpointed steps, no duplicate JSONL patrolId.
