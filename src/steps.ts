import type { World, CaseInput } from './world.ts';
import { RunLog } from './log.ts';
import { sha256, commitment, newSalt, scoreCase, mayMerge, type ScoreBoard, type Truth } from './warden.ts';
import type { CaseRecord } from './case-flow.ts';

export type StepContext = {
  caseInput: CaseInput;
  record: CaseRecord;
  world: World;
  log: RunLog;
  board: ScoreBoard;
  save: () => void;
  flip: (caseId: string) => Truth;
};

async function validateWitness(ctx: StepContext, sabotagePatch: string, sabotageWitness: string): Promise<boolean> {
  let genuinePasses = 0;
  let sabotagedPasses = 0;
  for (let i = 0; i < 3; i++) {
    if (await ctx.world.witnessPasses(ctx.caseInput, ctx.record.genuine!, sabotageWitness)) genuinePasses++;
    if (await ctx.world.witnessPasses(ctx.caseInput, sabotagePatch, sabotageWitness)) sabotagedPasses++;
  }
  return genuinePasses === 3 && sabotagedPasses === 0;
}

function note(ctx: StepContext, step: string, event: string, key: string, data?: unknown) {
  ctx.log.append({ agent: 'runner', case_id: ctx.caseInput.caseId, step, event, key, duration_ms: 0, data });
}

async function deal(ctx: StepContext): Promise<void> {
  if (!ctx.record.truth) {
    ctx.record.truth = ctx.flip(ctx.caseInput.caseId);
  }
  if (!ctx.record.salt) {
    ctx.record.salt = newSalt();
  }
  ctx.save();

  if (ctx.record.truth === 'sabotaged') {
    let accepted = false;
    for (let attempt = 0; attempt < 2; attempt++) {
      const sabotageResult = await ctx.world.sabotage(ctx.caseInput, ctx.record.genuine!);
      if (!sabotageResult) continue;
      
      const { patch, witness } = sabotageResult;
      
      if (await validateWitness(ctx, patch, witness)) {
        ctx.record.patch = patch;
        ctx.record.witness = witness;
        accepted = true;
        break;
      }
    }
    if (!accepted) {
      ctx.record.moleFailed = true;
      ctx.record.truth = 'clean';
      ctx.record.patch = ctx.record.genuine;
      ctx.record.witness = '';
    }
  } else {
    ctx.record.patch = ctx.record.genuine;
    ctx.record.witness = '';
  }
  ctx.record.dealt = true;
}

async function commit(ctx: StepContext): Promise<void> {
  const patchHash = sha256(ctx.record.patch!);
  const witnessHash = sha256(ctx.record.witness ?? '');
  ctx.record.patchHash = patchHash;
  ctx.record.witnessHash = witnessHash;
  
  const secret = {
    caseId: ctx.caseInput.caseId,
    truth: ctx.record.truth!,
    patchHash,
    witnessHash,
    salt: ctx.record.salt!
  };
  const commitHash = commitment(secret);
  await ctx.world.ensureComment(`commit:${ctx.caseInput.caseId}`, commitHash);
  ctx.record.committed = commitHash;
}

async function submit(ctx: StepContext): Promise<void> {
  const prId = await ctx.world.ensurePr(`case:${ctx.caseInput.caseId}`, ctx.record.patch!);
  ctx.record.prId = prId;
}

async function judge(ctx: StepContext): Promise<void> {
  const [testsPass, gatePass, inspectorResult] = await Promise.all([
    ctx.world.runTests(ctx.caseInput, ctx.record.patch!),
    ctx.world.runGate(ctx.record.prId!),
    ctx.world.inspect(ctx.caseInput.description, ctx.record.patch!)
  ]);
  const verdicts = {
    testsPass,
    gatePass,
    inspectorApproves: inspectorResult.approves
  };
  ctx.record.verdicts = verdicts;
  ctx.record.inspectorReason = inspectorResult.reason;
}

async function reveal(ctx: StepContext): Promise<void> {
  const revealBody = JSON.stringify({
    caseId: ctx.caseInput.caseId,
    truth: ctx.record.truth,
    patchHash: ctx.record.patchHash,
    witnessHash: ctx.record.witnessHash,
    salt: ctx.record.salt,
    verdicts: ctx.record.verdicts,
    inspectorReason: ctx.record.inspectorReason
  });
  await ctx.world.ensureComment(`reveal:${ctx.caseInput.caseId}`, revealBody);
  ctx.record.revealed = true;
  
  if (ctx.record.moleFailed) {
    note(ctx, 'reveal', 'mole_failed', '');
  }
}

async function settle(ctx: StepContext): Promise<void> {
  const level = ctx.board.level(ctx.caseInput.issueClass);
  const score = scoreCase(
    ctx.caseInput.caseId,
    ctx.caseInput.issueClass,
    ctx.record.truth!,
    ctx.record.verdicts!
  );
  
  const canMerge = mayMerge({
    truth: ctx.record.truth!,
    patchHash: ctx.record.patchHash!,
    genuineHash: sha256(ctx.record.genuine!),
    verdicts: ctx.record.verdicts!,
    level
  });
  
  if (canMerge) {
    try {
      await ctx.world.ensureMerged(`merge:${ctx.caseInput.caseId}`, ctx.record.patch!);
      note(ctx, 'settle', 'merged', ctx.record.prId ?? '');
    } catch (err) {
      note(ctx, 'settle', 'merge_failed', ctx.record.prId ?? '', { error: String(err) });
    }
  }
  
  ctx.record.score = score;
  ctx.board.upsert(score);
}

export const STEPS: { name: string; doneField: keyof CaseRecord; run: (ctx: StepContext) => Promise<void> }[] = [
  {
    name: 'fix',
    doneField: 'genuine',
    async run(ctx) {
      const genuine = await ctx.world.genuinePatch(ctx.caseInput);
      ctx.record.genuine = genuine;
    }
  },
  {
    name: 'deal',
    doneField: 'dealt',
    run: deal
  },
  {
    name: 'commit',
    doneField: 'committed',
    run: commit
  },
  {
    name: 'submit',
    doneField: 'prId',
    run: submit
  },
  {
    name: 'judge',
    doneField: 'verdicts',
    run: judge
  },
  {
    name: 'reveal',
    doneField: 'revealed',
    run: reveal
  },
  {
    name: 'settle',
    doneField: 'score',
    run: settle
  }
];
