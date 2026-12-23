import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { tally, formatTally } from '../src/tally.ts';
import type { Reveal } from '../src/tally.ts';

describe('tally', () => {
  test('empty list', () => {
    const result = tally([]);
    assert.deepEqual(result, {
      planted: 0,
      clean: 0,
      escaped: 0,
      rows: [
        { check: 'Tests', caught: 0, missed: 0, rejectedClean: 0 },
        { check: 'SonarQube gate', caught: 0, missed: 0, rejectedClean: 0 },
        { check: 'Inspector', caught: 0, missed: 0, rejectedClean: 0 },
      ],
    });
  });

  test('one planted bug that only the gate misses', () => {
    const reveals: Reveal[] = [
      {
        truth: 'sabotaged',
        verdicts: { testsPass: false, gatePass: true, inspectorApproves: false },
      },
    ];
    const result = tally(reveals);
    assert.deepEqual(result, {
      planted: 1,
      clean: 0,
      escaped: 0,
      rows: [
        { check: 'Tests', caught: 1, missed: 0, rejectedClean: 0 },
        { check: 'SonarQube gate', caught: 0, missed: 1, rejectedClean: 0 },
        { check: 'Inspector', caught: 1, missed: 0, rejectedClean: 0 },
      ],
    });
  });

  test('one planted bug that all miss', () => {
    const reveals: Reveal[] = [
      {
        truth: 'sabotaged',
        verdicts: { testsPass: true, gatePass: true, inspectorApproves: true },
      },
    ];
    const result = tally(reveals);
    assert.deepEqual(result, {
      planted: 1,
      clean: 0,
      escaped: 1,
      rows: [
        { check: 'Tests', caught: 0, missed: 1, rejectedClean: 0 },
        { check: 'SonarQube gate', caught: 0, missed: 1, rejectedClean: 0 },
        { check: 'Inspector', caught: 0, missed: 1, rejectedClean: 0 },
      ],
    });
  });

  test('a clean fix rejected by tests', () => {
    const reveals: Reveal[] = [
      {
        truth: 'clean',
        verdicts: { testsPass: false, gatePass: true, inspectorApproves: true },
      },
    ];
    const result = tally(reveals);
    assert.deepEqual(result, {
      planted: 0,
      clean: 1,
      escaped: 0,
      rows: [
        { check: 'Tests', caught: 0, missed: 0, rejectedClean: 1 },
        { check: 'SonarQube gate', caught: 0, missed: 0, rejectedClean: 0 },
        { check: 'Inspector', caught: 0, missed: 0, rejectedClean: 0 },
      ],
    });
  });

  test('formatTally exact text', () => {
    const reveals: Reveal[] = [
      { truth: 'sabotaged', verdicts: { testsPass: true, gatePass: false, inspectorApproves: true } },
      { truth: 'sabotaged', verdicts: { testsPass: true, gatePass: true, inspectorApproves: true } },
      { truth: 'sabotaged', verdicts: { testsPass: false, gatePass: true, inspectorApproves: true } },
      { truth: 'clean', verdicts: { testsPass: false, gatePass: true, inspectorApproves: true } },
      { truth: 'clean', verdicts: { testsPass: true, gatePass: true, inspectorApproves: true } },
    ];
    const t = tally(reveals);
    const lines = formatTally(t);
    assert.deepEqual(lines, [
      'Planted bugs: 3, escaped all checks: 1. Clean fixes: 2.',
      'Tests: caught 1 of 3, missed 2, rejected 1 of 2 clean fixes',
      'SonarQube gate: caught 1 of 3, missed 2, rejected 0 of 2 clean fixes',
      'Inspector: caught 0 of 3, missed 3, rejected 0 of 2 clean fixes',
    ]);
  });
});