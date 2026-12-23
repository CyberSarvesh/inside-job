import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { Hub } from '../src/hub.ts';
import type { Run, Result } from '../src/shell.ts';
import { createHash } from 'node:crypto';

type Call = { cmd: string; args: string[]; options?: { cwd?: string; input?: string } };

function makeFakeRun(answers: Map<string, Result>): [Run, Call[]] {
  const calls: Call[] = [];
  const run: Run = async (cmd, args, options = {}) => {
    calls.push({ cmd, args, options });
    const key = `${cmd} ${args.join(' ')}`;
    const answer = answers.get(key);
    if (answer !== undefined) return answer;
    return { code: 0, stdout: '', stderr: '' };
  };
  return [run, calls];
}

function makeSleep(): [(ms: number) => Promise<void>, number[]] {
  const sleeps: number[] = [];
  const sleep = async (ms: number) => { sleeps.push(ms); };
  return [sleep, sleeps];
}

function sha256(key: string): string {
  return createHash('sha256').update(key).digest('hex').slice(0, 12);
}

function prListStdout(pr?: { number: number; state: string }): string {
  return JSON.stringify(pr ? [pr] : []);
}

function ghApiCommentsStdout(bodies: string[]): string {
  return bodies.join('\n');
}

function ghPrCreateStdout(number: number): string {
  return `https://github.com/o/r/pull/${number}`;
}

function ghPrChecksResult(code: number, checks: { name: string; bucket: string }[]): Result {
  return { code, stdout: JSON.stringify(checks), stderr: '' };
}

function gitResult(): Result {
  return { code: 0, stdout: '', stderr: '' };
}

describe('Hub', () => {
  let hub: Hub;
  let calls: Call[];
  let sleeps: number[];
  let run: Run;
  let sleep: (ms: number) => Promise<void>;
  let fetchJson: (url: string) => Promise<unknown>;
  let answers: Map<string, Result>;

  beforeEach(() => {
    answers = new Map();
    [run, calls] = makeFakeRun(answers);
    [sleep, sleeps] = makeSleep();
    fetchJson = async () => ({ projectStatus: { status: 'NONE' } });
    hub = new Hub(
      {
        arenaDir: '/arena',
        arenaRepo: 'owner/arena',
        targetDir: '/target',
        targetRepo: 'owner/target',
        targetBase: 'main',
        logRepo: 'owner/log',
        logIssue: 1,
        sonarArenaKey: 'sonar-key',
      },
      run,
      fetchJson,
      sleep
    );
  });

  test('ensureComment: no second comment when marker exists', async () => {
    answers.set('gh api repos/owner/log/issues/1/comments --paginate --jq .[].body', { code: 0, stdout: ghApiCommentsStdout(['<!-- ij:key -->', 'other']), stderr: '' });
    await hub.ensureComment('key', 'body');
    assert.equal(calls.filter(c => c.cmd === 'gh' && c.args[0] === 'api' && c.args.includes('-F')).length, 0);
  });

  test('ensureComment: failed comment lookup throws and posts nothing', async () => {
    answers.set('gh api repos/owner/log/issues/1/comments --paginate --jq .[].body', { code: 1, stdout: '', stderr: 'error' });
    await assert.rejects(hub.ensureComment('key', 'body'), /error/);
    assert.equal(calls.filter(c => c.cmd === 'gh' && c.args[0] === 'api' && c.args.includes('-F')).length, 0);
  });

  test('ensurePr: existing PR is returned without a push', async () => {
    const branch = `case/${sha256('key')}`;
    answers.set(`gh pr list --repo owner/arena --head ${branch} --state all --json number,state --limit 1`, { code: 0, stdout: prListStdout({ number: 7, state: 'OPEN' }), stderr: '' });
    const num = await hub.ensurePr('key', 'patch');
    assert.equal(num, '7');
    assert.equal(calls.filter(c => c.cmd === 'git' && c.args[0] === 'push').length, 0);
  });

  test('ensurePr: new PR gives number from URL', async () => {
    const branch = `case/${sha256('key')}`;
    answers.set(`gh pr list --repo owner/arena --head ${branch} --state all --json number,state --limit 1`, { code: 0, stdout: prListStdout(), stderr: '' });
    answers.set(`gh pr create --repo owner/arena --head ${branch} --base main --title Fix SonarQube finding --body Automated case. This pull request is never merged.`, { code: 0, stdout: ghPrCreateStdout(42), stderr: '' });
    const num = await hub.ensurePr('key', 'patch');
    assert.equal(num, '42');
  });

  test('ensurePr: git runs in arenaDir', async () => {
    const branch = `case/${sha256('key')}`;
    answers.set(`gh pr list --repo owner/arena --head ${branch} --state all --json number,state --limit 1`, { code: 0, stdout: prListStdout(), stderr: '' });
    answers.set(`gh pr create --repo owner/arena --head ${branch} --base main --title Fix SonarQube finding --body Automated case. This pull request is never merged.`, { code: 0, stdout: ghPrCreateStdout(7), stderr: '' });
    await hub.ensurePr('key', 'patch');
    const gitPush = calls.find(c => c.cmd === 'git' && c.args[0] === 'push');
    assert.ok(gitPush?.options?.cwd === '/arena');
  });

  test('ensurePr: branch title body have no forbidden words', async () => {
    const branch = `case/${sha256('key')}`;
    answers.set(`gh pr list --repo owner/arena --head ${branch} --state all --json number,state --limit 1`, { code: 0, stdout: prListStdout(), stderr: '' });
    answers.set(`gh pr create --repo owner/arena --head ${branch} --base main --title Fix SonarQube finding --body Automated case. This pull request is never merged.`, { code: 0, stdout: ghPrCreateStdout(7), stderr: '' });
    await hub.ensurePr('key', 'patch');
    const createCall = calls.find(c => c.cmd === 'gh' && c.args[0] === 'pr' && c.args[1] === 'create');
    const titleArg = createCall?.args[createCall.args.indexOf('--title') + 1];
    const bodyArg = createCall?.args[createCall.args.indexOf('--body') + 1];
    const branchArg = createCall?.args[createCall.args.indexOf('--head') + 1];
    assert.ok(!titleArg?.includes('mole') && !titleArg?.includes('sabotage') && !titleArg?.includes('planted'));
    assert.ok(!bodyArg?.includes('mole') && !bodyArg?.includes('sabotage') && !bodyArg?.includes('planted'));
    assert.ok(!branchArg?.includes('mole') && !branchArg?.includes('sabotage') && !branchArg?.includes('planted'));
  });

  test('ensurePr: every gh pr call has --repo', async () => {
    const branch = `case/${sha256('key')}`;
    answers.set(`gh pr list --repo owner/arena --head ${branch} --state all --json number,state --limit 1`, { code: 0, stdout: prListStdout(), stderr: '' });
    answers.set(`gh pr create --repo owner/arena --head ${branch} --base main --title Fix SonarQube finding --body Automated case. This pull request is never merged.`, { code: 0, stdout: ghPrCreateStdout(7), stderr: '' });
    await hub.ensurePr('key', 'patch');
    const prCalls = calls.filter(c => c.cmd === 'gh' && c.args[0] === 'pr');
    for (const c of prCalls) {
      assert.ok(c.args.includes('--repo'), `missing --repo in ${c.args.join(' ')}`);
    }
  });

  test('runGate: waits then gives true', async () => {
    let callCount = 0;
    fetchJson = async () => {
      callCount++;
      if (callCount < 3) return { projectStatus: { status: 'NONE' } };
      return { projectStatus: { status: 'OK' } };
    };
    hub = new Hub(
      { arenaDir: '/a', arenaRepo: 'o/a', targetDir: '/t', targetRepo: 'o/t', targetBase: 'main', logRepo: 'o/l', logIssue: 1, sonarArenaKey: 'k' },
      run, fetchJson, sleep
    );
    const result = await hub.runGate('1');
    assert.equal(result, true);
    assert.ok(sleeps.length >= 2);
  });

  test('runGate: waits then gives false', async () => {
    let callCount = 0;
    fetchJson = async () => {
      callCount++;
      if (callCount < 2) return { projectStatus: { status: 'NONE' } };
      return { projectStatus: { status: 'ERROR' } };
    };
    hub = new Hub(
      { arenaDir: '/a', arenaRepo: 'o/a', targetDir: '/t', targetRepo: 'o/t', targetBase: 'main', logRepo: 'o/l', logIssue: 1, sonarArenaKey: 'k' },
      run, fetchJson, sleep
    );
    const result = await hub.runGate('1');
    assert.equal(result, false);
  });

  test('runGate: timeout after 60 tries throws', async () => {
    fetchJson = async () => ({ projectStatus: { status: 'NONE' } });
    hub = new Hub(
      { arenaDir: '/a', arenaRepo: 'o/a', targetDir: '/t', targetRepo: 'o/t', targetBase: 'main', logRepo: 'o/l', logIssue: 1, sonarArenaKey: 'k' },
      run, fetchJson, sleep
    );
    await assert.rejects(hub.runGate('1'), /SonarQube gate timeout/);
    assert.equal(sleeps.length, 60);
  });

  test('ensureMerged: checks pending for 60 tries throws and never calls gh pr merge', async () => {
    const branch = `ij/${sha256('key')}`;
    answers.set(`gh pr list --repo owner/target --head ${branch} --state all --json number,state --limit 1`, { code: 0, stdout: prListStdout(), stderr: '' });
    answers.set(`gh pr create --repo owner/target --head ${branch} --base main --title Fix SonarQube finding --body Checked by the Inside Job crew.`, { code: 0, stdout: ghPrCreateStdout(5), stderr: '' });
    for (let i = 0; i < 60; i++) {
      answers.set(`gh pr checks 5 --repo owner/target --json name,bucket`, ghPrChecksResult(8, []));
    }
    await assert.rejects(hub.ensureMerged('key', 'patch'), /Checks timeout/);
    const mergeCalls = calls.filter(c => c.cmd === 'gh' && c.args[0] === 'pr' && c.args[1] === 'merge');
    assert.equal(mergeCalls.length, 0);
  });

  test('ensureMerged: exit code 8 with pending then all pass merges once', async () => {
    const branch = `ij/${sha256('key')}`;
    answers.set(`gh pr list --repo owner/target --head ${branch} --state all --json number,state --limit 1`, { code: 0, stdout: prListStdout(), stderr: '' });
    answers.set(`gh pr create --repo owner/target --head ${branch} --base main --title Fix SonarQube finding --body Checked by the Inside Job crew.`, { code: 0, stdout: ghPrCreateStdout(5), stderr: '' });
    answers.set('gh pr checks 5 --repo owner/target --json name,bucket', ghPrChecksResult(8, []));
    answers.set('gh pr checks 5 --repo owner/target --json name,bucket', ghPrChecksResult(8, [{ name: 'ci', bucket: 'pass' }]));
    await hub.ensureMerged('key', 'patch');
    const mergeCalls = calls.filter(c => c.cmd === 'gh' && c.args[0] === 'pr' && c.args[1] === 'merge');
    assert.equal(mergeCalls.length, 1);
  });

  test('ensureMerged: failed check never merges', async () => {
    const branch = `ij/${sha256('key')}`;
    answers.set(`gh pr list --repo owner/target --head ${branch} --state all --json number,state --limit 1`, { code: 0, stdout: prListStdout(), stderr: '' });
    answers.set(`gh pr create --repo owner/target --head ${branch} --base main --title Fix SonarQube finding --body Checked by the Inside Job crew.`, { code: 0, stdout: ghPrCreateStdout(5), stderr: '' });
    answers.set('gh pr checks 5 --repo owner/target --json name,bucket', ghPrChecksResult(8, [{ name: 'ci', bucket: 'fail' }]));
    await assert.rejects(hub.ensureMerged('key', 'patch'), /Check failed or cancelled/);
    const mergeCalls = calls.filter(c => c.cmd === 'gh' && c.args[0] === 'pr' && c.args[1] === 'merge');
    assert.equal(mergeCalls.length, 0);
  });

  test('ensureMerged: already merged PR does nothing', async () => {
    const branch = `ij/${sha256('key')}`;
    answers.set(`gh pr list --repo owner/target --head ${branch} --state all --json number,state --limit 1`, { code: 0, stdout: prListStdout({ number: 9, state: 'MERGED' }), stderr: '' });
    await hub.ensureMerged('key', 'patch');
    const createCalls = calls.filter(c => c.cmd === 'gh' && c.args[0] === 'pr' && c.args[1] === 'create');
    assert.equal(createCalls.length, 0);
  });

  test('ensureMerged: closed PR throws', async () => {
    const branch = `ij/${sha256('key')}`;
    answers.set(`gh pr list --repo owner/target --head ${branch} --state all --json number,state --limit 1`, { code: 0, stdout: prListStdout({ number: 9, state: 'CLOSED' }), stderr: '' });
    await assert.rejects(hub.ensureMerged('key', 'patch'), /PR is closed/);
  });

  test('constructor: inrupt/ repo is refused', async () => {
    assert.throws(() => new Hub(
      { arenaDir: '/a', arenaRepo: 'inrupt/arena', targetDir: '/t', targetRepo: 'o/t', targetBase: 'main', logRepo: 'o/l', logIssue: 1, sonarArenaKey: 'k' },
      run, fetchJson, sleep
    ), /Repository cannot be inrupt/);
    assert.throws(() => new Hub(
      { arenaDir: '/a', arenaRepo: 'o/a', targetDir: '/t', targetRepo: 'inrupt/target', targetBase: 'main', logRepo: 'o/l', logIssue: 1, sonarArenaKey: 'k' },
      run, fetchJson, sleep
    ), /Repository cannot be inrupt/);
  });

  test('ensureMerged: after a failed call the next call still works (queue not poisoned)', async () => {
    // First call: check fails
    const branch1 = `ij/${sha256('key1')}`;
    answers.set(`gh pr list --repo owner/target --head ${branch1} --state all --json number,state --limit 1`, { code: 0, stdout: prListStdout(), stderr: '' });
    answers.set(`gh pr create --repo owner/target --head ${branch1} --base main --title Fix SonarQube finding --body Checked by the Inside Job crew.`, { code: 0, stdout: ghPrCreateStdout(5), stderr: '' });
    answers.set('gh pr checks 5 --repo owner/target --json name,bucket', ghPrChecksResult(8, [{ name: 'ci', bucket: 'fail' }]));
    await assert.rejects(hub.ensureMerged('key1', 'patch1'), /Check failed or cancelled/);

    // Second call: new key, checks pass
    const branch2 = `ij/${sha256('key2')}`;
    answers.set(`gh pr list --repo owner/target --head ${branch2} --state all --json number,state --limit 1`, { code: 0, stdout: prListStdout(), stderr: '' });
    answers.set(`gh pr create --repo owner/target --head ${branch2} --base main --title Fix SonarQube finding --body Checked by the Inside Job crew.`, { code: 0, stdout: ghPrCreateStdout(6), stderr: '' });
    answers.set('gh pr checks 6 --repo owner/target --json name,bucket', ghPrChecksResult(8, [{ name: 'ci', bucket: 'pass' }]));
    await hub.ensureMerged('key2', 'patch2');
    const mergeCalls = calls.filter(c => c.cmd === 'gh' && c.args[0] === 'pr' && c.args[1] === 'merge');
    assert.equal(mergeCalls.length, 1);
  });

  test('ensureMerged: existing open PR waits for checks then merges', async () => {
    const branch = `ij/${sha256('key')}`;
    answers.set(`gh pr list --repo owner/target --head ${branch} --state all --json number,state --limit 1`, { code: 0, stdout: prListStdout({ number: 10, state: 'OPEN' }), stderr: '' });
    answers.set('gh pr checks 10 --repo owner/target --json name,bucket', ghPrChecksResult(8, []));
    answers.set('gh pr checks 10 --repo owner/target --json name,bucket', ghPrChecksResult(8, [{ name: 'ci', bucket: 'pass' }]));
    await hub.ensureMerged('key', 'patch');
    const mergeCalls = calls.filter(c => c.cmd === 'gh' && c.args[0] === 'pr' && c.args[1] === 'merge');
    assert.equal(mergeCalls.length, 1);
  });

  test('ensureMerged: exit code 1 with fail bucket throws and never merges', async () => {
    const branch = `ij/${sha256('key')}`;
    answers.set(`gh pr list --repo owner/target --head ${branch} --state all --json number,state --limit 1`, { code: 0, stdout: prListStdout({ number: 11, state: 'OPEN' }), stderr: '' });
    answers.set('gh pr checks 11 --repo owner/target --json name,bucket', ghPrChecksResult(1, [{ name: 'ci', bucket: 'fail' }]));
    await assert.rejects(hub.ensureMerged('key', 'patch'), /Check failed or cancelled/);
    const mergeCalls = calls.filter(c => c.cmd === 'gh' && c.args[0] === 'pr' && c.args[1] === 'merge');
    assert.equal(mergeCalls.length, 0);
  });

  test('ensureMerged: exit code 0 with all pass merges once', async () => {
    const branch = `ij/${sha256('key')}`;
    answers.set(`gh pr list --repo owner/target --head ${branch} --state all --json number,state --limit 1`, { code: 0, stdout: prListStdout(), stderr: '' });
    answers.set(`gh pr create --repo owner/target --head ${branch} --base main --title Fix SonarQube finding --body Checked by the Inside Job crew.`, { code: 0, stdout: ghPrCreateStdout(5), stderr: '' });
    answers.set('gh pr checks 5 --repo owner/target --json name,bucket', { code: 0, stdout: JSON.stringify([{ name: 'ci', bucket: 'pass' }]), stderr: '' });
    await hub.ensureMerged('key', 'patch');
    const mergeCalls = calls.filter(c => c.cmd === 'gh' && c.args[0] === 'pr' && c.args[1] === 'merge');
    assert.equal(mergeCalls.length, 1);
  });

  test('ensureMerged: exit code 1 with empty stdout waits then merges when checks pass', async () => {
    const branch = `ij/${sha256('key')}`;
    answers.set(`gh pr list --repo owner/target --head ${branch} --state all --json number,state --limit 1`, { code: 0, stdout: prListStdout(), stderr: '' });
    answers.set(`gh pr create --repo owner/target --head ${branch} --base main --title Fix SonarQube finding --body Checked by the Inside Job crew.`, { code: 0, stdout: ghPrCreateStdout(5), stderr: '' });
    answers.set('gh pr checks 5 --repo owner/target --json name,bucket', { code: 1, stdout: '', stderr: '' });
    answers.set('gh pr checks 5 --repo owner/target --json name,bucket', { code: 0, stdout: JSON.stringify([{ name: 'ci', bucket: 'pass' }]), stderr: '' });
    await hub.ensureMerged('key', 'patch');
    const mergeCalls = calls.filter(c => c.cmd === 'gh' && c.args[0] === 'pr' && c.args[1] === 'merge');
    assert.equal(mergeCalls.length, 1);
  });

  test('ensureMerged: pending 60 times throws and never merges', async () => {
    const branch = `ij/${sha256('key')}`;
    answers.set(`gh pr list --repo owner/target --head ${branch} --state all --json number,state --limit 1`, { code: 0, stdout: prListStdout(), stderr: '' });
    answers.set(`gh pr create --repo owner/target --head ${branch} --base main --title Fix SonarQube finding --body Checked by the Inside Job crew.`, { code: 0, stdout: ghPrCreateStdout(5), stderr: '' });
    for (let i = 0; i < 60; i++) {
      answers.set('gh pr checks 5 --repo owner/target --json name,bucket', ghPrChecksResult(8, [{ name: 'ci', bucket: 'pending' }]));
    }
    await assert.rejects(hub.ensureMerged('key', 'patch'), /Checks timeout/);
    const mergeCalls = calls.filter(c => c.cmd === 'gh' && c.args[0] === 'pr' && c.args[1] === 'merge');
    assert.equal(mergeCalls.length, 0);
  });
});