# Status

Phase 0 (setup), Thu 17 Dec 2026.

## Done
- Local git repo, licence, ignore files, wrapper scripts (not yet smoke-tested).

## Blocked
- Tirion not found. Blocks the Phase 0 gate.
- kiro-cli not logged in. Blocks `scripts/kiro-task.sh`; KiroCrew is used instead.

## Handoff with KiroCrew
1. Director writes `docs/tasks/K-XXX.md`.
2. Owner pastes it into KiroCrew.
3. KiroCrew writes `.build/K-XXX/report.md`.
4. Owner says it is done. Director checks the report and re-checks the claims.
