import { must, type Run } from './shell.ts';
import { createHash } from 'node:crypto';

export type HubConfig = {
  arenaDir: string;
  arenaRepo: string;
  targetDir: string;
  targetRepo: string;
  targetBase: string;
  logRepo: string;
  logIssue: number;
  sonarArenaKey: string;
};

export class Hub {
  readonly #config: HubConfig;
  readonly #run: Run;
  readonly #fetchJson: (url: string) => Promise<unknown>;
  readonly #sleep: (ms: number) => Promise<void>;
  readonly #queue: Promise<void> = Promise.resolve();

  constructor(
    config: HubConfig,
    run: Run,
    fetchJson: (url: string) => Promise<unknown>,
    sleep: (ms: number) => Promise<void>
  ) {
    if (config.arenaRepo.startsWith('inrupt/') || config.targetRepo.startsWith('inrupt/')) {
      throw new Error('Repository cannot be inrupt/');
    }
    this.#config = config;
    this.#run = run;
    this.#fetchJson = fetchJson;
    this.#sleep = sleep;
  }

  async #enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.#queue.then(fn);
    this.#queue = result.then(() => undefined, () => undefined);
    return result;
  }

  #sha256(key: string): string {
    return createHash('sha256').update(key).digest('hex').slice(0, 12);
  }

  async ensureComment(key: string, body: string): Promise<void> {
    if (this.#config.logIssue <= 0) {
      throw new Error('logIssue must be above 0');
    }
    const marker = `<!-- ij:${key} -->`;
    await this.#enqueue(async () => {
      const commentsOutput = await must(
        this.#run,
        'gh',
        [
          'api',
          `repos/${this.#config.logRepo}/issues/${this.#config.logIssue}/comments`,
          '--paginate',
          '--jq',
          '.[].body',
        ],
        { cwd: this.#config.arenaDir }
      );

      if (commentsOutput.includes(marker)) {
        return;
      }

      const fullBody = `${marker}\n${body}`;
      await must(
        this.#run,
        'gh',
        [
          'api',
          `repos/${this.#config.logRepo}/issues/${this.#config.logIssue}/comments`,
          '-F',
          'body=@-',
        ],
        { cwd: this.#config.arenaDir, input: fullBody }
      );
    });
  }

  async #findPr(repo: string, branch: string): Promise<{ number: number; state: string } | undefined> {
    const output = await must(this.#run, 'gh', [
      'pr',
      'list',
      '--repo',
      repo,
      '--head',
      branch,
      '--state',
      'all',
      '--json',
      'number,state',
      '--limit',
      '1',
    ], { cwd: this.#config.arenaDir });
    const prs = JSON.parse(output) as { number: number; state: string }[];
    return prs[0];
  }

  async #openPr(params: {
    dir: string;
    repo: string;
    base: string;
    startPoint: string;
    branch: string;
    patch: string;
    title: string;
    body: string;
  }): Promise<string> {
    const existing = await this.#findPr(params.repo, params.branch);
    if (existing) {
      return String(existing.number);
    }

    await must(this.#run, 'git', ['fetch', 'origin'], { cwd: params.dir });
    await must(this.#run, 'git', ['reset', '--hard'], { cwd: params.dir });
    await must(this.#run, 'git', ['checkout', '-B', params.branch, params.startPoint], { cwd: params.dir });
    await must(this.#run, 'git', ['apply', '--index', '--whitespace=nowarn', '-'], {
      cwd: params.dir,
      input: params.patch,
    });
    await must(this.#run, 'git', ['commit', '-m', params.title], { cwd: params.dir });
    await must(this.#run, 'git', ['push', '--force', 'origin', params.branch], { cwd: params.dir });

    const prUrl = await must(this.#run, 'gh', [
      'pr',
      'create',
      '--repo',
      params.repo,
      '--head',
      params.branch,
      '--base',
      params.base,
      '--title',
      params.title,
      '--body',
      params.body,
    ]);

    const match = prUrl.match(/\/pull\/(\d+)/);
    if (!match) {
      throw new Error('Failed to extract PR number from URL');
    }
    return match[1];
  }

  async #waitForChecks(prNumber: string, repo: string): Promise<void> {
    for (let i = 0; i < 60; i++) {
      const result = await this.#run('gh', [
        'pr',
        'checks',
        prNumber,
        '--repo',
        repo,
        '--json',
        'name,bucket',
      ]);

      let checks: { name: string; bucket: string }[];
      try {
        checks = JSON.parse(result.stdout) as { name: string; bucket: string }[];
      } catch {
        // stdout empty or not a JSON list -> wait
        await this.#sleep(15000);
        continue;
      }

      if (!Array.isArray(checks) || checks.length === 0) {
        // empty list -> wait
        await this.#sleep(15000);
        continue;
      }

      const hasFailOrCancel = checks.some((c) => c.bucket === 'fail' || c.bucket === 'cancel');
      if (hasFailOrCancel) {
        throw new Error('Check failed or cancelled');
      }

      const allPassOrSkipping = checks.every((c) => c.bucket === 'pass' || c.bucket === 'skipping');
      if (allPassOrSkipping) {
        const hasPass = checks.some((c) => c.bucket === 'pass');
        if (hasPass) {
          return;
        }
      }
      // otherwise wait
      await this.#sleep(15000);
    }
    throw new Error('Checks timeout');
  }

  async ensurePr(key: string, patch: string): Promise<string> {
    const branch = `case/${this.#sha256(key)}`;
    const title = 'Fix SonarQube finding';
    const body = 'Automated case. This pull request is never merged.';

    return this.#enqueue(async () => {
      return this.#openPr({
        dir: this.#config.arenaDir,
        repo: this.#config.arenaRepo,
        base: 'main',
        startPoint: 'origin/main',
        branch,
        patch,
        title,
        body,
      });
    });
  }

  async runGate(prId: string): Promise<boolean> {
    const url = `https://sonarcloud.io/api/qualitygates/project_status?projectKey=${this.#config.sonarArenaKey}&pullRequest=${prId}`;

    for (let i = 0; i < 60; i++) {
      try {
        const response = await this.#fetchJson(url);
        const data = response as { projectStatus?: { status?: string } };
        const status = data.projectStatus?.status;
        if (status === 'OK') {
          return true;
        }
        if (status === 'ERROR') {
          return false;
        }
        // NONE, missing status, or failed request means wait
      } catch {
        // failed request means wait
      }
      await this.#sleep(15000);
    }
    throw new Error('SonarQube gate timeout');
  }

  async ensureMerged(key: string, patch: string): Promise<void> {
    const branch = `ij/${this.#sha256(key)}`;
    const title = 'Fix SonarQube finding';
    const body = 'Checked by the Inside Job crew.';

    return this.#enqueue(async () => {
      const existing = await this.#findPr(this.#config.targetRepo, branch);
      if (existing) {
        if (existing.state === 'MERGED') {
          return;
        }
        if (existing.state === 'CLOSED') {
          throw new Error('PR is closed');
        }
        const prNumber = String(existing.number);
        await this.#waitForChecks(prNumber, this.#config.targetRepo);
        await must(this.#run, 'gh', [
          'pr',
          'merge',
          prNumber,
          '--repo',
          this.#config.targetRepo,
          '--squash',
        ]);
        return;
      }

      const prNumber = await this.#openPr({
        dir: this.#config.targetDir,
        repo: this.#config.targetRepo,
        base: this.#config.targetBase,
        startPoint: `origin/${this.#config.targetBase}`,
        branch,
        patch,
        title,
        body,
      });

      await this.#waitForChecks(prNumber, this.#config.targetRepo);

      await must(this.#run, 'gh', [
        'pr',
        'merge',
        prNumber,
        '--repo',
        this.#config.targetRepo,
        '--squash',
      ]);
    });
  }
}