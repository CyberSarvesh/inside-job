# Feedback on Tirion and Omega

Only real problems or missing features in Tirion or Omega go here.

- 2026-12-17, Omega: repo examples import `@omega/...` while npm publishes `@future-agi/omega-core`. Docs say subagents are untested on Windows (docs/public-docs/how-to/multi-agent/supervise-cli-coding-agents.md:210).
- 2026-12-17, Tirion 0.5.0: on the OpenRouter free daily limit, a headless run kept retrying until `--timeout` and exited 143, after the edits were already made. It suggested retrying in 3s, although the limit is per day. An earlier exit for a daily quota would save the wait.
- 2026-12-17, Tirion 0.5.0: the run used about 1.06M input tokens and 46 tool calls for a four-line change on `openrouter/free`.
- 2026-12-22, Tirion 0.5.0: with `--prompt-permission-mode fail-on-ask`, `npm test` for a plain `node --test` script asked for network access and ended the run with exit 1. The work was already done. Running `node --test` directly was allowed.
- 2026-12-22, Tirion 0.5.0: on the OpenRouter free daily limit it made 12 reconnect attempts over 283s before giving up with exit 1. A daily limit cannot clear that quickly.
- 2026-12-22, Omega 1.4.2: worked well. A three-step workflow killed with SIGKILL on Windows resumed from our saved checkpoint, and only the interrupted step ran again. It also warns clearly that tool calls re-run on resume without a tool journal.
