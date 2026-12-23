import { loadJson, saveAtomic } from './log.ts';
import type { CaseInput } from './world.ts';
import { mkdirSync, readFileSync, writeFileSync, openSync, rmSync, writeSync, closeSync } from 'node:fs';
import { join, resolve, sep, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs as parseArgsUtil } from 'node:util';

const __filename = fileURLToPath(import.meta.url);
export const ROOT = dirname(dirname(__filename));

export function parseArgs(argv: string[]): {
  run: string;
  hours: number;
  max: number | undefined;
  rounds: number;
} {
  const args = argv.slice(2);
  const result = parseArgsUtil({
    args,
    options: {
      run: { type: 'string', short: 'r' },
      hours: { type: 'string', short: 'h' },
      max: { type: 'string', short: 'm' },
      rounds: { type: 'string', short: 'n' },
    },
    strict: true,
    allowPositionals: false,
  });

  const run = result.values.run;
  if (!run) {
    throw new Error('--run is required');
  }
  if (!/^[A-Za-z0-9_-]+$/.test(run)) {
    throw new Error('--run must contain only letters, digits, hyphen, underscore');
  }

  const hours = positiveNumber('hours', result.values.hours, 7);
  const max = result.values.max !== undefined ? positiveInteger('max', result.values.max) : undefined;
  const rounds = positiveInteger('rounds', result.values.rounds, 3);

  return { run, hours, max, rounds };
}

function positiveNumber(name: string, value: string | undefined, defaultValue: number): number {
  if (value === undefined) return defaultValue;
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) {
    throw new Error(`--${name} must be above 0`);
  }
  return num;
}

function positiveInteger(name: string, value: string | undefined, defaultValue?: number): number {
  if (value === undefined) {
    if (defaultValue !== undefined) return defaultValue;
    throw new Error(`--${name} requires a value`);
  }
  const num = Number(value);
  if (!Number.isInteger(num) || num <= 0) {
    throw new Error(`--${name} must be a positive integer`);
  }
  return num;
}

export function planCases(picked: CaseInput[], rounds: number, max: number | undefined, run: string): CaseInput[] {
  const result: CaseInput[] = [];
  for (let r = 1; r <= rounds; r++) {
    for (const c of picked) {
      const caseId = r === 1 ? `${run}-${c.caseId}` : `${run}-${c.caseId}-r${r}`;
      result.push({ ...c, caseId });
    }
  }
  if (max !== undefined && result.length > max) {
    return result.slice(0, max);
  }
  return result;
}

export async function loadPlan(
  stateDir: string,
  hours: number,
  make: () => Promise<CaseInput[]>
): Promise<{ startedAt: number; deadline: number; cases: CaseInput[] }> {
  const planFile = join(stateDir, 'plan.json');
  mkdirSync(stateDir, { recursive: true });

  const existing = loadJson<{ startedAt: number; deadline: number; cases: CaseInput[] }>(planFile);
  if (existing !== undefined) {
    return existing;
  }

  const cases = await make();
  const startedAt = Date.now();
  const deadline = startedAt + hours * 3600000;
  const plan = { startedAt, deadline, cases };
  saveAtomic(planFile, plan);
  return plan;
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    if (e instanceof Error && (e as NodeJS.ErrnoException).code === 'ESRCH') {
      return false;
    }
    throw e;
  }
}

function writeLockFile(file: string): void {
  const fd = openSync(file, 'wx');
  writeSync(fd, String(process.pid));
  closeSync(fd);
}

export function takeLock(file: string): () => void {
  try {
    writeLockFile(file);
  } catch (e) {
    const err = e as NodeJS.ErrnoException;
    if (err.code === 'EEXIST') {
      const pidStr = readFileSync(file, 'utf8');
      const pid = Number(pidStr);
      if (!Number.isNaN(pid)) {
        if (isAlive(pid)) {
          throw new Error('already running');
        }
        // process is dead, remove old file and create new
        rmSync(file, { force: true });
        writeLockFile(file);
      } else {
        // Invalid PID, remove and create new
        rmSync(file, { force: true });
        writeLockFile(file);
      }
    } else {
      throw err;
    }
  }

  return () => {
    try {
      const current = readFileSync(file, 'utf8');
      if (current === String(process.pid)) {
        rmSync(file, { force: true });
      }
    } catch {}
  };
}

export function stateFolder(run: string): string {
  const base = resolve(ROOT, 'state');
  const folder = resolve(base, run);
  if (!folder.startsWith(base + sep)) {
    throw new Error('run escapes state directory');
  }
  return folder;
}
