# Omega API notes (K-001, names checked by the Director against omega-ref)

Paths are relative to `C:\Users\User\dev\omega-ref` (call it `REF`). Format: `file:line`.
`CB39` = `examples/cookbook/39-crash-safe-workflow/index.mjs`, `CB41`, `CB42`, `CB43`, `CB52` likewise
(`42-payment-saga`, `41-nightly-scheduled-agent`, `43-fair-work-queue`, `52-supervise-cli-subagents`).
`DOC52` = `docs/public-docs/how-to/multi-agent/supervise-cli-coding-agents.md`.

## Imports
The files import `@omega/core` (CB39:32, CB42:31, CB43:20, CB52:34) and `@omega/core/testing` (CB39:34, CB42:33).
Translation: we write `@future-agi/omega-core` and `@future-agi/omega-core/testing`. Director check: npm has
`@future-agi/omega-core` 1.4.2; the clone's own package.json still says `@omega/core` 1.0.1 and exports `./testing`.
Re-check names against the installed 1.4.2 package in T-001. The CLI binary is `omega` (CB41:2).

## 1. Defining an agent
- Agent spec object `{ id, name, instructions, model, tools }`: CB39:95-101. `tools: []` means no tools offered (CB39:100).
- Spec as a file: `omega.agent.json` with `id, name, instructions, model` (`examples/cookbook/41-nightly-scheduled-agent/omega.agent.json:2-5`). `"model": "echo"` is the built-in test model.
- `tool({ name, description, inputSchema, execute })`: CB39:46-56. Schema is a plain map like `{ sku: "string", quantity: "number" }` (CB39:49).
- `ToolRegistry` + `.register()`: CB39:139-140. `ProviderRegistry().register(model)`: CB39:141. `OmegaRuntime({ tools, providers })`: CB39:141.
- Model for tests: `liveOrScripted({ scripted: { id, turns }, maxCalls })` (CB39:92). Env `OMEGA_LIVE_MODEL=<vendor>:<model>` switches it to a real model (CB39:12).
- Running one agent directly (`runAgent`): only named in a comment (CB43:63). Signature not found.

## 2. Workflows, checkpoints, resume
- `defineWorkflow({ id, name, steps }).workflow`: CB39:107-122.
- Steps: `inputStep()` (CB39:111), `toolStep(id, toolName, { arguments, retry })` (CB39:112), `agentStep(id, spec, { input })` (CB39:115), `outputStep(id, { inputFrom })` (CB39:120).
- Templates `{{input.x}}`, `{{nodes.<id>.content.<field>}}`: CB39:112, CB39:117.
- Retry: `retry: { maxAttempts: 3, backoffMs: 20 }`: CB39:112.
- `new AgentWorkflowRunner({ runtime, agents: [spec], onEvent })`: CB39:142. `runner.run(workflow, { input })`: CB39:176.
- Checkpoint saved from `onEvent` when `event.kind === "workflow.checkpointed"`; fields `event.workflowRunId`, `event.checkpoint`: CB39:130-131. The runner awaits `onEvent` (CB39:125-126 comment).
- Checkpoint fields seen: `phase`, `superstep`, `nextNodeIds`, `completedNodeIds`, `state.input`: CB39:133, CB39:182 and CB39:163.
- Resume: `runner.resume(workflow, { input }, { checkpoint })`: CB39:163. Finished steps are not run again (CB39:158-159).
- Result fields: `status`, `steps[].nodeId/.attempts/.superstep`, `output`: CB39:180-185.
- `maxSupersteps` defaults to 64; `config.timeoutMs` is a budget hint: `examples/cookbook/39-crash-safe-workflow/README.md:295` (which cites `packages/core/src/workflow.ts`; I did not open that file).

## 3. Scheduling
Scheduling is CLI-based, not a library call (CB41:1-12).
- Queue tonight's run: `omega durable-task due-run --spec omega.agent.json --schedule-file nightly.schedule.json --run-store .omega/runs.sqlite --input-template "..." [--now <iso>] --json`: CB41:60-68.
- Run the queue: `omega worker --run-store .omega/runs.sqlite --max-runs 10 --json`: CB41:76.
- Schedule file `{ scheduleId, taskId, cadence: "daily", lastRunAt }`: `.../41-nightly-scheduled-agent/nightly.schedule.json:2-5`.
- Epoch id is the due time (lastRunAt + 1 day), so one night is queued once: CB41:56-58.
- `lastRunAt` is NOT updated by the CLI. Our code must write it after a successful run: CB41:5-8, CB41:73-88.
- Output fields used: `receipt.records[].dueReason/.nextEpochId`, `receipt.counts.queued/.alreadyQueued/.due/.skipped` (CB41:118,149); `worker.runs[].status/.metadata.durableTaskScheduleId/.metadata.durableTaskScheduleDueState.nextRunAt` (CB41:78-80).
- The CLI worker only drains with echo, chat-completions or anthropic providers: CB41:11-12. No live mode.
- `cadence` values other than `"daily"`: not found.

## 4. Compensation and idempotency
- Journal: `new FileOmegaDurableTaskJournalStore(path)`: CB42:41.
- `runOmegaDurableTaskEpoch({ taskId, epochId, steps, journal, takeOverStepIds })`: CB42:94.
- Step `{ stepId, stepKind: "activity" | "compute", input, handler }`: CB42:48-50, CB42:79-80. Activity results are replayed on re-run, compute always re-runs (CB42:43-45).
- Handler gets `{ idempotencyKey }` (CB42:69) or `{ priorResults }` (CB42:81). Returns `{ result, rollbackRefs: { rollbackBundleId } }` (CB42:54).
- Recovery plan: `planOmegaDurableTaskRecovery({ taskId, epochId, journal, expectedStepIds, planId, staleAfterMs })`: CB42:117-124. Default `staleAfterMs` is 300000; fields `decision`, `recoveryStatus`, `unsafeStartedStepIds`: CB42:110-114, CB42:222-223.
- Undo: `compensateOmegaDurableTaskEpoch({ taskId, epochId, journal, compensate })`: CB42:194. Newest step first, a second pass does nothing (CB42:182-183, CB42:230).
- Review for a person: `DurableRunRecoveryActionScheduler({ controller, resolveRun })` (CB42:158), `applyOmegaDurableTaskRecoveryPlan({ plan, actions })` (CB42:173), `DurableRunController({ runtime, store, trace })` (CB42:147-151), `FileDurableRunStore` (CB42:149), `controller.resume(run.id)` (CB42:179).
- Side effects in plain tools (CB39) have no built-in idempotency; the code only passes its own key `book-${orderId}` (CB39:72).

## 5. Work queues
- `createWorkQueue({ filePath | eventStore, now, leaseVisibilityMs, tenantWeights })`: CB43:40. SQLite store: `createWorkQueueSqliteEventStore({ databasePath })`: CB43:38.
- `queue.enqueue({ tenantId, idempotencyKey, kind, payload, priority, maxAttempts })` returns `{ item, deduped }`: CB43:45-53, CB43:58.
- `queue.lease(workerId)` returns `{ item, leaseId }` or undefined: CB43:78, CB43:85.
- `queue.complete(leaseId)`, `queue.fail(leaseId, message, { retryInMs })`, both return `.state`: CB43:91-93. States seen: `queued`, `leased`, `done`, `dead`.
- `queue.list({ state })`, `listDead()`, `listEvents()`, `getLiveByIdempotencyKey(key, tenantId)`, `close()`: CB43:105, CB43:142, CB43:156, CB43:140, CB43:157.
- Item fields: `notBefore`, `leaseExpiresAt`, `attempts`, `lastError`: CB43:105-106, CB43:142.
- Order: priority, then weighted tenant fairness, then FIFO: CB43:5-6. `priority` values seen: `"critical"`, `"low"` (CB43:52-53).
- A stale ack throws an error with `name` and `code`: CB43:144-148. The code value: not found in index.mjs.
- Reopening the log replays the state: CB43:31-33.

## 6. Budgets
No dedicated budget API in the files I was told to read. Things that act like limits:
- `timeoutMs` on a subagent profile (CB52:54, DOC52:57) and per task (DOC52:80).
- `retry.maxAttempts` (CB39:112); queue `maxAttempts` (CB43:51); `maxCalls` on the test model (CB39:92).
- A replay has `budget.durationMs`: `examples/cookbook/52-supervise-cli-subagents/index.test.mjs:97`.
- Token or cost budgets: not found. CB42 README:361 points to cookbook 44 for "budgets and receipts"; not read.

## 7. Supervising a CLI coding tool
- `createShellSubagentProfile({ id, name, command, args, env, timeoutMs })`: CB52:48-55, DOC52:51-58. Task goes to stdin (DOC52:34).
- `new LocalSandbox({ mode: "local", root, inheritEnv: false })`: CB52:58. Extra options `secretEnv`, `confineShell: "auto"`, `extraWritablePaths`: DOC52:166-174.
- One run: `new CommandSubagentRunner().run({ task, profile, sandbox, trace, parent })`: CB52:64. Result has `status`, `exitCode`, `stdout`: CB52:178.
- Sessions: `new SubagentSupervisor({ store: new FileSubagentSessionStore(path) })` (CB52:71), `.start({ task, profile, sandbox })` (CB52:74), `.cancel(id, reason)` (CB52:79), `.wait(id)` (CB52:80), `.dispose()` (CB52:89).
- Statuses: `succeeded`, `failed`, `timed_out`, `cancelled`: DOC52:104.
- Compare: `createSubagentSessionReplay(session)`, `compareSubagentSessionReplays(a, b, { maxDurationRegressionMs })`; result has `passed`, `regressed`, `changes[].severity/.summary`: CB52:84-86, CB52:183.
- Real tool example (Codex): `command: "codex", args: ["exec", "--sandbox", "workspace-write", "-"]`: DOC52:158-164. Claude Code profile: not found.
- CLI: `omega subagent run --command X --arg Y --task T --store S --json` (CB52:122); `omega subagent replay <id>` (CB52:128); `omega subagent replay-compare --baseline --candidate --store --max-duration-regression-ms --check` (CB52:130).
- Mailbox / crash recovery: `omega agent-mailbox open|send|claim|ack|deliveries` (CB52:138-171), `omega delegated-work interactive-session-save` (CB52:147), `omega workers recovery-plan` and `apply-recovery` (CB52:152-159). Default staleness 5 minutes (CB52:149-150).

## Possible feedback
- Docs say subagents are untested on Windows (DOC52:210). This machine is Windows. `docs/public-docs/help/known-issues.md:213` says that on Windows the kernel confines no read.
- Package names: the repo and examples use `@omega/...`, but npm publishes `@future-agi/omega-core`.
- `lastRunAt` is not advanced by the CLI (CB41:5-8). Easy to miss.
- `maxAttempts: 1` gives two leases before dead-letter (`examples/cookbook/43-fair-work-queue/index.test.mjs:131-138`). The name suggests one try.
- Files contain broken characters (for example "�?�" in DOC52:193, README of CB42 line 361), probably an encoding fault.
- `runAgent` is mentioned (CB43:63) but not shown in these files.
