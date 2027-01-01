import {
  mountBanner,
  mountButton,
  mountEmpty,
  mountList,
  mountSearchField,
  mountSelect,
  mountSpinner,
  mountTabs,
  type Handle,
  type Tone,
} from '@openchamber/sdk/ui';
import { formatPriority, formatStatusLabel, formatTypeLabel } from '../../shared/format.ts';
import { BEAD_PRIORITIES, BEAD_TYPES, type BeadViewFilter } from '../../shared/types.ts';
import { filterIssuesLocally, type PanelState } from '../state.ts';

export type ListViewActions = {
  onNew: () => void;
  onRefresh: () => void;
  onChangeView: (view: BeadViewFilter) => void;
  onChangeType: (type: string) => void;
  onChangePriority: (priority: string) => void;
  onChangeSearch: (query: string) => void;
  onSelectIssue: (id: string) => void;
  onCopyBdInit: () => void;
};

function statusTone(status: string): Tone {
  switch (status) {
    case 'in_progress':
      return 'info';
    case 'blocked':
      return 'error';
    case 'deferred':
      return 'warning';
    case 'closed':
      return 'success';
    default:
      return 'neutral';
  }
}

export function mountListView(
  container: HTMLElement,
  state: PanelState,
  actions: ListViewActions,
): () => void {
  const handles: Handle<unknown>[] = [];
  const track = <T extends Handle<unknown>>(h: T): T => {
    handles.push(h);
    return h;
  };

  const shell = document.createElement('div');
  shell.className = 'ocbd-shell';
  container.appendChild(shell);

  // Header
  const header = document.createElement('div');
  header.className = 'ocbd-header';
  const headerLeft = document.createElement('div');
  headerLeft.className = 'ocbd-header-left';
  const title = document.createElement('div');
  title.className = 'ocbd-title';
  title.textContent = state.workspace?.workspace?.prefix
    ? `Beads · ${state.workspace.workspace.prefix}`
    : 'Beads';
  headerLeft.appendChild(title);
  const headerRight = document.createElement('div');
  headerRight.className = 'ocbd-header-right';
  header.append(headerLeft, headerRight);
  shell.appendChild(header);

  track(
    mountButton(headerRight, {
      label: 'Refresh',
      variant: 'ghost',
      size: 'xs',
      loading: state.workspaceLoading || state.issuesLoading,
      onClick: actions.onRefresh,
    }) as Handle<unknown>,
  );

  const canCreate = Boolean(state.directory && state.workspace?.initialized && !state.workspaceError);
  if (canCreate) {
    track(
      mountButton(headerRight, {
        label: 'New',
        variant: 'default',
        size: 'xs',
        onClick: actions.onNew,
      }) as Handle<unknown>,
    );
  }

  // Degraded states
  if (!state.directory) {
    const body = document.createElement('div');
    body.className = 'ocbd-scroll';
    track(
      mountEmpty(body, {
        title: 'No project open',
        body: 'Open a project folder in OpenChamber to browse and manage its Beads issues.',
      }) as Handle<unknown>,
    );
    shell.appendChild(body);
    return () => {
      for (const h of handles) h.dispose();
      shell.remove();
    };
  }

  if (state.workspaceLoading && !state.workspace && !state.workspaceError) {
    const center = document.createElement('div');
    center.className = 'ocbd-center';
    track(mountSpinner(center, { label: 'Checking Beads workspace…' }) as Handle<unknown>);
    shell.appendChild(center);
    return () => {
      for (const h of handles) h.dispose();
      shell.remove();
    };
  }

  if (state.workspaceError) {
    const body = document.createElement('div');
    body.className = 'ocbd-scroll';
    const titleText =
      state.workspaceError.code === 'NO_SERVICE'
        ? 'Approval needed'
        : state.workspaceError.code === 'DISABLED'
          ? 'Extension paused'
          : 'Beads service unavailable';
    track(
      mountEmpty(body, {
        title: titleText,
        body: state.workspaceError.message,
        action: { label: 'Retry', onClick: actions.onRefresh },
      }) as Handle<unknown>,
    );
    shell.appendChild(body);
    return () => {
      for (const h of handles) h.dispose();
      shell.remove();
    };
  }

  if (state.workspace && !state.workspace.bdAvailable) {
    const body = document.createElement('div');
    body.className = 'ocbd-scroll';
    track(
      mountEmpty(body, {
        title: 'bd CLI not found',
        body:
          state.workspace.errorMessage ??
          'Install the Beads CLI (bd) and ensure it is available on PATH, then click Retry.',
        action: { label: 'Retry', onClick: actions.onRefresh },
      }) as Handle<unknown>,
    );
    shell.appendChild(body);
    return () => {
      for (const h of handles) h.dispose();
      shell.remove();
    };
  }

  if (state.workspace && !state.workspace.initialized) {
    const body = document.createElement('div');
    body.className = 'ocbd-scroll';
    track(
      mountEmpty(body, {
        title: 'Beads not initialized',
        body:
          state.workspace.errorMessage ??
          'This project does not have a .beads/ directory yet. Run `bd init` in the project root to start tracking issues.',
        action: { label: 'Copy bd init', onClick: actions.onCopyBdInit },
      }) as Handle<unknown>,
    );
    shell.appendChild(body);
    return () => {
      for (const h of handles) h.dispose();
      shell.remove();
    };
  }

  // Filter toolbar
  const toolbar = document.createElement('div');
  toolbar.className = 'ocbd-toolbar';
  shell.appendChild(toolbar);

  const tabsWrap = document.createElement('div');
  tabsWrap.className = 'ocbd-tabs-wrap';
  toolbar.appendChild(tabsWrap);

  track(
    mountTabs(tabsWrap, {
      items: [
        { id: 'ready', label: 'Ready' },
        { id: 'open', label: 'Open' },
        { id: 'in_progress', label: 'Active' },
        { id: 'closed', label: 'Closed' },
        { id: 'all', label: 'All' },
      ],
      activeId: state.viewFilter,
      onChange: (id) => actions.onChangeView(id as BeadViewFilter),
    }) as Handle<unknown>,
  );

  let searchHandle: ReturnType<typeof mountSearchField> | null = null;
  const listWrap = document.createElement('div');
  listWrap.className = 'ocbd-list-scroll';

  let listHandle: ReturnType<typeof mountList> | null = null;
  const renderItems = (query: string): void => {
    const filtered = filterIssuesLocally(state.issues, query);
    const items = filtered.map((issue) => {
      const metaParts = [formatPriority(issue.priority), formatTypeLabel(issue.issueType)];
      if (issue.assignee) metaParts.push(`@${issue.assignee}`);
      if (issue.labels.length > 0) metaParts.push(issue.labels.join(', '));
      return {
        id: issue.id,
        title: issue.title,
        leading: issue.id,
        subtitle: metaParts.join(' · '),
        badge: {
          label: formatStatusLabel(issue.status),
          tone: statusTone(issue.status),
        },
      };
    });

    if (listHandle) {
      listHandle.update({
        items,
        selectedId: state.selectedId,
        emptyText: query.trim()
          ? 'No beads match your search.'
          : state.viewFilter === 'ready'
            ? 'No unblocked ready beads.'
            : 'No beads found for this filter.',
      });
    } else {
      listHandle = mountList(listWrap, {
        items,
        selectedId: state.selectedId,
        ariaLabel: 'Beads issues',
        emptyText: query.trim()
          ? 'No beads match your search.'
          : state.viewFilter === 'ready'
            ? 'No unblocked ready beads.'
            : 'No beads found for this filter.',
        onSelect: actions.onSelectIssue,
      });
      track(listHandle as Handle<unknown>);
    }
  };

  searchHandle = mountSearchField(toolbar, {
    value: state.searchQuery,
    placeholder: 'Search ID, title, label, assignee…',
    label: 'Search beads',
    onChange: (value) => {
      searchHandle?.update({ value });
      actions.onChangeSearch(value);
      renderItems(value);
    },
  });
  track(searchHandle as Handle<unknown>);

  const filtersRow = document.createElement('div');
  filtersRow.className = 'ocbd-filters-row';
  toolbar.appendChild(filtersRow);

  track(
    mountSelect(filtersRow, {
      value: state.typeFilter,
      label: 'Type',
      options: [
        { id: 'all', label: 'All types' },
        ...BEAD_TYPES.map((type) => ({ id: type, label: formatTypeLabel(type) })),
      ],
      onChange: actions.onChangeType,
    }) as Handle<unknown>,
  );

  track(
    mountSelect(filtersRow, {
      value: state.priorityFilter,
      label: 'Priority',
      options: [
        { id: 'all', label: 'All priorities' },
        ...BEAD_PRIORITIES.map((p) => ({ id: String(p), label: formatPriority(p) })),
      ],
      onChange: actions.onChangePriority,
    }) as Handle<unknown>,
  );

  if (state.issuesError) {
    const bannerWrap = document.createElement('div');
    bannerWrap.className = 'ocbd-banner-wrap';
    track(
      mountBanner(bannerWrap, {
        tone: 'error',
        title: 'Failed to load beads',
        body: state.issuesError,
        action: { label: 'Retry', onClick: actions.onRefresh },
      }) as Handle<unknown>,
    );
    shell.appendChild(bannerWrap);
  }

  shell.appendChild(listWrap);

  if (state.issuesLoading && state.issues.length === 0) {
    const center = document.createElement('div');
    center.className = 'ocbd-center';
    track(mountSpinner(center, { label: 'Loading beads…' }) as Handle<unknown>);
    listWrap.appendChild(center);
  } else {
    renderItems(state.searchQuery);
  }

  return () => {
    for (const h of handles) h.dispose();
    shell.remove();
  };
}
