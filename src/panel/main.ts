import {
  connectHost,
  isGuestAttachItem,
  type GuestProject,
  type GuestSessionRecord,
  type GuestWorktree,
} from '@openchamber/sdk';
import { applyHostReady } from '@openchamber/sdk/ui';
import {
  beadUrl,
  buildWorktreeBranchName,
  formatBeadContext,
  parseLabelsInput,
} from '../shared/format.ts';
import type { BeadDetail } from '../shared/types.ts';
import { BeadsPanelApi, PanelApiError } from './api.ts';
import {
  createEmptyDraft,
  createInitialState,
  draftFromBead,
  matchProjectForDirectory,
} from './state.ts';
import { injectPanelStyles } from './styles.ts';
import { mountDetailView } from './views/detail-view.ts';
import { mountEditorView } from './views/editor-view.ts';
import { mountListView } from './views/list-view.ts';

const appRoot = document.getElementById('app');
if (!appRoot) {
  throw new Error('Missing #app root element.');
}

injectPanelStyles(document);

const host = connectHost();
const api = new BeadsPanelApi(host);
const state = createInitialState();

let projects: GuestProject[] = [];
const worktreesByProject = new Map<string, GuestWorktree[]>();
let unsubscribeSessions: (() => void) | null = null;
let subscribedProjectId: string | null = null;
let workspaceRequestSeq = 0;
let listRequestSeq = 0;
let detailRequestSeq = 0;
let disposeCurrentView: (() => void) | null = null;

function render(): void {
  if (disposeCurrentView) {
    disposeCurrentView();
    disposeCurrentView = null;
  }
  appRoot!.replaceChildren();

  if (state.mode === 'list') {
    disposeCurrentView = mountListView(appRoot!, state, {
      onNew: () => {
        state.mode = 'create';
        state.editingOriginal = null;
        state.draft = createEmptyDraft();
        state.saveError = null;
        state.conflictBead = null;
        render();
      },
      onRefresh: () => {
        void refreshAll(true);
      },
      onChangeView: (view) => {
        state.viewFilter = view;
        void loadIssues();
      },
      onChangeType: (type) => {
        state.typeFilter = type;
        void loadIssues();
      },
      onChangePriority: (priority) => {
        state.priorityFilter = priority;
        void loadIssues();
      },
      onChangeSearch: (query) => {
        state.searchQuery = query;
      },
      onSelectIssue: (id) => {
        void openDetail(id);
      },
      onCopyBdInit: () => {
        void host.writeClipboard('bd init').then(
          () => host.toast({ kind: 'success', message: 'Copied `bd init` to clipboard.' }),
          () => host.toast({ kind: 'error', message: 'Could not copy to clipboard.' }),
        );
      },
    });
    return;
  }

  if (state.mode === 'detail') {
    disposeCurrentView = mountDetailView(appRoot!, state, {
      onBack: () => {
        state.mode = 'list';
        state.detailError = null;
        render();
      },
      onRefresh: () => {
        if (state.selectedId) {
          void openDetail(state.selectedId);
        }
      },
      onEdit: (bead) => {
        state.mode = 'edit';
        state.editingOriginal = bead;
        state.draft = draftFromBead(bead);
        state.saveError = null;
        state.conflictBead = null;
        render();
      },
      onCopyId: async (id) => {
        await host.writeClipboard(id);
      },
      onClaim: async (id) => {
        await runDetailMutation(() => api.claimIssue(state.directory!, id), `Claimed ${id}.`);
      },
      onClose: async (id, reason) => {
        await runDetailMutation(() => api.closeIssue(state.directory!, id, reason), `Closed ${id}.`);
      },
      onReopen: async (id, reason) => {
        await runDetailMutation(() => api.reopenIssue(state.directory!, id, reason), `Reopened ${id}.`);
      },
      onAttach: async (bead) => {
        await attachBead(bead);
      },
      onStartSession: async (bead, mode) => {
        await startSessionForBead(bead, mode);
      },
      onLinkSession: async (bead) => {
        await linkActiveSession(bead);
      },
      onUnlinkSession: async (session, bead) => {
        await unlinkSession(session, bead);
      },
      onOpenSession: async (sessionId) => {
        try {
          await host.openSession(sessionId);
        } catch (error) {
          void host.toast({
            kind: 'error',
            message: error instanceof Error ? error.message : 'Could not open session.',
          });
        }
      },
      onSelectDependency: (id) => {
        void openDetail(id);
      },
      onOpenUrl: (url) => {
        void host.openUrl(url);
      },
    });
    return;
  }

  disposeCurrentView = mountEditorView(appRoot!, state, {
    onChangeDraft: (draft) => {
      state.draft = draft;
    },
    onSave: async (options) => {
      await saveDraft(options?.force === true);
    },
    onCancel: () => {
      state.saveError = null;
      state.conflictBead = null;
      if (state.mode === 'edit' && state.selectedBead) {
        state.mode = 'detail';
      } else {
        state.mode = 'list';
      }
      state.draft = null;
      state.editingOriginal = null;
      render();
    },
    onReloadLatest: (latest) => {
      state.selectedBead = latest;
      state.editingOriginal = latest;
      state.draft = draftFromBead(latest);
      state.conflictBead = null;
      state.saveError = null;
      render();
    },
    onOpenUrl: (url) => {
      void host.openUrl(url);
    },
  });
}

async function runDetailMutation(
  fn: () => Promise<BeadDetail>,
  successMessage: string,
): Promise<void> {
  try {
    const updated = await fn();
    state.selectedBead = updated;
    state.selectedId = updated.id;
    state.detailError = null;
    void host.toast({ kind: 'success', message: successMessage });
    void loadIssues(false);
    render();
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Action failed.';
    void host.toast({ kind: 'error', message });
  }
}

async function attachBead(bead: BeadDetail): Promise<void> {
  try {
    await host.attach({
      providerId: 'beads',
      id: bead.id,
      title: bead.title,
      url: beadUrl(bead.id),
      kind: 'issue',
      text: formatBeadContext(bead),
      author: bead.assignee,
      data: {
        id: bead.id,
        status: bead.status,
        priority: bead.priority,
        issueType: bead.issueType,
      },
    });
    void host.toast({ kind: 'success', message: `Attached ${bead.id} to chat.` });
  } catch (error) {
    void host.toast({
      kind: 'error',
      message: error instanceof Error ? error.message : 'Failed to attach bead.',
    });
  }
}

async function startSessionForBead(
  bead: BeadDetail,
  mode: 'current' | 'worktree',
): Promise<void> {
  try {
    const result = await host.startSession({
      providerId: 'beads',
      id: bead.id,
      title: bead.title,
      url: beadUrl(bead.id),
      kind: 'issue',
      text: formatBeadContext(bead),
      author: bead.assignee,
      projectId: state.projectId ?? undefined,
      navigation: 'open',
      worktree:
        mode === 'worktree'
          ? { kind: 'new', name: buildWorktreeBranchName(bead) }
          : false,
      data: {
        id: bead.id,
        status: bead.status,
        priority: bead.priority,
        issueType: bead.issueType,
      },
    });

    if (result.sessionId === null) {
      void host.toast({
        kind: 'error',
        message: `Worktree "${result.worktree.name}" was created, but session start failed (${result.failure}). Avoid retrying immediately to prevent creating a duplicate worktree.`,
        persistent: true,
      });
      return;
    }

    if (result.linked === false) {
      void host.toast({
        kind: 'info',
        message: `Started session for ${bead.id}, though saving the bead link failed.`,
      });
    } else if (result.sent === 'no-model' || result.sent === 'failed') {
      void host.toast({
        kind: 'info',
        message: `Session created for ${bead.id}, but the initial prompt was not sent (${result.sent}).`,
      });
    } else {
      void host.toast({
        kind: 'success',
        message:
          mode === 'worktree'
            ? `Started worktree session for ${bead.id}.`
            : `Started session for ${bead.id}.`,
      });
    }
  } catch (error) {
    void host.toast({
      kind: 'error',
      message: error instanceof Error ? error.message : 'Failed to start session.',
    });
  }
}

async function linkActiveSession(bead: BeadDetail): Promise<void> {
  if (!state.session) return;
  try {
    await host.sessionLink({
      providerId: 'beads',
      id: bead.id,
      title: bead.title,
      url: beadUrl(bead.id),
      kind: 'issue',
      text: formatBeadContext(bead),
      author: bead.assignee,
      ...(state.supportsSessionLinks ? { sessionId: state.session.id } : {}),
      data: {
        id: bead.id,
        status: bead.status,
        priority: bead.priority,
        issueType: bead.issueType,
      },
    });
    void host.toast({ kind: 'success', message: `Linked ${bead.id} to current chat.` });
  } catch (error) {
    void host.toast({
      kind: 'error',
      message: error instanceof Error ? error.message : 'Failed to link bead.',
    });
  }
}

async function unlinkSession(session: GuestSessionRecord, bead: BeadDetail): Promise<void> {
  try {
    await host.sessionUnlink({
      url: beadUrl(bead.id),
      sessionId: session.id,
    });
    void host.toast({ kind: 'success', message: `Unlinked ${bead.id} from session.` });
  } catch (error) {
    void host.toast({
      kind: 'error',
      message: error instanceof Error ? error.message : 'Failed to unlink session.',
    });
  }
}

async function loadWorkspace(forceRefresh = false): Promise<boolean> {
  const seq = ++workspaceRequestSeq;
  const targetDir = state.directory;
  if (!targetDir) {
    state.workspace = null;
    state.workspaceError = null;
    state.workspaceLoading = false;
    render();
    return false;
  }

  state.workspaceLoading = true;
  state.workspaceError = null;
  if (state.mode === 'list') render();

  try {
    const workspace = await api.getWorkspaceStatus(targetDir, forceRefresh);
    if (seq !== workspaceRequestSeq || state.directory !== targetDir) {
      return false;
    }
    state.workspace = workspace;
    state.workspaceLoading = false;
    state.workspaceError = null;
    const ready = workspace.bdAvailable && workspace.initialized;
    if (!ready || state.mode === 'list') {
      render();
    }
    return ready;
  } catch (error) {
    if (seq !== workspaceRequestSeq || state.directory !== targetDir) {
      return false;
    }
    state.workspaceLoading = false;
    if (error instanceof PanelApiError) {
      state.workspaceError = { code: error.code, message: error.message };
    } else {
      state.workspaceError = {
        code: 'REQUEST_FAILED',
        message: error instanceof Error ? error.message : String(error),
      };
    }
    render();
    return false;
  }
}

async function loadIssues(showSpinner = true): Promise<void> {
  if (!state.directory || !state.workspace?.initialized || state.workspaceError) {
    if (state.mode === 'list') render();
    return;
  }

  const seq = ++listRequestSeq;
  if (showSpinner) state.issuesLoading = true;
  state.issuesError = null;
  if (state.mode === 'list') render();

  try {
    const issues = await api.listIssues({
      directory: state.directory,
      view: state.viewFilter,
      type: state.typeFilter !== 'all' ? state.typeFilter : undefined,
      priority: state.priorityFilter !== 'all' ? Number(state.priorityFilter) : undefined,
    });
    if (seq !== listRequestSeq) return;
    state.issues = issues;
    state.issuesLoading = false;
    state.issuesError = null;
    if (state.mode === 'list') render();
  } catch (error) {
    if (seq !== listRequestSeq) return;
    state.issuesLoading = false;
    state.issuesError = error instanceof Error ? error.message : 'Failed to load beads.';
    if (state.mode === 'list') render();
  }
}

async function openDetail(id: string): Promise<void> {
  if (!state.directory) return;
  const seq = ++detailRequestSeq;
  state.selectedId = id;
  state.mode = 'detail';
  state.detailLoading = true;
  state.detailError = null;
  if (state.selectedBead?.id !== id) {
    state.selectedBead = null;
  }
  render();

  try {
    const bead = await api.showIssue(state.directory, id);
    if (seq !== detailRequestSeq) return;
    state.selectedBead = bead;
    state.detailLoading = false;
    state.detailError = null;
    if (state.mode === 'detail') render();
  } catch (error) {
    if (seq !== detailRequestSeq) return;
    state.detailLoading = false;
    state.detailError = error instanceof Error ? error.message : `Failed to load bead ${id}.`;
    if (state.mode === 'detail') render();
  }
}

async function saveDraft(force: boolean): Promise<void> {
  if (!state.directory || !state.draft) return;
  const draft = state.draft;
  const labels = parseLabelsInput(draft.labelsInput);

  state.saving = true;
  state.saveError = null;
  render();

  try {
    let saved: BeadDetail;
    if (state.mode === 'edit' && state.editingOriginal) {
      saved = await api.updateIssue(state.editingOriginal.id, {
        directory: state.directory,
        expectedUpdatedAt: state.editingOriginal.updatedAt || undefined,
        force,
        title: draft.title.trim(),
        status: draft.status,
        issueType: draft.issueType,
        priority: draft.priority,
        assignee: draft.assignee.trim(),
        labels,
        description: draft.description,
        design: draft.design,
        acceptanceCriteria: draft.acceptanceCriteria,
        notes: draft.notes,
      });
      void host.toast({ kind: 'success', message: `Saved ${saved.id}.` });
    } else {
      saved = await api.createIssue({
        directory: state.directory,
        title: draft.title.trim(),
        issueType: draft.issueType,
        priority: draft.priority,
        assignee: draft.assignee.trim() || undefined,
        labels,
        description: draft.description || undefined,
        design: draft.design || undefined,
        acceptanceCriteria: draft.acceptanceCriteria || undefined,
        notes: draft.notes || undefined,
      });
      void host.toast({ kind: 'success', message: `Created ${saved.id}.` });
    }

    state.saving = false;
    state.conflictBead = null;
    state.saveError = null;
    state.draft = null;
    state.editingOriginal = null;
    state.selectedId = saved.id;
    state.selectedBead = saved;
    state.mode = 'detail';
    render();
    void loadIssues(false);
  } catch (error) {
    state.saving = false;
    if (error instanceof PanelApiError && error.code === 'CONFLICT' && error.current) {
      state.conflictBead = error.current;
      state.saveError = null;
    } else {
      state.saveError = error instanceof Error ? error.message : 'Failed to save bead.';
    }
    render();
  }
}

async function refreshAll(forceWorkspace = false): Promise<void> {
  const ready = await loadWorkspace(forceWorkspace);
  if (!ready) return;

  if (state.mode === 'list') {
    await loadIssues();
  } else if (state.mode === 'detail' && state.selectedId) {
    await openDetail(state.selectedId);
    void loadIssues(false);
  } else if (state.mode === 'edit' && state.editingOriginal) {
    // Check for external updates without clobbering the user's draft.
    try {
      const latest = await api.showIssue(state.directory!, state.editingOriginal.id);
      if (latest.updatedAt && latest.updatedAt !== state.editingOriginal.updatedAt) {
        state.conflictBead = latest;
        render();
      }
    } catch {
      // Ignore background conflict check errors
    }
  }
}

async function syncProjectSubscription(): Promise<void> {
  let matched = matchProjectForDirectory(state.directory, projects, worktreesByProject);
  if (!matched && state.directory) {
    for (const project of projects) {
      if (worktreesByProject.has(project.id)) continue;
      try {
        const snap = await host.listWorktrees(project.id);
        worktreesByProject.set(project.id, snap.worktrees);
      } catch {
        // Ignore worktree lookup errors
      }
    }
    matched = matchProjectForDirectory(state.directory, projects, worktreesByProject);
  }

  state.projectId = matched?.id ?? null;

  if (state.projectId === subscribedProjectId) return;
  if (unsubscribeSessions) {
    unsubscribeSessions();
    unsubscribeSessions = null;
  }
  subscribedProjectId = state.projectId;
  state.sessions = [];

  if (!state.projectId) {
    if (state.mode === 'detail') render();
    return;
  }

  try {
    const projectId = state.projectId;
    const unsub = await host.onSessions(projectId, (snapshot) => {
      if (subscribedProjectId !== projectId) return;
      state.sessions = snapshot.sessions;
      if (state.mode === 'detail') render();
    });
    if (subscribedProjectId === projectId) {
      unsubscribeSessions = unsub;
    } else {
      unsub();
    }
  } catch {
    // Sessions subscription requires granted sessions capability
  }
}

let mounted = false;

host.onReady((ctx) => {
  applyHostReady(ctx, document.documentElement);
  state.supportsSessionLinks = Boolean(ctx.features?.sessionLinks);

  if (mounted) return;
  mounted = true;

  state.directory = ctx.directory;
  state.session = ctx.session;

  host.onProjects((snapshot) => {
    projects = snapshot.projects;
    void syncProjectSubscription();
  }).catch(() => {
    // Ignore if sessions grant missing
  });

  host.onDirectory((directory) => {
    const changed = directory !== state.directory;
    state.directory = directory;
    if (changed) {
      workspaceRequestSeq += 1;
      listRequestSeq += 1;
      detailRequestSeq += 1;
      state.workspace = null;
      state.workspaceError = null;
      state.workspaceLoading = false;
      state.mode = 'list';
      state.selectedId = null;
      state.selectedBead = null;
      state.editingOriginal = null;
      state.draft = null;
      state.conflictBead = null;
      state.detailError = null;
      state.saveError = null;
      state.issues = [];
      state.issuesError = null;
      state.issuesLoading = false;
      render();
      void syncProjectSubscription();
      void refreshAll(true);
    }
  });

  host.onSession((session) => {
    state.session = session;
    if (state.mode === 'detail') render();
  });

  host.onSessionLifecycle((event) => {
    if (event.phase === 'completed' && state.workspace?.initialized) {
      void refreshAll(false);
    }
  });

  host.onItem((item) => {
    if (item && isGuestAttachItem(item) && item.providerId === 'beads' && item.id) {
      void (async () => {
        if (!state.workspace?.initialized) {
          const ready = await loadWorkspace(false);
          if (!ready) return;
        }
        await openDetail(item.id);
      })();
    }
  });

  render();
  void syncProjectSubscription();
  if (state.directory) {
    void refreshAll(false);
  }
});
