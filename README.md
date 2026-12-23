# Night Shift Repo Crew

An overnight agent crew that watches its own repository while the maintainer sleeps: Git status, source marker (TODO/FIXME/HACK) aging, README docs-drift checks, local issue triage, and a morning report with an optional model-written summary.

Built for the WeMakeDevs **Night Shift** hackathon with **Tirion**, run through an **Omega** agent scaffold, and summarized with **DeepSeek V4.1 Flash** accessed via **OpenCode Go** through a local OpenAI-compatible proxy.

## What it does

| Step | What the patrol checks |
| --- | --- |
| `git` | Current branch, dirty file count, and last commit; reports gracefully when the directory is not a Git repository. |
| `todos` | Scans source files for `TODO`, `FIXME`, and `HACK` markers with file and line numbers. Age is reported as unknown because no per-line history is computed. |
| `docs-drift` | Checks relative Markdown links and inline-code file references in `README.md` against the files on disk. |
| `issues` | Triages local Markdown issue notes (title and labels line). If the issues directory is missing, seeds one example issue and reports none triaged yet. |
| `model-summary` | Sends a compact findings payload to DeepSeek V4.1 Flash through the local proxy and stores a summary capped at 120 words. Skipped with `--no-model` or when the proxy is unreachable; the patrol still completes. |

The crew never commits, pushes, opens remote issues, sends messages, or changes source files. It only reads the repository and writes patrol run artifacts.

## Architecture

- **Tirion** (Sonar's coding agent) built this project and its scripts.
- **Omega** provides the agent specification, workflow graph, capability declarations, memory and learning policy, guardrails, and first-run proof scaffold: [omega.agent.json](omega.agent.json), [omega.workflow.json](omega.workflow.json), [omega.capabilities.json](omega.capabilities.json), [omega.blueprint.json](omega.blueprint.json), [omega.eval.json](omega.eval.json), [omega.simulation.json](omega.simulation.json), and the `.omega/` proof files. Those scaffold files are preserved intact.
- **DeepSeek V4.1 Flash via OpenCode Go** is the model used for the optional patrol and morning-report summary. Requests go to the local OpenAI-compatible proxy at `http://127.0.0.1:8000/v1` (model `deepseek-v4.1-flash`, dummy local key). Real credentials are injected by the local proxy and are never stored in this repository.
- **Patrol runner**: [scripts/patrol.mjs](scripts/patrol.mjs) is dependency-free Node ESM (Node 24+ for built-in `fetch`).
- **Night runner**: [scripts/night-run.sh](scripts/night-run.sh) schedules hourly patrols and logs every run with UTC timestamps.
- **Morning report**: [scripts/morning-report.mjs](scripts/morning-report.mjs) aggregates JSONL patrol logs into a dated Markdown report.

The working unattended loop is the three scripts above. The Omega scaffold remains the portable specification and proof surface; its generated tool stubs in [tools.ts](tools.ts) and [skills.ts](skills.ts) are not yet replaced with live Omega runtime implementations.

## Quickstart

Prerequisite: start the local OpenAI-compatible proxy on `127.0.0.1:8000` (forwarding to OpenCode Go). If it is not running, patrol and morning report still complete and record the model summary as skipped or fall back to a deterministic summary.

```bash
# 0. Optional local environment reference (scripts read normal environment variables)
cp .env.example .env
set -a; . ./.env; set +a

# 1. Run one patrol (uses the model proxy if reachable)
npm run patrol
# or: node scripts/patrol.mjs

# 2. Run one patrol without calling any model
node scripts/patrol.mjs --no-model

# 3. Start the overnight hourly runner for 6 hours (first patrol immediately)
npm run night -- 6
# or: bash scripts/night-run.sh 6

# 4. Generate the morning report from runs/*.jsonl
npm run morning
# or: node scripts/morning-report.mjs
```

The scripts have no npm dependencies, so `npm run patrol`, `node scripts/patrol.mjs`, `bash scripts/night-run.sh`, and `node scripts/morning-report.mjs` work without installing the Omega scaffold dependencies. Commands printed in code blocks such as `npm run patrol` are invoked from the repository root.

## Pull-the-plug recovery

Every patrol step checkpoints to `runs/state.json` in this shape:

```json
{
  "patrolId": "patrol-...",
  "startedAt": "2026-12-23T00:00:00.000Z",
  "steps": {
    "git": { "status": "done", "at": "...", "result": { } },
    "todos": { "status": "done", "at": "...", "result": { } }
  }
}
```

`status` is `done`, `skipped`, or `failed` for an interrupted step. Checkpoints are written atomically after every step, so a process killed mid-patrol leaves a resumable state file.

Resume with:

```bash
node scripts/patrol.mjs --resume
```

With `--resume`, completed (`done` or `skipped`) steps are skipped and their saved results are reused; missing or failed steps are executed. If the saved patrol is already complete, `--resume` starts a new patrol, which is what lets hourly runs chain after one another. [scripts/night-run.sh](scripts/night-run.sh) invokes every patrol with `--resume`, so restarting the night runner after a crash or kill recovers the interrupted patrol instead of starting it over.

## Run log format

Artifacts live under `runs/` and `reports/`:

```text
runs/
  <YYYY-MM-DD>.jsonl    # one JSON line appended per completed patrol
  state.json            # current patrol checkpoint (resumable)
  latest.md             # human-readable snapshot of the latest patrol
  night-<YYYY-MM-DD>.log # timestamped night-run log
reports/
  morning-<YYYY-MM-DD>.md # dated morning report
```

Each JSONL line contains:

- `timestamp` — ISO completion time (UTC)
- `startedAt` — ISO patrol start time
- `patrolId` — unique patrol identifier, reused across resumes
- `findings` — structured results for `git`, `todos`, `docsDrift`, and `issues`
- `summary` — model summary when available, otherwise a deterministic fallback summary
- `modelStatus` — `done` or `skipped`
- `modelSkipReason` — present when the model summary was skipped

Morning report filenames and JSONL filenames use the UTC date. The night-run log prefixes every line, including patrol output, with a UTC timestamp and writes start/exit/stopped/completed lines. SIGINT and SIGTERM are trapped and logged as a stopped line while leaving the checkpoint in place.

## Honest status and limitations

- **Implemented and locally verified**: the patrol script with the local model proxy, the `--no-model` path, checkpointed `--resume` behavior, the morning report, and the night-run shell syntax and interrupt trap. The full six-hour overnight wall-clock run is not executed during the build.
- **Omega scaffold status**: `omega.agent.json` and the related Omega files remain the generated scaffold with model `echo`. [tools.ts](tools.ts) and [skills.ts](skills.ts) are still generated stubs, so `npm run check:scaffold` fails by design until those stubs are replaced. The actual unattended loop runs through the three Node/bash scripts, not through generated Omega tool implementations.
- **Issue triage** is local Markdown-file triage only (heading and `Labels:` line). It does not call the GitHub API, does not modify issues, and no remote or public GitHub repository is configured in this workspace.
- **Marker scanning** covers common source extensions, skips generated/vendor/run directories, and reports age as `unknown`; no blame or history aging is computed.
- **Docs drift** checks relative links and inline-code paths in `README.md` only. External URLs are not fetched, and code-fenced commands are ignored.
- **Model dependency**: the optional summaries need the local proxy at `http://127.0.0.1:8000/v1` (or `MODEL_BASE_URL`). If the proxy is down or returns an error, patrol records `model-summary` as skipped and the morning report falls back to a deterministic paragraph. The dummy key in [.env.example](.env.example) is for the local proxy only.
- **SonarQube Cloud is pending**: OAuth and the quality-gate connection are not set up yet, so there are no SonarQube quality-gate results for this repository. No badges or claims are shown for it.

## AI tools disclosure

- **Tirion** — primary coding agent used to build this project.
- **Muse** — planning, orchestration, and review assistance during the build.
- **DeepSeek V4.1 Flash via OpenCode Go** — model used at runtime by the patrol and morning report for optional summaries, through the local proxy.

No other AI tools were used.

## Repository layout

- [omega.agent.json](omega.agent.json) — portable Omega agent spec (kept intact)
- [omega.workflow.json](omega.workflow.json) — Omega workflow graph (kept intact)
- [omega.capabilities.json](omega.capabilities.json) — declared Omega capabilities (kept intact)
- [omega.blueprint.json](omega.blueprint.json) — Omega Builder graph (kept intact)
- [omega.eval.json](omega.eval.json), [omega.simulation.json](omega.simulation.json) — first eval and simulation definitions (kept intact)
- `.omega/` — first-run proof posture and framework bundle
- [scripts/patrol.mjs](scripts/patrol.mjs) — checkpointed patrol runner
- [scripts/night-run.sh](scripts/night-run.sh) — hourly night scheduler and logger
- [scripts/morning-report.mjs](scripts/morning-report.mjs) — morning report generator
- [scripts/check-scaffold.ts](scripts/check-scaffold.ts) — release guard for remaining scaffold stubs
- [package.json](package.json) — scripts for patrol, night run, and morning report
- [.env.example](.env.example) — environment variable examples, including the local model route
- `runs/` — patrol logs, checkpoint state, and latest snapshot
- `reports/` — morning reports
