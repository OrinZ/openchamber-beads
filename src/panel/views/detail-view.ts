import type { GuestSessionRecord } from '@openchamber/sdk';
import {
  mountBadge,
  mountBanner,
  mountButton,
  mountEmpty,
  mountMenu,
  mountSeparator,
  mountSpinner,
  mountTextField,
  type Handle,
  type MenuItem,
  type Tone,
} from '@openchamber/sdk/ui';
import {
  beadUrl,
  formatPriority,
  formatStatusLabel,
  formatTypeLabel,
} from '../../shared/format.ts';
import type { BeadDetail } from '../../shared/types.ts';
import { renderSafeMarkdown } from '../markdown.ts';
import { getLinkedSessionsForBead, type PanelState } from '../state.ts';

export type DetailViewActions = {
  onBack: () => void;
  onRefresh: () => void;
  onEdit: (bead: BeadDetail) => void;
  onCopyId: (id: string) => Promise<void>;
  onClaim: (id: string) => Promise<void>;
  onClose: (id: string, reason: string) => Promise<void>;
  onReopen: (id: string, reason: string) => Promise<void>;
  onAttach: (bead: BeadDetail) => Promise<void>;
  onStartSession: (bead: BeadDetail, mode: 'current' | 'worktree') => Promise<void>;
  onLinkSession: (bead: BeadDetail) => Promise<void>;
  onUnlinkSession: (session: GuestSessionRecord, bead: BeadDetail) => Promise<void>;
  onOpenSession: (sessionId: string) => Promise<void>;
  onSelectDependency: (id: string) => void;
  onOpenUrl: (url: string) => void;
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

function priorityTone(priority: number): Tone {
  if (priority === 0) return 'error';
  if (priority === 1) return 'warning';
  if (priority === 2) return 'info';
  return 'neutral';
}

function activityTone(activity: GuestSessionRecord['activity']): Tone {
  switch (activity) {
    case 'running':
    case 'retrying':
      return 'info';
    case 'waiting-permission':
    case 'waiting-question':
      return 'warning';
    case 'idle':
      return 'neutral';
    default:
      return 'neutral';
  }
}

function formatDateShort(iso: string | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function mountDetailView(
  container: HTMLElement,
  state: PanelState,
  actions: DetailViewActions,
): () => void {
  const handles: Handle<unknown>[] = [];
  const cleanups: Array<() => void> = [];
  const track = <T extends Handle<unknown>>(h: T): T => {
    handles.push(h);
    return h;
  };

  let transitionMode: 'close' | 'reopen' | null = null;
  let transitionReason = '';
  let transitionBusy = false;

  const shell = document.createElement('div');
  shell.className = 'ocbd-shell';
  container.appendChild(shell);

  // Header
  const header = document.createElement('div');
  header.className = 'ocbd-header';
  const headerLeft = document.createElement('div');
  headerLeft.className = 'ocbd-header-left';
  const headerRight = document.createElement('div');
  headerRight.className = 'ocbd-header-right';
  header.append(headerLeft, headerRight);
  shell.appendChild(header);

  track(
    mountButton(headerLeft, {
      label: 'Back',
      variant: 'ghost',
      size: 'xs',
      onClick: actions.onBack,
    }) as Handle<unknown>,
  );

  const bead = state.selectedBead;

  if (bead) {
    const idBtn = mountButton(headerLeft, {
      label: bead.id,
      variant: 'ghost',
      size: 'xs',
      onClick: async () => {
        await actions.onCopyId(bead.id);
        idBtn.update({ success: 'Copied' });
        setTimeout(() => idBtn.update({ success: null }), 1400);
      },
    });
    track(idBtn as Handle<unknown>);

    track(
      mountButton(headerRight, {
        label: 'Edit',
        variant: 'secondary',
        size: 'xs',
        onClick: () => actions.onEdit(bead),
      }) as Handle<unknown>,
    );

    const transitionWrap = document.createElement('div');
    transitionWrap.className = 'ocbd-banner-wrap ocbd-hidden';
    const transitionHandles: Handle<unknown>[] = [];
    const renderTransitionBox = (): void => {
      for (const h of transitionHandles) h.dispose();
      transitionHandles.length = 0;
      transitionWrap.replaceChildren();
      if (!transitionMode) {
        transitionWrap.classList.add('ocbd-hidden');
        return;
      }
      transitionWrap.classList.remove('ocbd-hidden');
      const card = document.createElement('div');
      card.className = 'ocbd-card';
      const label = document.createElement('div');
      label.className = 'ocbd-section-title';
      label.textContent = transitionMode === 'close' ? 'Close bead' : 'Reopen bead';
      card.appendChild(label);

      const reasonField = mountTextField(card, {
        value: transitionReason,
        placeholder: 'Optional reason…',
        disabled: transitionBusy,
        onChange: (value) => {
          transitionReason = value;
          reasonField.update({ value });
        },
      });
      transitionHandles.push(reasonField as Handle<unknown>);

      const btns = document.createElement('div');
      btns.className = 'ocbd-actions-row';
      card.appendChild(btns);

      transitionHandles.push(
        mountButton(btns, {
          label: transitionMode === 'close' ? 'Confirm close' : 'Confirm reopen',
          variant: transitionMode === 'close' ? 'destructive-confirm' : 'default',
          size: 'xs',
          loading: transitionBusy,
          onClick: async () => {
            transitionBusy = true;
            renderTransitionBox();
            try {
              if (transitionMode === 'close') {
                await actions.onClose(bead.id, transitionReason);
              } else {
                await actions.onReopen(bead.id, transitionReason);
              }
              transitionMode = null;
              transitionReason = '';
            } finally {
              transitionBusy = false;
              renderTransitionBox();
            }
          },
        }) as Handle<unknown>,
      );

      transitionHandles.push(
        mountButton(btns, {
          label: 'Cancel',
          variant: 'ghost',
          size: 'xs',
          disabled: transitionBusy,
          onClick: () => {
            transitionMode = null;
            transitionReason = '';
            renderTransitionBox();
          },
        }) as Handle<unknown>,
      );

      transitionWrap.appendChild(card);
    };
    cleanups.push(() => {
      for (const h of transitionHandles) h.dispose();
    });

    const menuItems: MenuItem[] = [];
    if (bead.status !== 'in_progress' && bead.status !== 'closed') {
      menuItems.push({ id: 'claim', label: 'Claim (set in progress)' });
    }
    if (bead.status !== 'closed') {
      menuItems.push({ id: 'close', label: 'Close…', destructive: true });
    } else {
      menuItems.push({ id: 'reopen', label: 'Reopen…' });
    }
    menuItems.push({ separator: true });
    menuItems.push({ id: 'refresh', label: 'Refresh' });

    track(
      mountMenu(headerRight, {
        label: 'More',
        variant: 'ghost',
        size: 'xs',
        items: menuItems,
        onSelect: async (id) => {
          if (id === 'claim') {
            await actions.onClaim(bead.id);
          } else if (id === 'close') {
            transitionMode = 'close';
            transitionReason = '';
            renderTransitionBox();
          } else if (id === 'reopen') {
            transitionMode = 'reopen';
            transitionReason = '';
            renderTransitionBox();
          } else if (id === 'refresh') {
            actions.onRefresh();
          }
        },
      }) as Handle<unknown>,
    );

    shell.appendChild(transitionWrap);
  }

  const scroll = document.createElement('div');
  scroll.className = 'ocbd-scroll';
  shell.appendChild(scroll);

  if (state.detailLoading && !bead) {
    const center = document.createElement('div');
    center.className = 'ocbd-center';
    track(mountSpinner(center, { label: 'Loading bead…' }) as Handle<unknown>);
    scroll.appendChild(center);
    return () => {
      for (const fn of cleanups) fn();
      for (const h of handles) h.dispose();
      shell.remove();
    };
  }

  if (state.detailError && !bead) {
    track(
      mountEmpty(scroll, {
        title: 'Could not load bead',
        body: state.detailError,
        action: { label: 'Retry', onClick: actions.onRefresh },
      }) as Handle<unknown>,
    );
    return () => {
      for (const fn of cleanups) fn();
      for (const h of handles) h.dispose();
      shell.remove();
    };
  }

  if (!bead) {
    track(
      mountEmpty(scroll, {
        title: 'Bead not found',
        body: 'Select a bead from the list.',
        action: { label: 'Back to list', onClick: actions.onBack },
      }) as Handle<unknown>,
    );
    return () => {
      for (const fn of cleanups) fn();
      for (const h of handles) h.dispose();
      shell.remove();
    };
  }

  if (state.detailError) {
    track(
      mountBanner(scroll, {
        tone: 'error',
        title: 'Refresh failed',
        body: state.detailError,
        action: { label: 'Retry', onClick: actions.onRefresh },
      }) as Handle<unknown>,
    );
  }

  // Title
  const titleEl = document.createElement('h1');
  titleEl.className = 'ocbd-detail-title';
  titleEl.textContent = bead.title;
  scroll.appendChild(titleEl);

  // Badges
  const badgesRow = document.createElement('div');
  badgesRow.className = 'ocbd-badges';
  track(
    mountBadge(badgesRow, {
      label: formatStatusLabel(bead.status),
      tone: statusTone(bead.status),
    }) as Handle<unknown>,
  );
  track(
    mountBadge(badgesRow, {
      label: formatPriority(bead.priority),
      tone: priorityTone(bead.priority),
    }) as Handle<unknown>,
  );
  track(
    mountBadge(badgesRow, {
      label: formatTypeLabel(bead.issueType),
      tone: 'neutral',
    }) as Handle<unknown>,
  );
  for (const label of bead.labels) {
    const chip = document.createElement('span');
    chip.className = 'ocbd-label-chip';
    chip.textContent = label;
    badgesRow.appendChild(chip);
  }
  scroll.appendChild(badgesRow);

  // Metadata
  const meta = document.createElement('div');
  meta.className = 'ocbd-meta-grid';
  const addMeta = (key: string, value: string): void => {
    const item = document.createElement('span');
    item.className = 'ocbd-meta-item';
    const k = document.createElement('span');
    k.className = 'ocbd-meta-key';
    k.textContent = `${key}:`;
    const v = document.createElement('span');
    v.textContent = value;
    item.append(k, v);
    meta.appendChild(item);
  };
  if (bead.assignee) addMeta('Assignee', bead.assignee);
  if (bead.parentId) addMeta('Parent', bead.parentId);
  if (bead.createdAt) addMeta('Created', formatDateShort(bead.createdAt));
  if (bead.updatedAt) addMeta('Updated', formatDateShort(bead.updatedAt));
  if (bead.closedAt) addMeta('Closed', formatDateShort(bead.closedAt));
  if (meta.childElementCount > 0) scroll.appendChild(meta);

  if (bead.closeReason) {
    track(
      mountBanner(scroll, {
        tone: 'info',
        title: 'Close reason',
        body: bead.closeReason,
      }) as Handle<unknown>,
    );
  }

  // OpenChamber workflow actions
  const actionsRow = document.createElement('div');
  actionsRow.className = 'ocbd-actions-row';
  scroll.appendChild(actionsRow);

  track(
    mountButton(actionsRow, {
      label: 'Attach',
      variant: 'default',
      size: 'sm',
      onClick: () => void actions.onAttach(bead),
    }) as Handle<unknown>,
  );

  track(
    mountMenu(actionsRow, {
      label: 'Start session',
      variant: 'secondary',
      size: 'sm',
      items: [
        { id: 'current', label: 'Start in current directory' },
        { id: 'worktree', label: 'Start in new worktree' },
      ],
      onSelect: (id) => {
        void actions.onStartSession(bead, id === 'worktree' ? 'worktree' : 'current');
      },
    }) as Handle<unknown>,
  );

  const linkedSessions = getLinkedSessionsForBead(state.sessions, bead.id);
  const currentUrl = beadUrl(bead.id);
  const activeSessionLinked = state.session
    ? linkedSessions.some(
        (s) =>
          s.id === state.session?.id &&
          (s.items.some((item) => item.id === bead.id) ||
            Boolean(s.links?.some((link) => link.url === currentUrl))),
      )
    : false;

  if (state.session && !activeSessionLinked) {
    track(
      mountButton(actionsRow, {
        label: 'Link to chat',
        variant: 'outline',
        size: 'sm',
        onClick: () => void actions.onLinkSession(bead),
      }) as Handle<unknown>,
    );
  }

  track(mountSeparator(scroll) as Handle<unknown>);

  // Structured sections
  const renderStructuredSection = (titleText: string, content: string, emptyHint: string): void => {
    const section = document.createElement('div');
    section.className = 'ocbd-section';
    const head = document.createElement('div');
    head.className = 'ocbd-section-head';
    const heading = document.createElement('div');
    heading.className = 'ocbd-section-title';
    heading.textContent = titleText;
    head.appendChild(heading);

    if (!content.trim()) {
      track(
        mountButton(head, {
          label: 'Add',
          variant: 'ghost',
          size: 'xs',
          onClick: () => actions.onEdit(bead),
        }) as Handle<unknown>,
      );
      section.appendChild(head);
      const empty = document.createElement('div');
      empty.className = 'ocbd-empty-inline';
      empty.textContent = emptyHint;
      section.appendChild(empty);
    } else {
      section.appendChild(head);
      const card = document.createElement('div');
      card.className = 'ocbd-card';
      cleanups.push(renderSafeMarkdown(card, content, actions.onOpenUrl));
      section.appendChild(card);
    }
    scroll.appendChild(section);
  };

  renderStructuredSection('Description', bead.description, 'No description yet.');
  renderStructuredSection('Design', bead.design, 'No design notes yet.');
  renderStructuredSection(
    'Acceptance Criteria',
    bead.acceptanceCriteria,
    'No acceptance criteria yet.',
  );
  renderStructuredSection('Notes', bead.notes, 'No notes yet.');

  // Linked Sessions
  track(mountSeparator(scroll) as Handle<unknown>);
  const sessionsSection = document.createElement('div');
  sessionsSection.className = 'ocbd-section';
  const sessionsHead = document.createElement('div');
  sessionsHead.className = 'ocbd-section-head';
  const sessionsTitle = document.createElement('div');
  sessionsTitle.className = 'ocbd-section-title';
  sessionsTitle.textContent = `Linked Sessions (${linkedSessions.length})`;
  sessionsHead.appendChild(sessionsTitle);
  sessionsSection.appendChild(sessionsHead);

  if (linkedSessions.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'ocbd-empty-inline';
    empty.textContent = 'No OpenChamber sessions linked to this bead yet.';
    sessionsSection.appendChild(empty);
  } else {
    for (const session of linkedSessions) {
      const row = document.createElement('div');
      row.className = 'ocbd-link-row';
      const info = document.createElement('div');
      info.className = 'ocbd-link-info';
      const stitle = document.createElement('div');
      stitle.className = 'ocbd-link-title';
      stitle.textContent = session.title || session.id;
      const smeta = document.createElement('div');
      smeta.className = 'ocbd-link-meta';
      const parts = [session.activity.replace(/-/g, ' ')];
      if (session.worktree?.branch) parts.push(session.worktree.branch);
      smeta.textContent = parts.join(' · ');
      info.append(stitle, smeta);

      const act = document.createElement('div');
      act.className = 'ocbd-link-actions';
      track(
        mountBadge(act, {
          label: session.activity === 'running' ? 'Running' : session.activity === 'idle' ? 'Idle' : session.activity,
          tone: activityTone(session.activity),
        }) as Handle<unknown>,
      );
      track(
        mountButton(act, {
          label: 'Open',
          variant: 'outline',
          size: 'xs',
          onClick: () => void actions.onOpenSession(session.id),
        }) as Handle<unknown>,
      );
      if (state.supportsSessionLinks) {
        track(
          mountButton(act, {
            label: 'Unlink',
            variant: 'ghost',
            size: 'xs',
            onClick: () => void actions.onUnlinkSession(session, bead),
          }) as Handle<unknown>,
        );
      }

      row.append(info, act);
      sessionsSection.appendChild(row);
    }
  }
  scroll.appendChild(sessionsSection);

  // Dependencies (read-only)
  if (bead.dependencies.length > 0 || bead.dependents.length > 0) {
    track(mountSeparator(scroll) as Handle<unknown>);
    const depSection = document.createElement('div');
    depSection.className = 'ocbd-section';
    const depTitle = document.createElement('div');
    depTitle.className = 'ocbd-section-title';
    depTitle.textContent = 'Dependencies (read-only)';
    depSection.appendChild(depTitle);

    const addDepGroup = (headingText: string, deps: BeadDetail['dependencies']): void => {
      if (deps.length === 0) return;
      const sub = document.createElement('div');
      sub.className = 'ocbd-subtitle';
      sub.textContent = headingText;
      depSection.appendChild(sub);
      for (const dep of deps) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ocbd-dep-btn';
        const idSpan = document.createElement('span');
        idSpan.className = 'ocbd-dep-id';
        idSpan.textContent = dep.id;
        const titleSpan = document.createElement('span');
        titleSpan.className = 'ocbd-dep-title';
        titleSpan.textContent = dep.title || dep.dependencyType;
        btn.append(idSpan, titleSpan);
        if (dep.status) {
          track(
            mountBadge(btn, {
              label: formatStatusLabel(dep.status),
              tone: statusTone(dep.status),
            }) as Handle<unknown>,
          );
        }
        const onClick = (): void => actions.onSelectDependency(dep.id);
        btn.addEventListener('click', onClick);
        cleanups.push(() => btn.removeEventListener('click', onClick));
        depSection.appendChild(btn);
      }
    };

    addDepGroup('Depends on', bead.dependencies);
    addDepGroup('Blocks / Dependents', bead.dependents);
    scroll.appendChild(depSection);
  }

  // Comments (read-only)
  if (bead.comments.length > 0) {
    track(mountSeparator(scroll) as Handle<unknown>);
    const commentsSection = document.createElement('div');
    commentsSection.className = 'ocbd-section';
    const commentsTitle = document.createElement('div');
    commentsTitle.className = 'ocbd-section-title';
    commentsTitle.textContent = `Comments (${bead.comments.length}, read-only)`;
    commentsSection.appendChild(commentsTitle);

    for (const comment of bead.comments) {
      const box = document.createElement('div');
      box.className = 'ocbd-comment';
      const head = document.createElement('div');
      head.className = 'ocbd-comment-head';
      const author = document.createElement('span');
      author.className = 'ocbd-comment-author';
      author.textContent = comment.author || 'Unknown';
      const time = document.createElement('span');
      time.textContent = formatDateShort(comment.createdAt);
      head.append(author, time);
      box.appendChild(head);
      cleanups.push(renderSafeMarkdown(box, comment.text, actions.onOpenUrl));
      commentsSection.appendChild(box);
    }
    scroll.appendChild(commentsSection);
  }

  return () => {
    for (const fn of cleanups) fn();
    for (const h of handles) h.dispose();
    shell.remove();
  };
}
