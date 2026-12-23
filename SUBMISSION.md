# Night Shift Submission Draft (DO NOT SUBMIT without user confirmation)

- Project name: Night Shift Repo Crew
- Tagline: An overnight agent crew that watches its own repository while the maintainer sleeps.
- Description: Built with Tirion, specified and validated with an Omega agent
  scaffold, summarized by DeepSeek V4.1 Flash via OpenCode Go. Hourly patrols
  check Git status, TODO/FIXME aging, README docs drift, and local issue
  triage, checkpoint every step to runs/state.json, survive pull-the-plug
  restarts with --resume, and produce a morning report. The unattended run
  started 2026-12-23 16:05 CST with timestamped logs in runs/; the VM
  restarted several times overnight and the crew resumed each time (gaps are
  honest, no fabricated log lines).
- GitHub repo: https://github.com/IPOP-777/nightshift-agent
- SonarQube Cloud: https://sonarcloud.io/project/overview?id=IPOP-777_nightshift-agent
- Demo video: <PLACEHOLDER - demo.mp4 (170s) needs upload, e.g. YouTube/Loom>
- Team: IPOP (solo)
- Other AI tools used: Muse (orchestration), OpenCode Go / DeepSeek V4.1 Flash (model)

## Tirion feedback (draft)
Tirion built the full patrol runner, night scheduler, morning report and
README in one 10-minute build session (35 tool calls) and self-verified
pull-the-plug resume. Friction: workspace tirion-settings.toml routing needed
a /trust pin, so we launched via env provider profile instead.

## Omega feedback (draft)
Omega scaffold gave a portable agent spec, workflow graph, guardrails and
first-run proof files; `omega validate` and a real `omega agents run` model
call worked through our local OpenAI-compatible proxy. Friction: generated
tool stubs still need wiring to live runtime implementations, so the
unattended loop runs as Tirion-built scripts under the Omega spec.

## Owner steps still needed
1. SonarQube Cloud: go to sonarcloud.io, log in with GitHub (IPOP-777),
   import IPOP-777/nightshift-agent, run analysis, wait for quality gate
   on main, paste project URL above.
2. Upload demo.mp4 and paste video URL above.
3. Confirm final submission on WeMakeDevs before 2026-12-24 02:29 CST.
