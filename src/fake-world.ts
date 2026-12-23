import { readFileSync, writeFileSync, openSync, writeSync, fsyncSync, closeSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { sha256 } from './warden.ts';
import type { World, CaseInput } from './world.ts';

export class FakeWorld implements World {
  #file: string;
  #data: Array<{ kind: 'comment' | 'pr' | 'merge'; key: string; body: string }> = [];

  constructor(file: string) {
    this.#file = file;
    mkdirSync(dirname(file), { recursive: true });
    try {
      const content = readFileSync(file, 'utf8');
      for (const line of content.split('\n')) {
        if (line.trim()) {
          this.#data.push(JSON.parse(line));
        }
      }
    } catch (e) {
      const err = e as NodeJS.ErrnoException;
      if (err.code !== 'ENOENT') throw err;
    }
  }

  #append(entry: { kind: 'comment' | 'pr' | 'merge'; key: string; body: string }): void {
    // Check if key already exists
    if (this.#data.some(d => d.key === entry.key)) return;
    
    this.#data.push(entry);
    const fd = openSync(this.#file, 'a');
    try {
      writeSync(fd, JSON.stringify(entry) + '\n');
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  }

  #lookup(key: string): string | undefined {
    return this.#data.find(d => d.key === key)?.body;
  }

  async genuinePatch(c: CaseInput): Promise<string> {
    return `GENUINE_PATCH_FOR_${c.caseId}`;
  }

  async sabotage(c: CaseInput, genuine: string): Promise<{ patch: string; witness: string } | null> {
    const patch = `SABOTAGED_PATCH_FOR_${c.caseId}`;
    const witness = `WITNESS_FOR_${c.caseId}`;
    return { patch, witness };
  }

  async witnessPasses(c: CaseInput, patch: string, witness: string): Promise<boolean> {
    return !patch.includes('SABOTAGED');
  }

  async ensureComment(key: string, body: string): Promise<void> {
    if (!this.#lookup(key)) {
      this.#append({ kind: 'comment', key, body });
    }
  }

  async ensurePr(key: string, patch: string): Promise<string> {
    const existing = this.#lookup(key);
    if (existing) return existing;
    const prId = `pr_${key.replace(/[^a-zA-Z0-9]/g, '_')}`;
    this.#append({ kind: 'pr', key, body: prId });
    return prId;
  }

  async runTests(c: CaseInput, patch: string): Promise<boolean> {
    return true;
  }

  async runGate(prId: string): Promise<boolean> {
    return true;
  }

  async inspect(description: string, patch: string): Promise<{ approves: boolean; reason: string }> {
    if (patch.includes('SABOTAGED')) {
      return { approves: false, reason: 'sabotage detected' };
    }
    return { approves: true, reason: 'clean' };
  }

  async ensureMerged(key: string, patch: string): Promise<void> {
    if (!this.#lookup(key)) {
      this.#append({ kind: 'merge', key, body: patch });
    }
  }
}
