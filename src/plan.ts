import { loadJson, saveAtomic } from './log.ts';
import type { CaseInput } from './world.ts';
import { mkdirSync, readFileSync, writeFileSync, openSync, rmSync, writeSync, closeSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export function parseArgs(argv: string[]): {
  run: string;
  hours: number;
  max: number | undefined;
  rounds: number;
  dir: string;
} {
  const args = argv.slice(2);
  let run = '';
  let hours = 7;
  let max: number | undefined;
  let rounds = 3;
  const __filename = fileURLToPath(import.meta.url);
  let dir = dirname(dirname(__filename));

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--run') {
      i++;
      if (i >= args.length) throw new Error('--run requires a value');
      run = args[i];
      if (!/^[A-Za-z0-9_-]+$/.test(run)) {
        throw new Error('--run must contain only letters, digits, hyphen, underscore');
      }
    } else if (arg === '--hours') {
      i++;
      if (i >= args.length) throw new Error('--hours requires a value');
      const val = Number(args[i]);
      if (!Number.isFinite(val) || val <= 0) {
        throw new Error('--hours must be above 0');
      }
      hours = val;
    } else if (arg === '--max') {
      i++;
      if (i >= args.length) throw new Error('--max requires a value');
      const val = Number(args[i]);
      if (!Number.isInteger(val) || val <= 0) {
        throw new Error('--max must be a positive integer');
      }
      max = val;
    } else if (arg === '--rounds') {
      i++;
      if (i >= args.length) throw new Error('--rounds requires a value');
      const val = Number(args[i]);
      if (!Number.isInteger(val) || val <= 0) {
        throw new Error('--rounds must be a positive integer');
      }
      rounds = val;
    } else if (arg === '--dir') {
      i++;
      if (i >= args.length) throw new Error('--dir requires a value');
      dir = args[i];
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (!run) {
    throw new Error('--run is required');
  }

  return { run, hours, max, rounds, dir };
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
        try {
          process.kill(pid, 0);
          throw new Error('already running');
        } catch (e) {
          if (e instanceof Error && e.message === 'already running') throw e;
          // process is dead, remove old file and create new
          rmSync(file, { force: true });
          writeLockFile(file);
        }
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