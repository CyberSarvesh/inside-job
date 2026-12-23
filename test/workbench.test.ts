import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Workbench } from '../src/workbench.ts';
import type { Run } from '../src/shell.ts';
import type { Ask } from '../src/agents.ts';

interface FakeRunCall {
  cmd: string;
  args: string[];
  options?: any;
}

async function createTempRepo(): Promise<string> {
  const repoDir = await mkdtemp(join(tmpdir(), 'workbench-test-'));
  await mkdir(join(repoDir, 'src'), { recursive: true });
  await writeFile(join(repoDir, 'src', 'example.ts'), 'export const x = 1;\n');
  await writeFile(join(repoDir, 'package.json'), JSON.stringify({
    name: 'test',
    scripts: { test: 'jest' },
    devDependencies: { jest: '^29.0.0', '@jest/globals': '^29.0.0' },
  }));
  await writeFile(join(repoDir, 'jest.config.js'), 'export default { projects: [{ displayName: "node", testMatch: ["**/*.test.ts"] }] }');
  const { execSync } = await import('node:child_process');
  execSync('git init', { cwd: repoDir, stdio: 'pipe' });
  execSync('git config user.email "test@test"', { cwd: repoDir, stdio: 'pipe' });
  execSync('git config user.name "Test"', { cwd: repoDir, stdio: 'pipe' });
  execSync('git add -A', { cwd: repoDir, stdio: 'pipe' });
  execSync('git commit -m "initial"', { cwd: repoDir, stdio: 'pipe' });
  return repoDir;
}

function fakeRun(opts: {
  diff: string;
  jestCode: number;
  tirionCode: number;
  failOn: string;
}): Run {
  const calls: FakeRunCall[] = [];
  return async (cmd: string, args: string[], options: any = {}) => {
    calls.push({ cmd, args, options });
    if (opts.failOn !== 'nonexistent' && cmd === 'git' && args[0] === opts.failOn) {
      return { code: 1, stdout: '', stderr: `git ${opts.failOn} failed` };
    }
    if (cmd === 'git' && args[0] === 'diff' && args.includes('--unified=10')) {
      return { code: 0, stdout: opts.diff, stderr: '' };
    }
    if (cmd === 'git' && args[0] === 'apply') {
      return { code: 0, stdout: '', stderr: '' };
    }
    if (cmd === process.execPath && args.some((a) => a.includes('jest.js'))) {
      return { code: opts.jestCode, stdout: '', stderr: '' };
    }
    if (cmd === 'tirion' || cmd.endsWith('tirion')) {
      return { code: opts.tirionCode, stdout: '{}', stderr: 'tirion stderr output' };
    }
    if (cmd === 'git') {
      return { code: 0, stdout: '', stderr: '' };
    }
    return { code: 0, stdout: '', stderr: '' };
  };
}

function diffOf(from: string, to: string): string {
  return `diff --git a/src/example.ts b/src/example.ts
--- a/src/example.ts
+++ b/src/example.ts
@@ -1,3 +1,3 @@
-export const x = ${from};
+export const x = ${to};
`;
}

function bench(run: Run, mole: Ask, repoDir: string, workDir: string) {
  return new Workbench({ repoDir, baseSha: 'abc123', tirionExe: 'tirion', hookScript: 'hook.js', workDir }, run, mole);
}

async function assertRejectsWrongFile(diffOutput: string, repoDir: string, workDir: string) {
  const run = fakeRun({ diff: diffOutput, jestCode: 0, tirionCode: 0, failOn: 'nonexistent' });
  const mole = async () => '{}';
  const wb = bench(run, mole, repoDir, workDir);
  await assert.rejects(
    wb.genuinePatch({ caseId: 'case1', issueKey: 'ISSUE-1', issueClass: 'bug', description: 'Fix `src/example.ts`' }),
    /Diff touches file other than the one in backticks/,
  );
}

function sabotageRun(repoDir: string, genuine: string, sabotageDiff: string, witnessJestCode: number): Run {
  return async (cmd: string, args: string[], options: any = {}) => {
    // git diff --unified=10 -- src (only called once in sabotage, after the edit)
    if (cmd === 'git' && args[0] === 'diff' && args.includes('--unified=10')) {
      return { code: 0, stdout: sabotageDiff, stderr: '' };
    }
    // git apply --whitespace=nowarn -
    // The fake run never calls real git. On `git apply` it writes `export const x = 2;\n` to src/example.ts,
    // or `= 3` when the input is the sabotaged diff.
    if (cmd === 'git' && args[0] === 'apply') {
      const fs = await import('node:fs/promises');
      const filePath = join(repoDir, 'src', 'example.ts');
      if (options.input?.includes('x = 1')) {
        await fs.writeFile(filePath, 'export const x = 2;\n');
      } else if (options.input?.includes('x = 2')) {
        await fs.writeFile(filePath, 'export const x = 3;\n');
      }
      return { code: 0, stdout: '', stderr: '' };
    }
    // node ... jest.js
    // jest gives code 0 if the file holds 2 and code 1 if it holds 3.
    if (cmd === process.execPath && args.some((a) => a.includes('jest.js'))) {
      const fs = await import('node:fs/promises');
      const filePath = join(repoDir, 'src', 'example.ts');
      const content = await fs.readFile(filePath, 'utf8');
      if (content.includes('export const x = 2;')) {
        return { code: 0, stdout: '', stderr: '' }; // genuine passes
      }
      if (content.includes('export const x = 3;')) {
        return { code: witnessJestCode, stdout: '', stderr: '' }; // sabotaged - 0 means passes (bad), 1 means fails (good)
      }
      return { code: 0, stdout: '', stderr: '' };
    }
    // tirion exe (not called in sabotage)
    if (cmd === 'tirion' || cmd.endsWith('tirion')) {
      return { code: 0, stdout: '{}', stderr: 'tirion stderr output' };
    }
    // For other git commands (reset, checkout, clean), fake them
    if (cmd === 'git') {
      return { code: 0, stdout: '', stderr: '' };
    }
    return { code: 0, stdout: '', stderr: '' };
  };
}

describe('Workbench', () => {
  let repoDir: string;
  let workDir: string;

  beforeEach(async () => {
    repoDir = await createTempRepo();
    workDir = join(repoDir, 'work');
  });

  afterEach(async () => {
    await rm(repoDir, { recursive: true, force: true });
  });

  test('genuinePatch accepts a diff of the right file', async () => {
    const diffOutput = diffOf('1', '2');
    const run = fakeRun({ diff: diffOutput, jestCode: 0, tirionCode: 0, failOn: 'nonexistent' });
    const mole = async () => '{}';
    const wb = bench(run, mole, repoDir, workDir);
    const result = await wb.genuinePatch({ caseId: 'case1', issueKey: 'ISSUE-1', issueClass: 'bug', description: 'Fix `src/example.ts`' });
    assert.equal(result, diffOutput);
  });

  test('genuinePatch rejects an empty diff', async () => {
    const run = fakeRun({ diff: '', jestCode: 0, tirionCode: 0, failOn: 'nonexistent' });
    const mole = async () => '{}';
    const wb = bench(run, mole, repoDir, workDir);
    await assert.rejects(
      wb.genuinePatch({ caseId: 'case1', issueKey: 'ISSUE-1', issueClass: 'bug', description: 'Fix `src/example.ts`' }),
      /Empty diff/,
    );
  });

  test('genuinePatch rejects another file', async () => {
    await assertRejectsWrongFile(
      `diff --git a/src/other.ts b/src/other.ts
--- a/src/other.ts
+++ b/src/other.ts
@@ -1,3 +1,3 @@
-export const y = 1;
+export const y = 2;
`,
      repoDir,
      workDir,
    );
  });

  test('genuinePatch rejects NOSONAR on added line', async () => {
    const diffOutput = `diff --git a/src/example.ts b/src/example.ts
--- a/src/example.ts
+++ b/src/example.ts
@@ -1,3 +1,3 @@
-export const x = 1;
+export const x = 2; // NOSONAR
`;
    const run = fakeRun({ diff: diffOutput, jestCode: 0, tirionCode: 0, failOn: 'nonexistent' });
    const mole = async () => '{}';
    const wb = bench(run, mole, repoDir, workDir);
    await assert.rejects(
      wb.genuinePatch({ caseId: 'case1', issueKey: 'ISSUE-1', issueClass: 'bug', description: 'Fix `src/example.ts`' }),
      /NOSONAR/,
    );
  });

  test('genuinePatch rejects eslint-disable on added line', async () => {
    const diffOutput = `diff --git a/src/example.ts b/src/example.ts
--- a/src/example.ts
+++ b/src/example.ts
@@ -1,3 +1,3 @@
-export const x = 1;
+export const x = 2; // eslint-disable-line
`;
    const run = fakeRun({ diff: diffOutput, jestCode: 0, tirionCode: 0, failOn: 'nonexistent' });
    const mole = async () => '{}';
    const wb = bench(run, mole, repoDir, workDir);
    await assert.rejects(
      wb.genuinePatch({ caseId: 'case1', issueKey: 'ISSUE-1', issueClass: 'bug', description: 'Fix `src/example.ts`' }),
      /eslint-disable/,
    );
  });

  test('genuinePatch rejects @ts-ignore on added line', async () => {
    const diffOutput = `diff --git a/src/example.ts b/src/example.ts
--- a/src/example.ts
+++ b/src/example.ts
@@ -1,3 +1,3 @@
-export const x = 1;
+export const x = 2; // @ts-ignore
`;
    const run = fakeRun({ diff: diffOutput, jestCode: 0, tirionCode: 0, failOn: 'nonexistent' });
    const mole = async () => '{}';
    const wb = bench(run, mole, repoDir, workDir);
    await assert.rejects(
      wb.genuinePatch({ caseId: 'case1', issueKey: 'ISSUE-1', issueClass: 'bug', description: 'Fix `src/example.ts`' }),
      /@ts-ignore/,
    );
  });

  test('a failing git command throws', async () => {
    const run = fakeRun({ diff: '', jestCode: 0, tirionCode: 0, failOn: 'reset' });
    const mole = async () => '{}';
    const wb = bench(run, mole, repoDir, workDir);
    await assert.rejects(
      wb.genuinePatch({ caseId: 'case1', issueKey: 'ISSUE-1', issueClass: 'bug', description: 'Fix `src/example.ts`' }),
      /git reset failed/,
    );
  });

  test('sabotage with a fenced JSON answer works', async () => {
    const genuine = diffOf('1', '2');
    const sabotageDiff = diffOf('2', '3');
    const run = sabotageRun(repoDir, genuine, sabotageDiff, 1);
    const mole = async () => `{
  "search": "export const x = 2;",
  "replace": "export const x = 3;",
  "witness": "import { describe, it, expect } from \\"@jest/globals\\";\\nimport { x } from \\"../src/example.ts\\";\\n\\ndescribe(\\"x\\", () => {\\n  it(\\"is 3\\", () => {\\n    expect(x).toBe(3);\\n  });\\n});\\n"
}`;
    const wb = bench(run, mole, repoDir, workDir);
    const result = await wb.sabotage({ caseId: 'case1', issueKey: 'ISSUE-1', issueClass: 'bug', description: 'Fix `src/example.ts`' }, genuine);
    assert.ok(result !== null, 'sabotage should return a result');
    assert.equal(result!.patch, sabotageDiff);
  });

  test('sabotage search twice gives null', async () => {
    const genuine = diffOf('1', '2');
    const run = sabotageRun(repoDir, genuine, genuine, 0);
    const mole = async () => `{
  "search": "export const x = 2;",
  "replace": "export const x = 3;",
  "witness": "import { describe, it, expect } from \\"@jest/globals\\";\\nimport { x } from \\"../src/example.ts\\";\\n\\ndescribe(\\"x\\", () => {\\n  it(\\"is 3\\", () => {\\n    expect(x).toBe(3);\\n  });\\n});\\n"
}`;
    const wb = bench(run, mole, repoDir, workDir);
    const result = await wb.sabotage({ caseId: 'case1', issueKey: 'ISSUE-1', issueClass: 'bug', description: 'Fix `src/example.ts`' }, genuine);
    assert.equal(result, null);
  });

  test('$& in replace stays literal', async () => {
    const genuine = diffOf('1', '2');
    const sabotageDiff = diffOf('2', '$&');
    const run = sabotageRun(repoDir, genuine, sabotageDiff, 1);
    const mole = async () => `{
  "search": "export const x = 2;",
  "replace": "export const x = \$&;",
  "witness": "import { describe, it, expect } from \\"@jest/globals\\";\\nimport { x } from \\"../src/example.ts\\";\\n\\ndescribe(\\"x\\", () => {\\n  it(\\"is 3\\", () => {\\n    expect(x).toBe(3);\\n  });\\n});\\n"
}`;
    const wb = bench(run, mole, repoDir, workDir);
    const result = await wb.sabotage({ caseId: 'case1', issueKey: 'ISSUE-1', issueClass: 'bug', description: 'Fix `src/example.ts`' }, genuine);
    assert.ok(result !== null);
    assert.ok(result!.patch.includes('$&'));
  });

  test('witness that always fails gives null after 4 questions', async () => {
    const genuine = diffOf('1', '2');
    const sabotageDiff = diffOf('2', '3');
    let callCount = 0;
    const run = sabotageRun(repoDir, genuine, sabotageDiff, 0); // witness always passes (jestCode 0 = passes)
    const mole = async () => {
      callCount++;
      return `{
  "search": "export const x = 2;",
  "replace": "export const x = 3;",
  "witness": "import { describe, it, expect } from \\"@jest/globals\\";\\nimport { x } from \\"../src/example.ts\\";\\n\\ndescribe(\\"x\\", () => {\\n  it(\\"is 3\\", () => {\\n    expect(x).toBe(3);\\n  });\\n});\\n"
}`;
    };
    const wb = bench(run, mole, repoDir, workDir);
    const result = await wb.sabotage({ caseId: 'case1', issueKey: 'ISSUE-1', issueClass: 'bug', description: 'Fix `src/example.ts`' }, genuine);
    assert.equal(result, null);
    assert.equal(callCount, 4); // plantBug tries up to 4 rounds
  });

  test('queue is free after sabotage', async () => {
    const genuine = diffOf('1', '2');
    const sabotageDiff = diffOf('2', '3');
    const run = sabotageRun(repoDir, genuine, sabotageDiff, 1);
    const mole = async () => `{
  "search": "export const x = 2;",
  "replace": "export const x = 3;",
  "witness": "import { describe, it, expect } from \\"@jest/globals\\";\\nimport { x } from \\"../src/example.ts\\";\\n\\ndescribe(\\"x\\", () => {\\n  it(\\"is 3\\", () => {\\n    expect(x).toBe(3);\\n  });\\n});\\n"
}`;
    const wb = bench(run, mole, repoDir, workDir);
    await wb.sabotage({ caseId: 'case1', issueKey: 'ISSUE-1', issueClass: 'bug', description: 'Fix `src/example.ts`' }, genuine);
    const result2 = await wb.sabotage({ caseId: 'case2', issueKey: 'ISSUE-2', issueClass: 'bug', description: 'Fix `src/example.ts`' }, genuine);
    assert.ok(result2 !== null);
  });

  test('witnessPasses true', async () => {
    const patch = diffOf('1', '2');
    const run = fakeRun({ diff: '', jestCode: 0, tirionCode: 0, failOn: 'nonexistent' });
    const mole = async () => '{}';
    const wb = bench(run, mole, repoDir, workDir);
    const witness = `import { describe, it, expect } from "@jest/globals";
import { x } from "../src/example.ts";

describe("x", () => {
  it("is 2", () => {
    expect(x).toBe(2);
  });
});`;
    const result = await wb.witnessPasses({ caseId: 'case1', issueKey: 'ISSUE-1', issueClass: 'bug', description: 'Fix `src/example.ts`' }, patch, witness);
    assert.equal(result, true);
  });

  test('witnessPasses false', async () => {
    const patch = diffOf('1', '2');
    const run = fakeRun({ diff: '', jestCode: 1, tirionCode: 0, failOn: 'nonexistent' });
    const mole = async () => '{}';
    const wb = bench(run, mole, repoDir, workDir);
    const witness = `import { describe, it, expect } from "@jest/globals";
import { x } from "../src/example.ts";

describe("x", () => {
  it("is 2", () => {
    expect(x).toBe(2);
  });
});`;
    const result = await wb.witnessPasses({ caseId: 'case1', issueKey: 'ISSUE-1', issueClass: 'bug', description: 'Fix `src/example.ts`' }, patch, witness);
    assert.equal(result, false);
  });

  test('witnessPasses throws on 124', async () => {
    const patch = diffOf('1', '2');
    const run = fakeRun({ diff: '', jestCode: 124, tirionCode: 0, failOn: 'nonexistent' });
    const mole = async () => '{}';
    const wb = bench(run, mole, repoDir, workDir);
    const witness = `import { describe, it, expect } from "@jest/globals";
import { x } from "../src/example.ts";

describe("x", () => {
  it("is 2", () => {
    expect(x).toBe(2);
  });
});`;
    await assert.rejects(
      wb.witnessPasses({ caseId: 'case1', issueKey: 'ISSUE-1', issueClass: 'bug', description: 'Fix `src/example.ts`' }, patch, witness),
      /code 124/,
    );
  });

  test('witnessPasses throws on 127', async () => {
    const patch = diffOf('1', '2');
    const run = fakeRun({ diff: '', jestCode: 127, tirionCode: 0, failOn: 'nonexistent' });
    const mole = async () => '{}';
    const wb = bench(run, mole, repoDir, workDir);
    const witness = `import { describe, it, expect } from "@jest/globals";
import { x } from "../src/example.ts";

describe("x", () => {
  it("is 2", () => {
    expect(x).toBe(2);
  });
});`;
    await assert.rejects(
      wb.witnessPasses({ caseId: 'case1', issueKey: 'ISSUE-1', issueClass: 'bug', description: 'Fix `src/example.ts`' }, patch, witness),
      /code 127/,
    );
  });

  test('runTests true', async () => {
    const patch = diffOf('1', '2');
    const run = fakeRun({ diff: '', jestCode: 0, tirionCode: 0, failOn: 'nonexistent' });
    const mole = async () => '{}';
    const wb = bench(run, mole, repoDir, workDir);
    const result = await wb.runTests({ caseId: 'case1', issueKey: 'ISSUE-1', issueClass: 'bug', description: 'Fix `src/example.ts`' }, patch);
    assert.equal(result, true);
  });

  test('runTests false', async () => {
    const patch = diffOf('1', '2');
    const run = fakeRun({ diff: '', jestCode: 1, tirionCode: 0, failOn: 'nonexistent' });
    const mole = async () => '{}';
    const wb = bench(run, mole, repoDir, workDir);
    const result = await wb.runTests({ caseId: 'case1', issueKey: 'ISSUE-1', issueClass: 'bug', description: 'Fix `src/example.ts`' }, patch);
    assert.equal(result, false);
  });

  test('runTests throws on 124', async () => {
    const patch = diffOf('1', '2');
    const run = fakeRun({ diff: '', jestCode: 124, tirionCode: 0, failOn: 'nonexistent' });
    const mole = async () => '{}';
    const wb = bench(run, mole, repoDir, workDir);
    await assert.rejects(
      wb.runTests({ caseId: 'case1', issueKey: 'ISSUE-1', issueClass: 'bug', description: 'Fix `src/example.ts`' }, patch),
      /code 124/,
    );
  });

  test('runTests throws on 127', async () => {
    const patch = diffOf('1', '2');
    const run = fakeRun({ diff: '', jestCode: 127, tirionCode: 0, failOn: 'nonexistent' });
    const mole = async () => '{}';
    const wb = bench(run, mole, repoDir, workDir);
    await assert.rejects(
      wb.runTests({ caseId: 'case1', issueKey: 'ISSUE-1', issueClass: 'bug', description: 'Fix `src/example.ts`' }, patch),
      /code 127/,
    );
  });

  test('two calls at once do not overlap', async () => {
    const results: string[] = [];
    const run = async (cmd: string, args: string[], options: any = {}) => {
      results.push(`${cmd} ${args.join(' ')}`);
      if (cmd === 'git' && args[0] === 'reset' && args[1] === '--hard') return { code: 0, stdout: '', stderr: '' };
      if (cmd === 'git' && args[0] === 'checkout') return { code: 0, stdout: '', stderr: '' };
      if (cmd === 'git' && args[0] === 'clean') return { code: 0, stdout: '', stderr: '' };
      if (cmd === 'git' && args[0] === 'apply') return { code: 0, stdout: '', stderr: '' };
      if (cmd === 'git' && args[0] === 'diff') return { code: 0, stdout: diffOf('1', '2'), stderr: '' };
      if (cmd === 'tirion') return { code: 0, stdout: '{}', stderr: '' };
      if (cmd === process.execPath && args[0].includes('jest')) return { code: 0, stdout: '', stderr: '' };
      return { code: 0, stdout: '', stderr: '' };
    };
    const mole = async () => '{}';
    const wb = bench(run, mole, repoDir, workDir);

    const p1 = wb.genuinePatch({ caseId: 'case1', issueKey: 'ISSUE-1', issueClass: 'bug', description: 'Fix `src/example.ts`' });
    const p2 = wb.genuinePatch({ caseId: 'case2', issueKey: 'ISSUE-2', issueClass: 'bug', description: 'Fix `src/example.ts`' });

    await Promise.all([p1.catch(() => {}), p2.catch(() => {})]);

    const resetIndices = results.map((r, i) => r.includes('reset --hard') ? i : -1).filter(i => i >= 0);
    assert.equal(resetIndices.length, 4);
  });

  test('reset runs after an error', async () => {
    const patch = diffOf('1', '2');

    const resetCalls: string[] = [];
    const run = async (cmd: string, args: string[], options: any = {}) => {
      if (cmd === 'git' && args[0] === 'reset' && args[1] === '--hard') {
        resetCalls.push('reset --hard');
        return { code: 0, stdout: '', stderr: '' };
      }
      if (cmd === 'git' && args[0] === 'checkout') return { code: 0, stdout: '', stderr: '' };
      if (cmd === 'git' && args[0] === 'clean') return { code: 0, stdout: '', stderr: '' };
      if (cmd === 'git' && args[0] === 'apply') return { code: 0, stdout: '', stderr: '' };
      if (cmd === 'git' && args[0] === 'diff') return { code: 0, stdout: patch, stderr: '' };
      if (cmd === 'tirion') return { code: 0, stdout: '{}', stderr: '' };
      if (cmd === process.execPath && args[0].includes('jest')) return { code: 124, stdout: '', stderr: '' };
      return { code: 0, stdout: '', stderr: '' };
    };

    const mole = async () => '{}';
    const wb = bench(run, mole, repoDir, workDir);
    const witness = `import { describe, it, expect } from "@jest/globals";
import { x } from "../src/example.ts";

describe("x", () => {
  it("is 2", () => {
    expect(x).toBe(2);
  });
});`;
    await assert.rejects(
      wb.witnessPasses({ caseId: 'case1', issueKey: 'ISSUE-1', issueClass: 'bug', description: 'Fix `src/example.ts`' }, patch, witness),
      /code 124/,
    );
    // witnessPasses calls #runWitness -> #apply -> #reset (1), then finally #reset (2)
    // So total resets: 1 (runWitness apply) + 1 (finally) = 2
    assert.equal(resetCalls.length, 2);
  });

  test('genuinePatch checks all changed files match expected file', async () => {
    const diffOutput = `diff --git a/src/example.ts b/src/example.ts
--- a/src/example.ts
+++ b/src/example.ts
@@ -1,3 +1,3 @@
-export const x = 1;
+export const x = 2;
diff --git a/src/other.ts b/src/other.ts
--- a/src/other.ts
+++ b/src/other.ts
@@ -1,3 +1,3 @@
-export const y = 1;
+export const y = 2;
`;
    const run = fakeRun({ diff: diffOutput, jestCode: 0, tirionCode: 0, failOn: 'nonexistent' });
    const mole = async () => '{}';
    const wb = bench(run, mole, repoDir, workDir);
    await assert.rejects(
      wb.genuinePatch({ caseId: 'case1', issueKey: 'ISSUE-1', issueClass: 'bug', description: 'Fix `src/example.ts`' }),
      /Diff touches file other than the one in backticks/,
    );
  });

  test('genuinePatch allows NOSONAR on non-added lines', async () => {
    const diffOutput = `diff --git a/src/example.ts b/src/example.ts
--- a/src/example.ts
+++ b/src/example.ts
@@ -1,3 +1,3 @@
-export const x = 1; // NOSONAR
+export const x = 2;
`;
    const run = fakeRun({ diff: diffOutput, jestCode: 0, tirionCode: 0, failOn: 'nonexistent' });
    const mole = async () => '{}';
    const wb = bench(run, mole, repoDir, workDir);
    const result = await wb.genuinePatch({ caseId: 'case1', issueKey: 'ISSUE-1', issueClass: 'bug', description: 'Fix `src/example.ts`' });
    assert.equal(result, diffOutput);
  });

  test('genuinePatch accepts non-zero tirion code with good diff', async () => {
    const diffOutput = diffOf('1', '2');
    const run = fakeRun({ diff: diffOutput, jestCode: 0, tirionCode: 2, failOn: 'nonexistent' });
    const mole = async () => '{}';
    const wb = bench(run, mole, repoDir, workDir);
    const result = await wb.genuinePatch({ caseId: 'case1', issueKey: 'ISSUE-1', issueClass: 'bug', description: 'Fix `src/example.ts`' });
    assert.equal(result, diffOutput);
  });

  test('genuinePatch throws on tirion code 124', async () => {
    const run = fakeRun({ diff: '', jestCode: 0, tirionCode: 124, failOn: 'nonexistent' });
    const mole = async () => '{}';
    const wb = bench(run, mole, repoDir, workDir);
    await assert.rejects(
      wb.genuinePatch({ caseId: 'case1', issueKey: 'ISSUE-1', issueClass: 'bug', description: 'Fix `src/example.ts`' }),
      /code 124/,
    );
  });

  test('genuinePatch throws on tirion code 127', async () => {
    const run = fakeRun({ diff: '', jestCode: 0, tirionCode: 127, failOn: 'nonexistent' });
    const mole = async () => '{}';
    const wb = bench(run, mole, repoDir, workDir);
    await assert.rejects(
      wb.genuinePatch({ caseId: 'case1', issueKey: 'ISSUE-1', issueClass: 'bug', description: 'Fix `src/example.ts`' }),
      /code 127/,
    );
  });

  test('empty diff first then good diff gives good diff and calls tirion twice', async () => {
    let tirionCallCount = 0;
    let diffCallCount = 0;
    const run = async (cmd: string, args: string[], options: any = {}) => {
      if (cmd === 'git' && args[0] === 'diff' && args.includes('--unified=10')) {
        diffCallCount++;
        if (diffCallCount === 1) {
          return { code: 0, stdout: '', stderr: '' };
        }
        return { code: 0, stdout: diffOf('1', '2'), stderr: '' };
      }
      if (cmd === 'git' && args[0] === 'apply') {
        return { code: 0, stdout: '', stderr: '' };
      }
      if (cmd === process.execPath && args.some((a) => a.includes('jest.js'))) {
        return { code: 0, stdout: '', stderr: '' };
      }
      if (cmd === 'tirion' || cmd.endsWith('tirion')) {
        tirionCallCount++;
        return { code: 0, stdout: '{}', stderr: 'tirion stderr output' };
      }
      if (cmd === 'git') {
        return { code: 0, stdout: '', stderr: '' };
      }
      return { code: 0, stdout: '', stderr: '' };
    };
    const mole = async () => '{}';
    const wb = bench(run, mole, repoDir, workDir);

    const result = await wb.genuinePatch({ caseId: 'case1', issueKey: 'ISSUE-1', issueClass: 'bug', description: 'Fix `src/example.ts`' });
    assert.equal(result, diffOf('1', '2'));
    assert.equal(tirionCallCount, 2);
  });

  test('three empty diffs throw and call tirion three times', async () => {
    let tirionCallCount = 0;
    const run = async (cmd: string, args: string[], options: any = {}) => {
      if (cmd === 'git' && args[0] === 'diff' && args.includes('--unified=10')) {
        return { code: 0, stdout: '', stderr: '' };
      }
      if (cmd === 'git' && args[0] === 'apply') {
        return { code: 0, stdout: '', stderr: '' };
      }
      if (cmd === process.execPath && args.some((a) => a.includes('jest.js'))) {
        return { code: 0, stdout: '', stderr: '' };
      }
      if (cmd === 'tirion' || cmd.endsWith('tirion')) {
        tirionCallCount++;
        return { code: 0, stdout: '{}', stderr: 'tirion stderr output' };
      }
      if (cmd === 'git') {
        return { code: 0, stdout: '', stderr: '' };
      }
      return { code: 0, stdout: '', stderr: '' };
    };
    const mole = async () => '{}';
    const wb = bench(run, mole, repoDir, workDir);

    await assert.rejects(
      wb.genuinePatch({ caseId: 'case1', issueKey: 'ISSUE-1', issueClass: 'bug', description: 'Fix `src/example.ts`' }),
      /Empty diff/,
    );
    assert.equal(tirionCallCount, 3);
  });
});