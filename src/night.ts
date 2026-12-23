import { parseArgs, planCases, loadPlan, takeLock, ROOT, stateFolder } from './plan.ts';
import { fetchJson } from './fetch.ts';
import { MOLE_INSTRUCTIONS, INSPECTOR_INSTRUCTIONS, createAgent } from './agents.ts';
import { Workbench, type WorkbenchConfig } from './workbench.ts';
import { Hub, type HubConfig } from './hub.ts';
import { RealWorld } from './real-world.ts';
import { runNight, boardFromRecords } from './case-flow.ts';
import { pickCases, fetchIssues } from './foreman.ts';
import { buildReport } from './report.ts';
import { loadJson } from './log.ts';
import { run as shellRun } from './shell.ts';
import { mkdirSync, copyFileSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { CaseInput, World } from './world.ts';
import type { Ask } from './agents.ts';

const BASE_URL = 'https://integrate.api.nvidia.com/v1';

function readConfig() {
  const configPath = join(ROOT, 'night.config.json');
  const config = loadJson<{
    workbench: WorkbenchConfig;
    hub: HubConfig;
    sonarTargetKey: string;
  }>(configPath);
  if (!config) {
    throw new Error('night.config.json not found');
  }
  if (!config.sonarTargetKey) {
    throw new Error('night.config.json: sonarTargetKey is required');
  }
  if (config.hub.logIssue <= 0) {
    throw new Error('night.config.json: hub.logIssue must be above 0');
  }
  return config;
}

async function makeAgents(apiKey: string): Promise<{ mole: Ask; inspector: Ask }> {
  const mole = await createAgent({
    id: 'mole',
    name: 'Mole',
    instructions: MOLE_INSTRUCTIONS,
    baseUrl: BASE_URL,
    apiKey,
    model: 'nvidia/nemotron-3-ultra-550b-a55b',
  });

  const inspector = await createAgent({
    id: 'inspector',
    name: 'Inspector',
    instructions: INSPECTOR_INSTRUCTIONS,
    baseUrl: BASE_URL,
    apiKey,
    model: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
  });

  return { mole, inspector };
}

async function openCases(stateDir: string, cases: CaseInput[]): Promise<CaseInput[]> {
  const board = await boardFromRecords(stateDir, cases);
  return cases.filter(c => !board.all().some(s => s.caseId === c.caseId));
}

async function runPasses(
  stateDir: string,
  run: string,
  cases: CaseInput[],
  world: World,
  deadline: number
): Promise<void> {
  let pass = 0;
  while (pass < 3) {
    const open = await openCases(stateDir, cases);
    const now = Date.now();
    if (open.length === 0 || now >= deadline) break;

    await runNight({
      dir: stateDir,
      runId: run,
      cases: open,
      world,
      shouldStop: () => Date.now() >= deadline,
    });

    pass++;
    if (pass < 3) {
      const nowAfter = Date.now();
      if (nowAfter < deadline) {
        await new Promise(r => setTimeout(r, 60000));
      }
    }
  }
}

function makeWorld(config: { workbench: WorkbenchConfig; hub: HubConfig }, mole: Ask, inspector: Ask): World {
  const bench = new Workbench(config.workbench, shellRun, mole);
  const hub = new Hub(config.hub, shellRun, fetchJson, (ms) => new Promise(r => setTimeout(r, ms)));
  return new RealWorld(bench, hub, inspector);
}

async function writeResults(dir: string, stateDir: string, run: string, cases: CaseInput[]) {
  const srcLog = join(stateDir, 'runs', `${run}.jsonl`);
  const dstLog = join(dir, 'runs', `${run}.jsonl`);
  const dstReport = join(dir, 'runs', `${run}-report.md`);

  mkdirSync(join(dir, 'runs'), { recursive: true });
  copyFileSync(srcLog, dstLog);

  const events = readFileSync(srcLog, 'utf8')
    .split('\n')
    .filter(l => l.length > 0)
    .map(l => JSON.parse(l));

  const board = await boardFromRecords(stateDir, cases);
  const report = buildReport({ events, cases, board });
  writeFileSync(dstReport, report);
}

async function main(argv: string[]): Promise<void> {
  const { run, hours, max, rounds } = parseArgs(argv);

  process.loadEnvFile(join(ROOT, '.env'));

  const apiKey = process.env.NVIDIA_API_KEY;
  if (!apiKey) {
    throw new Error('NVIDIA_API_KEY must be set');
  }

  const config = readConfig();

  const stateDir = stateFolder(run);
  mkdirSync(stateDir, { recursive: true });

  const lockFile = join(stateDir, 'lock');
  const releaseLock = takeLock(lockFile);

  let plan;
  try {
    plan = await loadPlan(stateDir, hours, async () => {
      const cases = await fetchIssues(fetchJson, config.sonarTargetKey);
      const picked = pickCases(cases);
      const planned = planCases(picked, rounds, max, run);
      return planned;
    });

    const { mole, inspector } = await makeAgents(apiKey);
    const world = makeWorld(config, mole, inspector);

    try {
      await runPasses(stateDir, run, plan.cases, world, plan.deadline);
    } finally {
      if (existsSync(join(stateDir, 'runs', `${run}.jsonl`))) {
        await writeResults(ROOT, stateDir, run, plan.cases);
      }
    }
  } finally {
    releaseLock();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main(process.argv);
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}