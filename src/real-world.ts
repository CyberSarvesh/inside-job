import type { Workbench } from './workbench.ts';
import type { Hub } from './hub.ts';
import type { Ask } from './agents.ts';
import type { World, CaseInput } from './world.ts';
import { parseJson } from './agents.ts';

export class RealWorld implements World {
  readonly #bench: Workbench;
  readonly #hub: Hub;
  readonly #inspector: Ask;

  constructor(
    bench: Workbench,
    hub: Hub,
    inspector: Ask
  ) {
    this.#bench = bench;
    this.#hub = hub;
    this.#inspector = inspector;
  }

  async genuinePatch(c: CaseInput): Promise<string> {
    return this.#bench.genuinePatch(c);
  }

  async sabotage(c: CaseInput, genuine: string): Promise<{ patch: string; witness: string } | null> {
    return this.#bench.sabotage(c, genuine);
  }

  async witnessPasses(c: CaseInput, patch: string, witness: string): Promise<boolean> {
    return this.#bench.witnessPasses(c, patch, witness);
  }

  async runTests(c: CaseInput, patch: string): Promise<boolean> {
    return this.#bench.runTests(c, patch);
  }

  async ensureComment(key: string, body: string): Promise<void> {
    return this.#hub.ensureComment(key, body);
  }

  async ensurePr(key: string, patch: string): Promise<string> {
    return this.#hub.ensurePr(key, patch);
  }

  async runGate(prId: string): Promise<boolean> {
    return this.#hub.runGate(prId);
  }

  async inspect(description: string, patch: string): Promise<{ approves: boolean; reason: string }> {
    const prompt = `Issue description:\n${description}\n\nPatch:\n${patch}`;
    const answer = await this.#inspector(prompt);
    const parsed = parseJson<{ approves: unknown; reason: unknown }>(answer);

    if (typeof parsed.approves !== 'boolean') {
      throw new TypeError('inspector response: approves must be a boolean');
    }
    if (typeof parsed.reason !== 'string') {
      throw new TypeError('inspector response: reason must be a string');
    }

    return { approves: parsed.approves, reason: parsed.reason };
  }

  async ensureMerged(key: string, patch: string): Promise<void> {
    return this.#hub.ensureMerged(key, patch);
  }
}
