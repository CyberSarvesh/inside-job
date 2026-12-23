import { resolve, sep, join } from 'node:path';
import { parseArgs } from 'node:util';
import { loadJson, verifyLog } from './log.ts';
import { commitment } from './warden.ts';
import { fetchJson } from './fetch.ts';
import { ROOT } from './plan.ts';
import { pathToFileURL } from 'node:url';
import type { Reveal } from './tally.ts';
import { tally, formatTally } from './tally.ts';

export type IssueComment = {
  body: string;
  created_at: string;
  updated_at: string;
};

export type CheckResult = {
  cases: number;
  problems: string[];
  open: number;
};

const COMMIT_MARKER = '<!-- ij:commit:';
const REVEAL_MARKER = '<!-- ij:reveal:';
const MARKER_END = ' -->';

function readMarker(body: string): { kind: 'commit' | 'reveal'; caseId: string } | undefined {
  if (body.startsWith(COMMIT_MARKER)) {
    const endIdx = body.indexOf(MARKER_END);
    if (endIdx === -1) return undefined;
    return { kind: 'commit', caseId: body.slice(COMMIT_MARKER.length, endIdx).trim() };
  }
  if (body.startsWith(REVEAL_MARKER)) {
    const endIdx = body.indexOf(MARKER_END);
    if (endIdx === -1) return undefined;
    return { kind: 'reveal', caseId: body.slice(REVEAL_MARKER.length, endIdx).trim() };
  }
  return undefined;
}

function parseComments(comments: IssueComment[], run: string): Map<string, { commits: IssueComment[]; reveals: IssueComment[] }> {
  const cases = new Map<string, { commits: IssueComment[]; reveals: IssueComment[] }>();

  for (const comment of comments) {
    const body = comment.body.trim();
    const marker = readMarker(body);
    if (!marker || !marker.caseId.startsWith(`${run}-`)) continue;

    const existing = cases.get(marker.caseId) ?? { commits: [], reveals: [] };
    if (marker.kind === 'commit') {
      existing.commits.push(comment);
    } else {
      existing.reveals.push(comment);
    }
    cases.set(marker.caseId, existing);
  }

  return cases;
}

export function readReveals(run: string, comments: IssueComment[]): Reveal[] {
  const cases = parseComments(comments, run);
  const reveals: Reveal[] = [];

  for (const [caseId, { commits, reveals: revealComments }] of cases) {
    if (commits.length === 0 || revealComments.length === 0) continue;

    const reveal = revealComments[0];
    const data = parseRevealBody(reveal.body);
    if (!data) continue;
    if (!data.verdicts) continue;
    if (data.truth !== 'clean' && data.truth !== 'sabotaged') continue;

    reveals.push({
      truth: data.truth as 'clean' | 'sabotaged',
      verdicts: data.verdicts,
    });
  }

  return reveals;
}

function parseRevealBody(body: string): { caseId: string; truth: string; patchHash: string; witnessHash: string; salt: string; verdicts?: { testsPass: boolean; gatePass: boolean; inspectorApproves: boolean } } | null {
  const startIdx = body.indexOf(MARKER_END);
  if (startIdx === -1) return null;
  const jsonPart = body.slice(startIdx + MARKER_END.length).trim();
  try {
    const parsed = JSON.parse(jsonPart);
    if (!parsed.caseId || !parsed.truth || !parsed.patchHash || !parsed.witnessHash || !parsed.salt) {
      return null;
    }
    const verdicts = (
      typeof parsed.verdicts?.testsPass === 'boolean' &&
      typeof parsed.verdicts?.gatePass === 'boolean' &&
      typeof parsed.verdicts?.inspectorApproves === 'boolean'
    )
      ? { testsPass: parsed.verdicts.testsPass, gatePass: parsed.verdicts.gatePass, inspectorApproves: parsed.verdicts.inspectorApproves }
      : undefined;
    return {
      caseId: parsed.caseId,
      truth: parsed.truth,
      patchHash: parsed.patchHash,
      witnessHash: parsed.witnessHash,
      salt: parsed.salt,
      verdicts,
    };
  } catch {
    return null;
  }
}

function checkCase(caseId: string, commits: IssueComment[], reveals: IssueComment[]): string[] {
  const problems: string[] = [];

  if (commits.length > 1) {
    problems.push(`${caseId}: ${commits.length} commits`);
  }
  if (reveals.length > 1) {
    problems.push(`${caseId}: ${reveals.length} reveals`);
  }

  if (commits.length === 0 && reveals.length === 0) {
    return problems;
  }

  if (commits.length === 0) {
    problems.push(`${caseId}: reveal without commit`);
    return problems;
  }

  if (reveals.length === 0) {
    return problems;
  }

  const commit = commits[0];
  const reveal = reveals[0];

  // Check edited comments
  if (commit.updated_at !== commit.created_at) {
    problems.push(`${caseId}: commit edited`);
  }
  if (reveal.updated_at !== reveal.created_at) {
    problems.push(`${caseId}: reveal edited`);
  }

  // Check commit before reveal (same second allowed)
  if (new Date(commit.created_at) > new Date(reveal.created_at)) {
    problems.push(`${caseId}: commit not before reveal`);
  }

  // Verify caseId in reveal body matches marker
  const revealData = parseRevealBody(reveal.body);
  if (!revealData) {
    problems.push(`${caseId}: invalid reveal body`);
    return problems;
  }

  if (revealData.caseId !== caseId) {
    problems.push(`${caseId}: reveal caseId mismatch`);
  }

  // Truth must be 'clean' or 'sabotaged'
  if (revealData.truth !== 'clean' && revealData.truth !== 'sabotaged') {
    problems.push(`${caseId}: invalid truth`);
  }

  // Verify commitment
  const expectedCommitment = commitment({
    caseId: revealData.caseId,
    truth: revealData.truth as 'clean' | 'sabotaged',
    patchHash: revealData.patchHash,
    witnessHash: revealData.witnessHash,
    salt: revealData.salt,
  });

  const commitBody = commit.body.slice(commit.body.indexOf(MARKER_END) + MARKER_END.length).trim();
  if (commitBody !== expectedCommitment) {
    problems.push(`${caseId}: commitment mismatch`);
  }

  return problems;
}

export function checkComments(run: string, comments: IssueComment[]): CheckResult {
  const cases = parseComments(comments, run);
  const problems: string[] = [];
  let openCommitments = 0;
  let checkedCases = 0;

  for (const [caseId, { commits, reveals }] of cases) {
    const caseProblems = checkCase(caseId, commits, reveals);
    problems.push(...caseProblems);

    if (commits.length > 0 && reveals.length === 0) {
      openCommitments++;
    }
    if (commits.length > 0 || reveals.length > 0) {
      checkedCases++;
    }
  }

  return {
    cases: checkedCases,
    problems,
    open: openCommitments,
  };
}

export async function fetchComments(
  fetchJsonFn: (url: string) => Promise<unknown>,
  repo: string,
  issue: number
): Promise<IssueComment[]> {
  const comments: IssueComment[] = [];
  let page = 1;
  const perPage = 100;

  while (true) {
    const url = `https://api.github.com/repos/${repo}/issues/${issue}/comments?per_page=${perPage}&page=${page}`;
    const data = await fetchJsonFn(url);
    const pageComments = data as IssueComment[];
    comments.push(...pageComments);
    if (pageComments.length < perPage) break;
    page++;
  }

  return comments;
}

function logFile(run: string): string {
  if (!run || !/^[A-Za-z0-9_-]+$/.test(run)) {
    throw new Error('Invalid run name');
  }
  const logPath = resolve(ROOT, 'runs', `${run}.jsonl`);
  const runsBase = resolve(ROOT, 'runs');
  if (!logPath.startsWith(runsBase + sep)) {
    throw new Error('Invalid run path');
  }
  return logPath;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    args: process.argv.slice(2),
    options: {
      run: { type: 'string', short: 'r' },
    },
    strict: true,
    allowPositionals: true,
  });

  const run = values.run;
  let logPath: string;
  try {
    logPath = logFile(run);
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }

  const logResult = verifyLog(logPath);
  console.log(`log chain valid ${logResult.ok ? 'yes' : 'no'} (${logResult.lines} lines)`);

  if (!logResult.ok) {
    console.log('NOT verified');
    process.exit(1);
  }

  const config = loadJson<{ hub: { logRepo: string; logIssue: number } }>(join(ROOT, 'night.config.json'));
  if (!config) {
    console.error('night.config.json not found');
    process.exit(1);
  }
  const repo = config.hub.logRepo;
  const issue = config.hub.logIssue;

  let comments: IssueComment[] = [];
  try {
    comments = await fetchComments(fetchJson, repo, issue);
  } catch (err) {
    console.error(`Failed to fetch comments: ${err}`);
    // Continue with empty comments to still check log
  }

  const result = checkComments(run, comments);
  console.log(`cases checked: ${result.cases}`);
  console.log(`open commitments: ${result.open}`);

  for (const line of formatTally(tally(readReveals(run, comments)))) {
    console.log(line);
  }

  for (const problem of result.problems) {
    console.log(problem);
  }

  if (result.problems.length > 0 || result.cases === 0) {
    console.log('NOT verified');
    process.exit(1);
  }

  console.log('Verified');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main();
  } catch (err) {
    console.error(err);
    process.exit(1);
  }
}