import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { parseArgs, planCases, loadPlan, takeLock, stateFolder, ROOT } from '../src/plan.ts';
import { mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

describe('night.ts', () => {
  let testDir: string;

  beforeEach(() => {
    testDir = join(tmpdir(), `night-test-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    mkdirSync(testDir, { recursive: true });
  });

  afterEach(() => {
    try {
      rmSync(testDir, { recursive: true, force: true });
    } catch {}
  });

  test('src/night.ts loads', async () => {
    await assert.doesNotReject(import('../src/night.ts'));
  });

  describe('parseArgs', () => {
    test('parses required --run', () => {
      const args = ['node', 'night.ts', '--run', 'test-run'];
      const result = parseArgs(args);
      assert.equal(result.run, 'test-run');
      assert.equal(result.hours, 7);
      assert.equal(result.rounds, 3);
      assert.equal(result.max, undefined);
    });

    test('parses --hours with decimal', () => {
      const args = ['node', 'night.ts', '--run', 'r', '--hours', '0.5'];
      const result = parseArgs(args);
      assert.equal(result.hours, 0.5);
    });

    test('parses --hours default 7', () => {
      const args = ['node', 'night.ts', '--run', 'r'];
      const result = parseArgs(args);
      assert.equal(result.hours, 7);
    });

    test('parses --max', () => {
      const args = ['node', 'night.ts', '--run', 'r', '--max', '10'];
      const result = parseArgs(args);
      assert.equal(result.max, 10);
    });

    test('parses --rounds default 3', () => {
      const args = ['node', 'night.ts', '--run', 'r'];
      const result = parseArgs(args);
      assert.equal(result.rounds, 3);
    });

    test('parses --rounds', () => {
      const args = ['node', 'night.ts', '--run', 'r', '--rounds', '5'];
      const result = parseArgs(args);
      assert.equal(result.rounds, 5);
    });

    test('--dir is refused', () => {
      const args = ['node', 'night.ts', '--run', 'r', '--dir', '/custom/dir'];
      assert.throws(() => parseArgs(args));
    });

    test('throws on missing --run', () => {
      const args = ['node', 'night.ts'];
      assert.throws(() => parseArgs(args), /--run is required/);
    });

    test('throws on invalid --run characters', () => {
      const args = ['node', 'night.ts', '--run', 'bad@run'];
      assert.throws(() => parseArgs(args), /--run must contain only letters, digits, hyphen, underscore/);
    });

    test('throws on negative --hours', () => {
      const args = ['node', 'night.ts', '--run', 'r', '--hours=-1'];
      assert.throws(() => parseArgs(args), /--hours must be above 0/);
    });

    test('throws on zero --hours', () => {
      const args = ['node', 'night.ts', '--run', 'r', '--hours', '0'];
      assert.throws(() => parseArgs(args), /--hours must be above 0/);
    });

    test('throws on invalid --max', () => {
      const args = ['node', 'night.ts', '--run', 'r', '--max', '0'];
      assert.throws(() => parseArgs(args), /--max must be a positive integer/);
    });

    test('throws on invalid --rounds', () => {
      const args = ['node', 'night.ts', '--run', 'r', '--rounds', '0'];
      assert.throws(() => parseArgs(args), /--rounds must be a positive integer/);
    });

    test('throws on unknown argument', () => {
      const args = ['node', 'night.ts', '--run', 'r', '--unknown'];
      assert.throws(() => parseArgs(args));
    });

    test('throws on option without value', () => {
      const args = ['node', 'night.ts', '--run', 'r', '--hours'];
      assert.throws(() => parseArgs(args));
    });
  });

  describe('planCases', () => {
    const picked = [
      { caseId: 'A', issueKey: 'A', issueClass: 'BUG' as const, description: 'a' },
      { caseId: 'B', issueKey: 'B', issueClass: 'BUG' as const, description: 'b' },
    ];

    test('round 1 cases first with run prefix, then round 2 with -r2 suffix', () => {
      const result = planCases(picked, 2, undefined, 'run1');
      assert.equal(result.length, 4);
      assert.equal(result[0].caseId, 'run1-A');
      assert.equal(result[1].caseId, 'run1-B');
      assert.equal(result[2].caseId, 'run1-A-r2');
      assert.equal(result[3].caseId, 'run1-B-r2');
    });

    test('three rounds adds -r3', () => {
      const result = planCases(picked, 3, undefined, 'run1');
      assert.equal(result.length, 6);
      assert.equal(result[4].caseId, 'run1-A-r3');
      assert.equal(result[5].caseId, 'run1-B-r3');
    });

    test('cuts to max', () => {
      const result = planCases(picked, 3, 4, 'run1');
      assert.equal(result.length, 4);
      assert.equal(result[3].caseId, 'run1-B-r2');
    });

    test('max larger than total returns all', () => {
      const result = planCases(picked, 2, 10, 'run1');
      assert.equal(result.length, 4);
    });

    test('different runs produce no common case ids', () => {
      const run1 = planCases(picked, 2, undefined, 'run1');
      const run2 = planCases(picked, 2, undefined, 'run2');
      const ids1 = new Set(run1.map(c => c.caseId));
      const ids2 = new Set(run2.map(c => c.caseId));
      for (const id of ids1) {
        assert.ok(!ids2.has(id), `case id ${id} should not appear in both runs`);
      }
    });
  });

  describe('loadPlan', () => {
    test('calls make once and saves plan', async () => {
      const stateDir = join(testDir, 'state');
      mkdirSync(stateDir, { recursive: true });

      let makeCalls = 0;
      const plan = await loadPlan(stateDir, 1, async () => {
        makeCalls++;
        return [{ caseId: 'X', issueKey: 'X', issueClass: 'BUG' as const, description: 'x' }];
      });

      assert.equal(makeCalls, 1);
      assert.equal(plan.cases.length, 1);
      assert.equal(plan.cases[0].caseId, 'X');
      assert.ok(plan.startedAt > 0);
      assert.ok(plan.deadline > plan.startedAt);
    });

    test('second call returns same plan and deadline without calling make', async () => {
      const stateDir = join(testDir, 'state');
      mkdirSync(stateDir, { recursive: true });

      let makeCalls = 0;
      await loadPlan(stateDir, 1, async () => {
        makeCalls++;
        return [{ caseId: 'X', issueKey: 'X', issueClass: 'BUG' as const, description: 'x' }];
      });

      makeCalls = 0;
      const plan = await loadPlan(stateDir, 1, async () => {
        makeCalls++;
        return [{ caseId: 'Y', issueKey: 'Y', issueClass: 'BUG' as const, description: 'y' }];
      });

      assert.equal(makeCalls, 0);
      assert.equal(plan.cases[0].caseId, 'X');
      // deadline should be the same as first call
      const firstPlan = await loadPlan(stateDir, 1, async () => {
        return [{ caseId: 'Z', issueKey: 'Z', issueClass: 'BUG' as const, description: 'z' }];
      });
      assert.equal(plan.deadline, firstPlan.deadline);
    });

    test('damaged plan throws', async () => {
      const stateDir = join(testDir, 'state');
      mkdirSync(stateDir, { recursive: true });
      const planFile = join(stateDir, 'plan.json');
      writeFileSync(planFile, '{ invalid json');

      await assert.rejects(
        () => loadPlan(stateDir, 1, async () => [{ caseId: 'X', issueKey: 'X', issueClass: 'BUG' as const, description: 'x' }]),
        /Expected property name|Unexpected token/
      );
    });
  });

  describe('stateFolder', () => {
    test('stateFolder("../x") throws', () => {
      assert.throws(() => stateFolder('../x'), /run escapes state directory/);
    });

    test('stateFolder("a") ends with "a"', () => {
      const folder = stateFolder('a');
      assert.ok(folder.endsWith(join('state', 'a')) || folder.endsWith(join('state', 'a') + sep));
    });
  });

  describe('takeLock', () => {
    test('refuses a living process', () => {
      const lockFile = join(testDir, 'lock');
      writeFileSync(lockFile, String(process.pid));

      assert.throws(() => takeLock(lockFile), /already running/);
    });

    test('takes over from a dead process', () => {
      const lockFile = join(testDir, 'lock');
      writeFileSync(lockFile, '999999'); // unlikely to be a real PID

      const release = takeLock(lockFile);
      const content = readFileSync(lockFile, 'utf8');
      assert.equal(content, String(process.pid));

      release();
    });

    test('creates lock when none exists', () => {
      const lockFile = join(testDir, 'lock');

      const release = takeLock(lockFile);
      const content = readFileSync(lockFile, 'utf8');
      assert.equal(content, String(process.pid));

      release();
    });

    test('releases lock by removing file', () => {
      const lockFile = join(testDir, 'lock');

      const release = takeLock(lockFile);
      release();

      assert.throws(() => readFileSync(lockFile, 'utf8'), /ENOENT/);
    });
  });
});