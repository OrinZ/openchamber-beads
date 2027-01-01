import { spawn } from 'node:child_process';
import type { BeadDetail, ServiceErrorCode } from '../shared/types.ts';

export const DEFAULT_READ_TIMEOUT_MS = 15_000;
export const DEFAULT_WRITE_TIMEOUT_MS = 30_000;
export const DEFAULT_MAX_OUTPUT_BYTES = 8 * 1024 * 1024;

export class BdServiceError extends Error {
  readonly code: ServiceErrorCode;
  readonly statusCode: number;
  readonly current?: BeadDetail;

  constructor(
    code: ServiceErrorCode,
    message: string,
    statusCode: number,
    current?: BeadDetail,
  ) {
    super(message);
    this.name = 'BdServiceError';
    this.code = code;
    this.statusCode = statusCode;
    this.current = current;
  }
}

export type BdCommandOptions = {
  cwd?: string;
  timeoutMs?: number;
  maxOutputBytes?: number;
};

export type BdCommandResult = {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  enoent: boolean;
  errorMessage?: string;
};

export interface BdRunner {
  run(args: string[], options?: BdCommandOptions): Promise<BdCommandResult>;
}

export function createSpawnBdRunner(binary = 'bd'): BdRunner {
  return {
    run(args: string[], options: BdCommandOptions = {}): Promise<BdCommandResult> {
      const timeoutMs = options.timeoutMs ?? DEFAULT_READ_TIMEOUT_MS;
      const maxBytes = options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;

      return new Promise<BdCommandResult>((resolve) => {
        let settled = false;
        let timedOut = false;
        let stdoutBytes = 0;
        let stderrBytes = 0;
        const stdoutChunks: Buffer[] = [];
        const stderrChunks: Buffer[] = [];

        const finish = (result: BdCommandResult): void => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(result);
        };

        let child;
        try {
          child = spawn(binary, args, {
            cwd: options.cwd,
            shell: false,
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe'],
          });
        } catch (error) {
          const err = error as NodeJS.ErrnoException;
          finish({
            exitCode: null,
            stdout: '',
            stderr: '',
            timedOut: false,
            enoent: err.code === 'ENOENT',
            errorMessage: err.message,
          });
          return;
        }

        const timer = setTimeout(() => {
          timedOut = true;
          try {
            child.kill('SIGTERM');
          } catch {
            // ignore kill errors
          }
          setTimeout(() => {
            if (!settled) {
              try {
                child.kill('SIGKILL');
              } catch {
                // ignore
              }
            }
          }, 1_000).unref();
        }, timeoutMs);

        child.stdout.on('data', (chunk: Buffer) => {
          if (stdoutBytes >= maxBytes) return;
          const remaining = maxBytes - stdoutBytes;
          const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
          stdoutChunks.push(slice);
          stdoutBytes += slice.length;
        });

        child.stderr.on('data', (chunk: Buffer) => {
          if (stderrBytes >= maxBytes) return;
          const remaining = maxBytes - stderrBytes;
          const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
          stderrChunks.push(slice);
          stderrBytes += slice.length;
        });

        child.on('error', (error: NodeJS.ErrnoException) => {
          finish({
            exitCode: null,
            stdout: Buffer.concat(stdoutChunks).toString('utf8'),
            stderr: Buffer.concat(stderrChunks).toString('utf8'),
            timedOut,
            enoent: error.code === 'ENOENT',
            errorMessage: error.message,
          });
        });

        child.on('close', (code) => {
          finish({
            exitCode: code,
            stdout: Buffer.concat(stdoutChunks).toString('utf8'),
            stderr: Buffer.concat(stderrChunks).toString('utf8'),
            timedOut,
            enoent: false,
          });
        });
      });
    },
  };
}

export function parseBdJson<T>(stdout: string): T {
  const trimmed = stdout.trim();
  if (!trimmed) {
    throw new BdServiceError('BD_ERROR', 'bd returned empty JSON output.', 500);
  }

  try {
    return JSON.parse(trimmed) as T;
  } catch {
    // Some older bd builds may emit a non-JSON warning line before the JSON payload.
    const objStart = trimmed.indexOf('{');
    const arrStart = trimmed.indexOf('[');
    let start = -1;
    if (objStart >= 0 && arrStart >= 0) {
      start = Math.min(objStart, arrStart);
    } else {
      start = Math.max(objStart, arrStart);
    }
    if (start > 0) {
      const candidate = trimmed.slice(start);
      try {
        return JSON.parse(candidate) as T;
      } catch {
        // Fall through to error below
      }
    }
    throw new BdServiceError(
      'BD_ERROR',
      `Failed to parse JSON output from bd: ${trimmed.slice(0, 200)}`,
      500,
    );
  }
}

export function extractBdErrorMessage(result: BdCommandResult, fallback: string): string {
  const stderr = result.stderr.trim();
  if (stderr) {
    const parsed = tryExtractJsonError(stderr);
    return parsed ?? stderr.slice(0, 500);
  }
  const stdout = result.stdout.trim();
  if (stdout) {
    const parsed = tryExtractJsonError(stdout);
    return parsed ?? stdout.slice(0, 500);
  }
  if (result.errorMessage) return result.errorMessage;
  if (result.timedOut) return 'bd command timed out.';
  return fallback;
}

function tryExtractJsonError(text: string): string | null {
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    if (typeof parsed.error === 'string' && parsed.error.trim()) {
      return parsed.error.trim();
    }
    if (typeof parsed.message === 'string' && parsed.message.trim()) {
      return parsed.message.trim();
    }
  } catch {
    // Not JSON
  }
  return null;
}
