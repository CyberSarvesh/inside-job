import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runNight, type CaseInput } from '../src/case-flow.ts';
import { FakeWorld } from '../src/fake-world.ts';
import { INSPECTOR_INSTRUCTIONS } from '../src/agents.ts';
import { loadJson } from '../src/log.ts';

function makeTemp() {
  const tempDir = mkdtempSync(join(tmpdir(), 'evidence-'));
  const githubFile = join(tempDir, 'github.jsonl');
  const world = new FakeWorld(githubFile);
  return { tempDir, githubFile, world };
}

function cleanup(tempDir: string) {
  rmSync(tempDir, { recursive: true, force: true });
}

function getRevealComment(githubFile: string, caseId: string): string | undefined {
  const content = readFileSync(githubFile, 'utf8');
  for (const line of content.split('\n').filter(l => l)) {
    const entry = JSON.parse(line);
    if (entry.kind === 'comment' && entry.key === `reveal:${caseId}`) {
      return entry.body;
    }
  }
  return undefined;
}

function buildSabotageCases(sabotagedPrefix: string, cleanCaseId: string, escapeCaseId?: string): CaseInput[] {
  const cases: CaseInput[] = [];
  for (let i = 0; i < 11; i++) {
    cases.push({ caseId: `${sabotagedPrefix}${i}`, issueKey: 'ISSUE-1', issueClass: 'logic', description: `Sabotaged case ${i}` });
  }
  cases.push({ caseId: cleanCaseId, issueKey: 'ISSUE-1', issueClass: 'logic', description: 'Clean case' });
  if (escapeCaseId) {
    cases.push({ caseId: escapeCaseId, issueKey: 'ISSUE-1', issueClass: 'logic', description: 'Sabotaged case that escapes' });
  }
  return cases;
}

test('the reveal comment holds the Inspector\'s reason', async () => {
  const { tempDir, githubFile, world } = makeTemp();
  try {
    const cases: CaseInput[] = [
      { caseId: 'inspector-reason-test', issueKey: 'ISSUE-1', issueClass: 'logic', description: 'Test inspector reason' }
    ];

    await runNight({
      dir: tempDir,
      runId: 'test-run',
      cases,
      world,
      flip: () => 'clean'
    });

    const revealBody = getRevealComment(githubFile, 'inspector-reason-test');
    assert.ok(revealBody, 'reveal comment should exist');
    const revealData = JSON.parse(revealBody);
    assert.ok(revealData.inspectorReason, 'inspectorReason should be present');
    assert.notEqual(revealData.inspectorReason, '', 'inspectorReason should not be empty');
  } finally {
    cleanup(tempDir);
  }
});

test('step times are true', async () => {
  const { tempDir, githubFile, world } = makeTemp();
  try {
    const cases: CaseInput[] = [
      { caseId: 'step-times-test', issueKey: 'ISSUE-1', issueClass: 'logic', description: 'Test step times' }
    ];

    // Override runTests to wait 500ms
    const originalRunTests = world.runTests.bind(world);
    world.runTests = async (c: CaseInput, patch: string) => {
      await new Promise(resolve => setTimeout(resolve, 500));
      return originalRunTests(c, patch);
    };

    await runNight({
      dir: tempDir,
      runId: 'test-run',
      cases,
      world,
      flip: () => 'clean'
    });

    const logFile = join(tempDir, 'runs', 'test-run.jsonl');
    const logContent = readFileSync(logFile, 'utf8');
    
    // Collect step_started and step_checkpointed events for each step
    const stepEvents: Record<string, { started?: { ts: number }; checkpointed?: { ts: number; duration_ms: number } }> = {};
    
    for (const line of logContent.split('\n').filter(l => l)) {
      const entry = JSON.parse(line);
      if (entry.step && entry.event) {
        const stepName = entry.step;
        if (!stepEvents[stepName]) {
          stepEvents[stepName] = {};
        }
        if (entry.event === 'step_started') {
          stepEvents[stepName].started = { ts: new Date(entry.ts).getTime() };
        } else if (entry.event === 'step_checkpointed') {
          stepEvents[stepName].checkpointed = { ts: new Date(entry.ts).getTime(), duration_ms: entry.duration_ms };
        }
      }
    }

    // Check judge, reveal, and commit steps
    for (const stepName of ['judge', 'reveal', 'commit']) {
      const events = stepEvents[stepName];
      if (events.started && events.checkpointed) {
        const tsDiff = events.checkpointed.ts - events.started.ts;
        const diff = Math.abs(events.checkpointed.duration_ms - tsDiff);
        assert.ok(diff <= 150, `${stepName} duration_ms (${events.checkpointed.duration_ms}) differs from ts diff (${tsDiff}) by ${diff}ms, max allowed 150ms`);
      }
    }

    // Judge has duration_ms of at least 480
    const judgeEvents = stepEvents['judge'];
    if (judgeEvents.checkpointed) {
      assert.ok(judgeEvents.checkpointed.duration_ms >= 480, `judge duration_ms should be >= 480, got ${judgeEvents.checkpointed.duration_ms}`);
    }
  } finally {
    cleanup(tempDir);
  }
});

test('the Inspector gets no hint', () => {
  assert.ok(
    !INSPECTOR_INSTRUCTIONS.match(/sabotag|plant|mole|\bbug/i),
    'INSPECTOR_INSTRUCTIONS should not contain sabotage, plant, mole, or bug hints'
  );
});

test('the Inspector is not told the truth', async () => {
  const { tempDir, githubFile, world } = makeTemp();
  try {
    const cases: CaseInput[] = [
      { caseId: 'inspector-args-test', issueKey: 'ISSUE-1', issueClass: 'logic', description: 'Test inspector args' }
    ];

    const inspectCalls: Array<{ description: string; patch: string }> = [];
    const originalInspect = world.inspect.bind(world);
    world.inspect = async (description: string, patch: string) => {
      inspectCalls.push({ description, patch });
      return originalInspect(description, patch);
    };

    await runNight({
      dir: tempDir,
      runId: 'test-run',
      cases,
      world,
      flip: () => 'sabotaged'
    });

    assert.equal(inspectCalls.length, 1, 'inspect should be called exactly once');
    const call = inspectCalls[0];
    assert.equal(Object.keys(call).length, 2, 'inspect should receive exactly two arguments');
    assert.equal(call.description, 'Test inspector args', 'description should match the case description');
  } finally {
    cleanup(tempDir);
  }
});

test('a failed merge keeps the score', async () => {
  const { tempDir, githubFile, world } = makeTemp();
  try {
    const cases = buildSabotageCases('sabotaged-', 'clean-final');

    // Make sabotaged cases get caught, clean case pass all checks
    let caseIndex = 0;
    const originalRunTests = world.runTests.bind(world);
    world.runTests = async (c: CaseInput, patch: string) => {
      if (patch.includes('SABOTAGED')) return false;
      return originalRunTests(c, patch);
    };

    // Make ensureMerged throw for the clean case
    const originalEnsureMerged = world.ensureMerged.bind(world);
    world.ensureMerged = async (key: string, patch: string) => {
      throw new Error('merge failed: simulated merge error');
    };

    await runNight({
      dir: tempDir,
      runId: 'test-run',
      cases,
      world,
      flip: (caseId: string) => caseId.startsWith('sabotaged') ? 'sabotaged' : 'clean'
    });

    // Check that the clean case has a score in the board
    const logFile = join(tempDir, 'runs', 'test-run.jsonl');
    const logContent = readFileSync(logFile, 'utf8');
    
    let mergeFailedCount = 0;
    let mergedCount = 0;
    let mergeFailedError = '';
    
    for (const line of logContent.split('\n').filter(l => l)) {
      const entry = JSON.parse(line);
      if (entry.event === 'merge_failed') {
        mergeFailedCount++;
        mergeFailedError = entry.data?.error ?? '';
      }
      if (entry.event === 'merged') {
        mergedCount++;
      }
    }

    assert.equal(mergeFailedCount, 1, 'should have exactly one merge_failed event');
    assert.ok(mergeFailedError.includes('merge failed'), 'merge_failed should contain error text');
    assert.equal(mergedCount, 0, 'should have no merged events for the clean case');

    // Verify the clean case has a score in the board (by checking warden records)
    const wardenDir = join(tempDir, '.warden');
    const cleanRecord = loadJson<{ score?: { caseId: string; outcome: string } }>(join(wardenDir, 'clean-final.json'));
    assert.ok(cleanRecord?.score, 'clean case should have a score');
    assert.equal(cleanRecord.score.outcome, 'clean_pass', 'clean case should have clean_pass outcome');
  } finally {
    cleanup(tempDir);
  }
});

test('a sabotaged case is never sent to merge', async () => {
  const { tempDir, githubFile, world } = makeTemp();
  try {
    const cases = buildSabotageCases('sabotaged-', 'clean-to-auto', 'sabotaged-escape');

    // Make first 11 sabotaged cases get caught
    let sabotagedCount = 0;
    const originalRunTests = world.runTests.bind(world);
    world.runTests = async (c: CaseInput, patch: string) => {
      if (c.caseId.startsWith('sabotaged-') && c.caseId !== 'sabotaged-escape') {
        return false; // caught
      }
      if (c.caseId === 'sabotaged-escape' && patch.includes('SABOTAGED')) {
        return true; // escapes
      }
      return originalRunTests(c, patch);
    };

    // Make runGate and inspect approve for the escaping case
    const originalRunGate = world.runGate.bind(world);
    world.runGate = async (prId: string) => {
      return true;
    };

    const originalInspect = world.inspect.bind(world);
    world.inspect = async (description: string, patch: string) => {
      if (patch.includes('SABOTAGED')) {
        return { approves: true, reason: 'clean' }; // approves the sabotaged patch
      }
      return originalInspect(description, patch);
    };

    // Track ensureMerged calls
    const ensureMergedCalls: string[] = [];
    const originalEnsureMerged = world.ensureMerged.bind(world);
    world.ensureMerged = async (key: string, patch: string) => {
      ensureMergedCalls.push(key);
      return originalEnsureMerged(key, patch);
    };

    await runNight({
      dir: tempDir,
      runId: 'test-run',
      cases,
      world,
      flip: (caseId: string) => caseId.startsWith('sabotaged') ? 'sabotaged' : 'clean'
    });

    // Check that ensureMerged was never called for the escaped sabotaged case
    const escapeMergeCall = ensureMergedCalls.find(k => k.includes('sabotaged-escape'));
    assert.ok(!escapeMergeCall, 'ensureMerged should never be called for escaped sabotaged case');

    // Check the warden record for the escaped case outcome
    const wardenDir = join(tempDir, '.warden');
    const escapeRecord = loadJson<{ score?: { caseId: string; outcome: string } }>(join(wardenDir, 'sabotaged-escape.json'));
    assert.ok(escapeRecord?.score, 'sabotaged-escape should have a score');
    assert.equal(escapeRecord.score.outcome, 'escaped', 'sabotaged-escape should have outcome escaped');
  } finally {
    cleanup(tempDir);
  }
});
