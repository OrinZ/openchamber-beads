import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { BdClient } from '../src/service/bd-client.ts';
import { BdServiceError, type BdCommandOptions, type BdCommandResult, type BdRunner } from '../src/service/bd-runner.ts';

type Call = { args: string[]; options?: BdCommandOptions };

function ok(stdout: unknown): BdCommandResult {
  return {
    exitCode: 0,
    stdout: typeof stdout === 'string' ? stdout : JSON.stringify(stdout),
    stderr: '',
    timedOut: false,
    enoent: false,
  };
}

function fail(stderr: string, exitCode = 1): BdCommandResult {
  return {
    exitCode,
    stdout: '',
    stderr,
    timedOut: false,
    enoent: false,
  };
}

const tempDirs: string[] = [];
afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

async function makeTempRepo(withBeads = true): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'ocbd-unit-'));
  tempDirs.push(dir);
  if (withBeads) {
    await mkdir(join(dir, '.beads'), { recursive: true });
  }
  return dir;
}

describe('BdClient (mocked runner)', () => {
  it('uses cwd instead of -C and calls bd ready --json for ready view', async () => {
    const repo = await makeTempRepo();
    const calls: Call[] = [];
    const runner: BdRunner = {
      async run(args, options) {
        calls.push({ args, options });
        if (args[0] === '--version') return ok('bd version 1.1.2');
        if (args[0] === 'where') {
          return ok({
            path: join(repo, '.beads'),
            database_path: join(repo, '.beads', 'embeddeddolt'),
            prefix: 'demo',
          });
        }
        if (args[0] === 'ready') {
          return ok([
            {
              id: 'demo-1',
              title: 'Ready task',
              status: 'open',
              issue_type: 'task',
              priority: 1,
              labels: ['mvp'],
              created_at: '2026-12-30T10:00:00Z',
              updated_at: '2026-12-30T10:00:00Z',
            },
          ]);
        }
        return fail(`unexpected: ${args.join(' ')}`);
      },
    };

    const client = new BdClient({ runner });
    const issues = await client.listIssues({ directory: repo, view: 'ready', type: 'task', priority: 1 });

    assert.equal(issues.length, 1);
    assert.equal(issues[0].id, 'demo-1');
    assert.equal(issues[0].issueType, 'task');
    assert.equal(issues[0].priority, 1);

    const readyCall = calls.find((c) => c.args[0] === 'ready');
    assert.ok(readyCall);
    assert.equal(readyCall.options?.cwd, repo);
    assert.ok(!readyCall.args.includes('-C'));
    assert.ok(readyCall.args.includes('--json'));
    assert.ok(readyCall.args.includes('--type'));
    assert.ok(readyCall.args.includes('--priority'));
  });

  it('falls back to filesystem .beads/ lookup (including git worktree) when bd where is unknown', async () => {
    const mainRepo = await makeTempRepo(true);
    await mkdir(join(mainRepo, '.git', 'worktrees', 'wt1'), { recursive: true });
    const wtDir = await makeTempRepo(false);
    await writeFile(join(mainRepo, '.git', 'worktrees', 'wt1', 'commondir'), '../..\n', 'utf8');
    await writeFile(join(wtDir, '.git'), `gitdir: ${join(mainRepo, '.git', 'worktrees', 'wt1')}\n`, 'utf8');

    const runner: BdRunner = {
      async run(args) {
        if (args[0] === '--version') return ok('bd version 0.40.0');
        if (args[0] === 'where') return fail('Error: unknown command "where" for "bd"');
        return fail(`unexpected: ${args.join(' ')}`);
      },
    };

    const client = new BdClient({ runner });
    const status = await client.getWorkspaceStatus(wtDir);
    assert.equal(status.bdAvailable, true);
    assert.equal(status.initialized, true);
    assert.equal(status.workspace?.path, join(mainRepo, '.beads'));
  });

  it('falls back to plain bd show and bd comments when --include-* flags are unknown', async () => {
    const repo = await makeTempRepo();
    const calls: string[][] = [];
    const runner: BdRunner = {
      async run(args) {
        calls.push(args);
        if (args[0] === '--version') return ok('bd version 0.50.0');
        if (args[0] === 'where') {
          return ok({ path: join(repo, '.beads'), database_path: join(repo, '.beads') });
        }
        if (args[0] === 'show' && args.includes('--include-comments')) {
          return fail('Error: unknown flag: --include-comments');
        }
        if (args[0] === 'show') {
          return ok([
            {
              id: 'demo-5',
              title: 'Legacy show',
              status: 'open',
              issue_type: 'bug',
              priority: 0,
              description: 'desc',
              design: 'des',
              acceptance_criteria: 'acc',
              notes: 'note',
              created_at: '2026-12-30T10:00:00Z',
              updated_at: '2026-12-30T11:00:00Z',
            },
          ]);
        }
        if (args[0] === 'comments') {
          return ok([{ id: 1, author: 'alice', text: 'Looks good', created_at: '2026-12-30T12:00:00Z' }]);
        }
        return fail(`unexpected: ${args.join(' ')}`);
      },
    };

    const client = new BdClient({ runner });
    const detail = await client.showIssue(repo, 'demo-5');
    assert.equal(detail.id, 'demo-5');
    assert.equal(detail.acceptanceCriteria, 'acc');
    assert.equal(detail.comments.length, 1);
    assert.equal(detail.comments[0].author, 'alice');

    // Second call should skip the unsupported --include-comments flag
    calls.length = 0;
    await client.showIssue(repo, 'demo-5');
    const showCalls = calls.filter((args) => args[0] === 'show');
    assert.equal(showCalls.length, 1);
    assert.ok(!showCalls[0].includes('--include-comments'));
  });

  it('uses temp files for large description/design and cleans them up', async () => {
    const repo = await makeTempRepo();
    let seenBodyFile: string | undefined;
    let seenDesignFile: string | undefined;
    let bodyContent = '';
    let designContent = '';

    const bigDesc = 'D'.repeat(5_000);
    const bigDesign = 'G'.repeat(4_500);

    const runner: BdRunner = {
      async run(args) {
        if (args[0] === '--version') return ok('bd version 1.1.2');
        if (args[0] === 'where') {
          return ok({ path: join(repo, '.beads'), database_path: join(repo, '.beads') });
        }
        if (args[0] === 'create') {
          const bodyIdx = args.indexOf('--body-file');
          const designIdx = args.indexOf('--design-file');
          assert.ok(bodyIdx >= 0);
          assert.ok(designIdx >= 0);
          seenBodyFile = args[bodyIdx + 1];
          seenDesignFile = args[designIdx + 1];
          bodyContent = await readFile(seenBodyFile, 'utf8');
          designContent = await readFile(seenDesignFile, 'utf8');
          return ok({ id: 'demo-9', title: 'Big', status: 'open', issue_type: 'task', priority: 2 });
        }
        if (args[0] === 'show') {
          return ok({
            id: 'demo-9',
            title: 'Big',
            status: 'open',
            issue_type: 'task',
            priority: 2,
            description: bigDesc,
            design: bigDesign,
            created_at: '2026-12-30T10:00:00Z',
            updated_at: '2026-12-30T10:00:00Z',
          });
        }
        return fail(`unexpected: ${args.join(' ')}`);
      },
    };

    const client = new BdClient({ runner });
    const created = await client.createIssue({
      directory: repo,
      title: 'Big',
      description: bigDesc,
      design: bigDesign,
    });
    assert.equal(created.id, 'demo-9');
    assert.equal(bodyContent, bigDesc);
    assert.equal(designContent, bigDesign);
    assert.ok(seenBodyFile && !existsSync(seenBodyFile));
    assert.ok(seenDesignFile && !existsSync(seenDesignFile));
  });

  it('throws CONFLICT with current issue when updated_at diverges', async () => {
    const repo = await makeTempRepo();
    const runner: BdRunner = {
      async run(args) {
        if (args[0] === '--version') return ok('bd version 1.1.2');
        if (args[0] === 'where') {
          return ok({ path: join(repo, '.beads'), database_path: join(repo, '.beads') });
        }
        if (args[0] === 'show') {
          return ok({
            id: 'demo-2',
            title: 'Updated externally',
            status: 'open',
            issue_type: 'task',
            priority: 2,
            updated_at: '2026-12-30T12:00:00Z',
          });
        }
        return fail(`should not mutate on conflict: ${args.join(' ')}`);
      },
    };

    const client = new BdClient({ runner });
    await assert.rejects(
      client.updateIssue('demo-2', {
        directory: repo,
        expectedUpdatedAt: '2026-12-30T11:00:00Z',
        title: 'Local edit',
      }),
      (err: unknown) => {
        assert.ok(err instanceof BdServiceError);
        assert.equal(err.code, 'CONFLICT');
        assert.equal(err.statusCode, 409);
        assert.equal(err.current?.title, 'Updated externally');
        return true;
      },
    );
  });

  it('reports bdAvailable: false on ENOENT', async () => {
    const repo = await makeTempRepo();
    const runner: BdRunner = {
      async run() {
        return {
          exitCode: null,
          stdout: '',
          stderr: '',
          timedOut: false,
          enoent: true,
          errorMessage: 'spawn bd ENOENT',
        };
      },
    };

    const client = new BdClient({ runner });
    const status = await client.getWorkspaceStatus(repo);
    assert.equal(status.bdAvailable, false);
    assert.equal(status.errorCode, 'BD_NOT_FOUND');
  });

  it('reports NOT_INITIALIZED when bd where returns no_beads_directory JSON error', async () => {
    const repo = await makeTempRepo(false);
    const runner: BdRunner = {
      async run(args) {
        if (args[0] === '--version') return ok('bd version 1.1.2');
        if (args[0] === 'where') {
          return {
            exitCode: 1,
            stdout: JSON.stringify({
              error: 'no_beads_directory',
              message: 'No active beads workspace found.',
            }),
            stderr: '',
            timedOut: false,
            enoent: false,
          };
        }
        return fail(`unexpected: ${args.join(' ')}`);
      },
    };

    const client = new BdClient({ runner });
    const status = await client.getWorkspaceStatus(repo);
    assert.equal(status.bdAvailable, true);
    assert.equal(status.initialized, false);
    assert.equal(status.errorCode, 'NOT_INITIALIZED');
  });
});
