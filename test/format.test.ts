import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  beadUrl,
  buildWorktreeBranchName,
  formatBeadContext,
  formatPriority,
  formatStatusLabel,
  formatTypeLabel,
  parseBeadIdFromUrl,
  parseLabelsInput,
} from '../src/shared/format.ts';
import type { BeadDetail } from '../src/shared/types.ts';

describe('format helpers', () => {
  it('round-trips bead URLs safely', () => {
    const url = beadUrl('ocbd-1a2.3');
    assert.equal(url, 'beads://issue/ocbd-1a2.3');
    assert.equal(parseBeadIdFromUrl(url), 'ocbd-1a2.3');
    assert.equal(parseBeadIdFromUrl('https://example.com/issue/1'), null);
    assert.equal(parseBeadIdFromUrl('beads://issue/'), null);
    assert.equal(parseBeadIdFromUrl('beads://issue/%E0%A4%A'), null);
  });

  it('formats priority, status, and type labels', () => {
    assert.equal(formatPriority(0), 'P0');
    assert.equal(formatPriority(9), 'P4');
    assert.equal(formatPriority(-1), 'P0');
    assert.equal(formatStatusLabel('in_progress'), 'In Progress');
    assert.equal(formatStatusLabel('custom_review'), 'Custom Review');
    assert.equal(formatTypeLabel('feature'), 'Feature');
    assert.equal(formatTypeLabel(''), 'Task');
  });

  it('deduplicates and trims comma-separated labels', () => {
    assert.deepEqual(parseLabelsInput(' ui, backend, , ui , api '), [
      'ui',
      'backend',
      'api',
    ]);
  });

  it('builds git-safe worktree branch names', () => {
    assert.equal(
      buildWorktreeBranchName({ id: 'ocbd-1a2', title: 'Add Right-Hand Rail Panel!' }),
      'ocbd-1a2-add-right-hand-rail-panel',
    );
    const longName = buildWorktreeBranchName({
      id: 'ocbd-999',
      title: 'A very long title that should be safely slugged and clamped without trailing dashes',
    });
    assert.ok(longName.length <= 60);
    assert.ok(!longName.endsWith('-'));
    assert.equal(buildWorktreeBranchName({ id: 'ocbd-1', title: '!!!' }), 'ocbd-1');
  });

  it('formats bead Markdown context and clamps cleanly', () => {
    const bead: BeadDetail = {
      id: 'ocbd-42',
      title: 'Implement host service',
      status: 'in_progress',
      issueType: 'task',
      priority: 1,
      assignee: 'orin',
      labels: ['service', 'mvp'],
      createdAt: '2026-12-30T10:00:00Z',
      updatedAt: '2026-12-30T11:00:00Z',
      parentId: 'ocbd-d0y',
      description: 'Wrap the bd CLI safely.',
      design: 'Serialize per database path.',
      acceptanceCriteria: '- No shell interpolation\n- Tests pass',
      notes: 'Respect repo defaults.',
      dependencies: [
        { id: 'ocbd-1', title: 'Types', status: 'closed', dependencyType: 'blocks' },
      ],
      dependents: [
        { id: 'ocbd-99', title: 'Panel UI', status: 'open', dependencyType: 'blocks' },
      ],
      comments: [],
    };

    const full = formatBeadContext(bead);
    assert.match(full, /# \[ocbd-42\] Implement host service/);
    assert.match(full, /Status: In Progress \| Type: Task \| Priority: P1/);
    assert.match(full, /Assignee: orin/);
    assert.match(full, /Labels: service, mvp/);
    assert.match(full, /## Description\nWrap the bd CLI safely\./);
    assert.match(full, /## Design\nSerialize per database path\./);
    assert.match(full, /## Acceptance Criteria\n- No shell interpolation/);
    assert.match(full, /## Notes\nRespect repo defaults\./);
    assert.match(full, /## Dependencies\n- \(blocks\) ocbd-1: Types \[closed\]/);
    assert.match(full, /## Dependents\n- \(blocks\) ocbd-99: Panel UI \[open\]/);

    const truncated = formatBeadContext(
      { ...bead, description: 'x'.repeat(20_000) },
      500,
    );
    assert.ok(truncated.length <= 500);
    assert.ok(truncated.endsWith('…(truncated)'));
  });
});
