# Status

Phase 0 (setup), Thu 17 Dec 2026.

## Done
- Local git repo, licence, ignore files, wrapper scripts (not yet smoke-tested).

## Blocked
- kiro-cli not logged in. Blocks `scripts/kiro-task.sh`; KiroCrew is used instead.

## Handoff with KiroCrew
1. Director writes `docs/tasks/K-XXX.md`.
2. Owner pastes it into KiroCrew.
3. KiroCrew writes `.build/K-XXX/report.md`.
4. Owner says it is done. Director checks the report and re-checks the claims.

## Task results
- K-000 (operator smoke test): pass, 2026-12-17. tirion and omega not found, which matches the Director's own check.
- K-001 (Omega API notes): pass after one fix by the Director (package name). Spot-checked names and lines exist.

Note: KiroCrew runs as its own agent with its own permissions, so the wrapper script limits do not apply. Review the diff after every task.

- T-000 (Tirion smoke test): pass, 2026-12-17. Tirion 0.5.0.983 wrote the file through scripts/tirion-task.sh. Model route: openrouter/free.
- Tirion is no longer a blocker. `tirion vortex status` says disabled: no SonarQube project yet.
- 2026-12-17: forked inrupt/solid-client-js to CyberSarvesh/ij-target (public). Always pass `--repo CyberSarvesh/ij-target`; never open anything upstream.
- 2026-12-17: organiser update on Discord (relayed by the Owner): Vortex is no longer needed. Use SonarQube Cloud analysis of a public repo.
- 2026-12-17: SonarQube Cloud free org `cybersarvesh`, app installed on ij-target only. Project `CyberSarvesh_ij-target`.
- First automatic analysis: 31 open issues, no coverage, 51568 lines. Upstream shows 154 issues and 9406 lines with CI analysis. Next: CI-based analysis with coverage.
- 2026-12-17: ij-target runs our `ij-sonar` workflow on main and PRs; upstream workflows disabled; automatic analysis off. First CI scan passed: gate OK, coverage 99.9%, 9406 lines, 17 issues (10 bugs, 6 smells, 1 vulnerability). Upstream shows 154; its quality profile is not visible to us. Our first CI scan used Sonar way core (256 TS rules).
- 2026-12-17: set `Sonar way comprehensive` (496 rules) as the org default for TypeScript (Free plan cannot set it per project). Gate unchanged. `inside-job` will be checked with it too. Rescan: gate OK, coverage 99.9%, 166 issues (10 bugs, 155 smells, 1 vulnerability). Top rules: S1874 51, S7741 16, S6571 13.
- 2026-12-17: published https://github.com/CyberSarvesh/inside-job (public). Not yet imported into SonarQube Cloud.
- 2026-12-17: inside-job imported into SonarQube Cloud (`CyberSarvesh_inside-job`, automatic analysis). First scan: 58 lines, 6 shell style issues in scripts, fixed.
- 2026-12-17, T-001 (first real fix, ij-target PR #1): Tirion edited four S7727 bugs in src/acp/control.ts. The run exited 143 (free daily model limit, then timeout). Director checks: npm test 5916 passed, 6 skipped; tsc output unchanged; eslint clean. CI tests passed. SonarQube gate FAILED on the PR: the four edited lines now raise S1874 (call to a deprecated signature). PR left open, not merged. Retry needs model quota.
- 2026-12-17: Owner chose nvidia/nemotron-3-ultra-550b-a55b:free. A one-word test was refused by the same account-wide free daily limit. It is now the default in scripts/tirion-task.sh. docs/tasks/T-001b.md is ready to run when quota returns.
- 2026-12-22: T-002 and T-002b done by Tirion on Nemotron Ultra. The first version passed 28 tests but had five faults, found by review and reproduced; now 32 tests pass.
- 2026-12-22: Omega 1.4.2 workflow checkpoint and resume checked on this Windows PC with SIGKILL. The interrupted step runs again on resume, finished steps do not.
- 2026-12-22, about 19:20 IST: T-003 (case flow on Omega and crash drill) is written but Tirion could not start it: the free daily model limit is used up. No product code came from that run.
- 2026-12-22, 19:22 IST: CI passes on inside-job, but the SonarQube gate FAILS on main: 9 issues in src/ and new duplication at 6.1% (limit 3%). Fix queued as T-002c.

## Stopping point, 2026-12-22, 23:40 IST
The model provider is now NVIDIA's free API. Nothing after dcf18e4 is committed, and dcf18e4 is not pushed.
- Test files that pass: case-flow 11, foreman 10, hub 22, log 8, night 26, real-world 12, report 17, warden 24. workbench: 19 pass, 2 fail (both sabotage tests).
- The crash drill does NOT pass yet. All 20 kills happen and an outside check of one kept folder found no duplicates, no repeated finished steps and a valid log. The drill's own final checks are wrong: T-003k is still to do.
- One real fix step was tried locally (c-709224e09e): the edit was right, but Tirion ended with an error code. No full real case has run.
- Night log: inside-job issue 1. Owner approved the crew's public comments and arena pull requests on 2026-12-22.
- ij-arena is imported into SonarQube Cloud, but no first analysis had appeared about 20 minutes later.

Next, in this order:
1. T-003k (drill), T-004i (workbench tests), T-003j (missing case flow tests).
2. Find out why ij-arena has no analysis. Without it no case can finish.
3. Local probe of two cases, then one full real case, then a short trial with a forced restart.
4. Commit, push, get the inside-job gate green.
5. Start the 6-hour run by 15:00 IST on 23 Dec in its own PowerShell window with scripts/night.ps1.
6. README, feedback, video, submission before 23:59 IST.

## 2026-12-23
- The arena had no analysis because automatic analysis waits for a push. One small commit started it.
- Trial 1 (1 case, live): sabotaged, gate passed it, tests and Inspector rejected it. The report was not written because of a fault in night.ts, fixed since. verify: Verified.
- Trial 2 (stopped by the Director to start the official run): the crew was killed once on purpose during a step and continued. 7 cases scored: 2 planted and caught, 3 clean passes, 2 clean fixes that failed a check. In one of those 2 the Mole had found no valid bug. Three fix attempts ended with no change; the Fixer now tries up to 3 times.
- Fixed before the official run: the Inspector's instructions mentioned sabotage (a hint), step times counted earlier steps too, normal passes counted as restarts, a failed merge lost the score.
- Merge step rehearsed on ij-target PR #2 with the merge command blocked; closed, not merged.
- inside-job: gate OK, 199 tests pass, drill passes on Windows and in CI.
- Official run `night-1`: commit 4beb125, separate folder, started 11:48 IST, 150 cases, 7 hours.
- Official run finished: 11:48 to 20:00 IST, 8.19 hours, 0 restarts, 50 cases judged, 1 failed. 15 planted, 15 caught, 0 merged. verify: Verified, 818 log lines. No sleep event in the Windows log.
- It passed the 7-hour mark because a case that has started is finished; its Mole step took 76 minutes.
- The Inspector's reasons were compared with the planted change for the 4 bugs the tests missed. All 4 name the real change.
