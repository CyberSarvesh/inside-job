import { AgentWorkflowRunner, OmegaRuntime, ProviderRegistry, ToolRegistry, defineWorkflow, inputStep, outputStep, tool, toolStep } from '@future-agi/omega-core';
import { flipCoin, ScoreBoard, type Truth, type Verdicts, type Score } from './warden.ts';
import { RunLog, saveAtomic, loadJson } from './log.ts';
import type { World, CaseInput } from './world.ts';
import { STEPS, type StepContext } from './steps.ts';
import { readdirSync } from 'node:fs';

export type { CaseInput } from './world.ts';

export type Hook = (caseId: string, step: string, phase: 'before' | 'after') => void;

export type CaseRecord = {
  caseId: string;
  truth?: Truth;
  salt?: string;
  patch?: string;
  witness?: string;
  patchHash?: string;
  witnessHash?: string;
  genuine?: string;
  dealt?: true;
  moleFailed?: true;
  committed?: string;
  prId?: string;
  verdicts?: Verdicts;
  revealed?: true;
  score?: Score;
  inspectorReason?: string;
};

export type Checkpoint = {
  state: {
    input: { caseId: string };
  };
  completedNodeIds: string[];
};

function buildTools({
  caseInput,
  record,
  world,
  log,
  board,
  flipFn,
  hook,
  recordPath,
  startedAt
}: {
  caseInput: CaseInput;
  record: CaseRecord;
  world: World;
  log: RunLog;
  board: ScoreBoard;
  flipFn: (caseId: string) => Truth;
  hook: Hook | undefined;
  recordPath: string;
  startedAt: Map<string, number>;
}): ToolRegistry {
  const tools = new ToolRegistry();
  
  for (const stepDef of STEPS) {
    const { name, doneField, run: stepFn } = stepDef;
    tools.register(tool({
      name,
      description: name,
      inputSchema: { caseId: 'string' },
      execute: async ({ caseId }) => {
        if (record[doneField] !== undefined) {
          return { step: name };
        }
        
        startedAt.set(name, Date.now());
        log.append({ agent: 'runner', case_id: caseId, step: name, event: 'step_started', key: '', duration_ms: 0 });
        
        if (hook) hook(caseId, name, 'before');
        
        try {
          const ctx: StepContext = {
            caseInput,
            record,
            world,
            log,
            board,
            save: () => saveAtomic(recordPath, record),
            flip: flipFn
          };
          await stepFn(ctx);
        } catch (err) {
          log.append({ agent: 'runner', case_id: caseId, step: name, event: 'step_failed', key: '', duration_ms: 0, data: { error: String(err) } });
          throw err;
        }
        
        if (hook) hook(caseId, name, 'after');
        
        saveAtomic(recordPath, record);
        return { step: name };
      }
    }));
  }
  
  return tools;
}

function loadBoard(dir: string): ScoreBoard {
  const board = new ScoreBoard();
  const wardenDir = `${dir}/.warden`;
  
  try {
    const files = readdirSync(wardenDir);
    for (const file of files) {
      if (file.endsWith('.json')) {
        const record = loadJson<CaseRecord>(`${wardenDir}/${file}`);
        if (record?.score) {
          board.upsert(record.score);
        }
      }
    }
  } catch (e) {
    const err = e as NodeJS.ErrnoException;
    if (err.code !== 'ENOENT') throw err;
  }
  
  return board;
}

function buildWorkflow() {
  const workflowSteps = [
    inputStep(),
    ...STEPS.map((s) => toolStep(s.name, s.name, { arguments: { caseId: '{{input.caseId}}' } })),
    outputStep('final', { inputFrom: 'nodes.settle.content' })
  ];
  
  return defineWorkflow({ id: 'case', name: 'case', steps: workflowSteps }).workflow;
}

function logCaseFailed(
  log: RunLog,
  caseId: string,
  error: string,
  prId: string | undefined
): void {
  log.append({ agent: 'runner', case_id: caseId, step: '', event: 'case_failed', key: prId ?? '', duration_ms: 0, data: { error } });
}

async function runCase(
  c: CaseInput,
  o: { dir: string; runId: string; world: World; flip: (caseId: string) => Truth; hook?: Hook; shouldStop?: () => boolean; log: RunLog; board: ScoreBoard; checkpointsDir: string; wardenDir: string }
): Promise<void> {
  const recordPath = `${o.wardenDir}/${c.caseId}.json`;
  const existingRecord = loadJson<CaseRecord>(recordPath);
  if (existingRecord?.score) {
    return;
  }
  
  const record: CaseRecord = existingRecord ?? { caseId: c.caseId };
  
  const checkpointPath = `${o.checkpointsDir}/${c.caseId}.json`;
  const checkpoint = loadJson<Checkpoint>(checkpointPath);
  
  const completedSteps = new Set<string>(checkpoint?.completedNodeIds?.map(id => id.replace('nodes.', '')) ?? []);
  const startedAt = new Map<string, number>();
  
  const tools = buildTools({ caseInput: c, record, world: o.world, log: o.log, board: o.board, flipFn: o.flip, hook: o.hook, recordPath, startedAt });
  const workflow = buildWorkflow();
  const runner = new AgentWorkflowRunner({
    runtime: new OmegaRuntime({ tools, providers: new ProviderRegistry() }),
    agents: [],
    onEvent: (e) => {
      if (e.kind === 'workflow.checkpointed') {
        const cp = e.checkpoint as Checkpoint;
        saveAtomic(checkpointPath, cp);
        for (const nodeId of cp.completedNodeIds) {
          const stepName = nodeId.replace('nodes.', '');
          if (!completedSteps.has(stepName)) {
            completedSteps.add(stepName);
            const startTime = startedAt.get(stepName);
            const durationMs = startTime ? Date.now() - startTime : 0;
            o.log.append({ agent: 'runner', case_id: c.caseId, step: stepName, event: 'step_checkpointed', key: record.prId ?? '', duration_ms: durationMs });
          }
        }
      }
    }
  });
  
  let result;
  try {
    if (checkpoint) {
      result = await runner.resume(workflow, { input: checkpoint.state.input }, { checkpoint });
    } else {
      result = await runner.run(workflow, { input: { caseId: c.caseId } });
    }
  } catch (err) {
    logCaseFailed(o.log, c.caseId, String(err), record.prId);
    return;
  }
  
  if (result && result.status !== 'succeeded') {
    logCaseFailed(o.log, c.caseId, result.error ?? 'workflow did not succeed', record.prId);
    return;
  }

  }

export async function runNight(o: {
  dir: string;
  runId: string;
  cases: CaseInput[];
  world: World;
  flip?: (caseId: string) => Truth;
  hook?: Hook;
  shouldStop?: () => boolean;
}): Promise<ScoreBoard> {
  const log = new RunLog(`${o.dir}/runs/${o.runId}.jsonl`, o.runId);
  
  const checkpointsDir = `${o.dir}/checkpoints`;
  const wardenDir = `${o.dir}/.warden`;
  
  const board = loadBoard(o.dir);
  const flipFn = o.flip ?? ((caseId: string) => flipCoin());
  
  log.append({ agent: 'runner', case_id: '', step: '', event: 'night_started', key: '', duration_ms: 0 });
  
  try {
    for (const c of o.cases) {
      if (o.shouldStop?.()) {
        log.append({ agent: 'runner', case_id: '', step: '', event: 'night_stopped', key: '', duration_ms: 0 });
        break;
      }
      
      await runCase(c, { dir: o.dir, runId: o.runId, world: o.world, flip: flipFn, hook: o.hook, shouldStop: o.shouldStop, log, board, checkpointsDir, wardenDir });
    }
  } finally {
    log.append({ agent: 'runner', case_id: '', step: '', event: 'night_finished', key: '', duration_ms: 0 });
    log.close();
  }
  
  return board;
}

export function boardFromRecords(dir: string, cases: CaseInput[]): Promise<ScoreBoard> {
  const board = new ScoreBoard();
  const wardenDir = `${dir}/.warden`;
  
  for (const c of cases) {
    const record = loadJson<CaseRecord>(`${wardenDir}/${c.caseId}.json`);
    if (record?.score) {
      board.upsert(record.score);
    }
  }
  
  return board;
}