import { spawn } from 'node:child_process';

export type Result = {
  code: number;
  stdout: string;
  stderr: string;
};

export type Run = (
  cmd: string,
  args: string[],
  o?: {
    cwd?: string;
    env?: Record<string, string>;
    input?: string;
    timeoutMs?: number;
  }
) => Promise<Result>;

export const run: Run = async (cmd, args, options = {}) => {
  return new Promise<Result>((resolve) => {
    const proc = spawn(cmd, args, {
      cwd: options.cwd,
      env: options.env ? { ...process.env, ...options.env } : process.env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let killedByTimeout = false;

    proc.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });

    proc.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    if (options.input !== undefined) {
      proc.stdin.write(options.input);
    }
    proc.stdin.end();

    let timeoutId: NodeJS.Timeout | undefined;
    if (options.timeoutMs) {
      timeoutId = setTimeout(() => {
        killedByTimeout = true;
        proc.kill('SIGKILL');
      }, options.timeoutMs);
    }

    proc.on('close', (code) => {
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
      let exitCode = code ?? 1;
      if (killedByTimeout) {
        exitCode = 124;
      } else if (code === null) {
        exitCode = 1;
      }
      resolve({
        code: exitCode,
        stdout,
        stderr,
      });
    });

    proc.on('error', (err) => {
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
      resolve({
        code: 127,
        stdout,
        stderr: err.message,
      });
    });
  });
};

export const must = async (
  run: Run,
  cmd: string,
  args: string[],
  options?: { cwd?: string; env?: Record<string, string>; input?: string; timeoutMs?: number }
): Promise<string> => {
  const result = await run(cmd, args, options);
  if (result.code !== 0) {
    const tail = result.stderr.slice(-500);
    throw new Error(tail);
  }
  return result.stdout;
};
