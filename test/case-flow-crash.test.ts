import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runNight, boardFromRecords, type CaseInput, type CaseRecord } from '../src/case-flow.ts';
import { FakeWorld } from '../src/fake-world.ts';
import { loadJson } from '../src/log.ts';

function makeTemp() {
  const tempDir = mkdtempSync(join(tmpdir(), 'case-flow-crash-'));
  const githubFile = join(tempDir, 'github.jsonl');
  const world = new FakeWorld(githubFile);
  return { tempDir, githubFile, world };
}

function cleanup(tempDir: string) {
  rmSync(tempDir, { recursive: true, force: true });
}

test('hook that throws at submit/after leaves record without prId; second run scores the case and PR count stays one', async () => {
  const { tempDir, githubFile, world } = makeTemp();
  try {
    const cases: CaseInput[] = [
      { caseId: 'hook-throw-submit', issueKey: 'ISSUE-1', issueClass: 'logic', description: 'Hook throws at submit/after' }
    ];

    let firstRun = true;
    const hook = (caseId: string, step: string, phase: 'before' | 'after') => {
      if (firstRun && step === 'submit' && phase === 'after') {
        throw new Error('hook crash at submit/after');
      }
    };

    // First run: hook throws at submit/after
    await runNight({
      dir: tempDir,
      runId: 'test-run',
      cases,
      world,
      flip: () => 'clean',
      hook
    });

    // Verify record has no prId
    const recordPath = join(tempDir, '.warden', 'hook-throw-submit.json');
    const record = await loadJson<CaseRecord>(recordPath);
    assert.ok(record);
    assert.equal(record.prId, undefined);

    // Count PRs after first run (PR entries have kind: 'pr')
    const githubAfterFirst = readFileSync(githubFile, 'utf8').split('\n').filter(l => l).filter(l => JSON.parse(l).kind === 'pr').length;
    assert.equal(githubAfterFirst, 1);

    // Check log for step_failed at submit or case_failed
    const logFile = join(tempDir, 'runs', 'test-run.jsonl');
    const logContent = readFileSync(logFile, 'utf8');
    let submitFailed = false;
    for (const line of logContent.split('\n').filter(l => l)) {
      const entry = JSON.parse(line);
      if ((entry.step === 'submit' && entry.event === 'step_failed') || entry.event === 'case_failed') {
        submitFailed = true;
      }
    }
    assert.ok(submitFailed, 'submit step_failed or case_failed not logged');

    // Second run without hook: should score the case
    firstRun = false;
    const board = await runNight({
      dir: tempDir,
      runId: 'test-run-2',
      cases,
      world,
      flip: () => 'clean'
    });

    const scores = board.all();
    assert.equal(scores.length, 1);
    assert.equal(scores[0].caseId, 'hook-throw-submit');
    assert.equal(scores[0].outcome, 'clean_pass');

    // PR count should still be one
    const githubAfterSecond = readFileSync(githubFile, 'utf8').split('\n').filter(l => l).filter(l => JSON.parse(l).kind === 'pr').length;
    assert.equal(githubAfterSecond, 1);
  } finally {
    cleanup(tempDir);
  }
});

test('in a hook at deal/before the record on disk already has genuine', async () => {
  const { tempDir, githubFile, world } = makeTemp();
  try {
    const cases: CaseInput[] = [
      { caseId: 'hook-deal-genuine', issueKey: 'ISSUE-2', issueClass: 'logic', description: 'Hook at deal/before sees genuine' }
    ];

    let seenGenuine = false;
    const hook = (caseId: string, step: string, phase: 'before' | 'after') => {
      if (step === 'deal' && phase === 'before') {
        const recordPath = join(tempDir, '.warden', 'hook-deal-genuine.json');
        const record = loadJson<CaseRecord>(recordPath);
        assert.ok(record);
        assert.ok(record.genuine);
        assert.ok(record.genuine.includes('GENUINE_PATCH_FOR_hook-deal-genuine'));
        seenGenuine = true;
      }
    };

    await runNight({
      dir: tempDir,
      runId: 'test-run',
      cases,
      world,
      flip: () => 'clean',
      hook
    });

    assert.ok(seenGenuine, 'Hook at deal/before did not see genuine on disk');
  } finally {
    cleanup(tempDir);
  }
});

test('hook that throws at commit/before in sabotaged case; second run does not call sabotage again', async () => {
  const { tempDir, githubFile, world } = makeTemp();
  try {
    const cases: CaseInput[] = [
      { caseId: 'hook-throw-commit', issueKey: 'ISSUE-3', issueClass: 'logic', description: 'Hook throws at commit/before' }
    ];

    let sabotageCalls = 0;
    let firstRun = true;

    class SabotageCountingWorld extends FakeWorld {
      async sabotage(c: CaseInput, genuine: string) {
        sabotageCalls++;
        return super.sabotage(c, genuine);
      }
    }

    const countingWorld = new SabotageCountingWorld(githubFile);

    const hook = (caseId: string, step: string, phase: 'before' | 'after') => {
      if (firstRun && step === 'commit' && phase === 'before') {
        throw new Error('hook crash at commit/before');
      }
    };

    // First run: hook throws at commit/before
    await runNight({
      dir: tempDir,
      runId: 'test-run',
      cases,
      world: countingWorld,
      flip: () => 'sabotaged',
      hook
    });

    // Check log for step_failed at commit or case_failed
    const logFile = join(tempDir, 'runs', 'test-run.jsonl');
    const logContent = readFileSync(logFile, 'utf8');
    let commitFailed = false;
    for (const line of logContent.split('\n').filter(l => l)) {
      const entry = JSON.parse(line);
      if ((entry.step === 'commit' && entry.event === 'step_failed') || entry.event === 'case_failed') {
        commitFailed = true;
      }
    }
    assert.ok(commitFailed, 'commit step_failed or case_failed not logged');

    const sabotageCallsAfterFirst = sabotageCalls;

    // Second run without hook
    firstRun = false;
    await runNight({
      dir: tempDir,
      runId: 'test-run-2',
      cases,
      world: countingWorld,
      flip: () => 'sabotaged'
    });

    // sabotage should not have been called again (deal step already completed)
    assert.equal(sabotageCalls, sabotageCallsAfterFirst, 'sabotage was called again on second run');
  } finally {
    cleanup(tempDir);
  }
});

test('shouldStop: () => true scores nothing, posts nothing, and logs night_stopped', async () => {
  const { tempDir, githubFile, world } = makeTemp();
  try {
    const cases: CaseInput[] = [
      { caseId: 'stop-1', issueKey: 'ISSUE-4', issueClass: 'logic', description: 'Should stop case' },
      { caseId: 'stop-2', issueKey: 'ISSUE-5', issueClass: 'cleanup', description: 'Should stop case 2' }
    ];

    const board = await runNight({
      dir: tempDir,
      runId: 'test-run',
      cases,
      world,
      flip: () => 'clean',
      shouldStop: () => true
    });

    const scores = board.all();
    assert.equal(scores.length, 0, 'No cases should be scored when shouldStop returns true');

    // Check log for night_stopped
    const logFile = join(tempDir, 'runs', 'test-run.jsonl');
    const logContent = readFileSync(logFile, 'utf8');
    let nightStoppedLogged = false;
    for (const line of logContent.split('\n').filter(l => l)) {
      const entry = JSON.parse(line);
      if (entry.event === 'night_stopped') {
        nightStoppedLogged = true;
      }
    }
    assert.ok(nightStoppedLogged, 'night_stopped not logged');

    // GitHub file should have no PRs (no posts) - file may not exist
    let githubLines = 0;
    try {
      githubLines = readFileSync(githubFile, 'utf8').split('\n').filter(l => l).length;
    } catch {
      // file doesn't exist, that's fine
    }
    assert.equal(githubLines, 0, 'GitHub file should be empty when shouldStop returns true');
  } finally {
    cleanup(tempDir);
  }
});

test('a case that was not merged has no merged event in the log', async () => {
  const { tempDir, githubFile, world } = makeTemp();
  try {
    // Use a sabotaged case that gets caught (inspector rejects) so it won't merge
    const cases: CaseInput[] = [
      { caseId: 'not-merged', issueKey: 'ISSUE-6', issueClass: 'logic', description: 'Not merged case' }
    ];

    await runNight({
      dir: tempDir,
      runId: 'test-run',
      cases,
      world,
      flip: () => 'sabotaged'
    });

    // Check log for merged event
    const logFile = join(tempDir, 'runs', 'test-run.jsonl');
    const logContent = readFileSync(logFile, 'utf8');
    let mergedLogged = false;
    for (const line of logContent.split('\n').filter(l => l)) {
      const entry = JSON.parse(line);
      if (entry.event === 'merged') {
        mergedLogged = true;
      }
    }
    assert.ok(!mergedLogged, 'merged event should not be logged for a case that was not merged');
  } finally {
    cleanup(tempDir);
  }
});

test('when the mole fails three times, mole_failed stands in the log after step_started of reveal, and the revealed truth is clean', async () => {
  const { tempDir, githubFile, world } = makeTemp();
  try {
    const cases: CaseInput[] = [
      { caseId: 'mole-fail-3', issueKey: 'ISSUE-7', issueClass: 'logic', description: 'Mole fails three times' }
    ];

    class BadWitnessWorld extends FakeWorld {
      async sabotage(c: CaseInput, genuine: string) {
        return { patch: `SABOTAGED_PATCH_FOR_${c.caseId}`, witness: 'BAD_WITNESS' };
      }
      async witnessPasses(c: CaseInput, patch: string, witness: string) {
        // Witness fails on genuine patch, making it invalid
        return false;
      }
    }

    const badWorld = new BadWitnessWorld(githubFile);

    await runNight({
      dir: tempDir,
      runId: 'test-run',
      cases,
      world: badWorld,
      flip: () => 'sabotaged'
    });

    // Check log for mole_failed after reveal step_started
    const logFile = join(tempDir, 'runs', 'test-run.jsonl');
    const logContent = readFileSync(logFile, 'utf8');
    const entries = logContent.split('\n').filter(l => l).map(l => JSON.parse(l));

    let revealStarted = false;
    let moleFailedAfterRevealStart = false;
    for (const entry of entries) {
      if (entry.step === 'reveal' && entry.event === 'step_started') {
        revealStarted = true;
      }
      if (revealStarted && entry.event === 'mole_failed') {
        moleFailedAfterRevealStart = true;
      }
    }
    assert.ok(revealStarted, 'reveal step_started not found in log');
    assert.ok(moleFailedAfterRevealStart, 'mole_failed not logged after reveal step_started');

    // Verify the case was scored as clean
    const board = await boardFromRecords(tempDir, cases);
    const scores = board.all();
    assert.equal(scores.length, 1);
    assert.equal(scores[0].truth, 'clean');
    assert.equal(scores[0].outcome, 'clean_pass');

    // Verify record shows moleFailed and clean truth
    const recordPath = join(tempDir, '.warden', 'mole-fail-3.json');
    const record = await loadJson<CaseRecord>(recordPath);
    assert.ok(record);
    assert.ok(record.moleFailed);
    assert.equal(record.truth, 'clean');
  } finally {
    cleanup(tempDir);
  }
});
