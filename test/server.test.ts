import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { BdClient } from '../src/service/bd-client.ts';
import type { BdCommandResult, BdRunner } from '../src/service/bd-runner.ts';
import { createServiceServer } from '../src/service/server.ts';
import type { IssueResponse, ListIssuesResponse, ServiceErrorResponse } from '../src/shared/types.ts';

function jsonOk(data: unknown): BdCommandResult {
  return { exitCode: 0, stdout: JSON.stringify(data), stderr: '', timedOut: false, enoent: false };
}

describe('HTTP service server', () => {
  const token = 'test-secret-token-12345';
  let baseUrl = '';
  let repoDir = '';
  let closeServer: () => Promise<void>;

  before(async () => {
    repoDir = await mkdtemp(join(tmpdir(), 'ocbd-srv-'));
    await mkdir(join(repoDir, '.beads'), { recursive: true });

    let current = {
      id: 'srv-1',
      title: 'Initial',
      status: 'open',
      issue_type: 'task',
      priority: 2,
      labels: ['api'],
      description: 'Hello',
      design: '',
      acceptance_criteria: '',
      notes: '',
      created_at: '2026-12-30T10:00:00Z',
      updated_at: '2026-12-30T10:00:00Z',
      dependencies: [],
      dependents: [],
      comments: [],
    };

    const runner: BdRunner = {
      async run(args) {
        if (args[0] === '--version') return jsonOk('bd version 1.1.2');
        if (args[0] === 'where') {
          return jsonOk({ path: join(repoDir, '.beads'), database_path: join(repoDir, '.beads'), prefix: 'srv' });
        }
        if (args[0] === 'list' || args[0] === 'ready') return jsonOk([current]);
        if (args[0] === 'show') return jsonOk([current]);
        if (args[0] === 'create') {
          current = { ...current, id: 'srv-2', title: args[1], updated_at: '2026-12-30T10:05:00Z' };
          return jsonOk(current);
        }
        if (args[0] === 'update') {
          if (args.includes('--claim')) {
            current = { ...current, status: 'in_progress', updated_at: '2026-12-30T10:10:00Z' };
          } else {
            const titleIdx = args.indexOf('--title');
            if (titleIdx >= 0) current = { ...current, title: args[titleIdx + 1] };
            current = { ...current, updated_at: '2026-12-30T10:15:00Z' };
          }
          return jsonOk(current);
        }
        if (args[0] === 'close') {
          current = { ...current, status: 'closed', updated_at: '2026-12-30T10:20:00Z' };
          return jsonOk(current);
        }
        if (args[0] === 'reopen') {
          current = { ...current, status: 'open', updated_at: '2026-12-30T10:25:00Z' };
          return jsonOk(current);
        }
        return { exitCode: 1, stdout: '', stderr: 'unexpected', timedOut: false, enoent: false };
      },
    };

    const server = createServiceServer({ client: new BdClient({ runner }), token });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
    closeServer = () => new Promise((resolve) => server.close(() => resolve()));
  });

  after(async () => {
    await closeServer();
    await rm(repoDir, { recursive: true, force: true });
  });

  const authHeaders = {
    authorization: `Bearer ${token}`,
    'content-type': 'application/json',
  };

  it('rejects missing or invalid bearer tokens on all routes including /health', async () => {
    const r1 = await fetch(`${baseUrl}/health`);
    assert.equal(r1.status, 401);
    const r2 = await fetch(`${baseUrl}/health`, {
      headers: { authorization: 'Bearer wrong-token' },
    });
    assert.equal(r2.status, 401);
  });

  it('serves /health, /api/workspace, and /api/issues CRUD + transitions', async () => {
    const health = await fetch(`${baseUrl}/health`, { headers: authHeaders });
    assert.equal(health.status, 200);

    const ws = await fetch(`${baseUrl}/api/workspace?directory=${encodeURIComponent(repoDir)}`, {
      headers: authHeaders,
    });
    assert.equal(ws.status, 200);

    const list = await fetch(`${baseUrl}/api/issues?directory=${encodeURIComponent(repoDir)}&view=open`, {
      headers: authHeaders,
    });
    assert.equal(list.status, 200);
    const listBody = (await list.json()) as ListIssuesResponse;
    assert.equal(listBody.issues.length, 1);

    const created = await fetch(`${baseUrl}/api/issues`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ directory: repoDir, title: 'Created issue' }),
    });
    assert.equal(created.status, 201);
    const createdBody = (await created.json()) as IssueResponse;
    assert.equal(createdBody.issue.id, 'srv-2');

    const conflict = await fetch(`${baseUrl}/api/issues/srv-2`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({
        directory: repoDir,
        expectedUpdatedAt: '2000-01-01T00:00:00Z',
        title: 'Stale edit',
      }),
    });
    assert.equal(conflict.status, 409);
    const conflictBody = (await conflict.json()) as ServiceErrorResponse;
    assert.equal(conflictBody.code, 'CONFLICT');
    assert.equal(conflictBody.current?.id, 'srv-2');

    const claimed = await fetch(`${baseUrl}/api/issues/srv-2/claim`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ directory: repoDir }),
    });
    assert.equal(claimed.status, 200);
    assert.equal(((await claimed.json()) as IssueResponse).issue.status, 'in_progress');

    const closed = await fetch(`${baseUrl}/api/issues/srv-2/close`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ directory: repoDir, reason: 'Done' }),
    });
    assert.equal(closed.status, 200);
    assert.equal(((await closed.json()) as IssueResponse).issue.status, 'closed');

    const reopened = await fetch(`${baseUrl}/api/issues/srv-2/reopen`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ directory: repoDir, reason: 'More work' }),
    });
    assert.equal(reopened.status, 200);
    assert.equal(((await reopened.json()) as IssueResponse).issue.status, 'open');
  });

  it('returns 400 on invalid priority query and 404 on unknown route', async () => {
    const bad = await fetch(`${baseUrl}/api/issues?directory=${encodeURIComponent(repoDir)}&priority=9`, {
      headers: authHeaders,
    });
    assert.equal(bad.status, 400);

    const unknown = await fetch(`${baseUrl}/api/nope`, { headers: authHeaders });
    assert.equal(unknown.status, 404);
  });
});
