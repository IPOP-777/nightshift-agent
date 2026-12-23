# Night Shift Repo Crew

An overnight agent crew that watches its own public repository while the
maintainer sleeps: issue triage, documentation drift checks, TODO/FIXME
aging, and a morning report that says what happened, what was fixed, and
what needs a human.

Built for the WeMakeDevs **Night Shift** hackathon (Dec 17–23, 2026):
build with **Tirion** (Sonar's coding agent), run on **Omega**
(Future AGI's agent framework).

## What the crew does

| Agent | Job |
| --- | --- |
| Triage | Labels and prioritizes new issues, flags duplicates |
| Docs drift | Checks README links/commands against the code and reports mismatches |
| Aging watch | Lists TODO/FIXME items by age and staleness |
| Morning report | Writes one honest handover: done, failed, needs attention |

The crew runs unattended for at least 6 hours, checkpoints its progress to
disk, and survives being killed mid-job: on restart it resumes from the
last saved step instead of starting over (the pull-the-plug test).

## How it is built

- **Tirion** is the main coding agent used to build this project; SonarQube
  Cloud checks every push and the main branch passes the quality gate.
- **Omega** runs the agent team: scheduling, checkpoints, crash-safe resume,
  and the timestamped run log under `runs/`.
- Other AI tools used during development are listed honestly below, per
  hackathon rules.

### AI tools disclosure

- Tirion (primary builder)
- Muse (planning, orchestration, and review assistance)

## Run it

```bash
npm install
npm start            # run the crew once through the Omega SDK
npm run typecheck
omega validate --spec omega.agent.json --json
```

Model configuration: copy `.env.example` to `.env` and set
`OMEGA_MODEL_API_KEY`, `OMEGA_MODEL_BASE_URL`, and `OMEGA_MODEL` for any
OpenAI-compatible endpoint. The built-in `echo` model runs with no key for
smoke tests.

## Layout

- `omega.agent.json` — agent spec (roles, tools, skills)
- `omega.workflow.json` — workflow definition
- `tools.ts` / `skills.ts` — tool and skill implementations
- `runs/` — timestamped unattended run logs
- `reports/` — morning reports

## License

MIT
