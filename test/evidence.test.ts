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

    // Override runTests to wait 80ms
    const originalRunTests = world.runTests.bind(world);
    world.runTests = async (c: CaseInput, patch: string) => {
      await new Promise(resolve => setTimeout(resolve, 80));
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
    let judgeDuration = 0;
    let revealDuration = 0;

    for (const line of logContent.split('\n').filter(l => l)) {
      const entry = JSON.parse(line);
      if (entry.step === 'judge' && entry.event === 'step_checkpointed') {
        judgeDuration = entry.duration_ms;
      }
      if (entry.step === 'reveal' && entry.event === 'step_checkpointed') {
        revealDuration = entry.duration_ms;
      }
    }

    assert.ok(judgeDuration >= 60, `judge duration_ms should be >= 60, got ${judgeDuration}`);
    assert.ok(revealDuration < 60, `reveal duration_ms should be < 60, got ${revealDuration}`);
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
