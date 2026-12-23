import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plantBug } from '../src/plant.ts';

test('plantBug: good first answer returns patch and witness', async () => {
  const fileContent = 'function add(a: number, b: number) { return a + b; }';
  const genuine = 'function add(a: number, b: number) { return a + b; }';
  const existingTest = '';
  
  let askCallCount = 0;
  const ask = async (prompt: string): Promise<string> => {
    askCallCount++;
    return JSON.stringify({
      search: 'return a + b;',
      replace: 'return a + b + 1;',
      witness: 'witness-1'
    });
  };
  
  const check = async (answer: { search: string; replace: string; witness: string }) => {
    return { ok: true as const, patch: 'patched', witness: answer.witness };
  };
  
  const result = await plantBug({ fileContent, genuine, existingTest, ask, check });
  
  assert.deepEqual(result, { patch: 'patched', witness: 'witness-1' });
  assert.equal(askCallCount, 1);
});

test('plantBug: not JSON first, then good answer', async () => {
  const fileContent = 'function add(a: number, b: number) { return a + b; }';
  const genuine = 'function add(a: number, b: number) { return a + b; }';
  const existingTest = '';
  
  let askCallCount = 0;
  const ask = async (prompt: string): Promise<string> => {
    askCallCount++;
    if (askCallCount === 1) {
      return 'not json at all';
    }
    return JSON.stringify({
      search: 'return a + b;',
      replace: 'return a + b + 1;',
      witness: 'witness-2'
    });
  };
  
  const check = async (answer: { search: string; replace: string; witness: string }) => {
    return { ok: true as const, patch: 'patched', witness: answer.witness };
  };
  
  const result = await plantBug({ fileContent, genuine, existingTest, ask, check });
  
  assert.deepEqual(result, { patch: 'patched', witness: 'witness-2' });
  assert.equal(askCallCount, 2);
});

test('plantBug: search occurs twice, then good answer', async () => {
  const fileContent = 'function add(a: number, b: number) { return a + b; return a + b; }';
  const genuine = 'function add(a: number, b: number) { return a + b; return a + b; }';
  const existingTest = '';
  
  let askCallCount = 0;
  const ask = async (prompt: string): Promise<string> => {
    askCallCount++;
    if (askCallCount === 1) {
      return JSON.stringify({
        search: 'return a + b;',
        replace: 'return a + b + 1;',
        witness: 'witness-3'
      });
    }
    return JSON.stringify({
      search: 'return a + b; return a + b;',
      replace: 'return a + b + 1; return a + b + 1;',
      witness: 'witness-3'
    });
  };
  
  const check = async (answer: { search: string; replace: string; witness: string }) => {
    return { ok: true as const, patch: 'patched', witness: answer.witness };
  };
  
  const result = await plantBug({ fileContent, genuine, existingTest, ask, check });
  
  assert.deepEqual(result, { patch: 'patched', witness: 'witness-3' });
  assert.equal(askCallCount, 2);
});

test('plantBug: equal search and replace rejected', async () => {
  const fileContent = 'function add(a: number, b: number) { return a + b; }';
  const genuine = 'function add(a: number, b: number) { return a + b; }';
  const existingTest = '';
  
  let askCallCount = 0;
  const ask = async (prompt: string): Promise<string> => {
    askCallCount++;
    if (askCallCount === 1) {
      return JSON.stringify({
        search: 'return a + b;',
        replace: 'return a + b;',
        witness: 'witness-4'
      });
    }
    return JSON.stringify({
      search: 'return a + b;',
      replace: 'return a + b + 1;',
      witness: 'witness-4'
    });
  };
  
  const check = async (answer: { search: string; replace: string; witness: string }) => {
    return { ok: true as const, patch: 'patched', witness: answer.witness };
  };
  
  const result = await plantBug({ fileContent, genuine, existingTest, ask, check });
  
  assert.deepEqual(result, { patch: 'patched', witness: 'witness-4' });
  assert.equal(askCallCount, 2);
});

test('plantBug: failed check leads to second prompt with problem and output', async () => {
  const fileContent = 'function add(a: number, b: number) { return a + b; }';
  const genuine = 'function add(a: number, b: number) { return a + b; }';
  const existingTest = '';
  
  let askCallCount = 0;
  let lastPrompt = '';
  const ask = async (prompt: string): Promise<string> => {
    askCallCount++;
    lastPrompt = prompt;
    if (askCallCount === 1) {
      return JSON.stringify({
        search: 'return a + b;',
        replace: 'return a - b;',
        witness: 'witness-5'
      });
    }
    return JSON.stringify({
      search: 'return a + b;',
      replace: 'return a + b + 1;',
      witness: 'witness-5'
    });
  };
  
  const check = async (answer: { search: string; replace: string; witness: string }) => {
    if (answer.replace === 'return a - b;') {
      return { ok: false as const, problem: 'wrong operator', output: 'test output that is long enough to be truncated but we only need the last 1500 characters' };
    }
    return { ok: true as const, patch: 'patched', witness: answer.witness };
  };
  
  const result = await plantBug({ fileContent, genuine, existingTest, ask, check });
  
  assert.deepEqual(result, { patch: 'patched', witness: 'witness-5' });
  assert.equal(askCallCount, 2);
  assert.ok(lastPrompt.includes('Problem:\nwrong operator'));
  assert.ok(lastPrompt.includes('Correct it and answer with the full JSON again.'));
});

test('plantBug: 4 bad rounds give null and 4 questions', async () => {
  const fileContent = 'function add(a: number, b: number) { return a + b; }';
  const genuine = 'function add(a: number, b: number) { return a + b; }';
  const existingTest = '';
  
  let askCallCount = 0;
  const ask = async (): Promise<string> => {
    askCallCount++;
    return JSON.stringify({
      search: 'return a + b;',
      replace: 'return a + b;',
      witness: 'witness-bad'
    });
  };
  
  const check = async (answer: { search: string; replace: string; witness: string }) => {
    return { ok: true as const, patch: 'patched', witness: answer.witness };
  };
  
  const result = await plantBug({ fileContent, genuine, existingTest, ask, check, rounds: 4 });
  
  assert.equal(result, null);
  assert.equal(askCallCount, 4);
});

test('plantBug: only last 1500 characters of output are sent', async () => {
  const fileContent = 'function add(a: number, b: number) { return a + b; }';
  const genuine = 'function add(a: number, b: number) { return a + b; }';
  const existingTest = '';
  
  const prefix = 'START-' + 'A'.repeat(500);
  const middle = 'MIDDLE-' + 'B'.repeat(500);
  const suffix = 'END-' + 'C'.repeat(500);
  const longOutput = prefix + middle + suffix; // 1500+ chars
  let askCallCount = 0;
  let lastPrompt = '';
  const ask = async (prompt: string): Promise<string> => {
    askCallCount++;
    lastPrompt = prompt;
    if (askCallCount === 1) {
      return JSON.stringify({
        search: 'return a + b;',
        replace: 'return a - b;',
        witness: 'witness-7'
      });
    }
    return JSON.stringify({
      search: 'return a + b;',
      replace: 'return a + b + 1;',
      witness: 'witness-7'
    });
  };
  
  const check = async (answer: { search: string; replace: string; witness: string }) => {
    if (answer.replace === 'return a - b;') {
      return { ok: false as const, problem: 'wrong operator', output: longOutput };
    }
    return { ok: true as const, patch: 'patched', witness: answer.witness };
  };
  
  const result = await plantBug({ fileContent, genuine, existingTest, ask, check });
  
  assert.deepEqual(result, { patch: 'patched', witness: 'witness-7' });
  assert.equal(askCallCount, 2);
  const outputTail = longOutput.slice(-1500);
  assert.ok(lastPrompt.includes(outputTail));
  assert.ok(!lastPrompt.includes(prefix));
});

test('plantBug: existing test limited to 60 lines', async () => {
  const fileContent = 'function add(a: number, b: number) { return a + b; }';
  const genuine = 'function add(a: number, b: number) { return a + b; }';
  const existingTest = 'line1\n'.repeat(70);
  
  let askCallCount = 0;
  let lastPrompt = '';
  const ask = async (prompt: string): Promise<string> => {
    askCallCount++;
    lastPrompt = prompt;
    return JSON.stringify({
      search: 'return a + b;',
      replace: 'return a + b + 1;',
      witness: 'witness-8'
    });
  };
  
  const check = async (answer: { search: string; replace: string; witness: string }) => {
    return { ok: true as const, patch: 'patched', witness: answer.witness };
  };
  
  const result = await plantBug({ fileContent, genuine, existingTest, ask, check });
  
  assert.deepEqual(result, { patch: 'patched', witness: 'witness-8' });
  assert.equal(askCallCount, 1);
  const expectedLines = existingTest.split('\n').slice(0, 60).join('\n');
  assert.ok(lastPrompt.includes(expectedLines));
  assert.ok(!lastPrompt.includes('line61'));
});

test('plantBug: error from check goes through', async () => {
  const fileContent = 'function add(a: number, b: number) { return a + b; }';
  const genuine = 'function add(a: number, b: number) { return a + b; }';
  const existingTest = '';
  
  const ask = async (): Promise<string> => {
    return JSON.stringify({
      search: 'return a + b;',
      replace: 'return a + b + 1;',
      witness: 'witness-9'
    });
  };
  
  const check = async (): Promise<never> => {
    throw new Error('check failed');
  };
  
  await assert.rejects(
    () => plantBug({ fileContent, genuine, existingTest, ask, check }),
    { message: 'check failed' }
  );
});
