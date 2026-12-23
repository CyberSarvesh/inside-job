import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { checkComments, fetchComments, readReveals } from '../src/verify.ts';
import { commitment, newSalt } from '../src/warden.ts';

function makeValidPair(caseId: string, truth: 'clean' | 'sabotaged' = 'clean') {
  const salt = newSalt();
  const patchHash = 'a'.repeat(64);
  const witnessHash = 'b'.repeat(64);
  
  const secret = { caseId, truth, patchHash, witnessHash, salt };
  const commitHash = commitment(secret);
  
  const commitComment = {
    body: `<!-- ij:commit:${caseId} -->\n${commitHash}`,
    created_at: '2024-01-01T10:00:00Z',
    updated_at: '2024-01-01T10:00:00Z',
  };
  
  const revealBody = JSON.stringify({ caseId, truth, patchHash, witnessHash, salt });
  const revealComment = {
    body: `<!-- ij:reveal:${caseId} -->\n${revealBody}`,
    created_at: '2024-01-01T11:00:00Z',
    updated_at: '2024-01-01T11:00:00Z',
  };
  
  return { commitComment, revealComment };
}

describe('verify', () => {
  test('valid pair gives no problem', () => {
    const { commitComment, revealComment } = makeValidPair('run1-case1');
    const result = checkComments('run1', [commitComment, revealComment]);
    assert.equal(result.cases, 1);
    assert.deepEqual(result.problems, []);
  });

  test('changed truth gives problem', () => {
    const { commitComment, revealComment } = makeValidPair('run1-case1', 'clean');
    // Change truth in reveal
    const badReveal = {
      ...revealComment,
      body: revealComment.body.replace('"truth":"clean"', '"truth":"sabotaged"'),
    };
    const result = checkComments('run1', [commitComment, badReveal]);
    assert.equal(result.cases, 1);
    assert.ok(result.problems.some(p => p.includes('commitment mismatch')));
  });

  test('edited commit comment gives problem', () => {
    const { commitComment, revealComment } = makeValidPair('run1-case1');
    const editedCommit = {
      ...commitComment,
      updated_at: '2024-01-01T10:05:00Z',
    };
    const result = checkComments('run1', [editedCommit, revealComment]);
    assert.equal(result.cases, 1);
    assert.ok(result.problems.some(p => p.includes('commit edited')));
  });

  test('edited reveal comment gives problem', () => {
    const { commitComment, revealComment } = makeValidPair('run1-case1');
    const editedReveal = {
      ...revealComment,
      updated_at: '2024-01-01T11:05:00Z',
    };
    const result = checkComments('run1', [commitComment, editedReveal]);
    assert.equal(result.cases, 1);
    assert.ok(result.problems.some(p => p.includes('reveal edited')));
  });

  test('reveal older than commit gives problem', () => {
    const { commitComment, revealComment } = makeValidPair('run1-case1');
    const earlyReveal = {
      ...revealComment,
      created_at: '2024-01-01T09:00:00Z',
    };
    const result = checkComments('run1', [commitComment, earlyReveal]);
    assert.equal(result.cases, 1);
    assert.ok(result.problems.some(p => p.includes('commit not before reveal')));
  });

  test('two commits for one case gives problem', () => {
    const { commitComment, revealComment } = makeValidPair('run1-case1');
    const secondCommit = {
      ...commitComment,
      body: `<!-- ij:commit:run1-case1 -->\n${'c'.repeat(64)}`,
      created_at: '2024-01-01T10:30:00Z',
    };
    const result = checkComments('run1', [commitComment, secondCommit, revealComment]);
    assert.equal(result.cases, 1);
    assert.ok(result.problems.some(p => p.includes('2 commits')));
  });

  test('reveal for another case id than its marker is a problem', () => {
    const { commitComment, revealComment } = makeValidPair('run1-case1');
    // Change caseId in reveal body to something different from marker
    const badReveal = {
      ...revealComment,
      body: revealComment.body.replace('"caseId":"run1-case1"', '"caseId":"run1-case2"'),
    };
    const result = checkComments('run1', [commitComment, badReveal]);
    assert.equal(result.cases, 1);
    assert.ok(result.problems.some(p => p.includes('reveal caseId mismatch')));
  });

  test('case of another run is ignored', () => {
    const { commitComment, revealComment } = makeValidPair('run2-case1');
    const result = checkComments('run1', [commitComment, revealComment]);
    assert.equal(result.cases, 0);
    assert.deepEqual(result.problems, []);
  });

  test('fetchComments reads two pages', async () => {
    let callCount = 0;
    const comments = await fetchComments(async (url) => {
      callCount++;
      if (callCount === 1) {
        return Array(100).fill({ body: '', created_at: '', updated_at: '' });
      }
      return [{ body: '', created_at: '', updated_at: '' }];
    }, 'owner/repo', 1);
    assert.equal(callCount, 2);
    assert.equal(comments.length, 101);
  });

  test('commit without reveal counts as open commitment', () => {
    const { commitComment } = makeValidPair('run1-case1');
    const result = checkComments('run1', [commitComment]);
    assert.equal(result.cases, 1);
    assert.equal(result.open, 1);
    assert.deepEqual(result.problems, []);
  });

  test('reveal without commit gives problem', () => {
    const { revealComment } = makeValidPair('run1-case1');
    const result = checkComments('run1', [revealComment]);
    assert.equal(result.cases, 1);
    assert.ok(result.problems.some(p => p.includes('reveal without commit')));
  });

  test('readReveals reads the verdicts of a real reveal body', () => {
    const { commitComment, revealComment } = makeValidPair('run1-case1', 'sabotaged');
    // Override revealComment with verdicts in the JSON
    const revealWithVerdicts = {
      ...revealComment,
      body: `<!-- ij:reveal:run1-case1 -->
${JSON.stringify({
  caseId: 'run1-case1',
  truth: 'sabotaged',
  patchHash: 'a'.repeat(64),
  witnessHash: 'b'.repeat(64),
  salt: revealComment.body.split('\n')[1], // extract salt from original
  verdicts: { testsPass: false, gatePass: true, inspectorApproves: false }
})}`
    };
    const result = readReveals('run1', [commitComment, revealWithVerdicts]);
    assert.deepEqual(result, [{
      truth: 'sabotaged',
      verdicts: { testsPass: false, gatePass: true, inspectorApproves: false }
    }]);
  });
});