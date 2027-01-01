import type { BeadDetail, BeadSummary } from './types.ts';

export const BEAD_URL_PREFIX = 'beads://issue/';
export const DEFAULT_ATTACH_CONTEXT_MAX = 16_000;

export function beadUrl(id: string): string {
  return `${BEAD_URL_PREFIX}${encodeURIComponent(id.trim())}`;
}

export function parseBeadIdFromUrl(url: string): string | null {
  if (!url.startsWith(BEAD_URL_PREFIX)) return null;
  const raw = url.slice(BEAD_URL_PREFIX.length);
  if (!raw) return null;
  try {
    const decoded = decodeURIComponent(raw).trim();
    return decoded.length > 0 ? decoded : null;
  } catch {
    return null;
  }
}

export function formatPriority(priority: number): string {
  const clamped = Math.max(0, Math.min(4, Math.trunc(priority)));
  return `P${clamped}`;
}

export function formatStatusLabel(status: string): string {
  switch (status) {
    case 'open':
      return 'Open';
    case 'in_progress':
      return 'In Progress';
    case 'blocked':
      return 'Blocked';
    case 'deferred':
      return 'Deferred';
    case 'closed':
      return 'Closed';
    default:
      return status
        .split(/[_-]+/)
        .filter(Boolean)
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(' ');
  }
}

export function formatTypeLabel(issueType: string): string {
  if (!issueType) return 'Task';
  return issueType
    .split(/[_-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function parseLabelsInput(raw: string): string[] {
  const seen = new Set<string>();
  const labels: string[] = [];
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    labels.push(trimmed);
  }
  return labels;
}

export function buildWorktreeBranchName(
  bead: Pick<BeadSummary, 'id' | 'title'>,
): string {
  const safeId = bead.id
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');

  const slug = bead.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36)
    .replace(/-+$/g, '');

  const combined = slug ? `${safeId}-${slug}` : safeId;
  return (combined || 'bead-work')
    .slice(0, 60)
    .replace(/-+$/g, '');
}

export function formatBeadContext(
  bead: BeadDetail,
  maxChars = DEFAULT_ATTACH_CONTEXT_MAX,
): string {
  const sections: string[] = [];

  sections.push(`# [${bead.id}] ${bead.title}`);

  const metaParts = [
    `Status: ${formatStatusLabel(bead.status)}`,
    `Type: ${formatTypeLabel(bead.issueType)}`,
    `Priority: ${formatPriority(bead.priority)}`,
  ];
  if (bead.assignee) metaParts.push(`Assignee: ${bead.assignee}`);
  if (bead.labels.length > 0) metaParts.push(`Labels: ${bead.labels.join(', ')}`);
  if (bead.parentId) metaParts.push(`Parent: ${bead.parentId}`);
  sections.push(metaParts.join(' | '));

  if (bead.description.trim()) {
    sections.push(`## Description\n${bead.description.trim()}`);
  }
  if (bead.design.trim()) {
    sections.push(`## Design\n${bead.design.trim()}`);
  }
  if (bead.acceptanceCriteria.trim()) {
    sections.push(`## Acceptance Criteria\n${bead.acceptanceCriteria.trim()}`);
  }
  if (bead.notes.trim()) {
    sections.push(`## Notes\n${bead.notes.trim()}`);
  }
  if (bead.dependencies.length > 0) {
    const depLines = bead.dependencies.map(
      (dep) =>
        `- (${dep.dependencyType}) ${dep.id}${dep.title ? `: ${dep.title}` : ''}${dep.status ? ` [${dep.status}]` : ''}`,
    );
    sections.push(`## Dependencies\n${depLines.join('\n')}`);
  }
  if (bead.dependents.length > 0) {
    const depLines = bead.dependents.map(
      (dep) =>
        `- (${dep.dependencyType}) ${dep.id}${dep.title ? `: ${dep.title}` : ''}${dep.status ? ` [${dep.status}]` : ''}`,
    );
    sections.push(`## Dependents\n${depLines.join('\n')}`);
  }

  const full = sections.join('\n\n');
  if (full.length <= maxChars) return full;

  const suffix = '\n\n…(truncated)';
  const keep = Math.max(0, maxChars - suffix.length);
  return `${full.slice(0, keep).trimEnd()}${suffix}`;
}
