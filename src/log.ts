import { readFileSync, openSync, writeSync, fsyncSync, closeSync, renameSync, unlinkSync, ftruncateSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomBytes } from 'node:crypto';
import { sha256 } from './warden.ts';


export type LogEvent = {
  ts: string;
  seq: number;
  run_id: string;
  boot_id: string;
  agent: string;
  case_id: string;
  step: string;
  event: string;
  key: string;
  duration_ms: number;
  prev_hash: string;
  data?: Record<string, unknown>;
};



function parseJsonLine(line: string): LogEvent | null {
  try {
    return JSON.parse(line) as LogEvent;
  } catch {
    return null;
  }
}

export class RunLog {
  readonly #runId: string;
  readonly #now: () => Date;
  readonly #fd: number;
  readonly #bootId: string;
  #seq: number;
  #prevHash: string;

  constructor(file: string, runId: string, now: () => Date = () => new Date()) {
    this.#runId = runId;
    this.#now = now;
    this.#bootId = randomBytes(16).toString('hex');

    mkdirSync(dirname(file), { recursive: true });

    const content = RunLog.#repairTail(file);

    // Open for appending only after repair
    this.#fd = openSync(file, 'a');

    // Compute seq and prevHash from repaired content
    let lastSeq = 0;
    let lastPrevHash = '0'.repeat(64);
    if (content.length > 0) {
      const lines = content.toString('utf8').split('\n').filter(l => l.length > 0);
      if (lines.length > 0) {
        const lastLine = lines[lines.length - 1];
        const parsed = parseJsonLine(lastLine);
        if (parsed) {
          lastSeq = parsed.seq;
          lastPrevHash = sha256(lastLine);
        }
      }
    }

    this.#seq = lastSeq;
    this.#prevHash = lastPrevHash;
  }

  static #readFileOrEmpty(file: string): Buffer {
    try {
      return readFileSync(file);
    } catch (e: unknown) {
      const err = e as NodeJS.ErrnoException;
      if (err.code === 'ENOENT') {
        return Buffer.alloc(0);
      }
      throw err;
    }
  }

  static #findLastNewline(content: Buffer): number {
    for (let i = content.length - 1; i >= 0; i--) {
      if (content[i] === 0x0a) {
        return i;
      }
    }
    return -1;
  }

  static #countLines(content: Buffer): number {
    return content.toString('utf8').split('\n').filter(l => l.length > 0).length;
  }

  static #repairTail(file: string): Buffer {
    const content = RunLog.#readFileOrEmpty(file);
    const lastNewline = RunLog.#findLastNewline(content);
    const tail = lastNewline === -1 ? content : content.subarray(lastNewline + 1);

    if (tail.length > 0) {
      const tailStr = tail.toString('utf8');
      const parsed = parseJsonLine(tailStr);
      const headContent = content.subarray(0, lastNewline === -1 ? 0 : lastNewline + 1);
      const expectedSeq = RunLog.#countLines(headContent) + 1;

      if (parsed && parsed.seq === expectedSeq) {
        RunLog.#appendNewline(file);
        return readFileSync(file);
      } else {
        RunLog.#truncateAt(file, lastNewline);
        return readFileSync(file);
      }
    }

    if (content.length > 0) {
      const verification = verifyLog(file);
      if (!verification.ok) {
        throw new Error(verification.error);
      }
    }

    return content;
  }

  static #appendNewline(file: string): void {
    const fd = openSync(file, 'a');
    try {
      writeSync(fd, '\n');
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  }

  static #truncateAt(file: string, lastNewline: number): void {
    const truncatePos = lastNewline === -1 ? 0 : lastNewline + 1;
    const fd = openSync(file, 'r+');
    ftruncateSync(fd, truncatePos);
    closeSync(fd);
  }

  append(entry: {
    agent: string;
    case_id: string;
    step: string;
    event: string;
    key?: string;
    duration_ms?: number;
    data?: Record<string, unknown>;
  }): LogEvent {
    this.#seq += 1;
    const ts = this.#now().toISOString();
    const event: LogEvent = {
      ts,
      seq: this.#seq,
      run_id: this.#runId,
      boot_id: this.#bootId,
      agent: entry.agent,
      case_id: entry.case_id,
      step: entry.step,
      event: entry.event,
      key: entry.key ?? '',
      duration_ms: entry.duration_ms ?? 0,
      prev_hash: this.#prevHash,
      data: entry.data,
    };
    const line = JSON.stringify(event) + '\n';
    writeSync(this.#fd, line);
    fsyncSync(this.#fd);
    this.#prevHash = sha256(line.trimEnd());
    return event;
  }

  close(): void {
    closeSync(this.#fd);
  }
}

export function verifyLog(file: string): { ok: boolean; lines: number; error?: string } {
  let content: Buffer;
  try {
    content = readFileSync(file);
  } catch {
    return { ok: false, lines: 0, error: 'file not found' };
  }

  // Report error if file does not end in newline
  if (content.length > 0 && content[content.length - 1] !== 0x0a) {
    return { ok: false, lines: 0, error: 'file does not end in newline' };
  }

  const lines = content.toString('utf8').split('\n').filter((l) => l.length > 0);
  let prevHash = '0'.repeat(64);
  let expectedSeq = 1;

  for (const line of lines) {
    const parsed = parseJsonLine(line);
    if (!parsed) {
      return { ok: false, lines: lines.length, error: 'invalid json' };
    }
    if (parsed.seq !== expectedSeq) {
      return { ok: false, lines: lines.length, error: `seq mismatch: expected ${expectedSeq}, got ${parsed.seq}` };
    }
    if (parsed.prev_hash !== prevHash) {
      return { ok: false, lines: lines.length, error: 'hash chain broken' };
    }
    prevHash = sha256(line);
    expectedSeq += 1;
  }

  return { ok: true, lines: lines.length };
}

export function saveAtomic(file: string, value: unknown): void {
  const dir = dirname(file);
  mkdirSync(dir, { recursive: true });
  const tmpFile = file + '.tmp' + randomBytes(8).toString('hex');
  const fd = openSync(tmpFile, 'w');
  try {
    writeSync(fd, JSON.stringify(value));
    fsyncSync(fd);
    closeSync(fd);
    renameSync(tmpFile, file);
  } catch (e) {
    try {
      closeSync(fd);
    } catch {}
    try {
      unlinkSync(tmpFile);
    } catch {}
    throw e;
  }
}

export function loadJson<T>(file: string): T | undefined {
  try {
    const content = readFileSync(file);
    return JSON.parse(content.toString('utf8')) as T;
  } catch (e) {
    const err = e as NodeJS.ErrnoException;
    if (err.code === 'ENOENT') {
      return undefined;
    }
    throw err;
  }
}
