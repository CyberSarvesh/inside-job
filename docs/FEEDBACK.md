# Feedback on Tirion and Omega

Only real problems or missing features in Tirion or Omega go here.

- 2026-12-17, Omega: repo examples import `@omega/...` while npm publishes `@future-agi/omega-core`. Docs say subagents are untested on Windows (docs/public-docs/how-to/multi-agent/supervise-cli-coding-agents.md:210).
- 2026-12-17, Tirion 0.5.0: on the OpenRouter free daily limit, a headless run kept retrying until `--timeout` and exited 143, after the edits were already made. It suggested retrying in 3s, although the limit is per day. An earlier exit for a daily quota would save the wait.
- 2026-12-17, Tirion 0.5.0: the run used about 1.06M input tokens and 46 tool calls for a four-line change on `openrouter/free`.
- 2026-12-22, Tirion 0.5.0: with `--prompt-permission-mode fail-on-ask`, `npm test` for a plain `node --test` script asked for network access and ended the run with exit 1. The work was already done. Running `node --test` directly was allowed.
- 2026-12-22, Tirion 0.5.0: on the OpenRouter free daily limit it made 12 reconnect attempts over 283s before giving up with exit 1. A daily limit cannot clear that quickly.
- 2026-12-22, Omega 1.4.2: worked well. A three-step workflow killed with SIGKILL on Windows resumed from our saved checkpoint, and only the interrupted step ran again. It also warns clearly that tool calls re-run on resume without a tool journal.
- 2026-12-22, Tirion 0.5.0: `read_slice` calls from Nemotron arrived with arguments the tool refused. A PreToolUse hook that repairs them (scripts/fix-read-args.mjs) solved it, so hooks are a real strength.
- 2026-12-22, Tirion 0.5.0: it committed to git although the task said not to. A PreToolUse hook now blocks that. A built-in "no git writes" switch would help.
- 2026-12-23, Tirion 0.5.0 with Nemotron 3 Ultra: "completed" with exit 0 does not mean the work was done. T-029 listed four files and changed none. With one file per task, 15 of 16 passed our check, nearly all on the first try. A summary of files changed against files asked for would show this at once.
- 2026-12-23, Tirion 0.5.0 with Nemotron 3 Ultra: asked to add tests for a change that was missing, it wrote tests that expect the wrong value, such as a test named "gives Restarts 0" that checks for "Restarts: 1" (docs/tasks/T-033b.md).
- 2026-12-23, Tirion 0.5.0: after a correct edit it can still exit non-zero because a later command needed permission. Our crew judges the diff, not the exit code.
- 2026-12-23, Omega 1.4.2: a real crew process was killed during a step, and the next process continued from the saved checkpoint.
- 2026-12-23, SonarQube Cloud: in our 8-hour run the default gate passed 14 of 15 small planted behaviour changes. Expected for its purpose, but teams that let agents merge on a green gate should know it.
- 2026-12-23, Omega 1.4.2: 50 workflow runs in 8.19 hours in one process, no crash.
