import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, openSync, writeSync, closeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RunLog, verifyLog, saveAtomic, loadJson } from '../src/log.ts';


// Helper: open a log, append n events, close
function openAppendClose(logFile: string, runId: string, n: number, baseAgent = 'a', baseCase = 'c1') {
  const log = new RunLog(logFile, runId);
  for (let i = 1; i <= n; i++) {
    log.append({ agent: baseAgent, case_id: baseCase, step: `s${i}`, event: `e${i}` });
  }
  log.close();
}

// Helper: test log repair scenarios
function testRepairScenario(name: string, corruptFn: (file: string) => void) {
  test(name, () => {
    const log = new RunLog(logFile, 'run-1');
    log.append({ agent: 'a', case_id: 'c1', step: 's1', event: 'e1' });
    log.close();

    corruptFn(logFile);

    // Reopen should repair and allow appending
    const log2 = new RunLog(logFile, 'run-1');
    log2.append({ agent: 'a', case_id: 'c1', step: 's2', event: 'e2' });
    log2.close();

    const result = verifyLog(logFile);
    assert.equal(result.ok, true);
    assert.equal(result.lines, 2);
  });
}

describe('RunLog', () => {
  let tempDir: string;
  let logFile: string;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'log-test-'));
    logFile = join(tempDir, 'run.log');
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  test('chain verifies for valid log', () => {
    openAppendClose(logFile, 'run-1', 2);

    const result = verifyLog(logFile);
    assert.equal(result.ok, true);
    assert.equal(result.lines, 2);
  });

  test('edited line fails verification', () => {
    openAppendClose(logFile, 'run-1', 2);

    const content = readFileSync(logFile, 'utf8');
    const lines = content.trim().split('\n');
    const modified = lines[0].replace('e1', 'tampered') + '\n' + lines[1] + '\n';
    writeFileSync(logFile, modified);

    const result = verifyLog(logFile);
    assert.equal(result.ok, false);
    assert.ok(result.error?.includes('hash chain broken'));
  });

  test('reopening continues seq with new boot_id', () => {
    openAppendClose(logFile, 'run-1', 2);

    const log2 = new RunLog(logFile, 'run-1');
    const event = log2.append({ agent: 'a', case_id: 'c1', step: 's3', event: 'e3' });
    log2.close();

    assert.equal(event.seq, 3);
    // boot_id should be different (new instance)
    const content = readFileSync(logFile, 'utf8');
    const lines = content.trim().split('\n');
    const firstBootId = JSON.parse(lines[0]).boot_id;
    const lastBootId = JSON.parse(lines[2]).boot_id;
    assert.notEqual(firstBootId, lastBootId);

    const result = verifyLog(logFile);
    assert.equal(result.ok, true);
    assert.equal(result.lines, 3);
  });

  function testRepairScenario(name: string, corruptFn: (file: string) => void) {
    test(name, () => {
      const log = new RunLog(logFile, 'run-1');
      log.append({ agent: 'a', case_id: 'c1', step: 's1', event: 'e1' });
      log.close();

      corruptFn(logFile);

      // Reopen should repair and allow appending
      const log2 = new RunLog(logFile, 'run-1');
      log2.append({ agent: 'a', case_id: 'c1', step: 's2', event: 'e2' });
      log2.close();

      const result = verifyLog(logFile);
      assert.equal(result.ok, true);
      assert.equal(result.lines, 2);
    });
  }

  testRepairScenario('partial last line is repaired (Fault A)', (file) => {
    // Simulate killed mid-write by appending partial JSON (no newline)
    const fd = openSync(file, 'a');
    writeSync(fd, '{"ts":"20');
    closeSync(fd);
  });

  testRepairScenario('complete last line missing newline is repaired (Fault B)', (file) => {
    // Simulate complete JSON but missing trailing newline
    const content = readFileSync(file, 'utf8');
    const trimmed = content.slice(0, -1); // remove last newline
    writeFileSync(file, trimmed);
  });

  test('corrupt line ending in newline throws on open (Fault C)', () => {
    const log = new RunLog(logFile, 'run-1');
    log.append({ agent: 'a', case_id: 'c1', step: 's1', event: 'e1' });
    log.close();

    // Add a corrupt line that ends in newline
    const fd = openSync(logFile, 'a');
    writeSync(fd, 'not valid json\n');
    closeSync(fd);

    // Reopen should throw, not silently delete the corrupt line
    assert.throws(() => new RunLog(logFile, 'run-1'), /invalid json/);
  });

  test('loadJson rethrows errors except ENOENT (Fault D)', () => {
    // Create a corrupt JSON file
    const corruptFile = join(tempDir, 'corrupt.json');
    writeFileSync(corruptFile, 'not valid json');

    // Should throw, not return undefined
    assert.throws(() => loadJson(corruptFile), /Unexpected token/);

    // Missing file returns undefined
    const missing = loadJson(join(tempDir, 'missing.json'));
    assert.equal(missing, undefined);
  });

  test('saveAtomic and loadJson', async () => {
    const file = join(tempDir, 'data.json');
    saveAtomic(file, { foo: 'bar', num: 42 });
    const loaded = loadJson<{ foo: string; num: number }>(file);
    assert.deepEqual(loaded, { foo: 'bar', num: 42 });

    const missing = loadJson(file + '.missing');
    assert.equal(missing, undefined);
  });
});
