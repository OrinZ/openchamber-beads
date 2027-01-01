import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { after, before, describe, it } from 'node:test';
import { BdClient } from '../src/service/bd-client.ts';
import { BdServiceError, createSpawnBdRunner } from '../src/service/bd-runner.ts';

const execFileAsync = promisify(execFile);

describe('BdClient real bd CLI integration', () => {
  let repoDir = '';
  let bdAvailable = false;
  let client: BdClient;

  before(async () => {
    const runner = createSpawnBdRunner();
    const version = await runner.run(['--version']);
    bdAvailable = !version.enoent && version.exitCode === 0;
    if (!bdAvailable) return;

    repoDir = await mkdtemp(join(tmpdir(), 'ocbd-int-'));
    await execFileAsync('git', ['init'], { cwd: repoDir, windowsHide: true });
    await execFileAsync('bd', ['init', '--prefix', 'testbd'], { cwd: repoDir, windowsHide: true });
    client = new BdClient({ runner });
  });

  after(async () => {
    if (repoDir) {
      await rm(repoDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(
        () => {
          // On Windows embedded Dolt may briefly retain a lock handle after bd exits.
        },
      );
    }
  });

  it('exercises workspace detection, full CRUD, structured fields, conflict check, and transitions', async (t) => {
    if (!bdAvailable) {
      t.skip('bd CLI is not available on PATH');
      return;
    }

    const ws = await client.getWorkspaceStatus(repoDir, true);
    assert.equal(ws.bdAvailable, true);
    assert.equal(ws.initialized, true);
    assert.equal(ws.workspace?.prefix, 'testbd');

    const created = await client.createIssue({
      directory: repoDir,
      title: 'Integration test bead',
      issueType: 'feature',
      priority: 1,
      labels: ['mvp', 'integration'],
      description: 'Initial description',
      design: 'Initial design',
      acceptanceCriteria: '- Field persists',
      notes: 'Initial note',
    });
    assert.ok(created.id.startsWith('testbd-'));
    assert.equal(created.description, 'Initial description');
    assert.equal(created.design, 'Initial design');
    assert.equal(created.acceptanceCriteria, '- Field persists');
    assert.equal(created.notes, 'Initial note');
    assert.deepEqual([...created.labels].sort(), ['integration', 'mvp']);

    const ready = await client.listIssues({ directory: repoDir, view: 'ready' });
    assert.ok(ready.some((item) => item.id === created.id));

    const open = await client.listIssues({ directory: repoDir, view: 'open' });
    assert.ok(open.some((item) => item.id === created.id));

    // Update structured fields and replace labels
    const updated = await client.updateIssue(created.id, {
      directory: repoDir,
      expectedUpdatedAt: created.updatedAt,
      title: 'Updated integration bead',
      description: 'Updated description',
      design: 'Updated design',
      acceptanceCriteria: '- Updated criteria',
      notes: 'Updated note',
      labels: ['updated'],
    });
    assert.equal(updated.title, 'Updated integration bead');
    assert.equal(updated.description, 'Updated description');
    assert.equal(updated.design, 'Updated design');
    assert.equal(updated.acceptanceCriteria, '- Updated criteria');
    assert.equal(updated.notes, 'Updated note');
    assert.deepEqual(updated.labels, ['updated']);

    // Optimistic concurrency conflict check
    await assert.rejects(
      client.updateIssue(created.id, {
        directory: repoDir,
        expectedUpdatedAt: '2000-01-01T00:00:00Z',
        title: 'Should conflict',
      }),
      (err: unknown) => {
        assert.ok(err instanceof BdServiceError);
        assert.equal(err.code, 'CONFLICT');
        assert.equal(err.statusCode, 409);
        assert.equal(err.current?.id, created.id);
        return true;
      },
    );

    // Clear description and labels
    const cleared = await client.updateIssue(created.id, {
      directory: repoDir,
      force: true,
      description: '',
      labels: [],
    });
    assert.equal(cleared.description, '');
    assert.deepEqual(cleared.labels, []);

    // Claim -> Close -> Reopen
    const claimed = await client.claimIssue(repoDir, created.id);
    assert.equal(claimed.status, 'in_progress');

    const closed = await client.closeIssue(repoDir, created.id, 'Finished test');
    assert.equal(closed.status, 'closed');

    const reopened = await client.reopenIssue(repoDir, created.id, 'Re-verify');
    assert.equal(reopened.status, 'open');
  });

  it('reports NOT_INITIALIZED for a folder without .beads/', async (t) => {
    if (!bdAvailable) {
      t.skip('bd CLI is not available on PATH');
      return;
    }

    const emptyDir = await mkdtemp(join(tmpdir(), 'ocbd-empty-'));
    try {
      const ws = await client.getWorkspaceStatus(emptyDir, true);
      assert.equal(ws.bdAvailable, true);
      assert.equal(ws.initialized, false);
      assert.equal(ws.errorCode, 'NOT_INITIALIZED');
    } finally {
      await rm(emptyDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(
        () => {
          // Ignore transient Windows handle locks on temp folder cleanup.
        },
      );
    }
  });
});
