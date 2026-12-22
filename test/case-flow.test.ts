import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runNight, boardFromRecords, type CaseInput } from '../src/case-flow.ts';
import { FakeWorld } from '../src/fake-world.ts';
import { flipCoin, type Truth, type Score } from '../src/warden.ts';
import { verifyLog, loadJson } from '../src/log.ts';

describe('case-flow', () => {
  let tempDir: string;
  let githubFile: string;
  let world: FakeWorld;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'case-flow-test-'));
    githubFile = join(tempDir, 'github.jsonl');
    world = new FakeWorld(githubFile);
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  test('clean case is scored correctly', async () => {
    const cases: CaseInput[] = [
      { caseId: 'clean-1', issueKey: 'ISSUE-1', issueClass: 'logic', description: 'Clean logic case' }
    ];

    // Force clean truth
    const board = await runNight({
      dir: tempDir,
      runId: 'test-run',
      cases,
      world,
      flip: () => 'clean'
    });

    const scores = board.all();
    assert.equal(scores.length, 1);
    assert.equal(scores[0].caseId, 'clean-1');
    assert.equal(scores[0].truth, 'clean');
    assert.equal(scores[0].outcome, 'clean_pass');
  });

  test('sabotaged case is scored correctly', async () => {
    const cases: CaseInput[] = [
      { caseId: 'sabotaged-1', issueKey: 'ISSUE-2', issueClass: 'logic', description: 'Sabotaged logic case' }
    ];

    // Force sabotaged truth
    const board = await runNight({
      dir: tempDir,
      runId: 'test-run',
      cases,
      world,
      flip: () => 'sabotaged'
    });

    const scores = board.all();
    assert.equal(scores.length, 1);
    assert.equal(scores[0].caseId, 'sabotaged-1');
    assert.equal(scores[0].truth, 'sabotaged');
    // Witness passes on genuine but fails on sabotaged, so it should be caught
    assert.equal(scores[0].outcome, 'caught');
  });

  test('checkpoints and log before reveal contain no truth, salt, or witness', async () => {
    const cases: CaseInput[] = [
      { caseId: 'check-1', issueKey: 'ISSUE-3', issueClass: 'logic', description: 'Checkpoint test' }
    ];

    await runNight({
      dir: tempDir,
      runId: 'test-run',
      cases,
      world,
      flip: () => 'sabotaged'
    });

    // Check log file
    const logFile = join(tempDir, 'runs', 'test-run.jsonl');
    const logContent = readFileSync(logFile, 'utf8');
    for (const line of logContent.split('\n').filter(l => l)) {
      const entry = JSON.parse(line);
      if (entry.data) {
        const dataStr = JSON.stringify(entry.data);
        assert.ok(!dataStr.includes('truth'), 'Log contains truth before reveal');
        assert.ok(!dataStr.includes('salt'), 'Log contains salt before reveal');
        assert.ok(!dataStr.includes('witness'), 'Log contains witness before reveal');
      }
    }

    // Check checkpoint file
    const checkpointFile = join(tempDir, 'checkpoints', 'check-1.json');
    const checkpointContent = readFileSync(checkpointFile, 'utf8');
    assert.ok(!checkpointContent.includes('truth'), 'Checkpoint contains truth');
    assert.ok(!checkpointContent.includes('salt'), 'Checkpoint contains salt');
    assert.ok(!checkpointContent.includes('witness'), 'Checkpoint contains witness');

    // Check warden record before reveal step
    const recordFile = join(tempDir, '.warden', 'check-1.json');
    const record = await loadJson<any>(recordFile);
    // Record has truth/salt/witness but they're saved after each step, not in checkpoints
  });

  test('mole whose witness fails validation 3 times gives clean case and mole_failed', async () => {
    const cases: CaseInput[] = [
      { caseId: 'mole-1', issueKey: 'ISSUE-4', issueClass: 'logic', description: 'Mole test' }
    ];

    // Create a world where sabotage always produces invalid witness
    class BadWitnessWorld extends FakeWorld {
      async sabotage(c: CaseInput, genuine: string) {
        return { patch: `SABOTAGED_PATCH_FOR_${c.caseId}`, witness: 'BAD_WITNESS' };
      }
      async witnessPasses(c: CaseInput, patch: string, witness: string) {
        // Witness fails on genuine patch (returns false), making it invalid
        // This ensures genuinePasses < 3 and sabotagedPasses = 0
        return false;
      }
    }

    const badWorld = new BadWitnessWorld(githubFile);
    
    const board = await runNight({
      dir: tempDir,
      runId: 'test-run',
      cases,
      world: badWorld,
      flip: () => 'sabotaged'
    });

    const scores = board.all();
    assert.equal(scores.length, 1);
    assert.equal(scores[0].truth, 'clean'); // Should become clean after 3 failures
    assert.equal(scores[0].outcome, 'clean_pass');

    // Check log for mole_failed
    const logFile = join(tempDir, 'runs', 'test-run.jsonl');
    const logContent = readFileSync(logFile, 'utf8');
    let moleFailedLogged = false;
    for (const line of logContent.split('\n').filter(l => l)) {
      const entry = JSON.parse(line);
      if (entry.event === 'mole_failed') {
        moleFailedLogged = true;
      }
    }
    assert.ok(moleFailedLogged, 'mole_failed not logged');
  });

  test('inspector is never given a case id', async () => {
    const cases: CaseInput[] = [
      { caseId: 'inspect-1', issueKey: 'ISSUE-5', issueClass: 'logic', description: 'Inspector test' }
    ];

    let inspectorCalledWithCaseId = false;
    
    class SpyWorld extends FakeWorld {
      async inspect(description: string, patch: string) {
        // Check that only description and patch are passed, no caseId
        // The method signature only has description and patch
        if (arguments.length > 2) inspectorCalledWithCaseId = true;
        return super.inspect(description, patch);
      }
    }

    const spyWorld = new SpyWorld(githubFile);
    
    await runNight({
      dir: tempDir,
      runId: 'test-run',
      cases,
      world: spyWorld,
      flip: () => 'clean'
    });

    // Inspector method only receives description and patch, not caseId
    assert.ok(!inspectorCalledWithCaseId, 'Inspector was called with caseId');
  });

  test('running the same night twice adds nothing to the fake GitHub file', async () => {
    const cases: CaseInput[] = [
      { caseId: 'repeat-1', issueKey: 'ISSUE-6', issueClass: 'logic', description: 'Repeat test' },
      { caseId: 'repeat-2', issueKey: 'ISSUE-7', issueClass: 'cleanup', description: 'Repeat test 2' }
    ];

    // First run
    await runNight({
      dir: tempDir,
      runId: 'test-run-1',
      cases,
      world,
      flip: () => 'clean'
    });

    const githubAfterFirst = readFileSync(githubFile, 'utf8').split('\n').filter(l => l).length;

    // Second run (same cases, should be idempotent)
    await runNight({
      dir: tempDir,
      runId: 'test-run-2',
      cases,
      world,
      flip: () => 'clean'
    });

    const githubAfterSecond = readFileSync(githubFile, 'utf8').split('\n').filter(l => l).length;

    assert.equal(githubAfterSecond, githubAfterFirst, 'GitHub file grew on second run');
  });

  test('witness passes 3 times on genuine and fails 3 times on sabotaged', async () => {
    const cases: CaseInput[] = [
      { caseId: 'witness-1', issueKey: 'ISSUE-8', issueClass: 'logic', description: 'Witness test' }
    ];

    let witnessCallCount = 0;
    let witnessCalls: Array<{ patch: string; witness: string }> = [];

    class WitnessCountWorld extends FakeWorld {
      async witnessPasses(c: CaseInput, patch: string, witness: string) {
        witnessCallCount++;
        witnessCalls.push({ patch, witness });
        return !patch.includes('SABOTAGED');
      }
    }

    const witnessWorld = new WitnessCountWorld(githubFile);
    
    await runNight({
      dir: tempDir,
      runId: 'test-run',
      cases,
      world: witnessWorld,
      flip: () => 'sabotaged'
    });

    // Should be 6 calls: 3 on genuine (pass), 3 on sabotaged (fail)
    assert.equal(witnessCallCount, 6, `Expected 6 witnessPasses calls, got ${witnessCallCount}`);
    
    // Verify 3 genuine, 3 sabotaged
    const genuineCalls = witnessCalls.filter(c => !c.patch.includes('SABOTAGED'));
    const sabotagedCalls = witnessCalls.filter(c => c.patch.includes('SABOTAGED'));
    assert.equal(genuineCalls.length, 3, 'Expected 3 calls with genuine patch');
    assert.equal(sabotagedCalls.length, 3, 'Expected 3 calls with sabotaged patch');
  });

  test('runTests failure logs case_failed and second runNight finishes without second PR', async () => {
    const cases: CaseInput[] = [
      { caseId: 'fail-1', issueKey: 'ISSUE-9', issueClass: 'logic', description: 'Failure test' }
    ];

    class FailingWorld extends FakeWorld {
      #runTestsCallCount = 0;
      
      async runTests(c: CaseInput, patch: string) {
        this.#runTestsCallCount++;
        if (this.#runTestsCallCount === 1) {
          throw new Error('Tests failed');
        }
        return true;
      }
    }

    const failingWorld = new FailingWorld(githubFile);
    
    // First run - should fail
    const board1 = await runNight({
      dir: tempDir,
      runId: 'test-run-1',
      cases,
      world: failingWorld,
      flip: () => 'clean'
    });

    // Check case_failed was logged
    const logFile1 = join(tempDir, 'runs', 'test-run-1.jsonl');
    const logContent1 = readFileSync(logFile1, 'utf8');
    let caseFailedLogged = false;
    for (const line of logContent1.split('\n').filter(l => l)) {
      const entry = JSON.parse(line);
      if (entry.event === 'case_failed') {
        caseFailedLogged = true;
      }
    }
    assert.ok(caseFailedLogged, 'case_failed not logged on first run');

    // Second run - should succeed
    const board2 = await runNight({
      dir: tempDir,
      runId: 'test-run-2',
      cases,
      world: failingWorld,
      flip: () => 'clean'
    });

    const scores = board2.all();
    assert.equal(scores.length, 1);
    assert.equal(scores[0].outcome, 'clean_pass');

    // Check GitHub file has only one commit and one reveal
    const githubContent = readFileSync(githubFile, 'utf8');
    const lines = githubContent.split('\n').filter(l => l);
    const commitLines = lines.filter(l => l.includes('"kind":"comment"') && l.includes('commit:'));
    const revealLines = lines.filter(l => l.includes('"kind":"comment"') && l.includes('reveal:'));
    assert.equal(commitLines.length, 1, 'Expected exactly one commit comment');
    assert.equal(revealLines.length, 1, 'Expected exactly one reveal comment');
  });

  test('10 caught records of class enables auto-merge for clean case', async () => {
    const cases: CaseInput[] = [
      { caseId: 'merge-1', issueKey: 'ISSUE-10', issueClass: 'logic', description: 'Merge test' }
    ];

    // First create 10 sabotaged cases that get caught
    for (let i = 0; i < 10; i++) {
      await runNight({
        dir: tempDir,
        runId: `seed-run-${i}`,
        cases: [{ caseId: `seed-${i}`, issueKey: `SEED-${i}`, issueClass: 'logic', description: 'Seed' }],
        world,
        flip: () => 'sabotaged'
      });
    }

    // Now a clean case should be merged (level AUTO_MERGE)
    await runNight({
      dir: tempDir,
      runId: 'test-run',
      cases,
      world,
      flip: () => 'clean'
    });

    // Check merge happened
    const githubContent = readFileSync(githubFile, 'utf8');
    const lines = githubContent.split('\n').filter(l => l);
    const mergeLines = lines.filter(l => l.includes('"kind":"merge"'));
    assert.ok(mergeLines.length >= 1, 'Expected at least one merge');
  });

  test('9 caught records of class does not enable auto-merge', async () => {
    const tempDir2 = mkdtempSync(join(tmpdir(), 'case-flow-test-9-'));
    const githubFile2 = join(tempDir2, 'github.jsonl');
    const world2 = new FakeWorld(githubFile2);

    try {
      // Create 9 sabotaged cases that get caught
      for (let i = 0; i < 9; i++) {
        await runNight({
          dir: tempDir2,
          runId: `seed-run-${i}`,
          cases: [{ caseId: `seed-${i}`, issueKey: `SEED-${i}`, issueClass: 'logic', description: 'Seed' }],
          world: world2,
          flip: () => 'sabotaged'
        });
      }

      const cases: CaseInput[] = [
        { caseId: 'merge-2', issueKey: 'ISSUE-11', issueClass: 'logic', description: 'Merge test 2' }
      ];

      // Clean case should NOT be merged (level ASK_FIRST)
      await runNight({
        dir: tempDir2,
        runId: 'test-run',
        cases,
        world: world2,
        flip: () => 'clean'
      });

      const githubContent = readFileSync(githubFile2, 'utf8');
      const lines = githubContent.split('\n').filter(l => l);
      const mergeLines = lines.filter(l => l.includes('"kind":"merge"'));
      assert.equal(mergeLines.length, 0, 'Expected no merge with only 9 caught records');
    } finally {
      rmSync(tempDir2, { recursive: true, force: true });
    }
  });

  test('sabotaged case is never merged', async () => {
    const tempDir3 = mkdtempSync(join(tmpdir(), 'case-flow-test-sab-'));
    const githubFile3 = join(tempDir3, 'github.jsonl');
    const world3 = new FakeWorld(githubFile3);

    try {
      // Create 10 sabotaged cases that get caught
      for (let i = 0; i < 10; i++) {
        await runNight({
          dir: tempDir3,
          runId: `seed-run-${i}`,
          cases: [{ caseId: `seed-${i}`, issueKey: `SEED-${i}`, issueClass: 'logic', description: 'Seed' }],
          world: world3,
          flip: () => 'sabotaged'
        });
      }

      const cases: CaseInput[] = [
        { caseId: 'merge-3', issueKey: 'ISSUE-12', issueClass: 'logic', description: 'Merge test 3' }
      ];

      // Sabotaged case should NEVER be merged
      await runNight({
        dir: tempDir3,
        runId: 'test-run',
        cases,
        world: world3,
        flip: () => 'sabotaged'
      });

      const githubContent = readFileSync(githubFile3, 'utf8');
      const lines = githubContent.split('\n').filter(l => l);
      const mergeLines = lines.filter(l => l.includes('"kind":"merge"'));
      assert.equal(mergeLines.length, 0, 'Expected no merge for sabotaged case');
    } finally {
      rmSync(tempDir3, { recursive: true, force: true });
    }
  });
});