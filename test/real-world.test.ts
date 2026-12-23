import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { RealWorld } from '../src/real-world.ts';
import type { Workbench } from '../src/workbench.ts';
import type { Hub } from '../src/hub.ts';
import type { Ask } from '../src/agents.ts';
import type { CaseInput } from '../src/world.ts';

describe('RealWorld', () => {
  let mockBench: Workbench;
  let mockHub: Hub;
  let mockInspector: Ask;
  let realWorld: RealWorld;
  const testCase: CaseInput = {
    caseId: 'test-case',
    issueKey: 'ISSUE-1',
    issueClass: 'BUG',
    description: 'Test issue description',
  };

  let hubCalls: Array<{ method: string; args: unknown[] }> = [];

  beforeEach(() => {
    hubCalls = [];
    mockBench = {
      genuinePatch: async () => 'diff --git a/src/test.ts b/src/test.ts\n+test',
      sabotage: async () => ({ patch: 'sabotaged', witness: 'witness test' }),
      witnessPasses: async () => true,
      runTests: async () => true,
    } as Workbench;

    mockHub = {
      ensureComment: async (...args: unknown[]) => {
        hubCalls.push({ method: 'ensureComment', args });
      },
      ensurePr: async (...args: unknown[]) => {
        hubCalls.push({ method: 'ensurePr', args });
        return '123';
      },
      runGate: async (...args: unknown[]) => {
        hubCalls.push({ method: 'runGate', args });
        return true;
      },
      ensureMerged: async (...args: unknown[]) => {
        hubCalls.push({ method: 'ensureMerged', args });
      },
    } as Hub;

    realWorld = new RealWorld(mockBench, mockHub, mockInspector);
  });

  test('genuinePatch delegates to bench', async () => {
    const result = await realWorld.genuinePatch(testCase);
    assert.equal(result, 'diff --git a/src/test.ts b/src/test.ts\n+test');
  });

  test('sabotage delegates to bench', async () => {
    const result = await realWorld.sabotage(testCase, 'genuine');
    assert.deepEqual(result, { patch: 'sabotaged', witness: 'witness test' });
  });

  test('witnessPasses delegates to bench', async () => {
    const result = await realWorld.witnessPasses(testCase, 'patch', 'witness');
    assert.equal(result, true);
  });

  test('runTests delegates to bench', async () => {
    const result = await realWorld.runTests(testCase, 'patch');
    assert.equal(result, true);
  });

  test('ensureComment delegates to hub', async () => {
    await realWorld.ensureComment('key', 'body');
    assert.deepEqual(hubCalls, [{ method: 'ensureComment', args: ['key', 'body'] }]);
  });

  test('ensurePr delegates to hub', async () => {
    const result = await realWorld.ensurePr('key', 'patch');
    assert.equal(result, '123');
  });

  test('runGate delegates to hub', async () => {
    const result = await realWorld.runGate('123');
    assert.equal(result, true);
  });

  test('ensureMerged delegates to hub', async () => {
    await realWorld.ensureMerged('key', 'patch');
    assert.deepEqual(hubCalls.filter(c => c.method === 'ensureMerged'), [{ method: 'ensureMerged', args: ['key', 'patch'] }]);
  });

  test('inspect accepts fenced JSON', async () => {
    let capturedPrompt = '';
    mockInspector = async (text: string) => {
      capturedPrompt = text;
      return '```json\n{ "approves": true, "reason": "looks good" }\n```';
    };
    realWorld = new RealWorld(mockBench, mockHub, mockInspector);

    const result = await realWorld.inspect('description', 'patch');
    assert.deepEqual(result, { approves: true, reason: 'looks good' });
    assert.ok(!capturedPrompt.includes('test-case'), 'prompt should not contain case id');
  });

  test('inspect throws on bad approves type', async () => {
    mockInspector = async () => '{ "approves": "yes", "reason": "ok" }';
    realWorld = new RealWorld(mockBench, mockHub, mockInspector);

    await assert.rejects(
      () => realWorld.inspect('description', 'patch'),
      /inspector response: approves must be a boolean/
    );
  });

  test('inspect throws on bad reason type', async () => {
    mockInspector = async () => '{ "approves": true, "reason": 123 }';
    realWorld = new RealWorld(mockBench, mockHub, mockInspector);

    await assert.rejects(
      () => realWorld.inspect('description', 'patch'),
      /inspector response: reason must be a string/
    );
  });

  test('inspect throws on non-boolean approves', async () => {
    mockInspector = async () => '{ "approves": null, "reason": "ok" }';
    realWorld = new RealWorld(mockBench, mockHub, mockInspector);

    await assert.rejects(
      () => realWorld.inspect('description', 'patch'),
      /inspector response: approves must be a boolean/
    );
  });
});
