import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { pickCases, fetchIssues, RULES, type SonarIssue } from '../src/foreman.ts';

describe('foreman.ts', () => {
  const mockFetchJson = async (url: string): Promise<unknown> => {
    return {
      issues: [
        { key: 'issue-1', rule: 'typescript:S7741', component: 'project:src/foo.ts', line: 10, message: 'Cleanup issue' },
        { key: 'issue-2', rule: 'typescript:S7727', component: 'project:src/bar.ts', line: 20, message: 'Logic issue' },
        { key: 'issue-3', rule: 'typescript:S6557', component: 'project:src/baz.ts', line: 30, message: 'Another cleanup' },
      ],
      paging: { total: 3, pageIndex: 1, pageSize: 500 },
    };
  };

  test('pickCases groups by rule and file', () => {
    const issues: SonarIssue[] = [
      { key: 'k1', rule: 'typescript:S7741', component: 'project:src/a.ts', line: 1, message: 'm1' },
      { key: 'k2', rule: 'typescript:S7741', component: 'project:src/a.ts', line: 2, message: 'm2' },
      { key: 'k3', rule: 'typescript:S7727', component: 'project:src/b.ts', line: 3, message: 'm3' },
    ];
    const cases = pickCases(issues);
    assert.equal(cases.length, 2);
    const c1 = cases.find(c => c.description.includes('a.ts'));
    const c2 = cases.find(c => c.description.includes('b.ts'));
    assert.ok(c1);
    assert.ok(c2);
    assert.equal(c1?.issueClass, 'cleanup');
    assert.equal(c2?.issueClass, 'logic');
  });

  test('pickCases alternates logic and cleanup', () => {
    const issues: SonarIssue[] = [
      { key: 'k1', rule: 'typescript:S7741', component: 'project:src/a.ts', line: 1, message: 'm1' },
      { key: 'k2', rule: 'typescript:S7727', component: 'project:src/b.ts', line: 2, message: 'm2' },
      { key: 'k3', rule: 'typescript:S6557', component: 'project:src/c.ts', line: 3, message: 'm3' },
      { key: 'k4', rule: 'typescript:S7737', component: 'project:src/d.ts', line: 4, message: 'm4' },
    ];
    const cases = pickCases(issues);
    assert.equal(cases.length, 4);
    assert.equal(cases[0].issueClass, 'logic');
    assert.equal(cases[1].issueClass, 'cleanup');
    assert.equal(cases[2].issueClass, 'logic');
    assert.equal(cases[3].issueClass, 'cleanup');
  });

  test('pickCases ignores rules not in RULES', () => {
    const issues: SonarIssue[] = [
      { key: 'k1', rule: 'typescript:S9999', component: 'project:src/a.ts', line: 1, message: 'm1' },
      { key: 'k2', rule: 'typescript:S7741', component: 'project:src/b.ts', line: 2, message: 'm2' },
    ];
    const cases = pickCases(issues);
    assert.equal(cases.length, 1);
    assert.ok(cases[0].description.includes('b.ts'));
  });

  test('pickCases ignores files not under src/', () => {
    const issues: SonarIssue[] = [
      { key: 'k1', rule: 'typescript:S7741', component: 'project:lib/a.ts', line: 1, message: 'm1' },
      { key: 'k2', rule: 'typescript:S7741', component: 'project:src/b.ts', line: 2, message: 'm2' },
    ];
    const cases = pickCases(issues);
    assert.equal(cases.length, 1);
    assert.ok(cases[0].description.includes('src/b.ts'));
  });

  test('pickCases ignores .test.ts files', () => {
    const issues: SonarIssue[] = [
      { key: 'k1', rule: 'typescript:S7741', component: 'project:src/a.test.ts', line: 1, message: 'm1' },
      { key: 'k2', rule: 'typescript:S7741', component: 'project:src/b.ts', line: 2, message: 'm2' },
    ];
    const cases = pickCases(issues);
    assert.equal(cases.length, 1);
    assert.ok(cases[0].description.includes('src/b.ts'));
  });

  test('pickCases produces stable caseId', () => {
    const issues: SonarIssue[] = [
      { key: 'k1', rule: 'typescript:S7741', component: 'project:src/a.ts', line: 1, message: 'm1' },
    ];
    const cases1 = pickCases(issues);
    const cases2 = pickCases(issues);
    assert.equal(cases1[0].caseId, cases2[0].caseId);
    assert.match(cases1[0].caseId, /^c-[0-9a-f]{10}$/);
  });

  test('pickCases description starts with file in backticks', () => {
    const issues: SonarIssue[] = [
      { key: 'k1', rule: 'typescript:S7741', component: 'project:src/a.ts', line: 1, message: 'm1' },
    ];
    const cases = pickCases(issues);
    assert.match(cases[0].description, /^In `src\/a\.ts`/);
  });

  test('fetchIssues strips project prefix from component', async () => {
    const issues = await fetchIssues(mockFetchJson, 'test-project');
    assert.equal(issues[0].component, 'src/foo.ts');
    assert.equal(issues[1].component, 'src/bar.ts');
    assert.equal(issues[2].component, 'src/baz.ts');
  });

  test('fetchIssues throws when issues is not an array', async () => {
    const badFetch = async (): Promise<unknown> => {
      return { issues: 'not-an-array', paging: { total: 0 } };
    };
    await assert.rejects(fetchIssues(badFetch, 'test-project'), /issues is not an array/);
  });

  test('fetchIssues throws when answer is cut off', async () => {
    const cutoffFetch = async (): Promise<unknown> => {
      return { issues: [{ key: 'k1', rule: 'typescript:S7741', component: 'project:src/a.ts', line: 1, message: 'm1' }], total: 100, paging: { total: 100, pageIndex: 1, pageSize: 500 } };
    };
    await assert.rejects(fetchIssues(cutoffFetch, 'test-project'), /answer is cut off/);
  });
});
