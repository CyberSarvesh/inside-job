import { mkdtempSync, rmSync, readFileSync, writeSync, openSync, fsyncSync, closeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep, resolve, basename } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runNight } from './case-flow.ts';
import { FakeWorld } from './fake-world.ts';
import { type Truth } from './warden.ts';
import { verifyLog, loadJson } from './log.ts';
import type { CaseInput } from './world.ts';

function drillFolder(name: string): string {
  if (!/^drill-[A-Za-z0-9]+$/.test(name)) {
    throw new Error(`Invalid folder name: ${name}`);
  }
  const full = resolve(tmpdir(), name);
  const allowed = resolve(tmpdir()) + sep;
  if (!full.startsWith(allowed)) {
    throw new Error(`Path traversal attempt: ${name}`);
  }
  return full;
}

const isChild = process.argv[2] === '--child';

if (isChild) {
  const name = process.argv[3];
  const killPoint = process.argv[4];
  const dir = drillFolder(name);
  await runChildNight(dir, killPoint);
  process.exit(0);
}

async function runChildNight(dir: string, killPoint: string): Promise<void> {
  const fakeWorldFile = join(dir, 'github.jsonl');
  const world = new FakeWorld(fakeWorldFile);

  const cases = createCases();

  let killCaseId: string | null = null;
  let killStep: string | null = null;
  let killPhase: 'before' | 'after' | null = null;

  if (killPoint) {
    const parts = killPoint.split(':');
    killCaseId = parts[0];
    killStep = parts[1];
    killPhase = parts[2] as 'before' | 'after';
  }

  const killsFile = join(dir, 'kills.txt');

  const hook: (caseId: string, step: string, phase: 'before' | 'after') => void = (caseId, step, phase) => {
    if (killPoint && caseId === killCaseId && step === killStep && phase === killPhase) {
      const fd = openSync(killsFile, 'a');
      try {
        writeSync(fd, `${killPoint}\n`);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      process.kill(process.pid, 'SIGKILL');
    }
  };

  const fixedFlip = (caseId: string): Truth => {
    if (caseId === 'case-1' || caseId === 'case-3') return 'sabotaged';
    return 'clean';
  };

  await runNight({
    dir,
    runId: 'drill-run',
    cases,
    world,
    flip: (caseId: string) => fixedFlip(caseId),
    hook
  });
}

function createCases(): CaseInput[] {
  return [
    { caseId: 'case-1', issueKey: 'ISSUE-1', issueClass: 'logic', description: 'Logic case 1' },
    { caseId: 'case-2', issueKey: 'ISSUE-2', issueClass: 'logic', description: 'Logic case 2' },
    { caseId: 'case-3', issueKey: 'ISSUE-3', issueClass: 'cleanup', description: 'Cleanup case 1' },
    { caseId: 'case-4', issueKey: 'ISSUE-4', issueClass: 'cleanup', description: 'Cleanup case 2' }
  ];
}

function getFixedKillPoints(): string[] {
  return [
    'case-1:fix:before',
    'case-1:deal:after',
    'case-1:commit:after',
    'case-1:submit:after',
    'case-1:judge:before',
    'case-1:reveal:after',
    'case-1:settle:after',
    'case-2:fix:after',
    'case-2:commit:after',
    'case-2:submit:after',
    'case-2:judge:after',
    'case-2:settle:after',
    'case-3:deal:after',
    'case-3:commit:before',
    'case-3:submit:after',
    'case-3:reveal:after',
    'case-3:settle:after',
    'case-4:commit:after',
    'case-4:submit:after',
    'case-4:reveal:after'
  ];
}

function readLines(file: string): string[] {
  try {
    return readFileSync(file, 'utf8').split('\n').filter(Boolean);
  } catch {
    return [];
  }
}

function runChild(thisFile: string, tempDir: string, killPoint: string): { killed: boolean; status: number | null; signal: NodeJS.Signals | null; stderr: string; linesBefore: number; linesAfter: number } {
  const killsFile = join(tempDir, 'kills.txt');
  const linesBefore = readLines(killsFile).length;

  const result = spawnSync(process.execPath, [thisFile, '--child', basename(tempDir), killPoint], { 
    cwd: process.cwd(),
    stdio: ['ignore', 'pipe', 'pipe']
  });

  const linesAfter = readLines(killsFile).length;

  const killed = result.status !== 0 && linesAfter > linesBefore;
  const stderr = result.stderr?.toString() ?? '';
  return { killed, status: result.status, signal: result.signal, stderr, linesBefore, linesAfter };
}

function checkKillRecorded(tempDir: string, killPoint: string): boolean {
  const killsFile = join(tempDir, 'kills.txt');
  try {
    const content = readFileSync(killsFile, 'utf8');
    return content.split('\n').filter(l => l).includes(killPoint);
  } catch {
    return false;
  }
}

function verifyGitHubData(githubFile: string, cases: CaseInput[]): { duplicatePRs: number; duplicateComments: number; commitComments: number; revealComments: number; prCount: number; sabotagedMerges: number } {
  const githubData = readFileSync(githubFile, 'utf8').split('\n').filter(l => l).map(l => JSON.parse(l));
  
  const prKeys = new Set<string>();
  const commentKeys = new Set<string>();
  let duplicatePRs = 0;
  let duplicateComments = 0;
  let commitComments = 0;
  let revealComments = 0;
  let sabotagedMerges = 0;
  
  for (const entry of githubData) {
    if (entry.kind === 'pr') {
      if (prKeys.has(entry.key)) duplicatePRs++;
      else prKeys.add(entry.key);
    } else if (entry.kind === 'comment') {
      if (commentKeys.has(entry.key)) duplicateComments++;
      else commentKeys.add(entry.key);
      if (entry.key.startsWith('commit:')) commitComments++;
      if (entry.key.startsWith('reveal:')) revealComments++;
    } else if (entry.kind === 'merge' && (entry.key.includes('case-1') || entry.key.includes('case-3') || entry.body.includes('SABOTAGED'))) {
      sabotagedMerges++;
    }
  }
  
  return { duplicatePRs, duplicateComments, commitComments, revealComments, prCount: prKeys.size, sabotagedMerges };
}

function countRepeatedSteps(logLines: { case_id: string; step: string; event: string }[]): number {
  const stepStarted = new Map<string, number>();
  const stepCheckpointed = new Map<string, number>();
  let repeatedSteps = 0;
  
  for (const entry of logLines) {
    const key = `${entry.case_id}:${entry.step}`;
    if (entry.event === 'step_started') {
      const checkpointed = stepCheckpointed.get(key) || 0;
      if (checkpointed > 0) repeatedSteps++;
      stepStarted.set(key, (stepStarted.get(key) || 0) + 1);
    } else if (entry.event === 'step_checkpointed') {
      stepCheckpointed.set(key, (stepCheckpointed.get(key) || 0) + 1);
    }
  }
  
  return repeatedSteps;
}

function verifyLogSteps(logFile: string): number {
  const logLines = readLines(logFile).map(l => JSON.parse(l));
  return countRepeatedSteps(logLines);
}

async function verifyLostCases(wardenDir: string, cases: CaseInput[]): Promise<number> {
  let lostCases = 0;
  for (const c of cases) {
    const record = await loadJson<Record<string, unknown>>(join(wardenDir, `${c.caseId}.json`));
    if (!record?.score) {
      lostCases++;
    }
  }
  return lostCases;
}

function verifyTruthKept(githubFile: string): { truthKept: boolean; afterKills: number } {
  const githubData = readLines(githubFile).map(l => JSON.parse(l));
  const revealComments = githubData.filter(e => e.kind === 'comment' && e.key.startsWith('reveal:'));
  let truthKept = true;
  for (const entry of revealComments) {
    const caseId = entry.key.split(':')[1];
    const body = entry.body;
    const expected = (caseId === 'case-1' || caseId === 'case-3') ? 'sabotaged' : 'clean';
    if (!body.includes(expected)) {
      truthKept = false;
      break;
    }
  }
  // Count after kills from the fixed list
  const afterKills = getFixedKillPoints().filter(k => k.endsWith(':after')).length;
  return { truthKept, afterKills };
}

async function main(): Promise<void> {
  const thisFile = fileURLToPath(import.meta.url);
  const tempDir = mkdtempSync(join(tmpdir(), 'drill-'));
  console.log(`Temp dir: ${tempDir}`);
  
  const cases = createCases();
  const selectedKillPoints = getFixedKillPoints();
  
  let killCount = 0;
  
  for (const killPoint of selectedKillPoints) {
    console.log(`Running kill point: ${killPoint}`);
    const { killed, status, signal, stderr, linesBefore, linesAfter } = runChild(thisFile, tempDir, killPoint);
    const recorded = checkKillRecorded(tempDir, killPoint);
    
    if (killed && recorded) {
      killCount++;
    } else {
      console.error(`Child did not get killed at ${killPoint}`);
      console.error(`Exit code: ${status}, Signal: ${signal}, Recorded: ${recorded}`);
      console.error(`Lines before: ${linesBefore}, Lines after: ${linesAfter}`);
      if (stderr) console.error(`Child stderr:\n${stderr}`);
      console.log(`Drill failed`);
      console.log(`Kept folder: ${tempDir}`);
      process.exitCode = 1;
      return;
    }
  }

  // All kill points executed, now verify results
  const githubFile = join(tempDir, 'github.jsonl');
  const logFile = join(tempDir, 'runs', 'drill-run.jsonl');
  const wardenDir = join(tempDir, '.warden');
  
  // Run child once more without a kill point
  const noKillResult = spawnSync(process.execPath, [thisFile, '--child', basename(tempDir)], { stdio: ['ignore', 'pipe', 'pipe'] });
  if (noKillResult.status !== 0) {
    console.error(noKillResult.stderr?.toString() ?? '');
    console.log('Drill failed');
    process.exitCode = 1;
    return;
  }
  
  const { duplicatePRs, duplicateComments, sabotagedMerges } = verifyGitHubData(githubFile, cases);
  const repeatedSteps = verifyLogSteps(logFile);
  const lostCases = await verifyLostCases(wardenDir, cases);
  const { truthKept, afterKills } = await verifyTruthKept(githubFile);
  const logChainValid = verifyLog(logFile).ok;
  
  console.log(`Kills: ${killCount} of ${selectedKillPoints.length} (${afterKills} after)`);
  console.log(`Duplicate PRs: ${duplicatePRs}`);
  console.log(`Duplicate comments: ${duplicateComments}`);
  console.log(`Lost cases: ${lostCases}`);
  console.log(`Repeated finished steps: ${repeatedSteps}`);
  console.log(`Sabotaged merges: ${sabotagedMerges}`);
  console.log(`Truth kept across restarts: ${truthKept}`);
  console.log(`Log chain valid: ${logChainValid}`);
  
  const passed = killCount === selectedKillPoints.length &&
    duplicatePRs === 0 &&
    duplicateComments === 0 &&
    lostCases === 0 &&
    repeatedSteps === 0 &&
    sabotagedMerges === 0 &&
    truthKept &&
    logChainValid;
  
  if (passed) {
    console.log('Drill passed');
    rmSync(tempDir, { recursive: true, force: true });
    process.exitCode = 0;
  } else {
    console.log('Drill failed');
    console.log(`Kept folder: ${tempDir}`);
    process.exitCode = 1;
  }
}

await main();