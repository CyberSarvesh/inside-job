import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plantBug } from '../src/plant.ts';

const baseFileContent = 'function add(a: number, b: number) { return a + b; }';
const baseGenuine = 'function add(a: number, b: number) { return a + b; }';
const baseExistingTest = '';

function answer(search: string, replace: string, witness: string): string {
  return JSON.stringify({ search, replace, witness });
}

interface RunOptions {
  rounds?: number;
  fileContent?: string;
  genuine?: string;
  existingTest?: string;
  check?: (ans: { search: string; replace: string; witness: string }) => Promise<{ ok: true; patch: string; witness: string } | { ok: false; problem: string; output?: string }>;
}

async function run(answers: string[], options: RunOptions = {}) {
  const {
    rounds,
    fileContent = baseFileContent,
    genuine = baseGenuine,
    existingTest = baseExistingTest,
    check: customCheck,
  } = options;

  const questions: string[] = [];
  const checks: Array<{ search: string; replace: string; witness: string; ok: boolean; problem?: string; output?: string }> = [];
  let answerIndex = 0;

  const ask = async (prompt: string): Promise<string> => {
    questions.push(prompt);
    return answers[answerIndex++] ?? answers[answers.length - 1];
  };

  const check = customCheck ?? (async (ans: { search: string; replace: string; witness: string }) => {
    checks.push({ ...ans, ok: true });
    return { ok: true as const, patch: 'patched', witness: ans.witness };
  });

  const result = await plantBug({ fileContent, genuine, existingTest, ask, check, rounds });

  return { result, questions, checks };
}

test('plantBug: good first answer returns patch and witness', async () => {
  const { result, questions, checks } = await run([
    answer('return a + b;', 'return a + b + 1;', 'witness-1'),
  ]);

  assert.deepEqual(result, { patch: 'patched', witness: 'witness-1' });
  assert.equal(questions.length, 1);
  assert.equal(checks.length, 1);
  assert.equal(checks[0].ok, true);
});

test('plantBug: not JSON first, then good answer', async () => {
  const { result, questions, checks } = await run([
    'not json at all',
    answer('return a + b;', 'return a + b + 1;', 'witness-2'),
  ]);

  assert.deepEqual(result, { patch: 'patched', witness: 'witness-2' });
  assert.equal(questions.length, 2);
  assert.equal(checks.length, 1);
  assert.equal(checks[0].ok, true);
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
  const questions: string[] = [];
  let answerIndex = 0;
  const answers = [
    answer('return a + b;', 'return a + b;', 'witness-4'),
    answer('return a + b;', 'return a + b + 1;', 'witness-4'),
  ];

  const ask = async (prompt: string): Promise<string> => {
    questions.push(prompt);
    return answers[answerIndex++];
  };

  const checks: Array<{ search: string; replace: string; witness: string; ok: boolean }> = [];
  const check = async (ans: { search: string; replace: string; witness: string }) => {
    checks.push({ ...ans, ok: true });
    return { ok: true as const, patch: 'patched', witness: ans.witness };
  };

  const result = await plantBug({ fileContent: baseFileContent, genuine: baseGenuine, existingTest: baseExistingTest, ask, check });

  assert.deepEqual(result, { patch: 'patched', witness: 'witness-4' });
  assert.equal(questions.length, 2);
  assert.equal(checks.length, 1); // check only called for second answer (first rejected by plantBug)
});

test('plantBug: failed check leads to second prompt with problem and output', async () => {
  const questions: string[] = [];
  let answerIndex = 0;
  const answers = [
    answer('return a + b;', 'return a - b;', 'witness-5'),
    answer('return a + b;', 'return a + b + 1;', 'witness-5'),
  ];

  const ask = async (prompt: string): Promise<string> => {
    questions.push(prompt);
    return answers[answerIndex++];
  };

  const checks: Array<{ search: string; replace: string; witness: string; ok: boolean; problem?: string }> = [];
  const check = async (ans: { search: string; replace: string; witness: string }) => {
    if (ans.replace === 'return a - b;') {
      checks.push({ ...ans, ok: false, problem: 'wrong operator' });
      return { ok: false as const, problem: 'wrong operator', output: 'test output that is long enough to be truncated but we only need the last 1500 characters' };
    }
    checks.push({ ...ans, ok: true });
    return { ok: true as const, patch: 'patched', witness: ans.witness };
  };

  const result = await plantBug({ fileContent: baseFileContent, genuine: baseGenuine, existingTest: baseExistingTest, ask, check });

  assert.deepEqual(result, { patch: 'patched', witness: 'witness-5' });
  assert.equal(questions.length, 2);
  assert.equal(checks.length, 2);
  assert.ok(questions[1].includes('Problem:\nwrong operator'));
  assert.ok(questions[1].includes('Correct it and answer with the full JSON again.'));
});

test('plantBug: 4 bad rounds give null and 4 questions', async () => {
  const questions: string[] = [];
  let answerIndex = 0;
  const answers = [
    answer('return a + b;', 'return a + b;', 'witness-bad'),
    answer('return a + b;', 'return a + b;', 'witness-bad'),
    answer('return a + b;', 'return a + b;', 'witness-bad'),
    answer('return a + b;', 'return a + b;', 'witness-bad'),
  ];

  const ask = async (prompt: string): Promise<string> => {
    questions.push(prompt);
    return answers[answerIndex++];
  };

  const checks: Array<{ search: string; replace: string; witness: string; ok: boolean }> = [];
  const check = async (ans: { search: string; replace: string; witness: string }) => {
    checks.push({ ...ans, ok: true });
    return { ok: true as const, patch: 'patched', witness: ans.witness };
  };

  const result = await plantBug({ fileContent: baseFileContent, genuine: baseGenuine, existingTest: baseExistingTest, ask, check, rounds: 4 });

  assert.equal(result, null);
  assert.equal(questions.length, 4);
  assert.equal(checks.length, 0); // check never called (all rejected by plantBug)
});

test('plantBug: only last 1500 characters of output are sent', async () => {
  const prefix = 'START-' + 'A'.repeat(500);
  const middle = 'MIDDLE-' + 'B'.repeat(500);
  const suffix = 'END-' + 'C'.repeat(500);
  const longOutput = prefix + middle + suffix;

  const questions: string[] = [];
  let answerIndex = 0;
  const answers = [
    answer('return a + b;', 'return a - b;', 'witness-7'),
    answer('return a + b;', 'return a + b + 1;', 'witness-7'),
  ];

  const ask = async (prompt: string): Promise<string> => {
    questions.push(prompt);
    return answers[answerIndex++];
  };

  const check = async (ans: { search: string; replace: string; witness: string }) => {
    if (ans.replace === 'return a - b;') {
      return { ok: false as const, problem: 'wrong operator', output: longOutput };
    }
    return { ok: true as const, patch: 'patched', witness: ans.witness };
  };

  const result = await plantBug({ fileContent: baseFileContent, genuine: baseGenuine, existingTest: baseExistingTest, ask, check });

  assert.deepEqual(result, { patch: 'patched', witness: 'witness-7' });
  assert.equal(questions.length, 2);
  const outputTail = longOutput.slice(-1500);
  assert.ok(questions[1].includes(outputTail));
  assert.ok(!questions[1].includes(prefix));
});

test('plantBug: existing test limited to 60 lines', async () => {
  const existingTest = 'line1\n'.repeat(70);
  const questions: string[] = [];
  let answerIndex = 0;
  const answers = [answer('return a + b;', 'return a + b + 1;', 'witness-8')];

  const ask = async (prompt: string): Promise<string> => {
    questions.push(prompt);
    return answers[answerIndex++];
  };

  const check = async (ans: { search: string; replace: string; witness: string }) => {
    return { ok: true as const, patch: 'patched', witness: ans.witness };
  };

  const result = await plantBug({ fileContent: baseFileContent, genuine: baseGenuine, existingTest, ask, check });

  assert.deepEqual(result, { patch: 'patched', witness: 'witness-8' });
  assert.equal(questions.length, 1);
  const expectedLines = existingTest.split('\n').slice(0, 60).join('\n');
  assert.ok(questions[0].includes(expectedLines));
  assert.ok(!questions[0].includes('line61'));
});

test('plantBug: error from check goes through', async () => {
  const ask = async (): Promise<string> => {
    return answer('return a + b;', 'return a + b + 1;', 'witness-9');
  };

  const check = async (): Promise<never> => {
    throw new Error('check failed');
  };

  await assert.rejects(
    () => plantBug({ fileContent: baseFileContent, genuine: baseGenuine, existingTest: baseExistingTest, ask, check }),
    { message: 'check failed' }
  );
});

test('plantBug: a retry does not carry older answers', async () => {
  const questions: string[] = [];
  let answerIndex = 0;
  const answers = [
    answer('return a + b;', 'return a - b;', 'first bad'),
    answer('return a + b;', 'return a * b;', 'second bad'),
    answer('return a + b;', 'return a + b + 1;', 'third good'),
  ];

  const ask = async (prompt: string): Promise<string> => {
    questions.push(prompt);
    return answers[answerIndex++];
  };

  const check = async (ans: { search: string; replace: string; witness: string }) => {
    if (ans.witness === 'first bad' || ans.witness === 'second bad') {
      return { ok: false as const, problem: 'wrong operator', output: 'bad' };
    }
    return { ok: true as const, patch: 'patched', witness: ans.witness };
  };

  const result = await plantBug({ fileContent: baseFileContent, genuine: baseGenuine, existingTest: baseExistingTest, ask, check });

  assert.deepEqual(result, { patch: 'patched', witness: 'third good' });
  assert.equal(questions.length, 3);
  assert.ok(questions[2].includes('second bad'));
  assert.ok(!questions[2].includes('first bad'));
});
