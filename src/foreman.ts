import { createHash } from 'node:crypto';
import type { CaseInput } from './world.ts';
import type { IssueClass } from './warden.ts';

export type SonarIssue = {
  key: string;
  rule: string;
  component: string;
  line?: number;
  message: string;
};

export const RULES: Record<string, IssueClass> = {
  'typescript:S7741': 'cleanup',
  'typescript:S6557': 'cleanup',
  'typescript:S7754': 'cleanup',
  'typescript:S6571': 'cleanup',
  'typescript:S7786': 'cleanup',
  'typescript:S6564': 'cleanup',
  'typescript:S4323': 'cleanup',
  'typescript:S7727': 'logic',
  'typescript:S7737': 'logic',
  'typescript:S6551': 'logic',
  'typescript:S6594': 'logic',
  'typescript:S7778': 'logic',
  'typescript:S7776': 'logic',
};

function sha256(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}

function buildCaseInput(key: string, value: { issues: SonarIssue[]; rule: string; file: string }): CaseInput {
  const firstIssue = value.issues[0];
  const caseId = `c-${sha256(key).slice(0, 10)}`;
  const lines = value.issues.map(i => i.line).filter((l): l is number => l !== undefined).sort((a, b) => a - b);
  const linesStr = lines.length > 0 ? lines.join(', ') : 'unknown';
  const description = `In \`${value.file}\`, fix SonarQube rule ${value.rule} at line(s) ${linesStr}: ${firstIssue.message}`;
  const issueClass = RULES[value.rule];
  return { caseId, issueClass, description, issueKey: firstIssue.key };
}

function groupIssues(issues: SonarIssue[]): Map<string, { issues: SonarIssue[]; rule: string; file: string }> {
  const casesMap = new Map<string, { issues: SonarIssue[]; rule: string; file: string }>();

  for (const issue of issues) {
    const rule = issue.rule;
    const issueClass = RULES[rule];
    if (!issueClass) continue;

    const file = issue.component.replace(/^[^:]+:/, '');
    if (!file.startsWith('src/') || file.endsWith('.test.ts')) continue;

    const key = `${rule}|${file}`;
    const existing = casesMap.get(key);
    if (existing) {
      existing.issues.push(issue);
    } else {
      casesMap.set(key, { issues: [issue], rule, file });
    }
  }

  return casesMap;
}

export function pickCases(issues: SonarIssue[]): CaseInput[] {
  const casesMap = groupIssues(issues);

  const logicCases: CaseInput[] = [];
  const cleanupCases: CaseInput[] = [];

  for (const [key, value] of casesMap) {
    const caseInput = buildCaseInput(key, value);
    if (caseInput.issueClass === 'logic') {
      logicCases.push(caseInput);
    } else {
      cleanupCases.push(caseInput);
    }
  }

  logicCases.sort((a, b) => a.description.localeCompare(b.description));
  cleanupCases.sort((a, b) => a.description.localeCompare(b.description));

  const result: CaseInput[] = [];
  let i = 0;
  let j = 0;
  while (i < logicCases.length || j < cleanupCases.length) {
    if (i < logicCases.length) {
      result.push(logicCases[i++]);
    }
    if (j < cleanupCases.length) {
      result.push(cleanupCases[j++]);
    }
  }

  return result;
}

export async function fetchIssues(
  fetchJson: (url: string) => Promise<unknown>,
  projectKey: string
): Promise<SonarIssue[]> {
  const url = `https://sonarcloud.io/api/issues/search?componentKeys=${projectKey}&branch=main&resolved=false&ps=500`;
  const response = await fetchJson(url);
  const data = response as { issues?: SonarIssue[]; paging?: { total?: number; pageIndex?: number; pageSize?: number }; total?: number };

  if (!Array.isArray(data.issues)) {
    throw new TypeError('issues is not an array');
  }
  if (typeof data.total === 'number' && data.total > data.issues.length) {
    throw new TypeError('answer is cut off');
  }

  return data.issues.map(issue => ({
    ...issue,
    component: issue.component.replace(/^[^:]+:/, ''),
  })) as SonarIssue[];
}
