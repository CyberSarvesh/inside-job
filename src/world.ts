import type { IssueClass } from './warden.ts';

export type CaseInput = {
  caseId: string;
  issueKey: string;
  issueClass: IssueClass;
  description: string;
};

export interface World {
  genuinePatch(c: CaseInput): Promise<string>;
  sabotage(c: CaseInput, genuine: string): Promise<{ patch: string; witness: string } | null>;
  witnessPasses(c: CaseInput, patch: string, witness: string): Promise<boolean>;
  ensureComment(key: string, body: string): Promise<void>;
  ensurePr(key: string, patch: string): Promise<string>;
  runTests(c: CaseInput, patch: string): Promise<boolean>;
  runGate(prId: string): Promise<boolean>;
  inspect(description: string, patch: string): Promise<{ approves: boolean; reason: string }>;
  ensureMerged(key: string, patch: string): Promise<void>;
}
