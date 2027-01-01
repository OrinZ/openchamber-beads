import type {
  GuestProject,
  GuestSessionRecord,
  GuestWorktree,
  SessionSnapshot,
} from '@openchamber/sdk';
import { beadUrl, parseLabelsInput } from '../shared/format.ts';
import type {
  BeadDetail,
  BeadPriority,
  BeadSummary,
  BeadViewFilter,
  WorkspaceStatusResponse,
} from '../shared/types.ts';
import type { PanelApiErrorCode } from './api.ts';

export type PanelMode = 'list' | 'detail' | 'create' | 'edit';

export type BeadDraft = {
  title: string;
  issueType: string;
  priority: BeadPriority;
  status: string;
  assignee: string;
  labelsInput: string;
  description: string;
  design: string;
  acceptanceCriteria: string;
  notes: string;
};

export type PanelErrorState = {
  code: PanelApiErrorCode;
  message: string;
};

export type PanelState = {
  directory: string | null;
  projectId: string | null;
  session: SessionSnapshot | null;
  supportsSessionLinks: boolean;
  workspace: WorkspaceStatusResponse | null;
  workspaceError: PanelErrorState | null;
  workspaceLoading: boolean;

  mode: PanelMode;
  viewFilter: BeadViewFilter;
  typeFilter: string;
  priorityFilter: string;
  searchQuery: string;

  issues: BeadSummary[];
  issuesLoading: boolean;
  issuesError: string | null;

  selectedId: string | null;
  selectedBead: BeadDetail | null;
  detailLoading: boolean;
  detailError: string | null;

  editingOriginal: BeadDetail | null;
  draft: BeadDraft | null;
  saving: boolean;
  saveError: string | null;
  conflictBead: BeadDetail | null;

  sessions: GuestSessionRecord[];
};

export function createInitialState(): PanelState {
  return {
    directory: null,
    projectId: null,
    session: null,
    supportsSessionLinks: false,
    workspace: null,
    workspaceError: null,
    workspaceLoading: false,
    mode: 'list',
    viewFilter: 'open',
    typeFilter: 'all',
    priorityFilter: 'all',
    searchQuery: '',
    issues: [],
    issuesLoading: false,
    issuesError: null,
    selectedId: null,
    selectedBead: null,
    detailLoading: false,
    detailError: null,
    editingOriginal: null,
    draft: null,
    saving: false,
    saveError: null,
    conflictBead: null,
    sessions: [],
  };
}

export function normalizeDirPath(dir: string): string {
  const normalized = dir.replace(/\\/g, '/').replace(/\/+$/, '');
  // Case-insensitive comparison works safely across Windows drive letters.
  return /^[a-zA-Z]:/.test(normalized) ? normalized.toLowerCase() : normalized;
}

export function pathMatchesOrIsInside(candidate: string, root: string): boolean {
  const c = normalizeDirPath(candidate);
  const r = normalizeDirPath(root);
  if (!c || !r) return false;
  return c === r || c.startsWith(`${r}/`);
}

export function matchProjectForDirectory(
  directory: string | null,
  projects: readonly GuestProject[],
  worktreesByProject: ReadonlyMap<string, readonly GuestWorktree[]>,
): GuestProject | null {
  if (!directory) return null;

  let best: { project: GuestProject; len: number } | null = null;

  for (const project of projects) {
    if (pathMatchesOrIsInside(directory, project.directory)) {
      const len = normalizeDirPath(project.directory).length;
      if (!best || len > best.len) {
        best = { project, len };
      }
    }
    const worktrees = worktreesByProject.get(project.id) ?? [];
    for (const wt of worktrees) {
      if (pathMatchesOrIsInside(directory, wt.directory)) {
        const len = normalizeDirPath(wt.directory).length;
        if (!best || len > best.len) {
          best = { project, len };
        }
      }
    }
  }

  return best?.project ?? null;
}

export function getLinkedSessionsForBead(
  sessions: readonly GuestSessionRecord[],
  beadId: string,
): GuestSessionRecord[] {
  const targetUrl = beadUrl(beadId);
  return sessions
    .filter((session) => {
      if (session.items.some((item) => item.id === beadId)) return true;
      if (session.links?.some((link) => link.url === targetUrl)) return true;
      return false;
    })
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export function filterIssuesLocally(
  issues: readonly BeadSummary[],
  searchQuery: string,
): BeadSummary[] {
  const query = searchQuery.trim().toLowerCase();
  if (!query) return [...issues];
  return issues.filter((issue) => {
    if (issue.id.toLowerCase().includes(query)) return true;
    if (issue.title.toLowerCase().includes(query)) return true;
    if (issue.assignee?.toLowerCase().includes(query)) return true;
    if (issue.labels.some((label) => label.toLowerCase().includes(query))) return true;
    return false;
  });
}

export function createEmptyDraft(): BeadDraft {
  return {
    title: '',
    issueType: 'task',
    priority: 2,
    status: 'open',
    assignee: '',
    labelsInput: '',
    description: '',
    design: '',
    acceptanceCriteria: '',
    notes: '',
  };
}

export function draftFromBead(bead: BeadDetail): BeadDraft {
  return {
    title: bead.title,
    issueType: bead.issueType,
    priority: bead.priority,
    status: bead.status,
    assignee: bead.assignee ?? '',
    labelsInput: bead.labels.join(', '),
    description: bead.description,
    design: bead.design,
    acceptanceCriteria: bead.acceptanceCriteria,
    notes: bead.notes,
  };
}

export function isDraftDirty(draft: BeadDraft | null, original: BeadDetail | null): boolean {
  if (!draft) return false;
  const base = original ? draftFromBead(original) : createEmptyDraft();
  return (
    draft.title !== base.title ||
    draft.issueType !== base.issueType ||
    draft.priority !== base.priority ||
    draft.status !== base.status ||
    draft.assignee !== base.assignee ||
    parseLabelsInput(draft.labelsInput).join('\0') !==
      parseLabelsInput(base.labelsInput).join('\0') ||
    draft.description !== base.description ||
    draft.design !== base.design ||
    draft.acceptanceCriteria !== base.acceptanceCriteria ||
    draft.notes !== base.notes
  );
}
