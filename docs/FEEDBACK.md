# Feedback on Tirion and Omega

Only real problems or missing features in Tirion or Omega go here.

- 2026-12-17, Omega: repo examples import `@omega/...` while npm publishes `@future-agi/omega-core`. Docs say subagents are untested on Windows (docs/public-docs/how-to/multi-agent/supervise-cli-coding-agents.md:210).
- 2026-12-17, Tirion 0.5.0: on the OpenRouter free daily limit, a headless run kept retrying until `--timeout` and exited 143, after the edits were already made. It suggested retrying in 3s, although the limit is per day. An earlier exit for a daily quota would save the wait.
- 2026-12-17, Tirion 0.5.0: the run used about 1.06M input tokens and 46 tool calls for a four-line change on `openrouter/free`.
