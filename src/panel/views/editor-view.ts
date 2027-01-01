import {
  mountBanner,
  mountButton,
  mountSelect,
  mountTabs,
  mountTextField,
  type Handle,
} from '@openchamber/sdk/ui';
import { formatStatusLabel, formatTypeLabel } from '../../shared/format.ts';
import {
  BEAD_PRIORITIES,
  BEAD_STATUSES,
  BEAD_TYPES,
  PRIORITY_LABELS,
  type BeadDetail,
  type BeadPriority,
} from '../../shared/types.ts';
import { renderSafeMarkdown } from '../markdown.ts';
import { isDraftDirty, type BeadDraft, type PanelState } from '../state.ts';

export type EditorViewActions = {
  onChangeDraft: (draft: BeadDraft) => void;
  onSave: (options?: { force?: boolean }) => Promise<void>;
  onCancel: () => void;
  onReloadLatest: (latest: BeadDetail) => void;
  onOpenUrl: (url: string) => void;
};

export function mountEditorView(
  container: HTMLElement,
  state: PanelState,
  actions: EditorViewActions,
): () => void {
  const handles: Handle<unknown>[] = [];
  const previewCleanups: Array<() => void> = [];
  const track = <T extends Handle<unknown>>(h: T): T => {
    handles.push(h);
    return h;
  };

  const isEdit = state.mode === 'edit' && Boolean(state.editingOriginal);
  const draft: BeadDraft = state.draft ? { ...state.draft } : {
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

  let mdTab: 'edit' | 'preview' = 'edit';
  let confirmDiscard = false;

  const shell = document.createElement('div');
  shell.className = 'ocbd-shell';
  container.appendChild(shell);

  // Header
  const header = document.createElement('div');
  header.className = 'ocbd-header';
  const left = document.createElement('div');
  left.className = 'ocbd-header-left';
  const heading = document.createElement('div');
  heading.className = 'ocbd-title';
  heading.textContent = isEdit
    ? `Edit ${state.editingOriginal!.id}`
    : 'New Bead';
  left.appendChild(heading);
  header.appendChild(left);
  shell.appendChild(header);

  const tryCancel = (): void => {
    if (isDraftDirty(draft, state.editingOriginal) && !confirmDiscard) {
      confirmDiscard = true;
      renderDiscardBanner();
      return;
    }
    actions.onCancel();
  };

  track(
    mountButton(header, {
      label: 'Cancel',
      variant: 'ghost',
      size: 'xs',
      disabled: state.saving,
      onClick: tryCancel,
    }) as Handle<unknown>,
  );

  // Discard confirmation slot
  const discardWrap = document.createElement('div');
  discardWrap.className = 'ocbd-banner-wrap ocbd-hidden';
  shell.appendChild(discardWrap);
  const discardHandles: Handle<unknown>[] = [];
  const renderDiscardBanner = (): void => {
    for (const h of discardHandles) h.dispose();
    discardHandles.length = 0;
    discardWrap.replaceChildren();
    if (!confirmDiscard) {
      discardWrap.classList.add('ocbd-hidden');
      return;
    }
    discardWrap.classList.remove('ocbd-hidden');
    const card = document.createElement('div');
    card.className = 'ocbd-card';
    discardHandles.push(
      mountBanner(card, {
        tone: 'warning',
        title: 'Discard unsaved changes?',
        body: 'Your edits have not been saved to Beads yet.',
      }) as Handle<unknown>,
    );
    const row = document.createElement('div');
    row.className = 'ocbd-actions-row';
    discardHandles.push(
      mountButton(row, {
        label: 'Keep editing',
        variant: 'secondary',
        size: 'xs',
        onClick: () => {
          confirmDiscard = false;
          renderDiscardBanner();
        },
      }) as Handle<unknown>,
    );
    discardHandles.push(
      mountButton(row, {
        label: 'Discard',
        variant: 'destructive-confirm',
        size: 'xs',
        onClick: actions.onCancel,
      }) as Handle<unknown>,
    );
    card.appendChild(row);
    discardWrap.appendChild(card);
  };

  // Conflict banner
  if (state.conflictBead) {
    const conflictWrap = document.createElement('div');
    conflictWrap.className = 'ocbd-banner-wrap';
    const card = document.createElement('div');
    card.className = 'ocbd-card';
    track(
      mountBanner(card, {
        tone: 'warning',
        title: 'Updated externally',
        body: 'This bead changed outside the panel while you were editing it. Reload the latest version or overwrite with your edits.',
      }) as Handle<unknown>,
    );
    const row = document.createElement('div');
    row.className = 'ocbd-actions-row';
    track(
      mountButton(row, {
        label: 'Reload latest',
        variant: 'secondary',
        size: 'xs',
        onClick: () => actions.onReloadLatest(state.conflictBead!),
      }) as Handle<unknown>,
    );
    track(
      mountButton(row, {
        label: 'Overwrite with my edits',
        variant: 'destructive',
        size: 'xs',
        loading: state.saving,
        onClick: () => void actions.onSave({ force: true }),
      }) as Handle<unknown>,
    );
    card.appendChild(row);
    conflictWrap.appendChild(card);
    shell.appendChild(conflictWrap);
  } else if (state.saveError) {
    const errWrap = document.createElement('div');
    errWrap.className = 'ocbd-banner-wrap';
    track(
      mountBanner(errWrap, {
        tone: 'error',
        title: 'Save failed',
        body: state.saveError,
      }) as Handle<unknown>,
    );
    shell.appendChild(errWrap);
  }

  // Scrollable form body
  const scroll = document.createElement('div');
  scroll.className = 'ocbd-scroll';
  shell.appendChild(scroll);

  const form = document.createElement('div');
  form.className = 'ocbd-form';
  scroll.appendChild(form);

  const emitChange = (): void => {
    actions.onChangeDraft({ ...draft });
  };

  const titleField = mountTextField(form, {
    label: 'Title',
    value: draft.title,
    placeholder: 'Short summary of the bead',
    disabled: state.saving,
    onChange: (value) => {
      draft.title = value;
      titleField.update({ value, error: undefined });
      emitChange();
    },
  });
  track(titleField as Handle<unknown>);

  const row1 = document.createElement('div');
  row1.className = 'ocbd-field-grid';
  form.appendChild(row1);

  const typeSelect = mountSelect(row1, {
    label: 'Type',
    value: draft.issueType,
    disabled: state.saving,
    options: BEAD_TYPES.map((type) => ({ id: type, label: formatTypeLabel(type) })),
    onChange: (value) => {
      draft.issueType = value;
      typeSelect.update({ value });
      emitChange();
    },
  });
  track(typeSelect as Handle<unknown>);

  const prioritySelect = mountSelect(row1, {
    label: 'Priority',
    value: String(draft.priority),
    disabled: state.saving,
    options: BEAD_PRIORITIES.map((p) => ({ id: String(p), label: PRIORITY_LABELS[p] })),
    onChange: (value) => {
      draft.priority = Number(value) as BeadPriority;
      prioritySelect.update({ value });
      emitChange();
    },
  });
  track(prioritySelect as Handle<unknown>);

  if (isEdit) {
    const statusSelect = mountSelect(form, {
      label: 'Status',
      value: draft.status,
      disabled: state.saving,
      options: BEAD_STATUSES.map((s) => ({ id: s, label: formatStatusLabel(s) })),
      onChange: (value) => {
        draft.status = value;
        statusSelect.update({ value });
        emitChange();
      },
    });
    track(statusSelect as Handle<unknown>);
  }

  const row2 = document.createElement('div');
  row2.className = 'ocbd-field-grid';
  form.appendChild(row2);

  const assigneeField = mountTextField(row2, {
    label: 'Assignee',
    value: draft.assignee,
    placeholder: 'Optional',
    disabled: state.saving,
    onChange: (value) => {
      draft.assignee = value;
      assigneeField.update({ value });
      emitChange();
    },
  });
  track(assigneeField as Handle<unknown>);

  const labelsField = mountTextField(row2, {
    label: 'Labels',
    value: draft.labelsInput,
    placeholder: 'ui, backend',
    disabled: state.saving,
    onChange: (value) => {
      draft.labelsInput = value;
      labelsField.update({ value });
      emitChange();
    },
  });
  track(labelsField as Handle<unknown>);

  // Markdown edit/preview toggle
  const mdTabs = mountTabs(form, {
    items: [
      { id: 'edit', label: 'Edit Markdown' },
      { id: 'preview', label: 'Preview' },
    ],
    activeId: mdTab,
    onChange: (id) => {
      mdTab = id === 'preview' ? 'preview' : 'edit';
      mdTabs.update({ activeId: mdTab });
      syncMdVisibility();
    },
  });
  track(mdTabs as Handle<unknown>);

  const editPane = document.createElement('div');
  editPane.className = 'ocbd-form';
  const previewPane = document.createElement('div');
  previewPane.className = 'ocbd-form ocbd-hidden';
  form.append(editPane, previewPane);

  const descField = mountTextField(editPane, {
    label: 'Description',
    value: draft.description,
    placeholder: 'Why this bead exists and what needs to be done…',
    multiline: true,
    rows: 4,
    disabled: state.saving,
    onChange: (value) => {
      draft.description = value;
      descField.update({ value });
      emitChange();
    },
  });
  track(descField as Handle<unknown>);

  const designField = mountTextField(editPane, {
    label: 'Design',
    value: draft.design,
    placeholder: 'Architecture decisions, API shapes, trade-offs…',
    multiline: true,
    rows: 4,
    disabled: state.saving,
    onChange: (value) => {
      draft.design = value;
      designField.update({ value });
      emitChange();
    },
  });
  track(designField as Handle<unknown>);

  const acceptanceField = mountTextField(editPane, {
    label: 'Acceptance Criteria',
    value: draft.acceptanceCriteria,
    placeholder: '- Criteria verified before closing…',
    multiline: true,
    rows: 3,
    disabled: state.saving,
    onChange: (value) => {
      draft.acceptanceCriteria = value;
      acceptanceField.update({ value });
      emitChange();
    },
  });
  track(acceptanceField as Handle<unknown>);

  const notesField = mountTextField(editPane, {
    label: 'Notes',
    value: draft.notes,
    placeholder: 'Supplementary context, links, observations…',
    multiline: true,
    rows: 3,
    disabled: state.saving,
    onChange: (value) => {
      draft.notes = value;
      notesField.update({ value });
      emitChange();
    },
  });
  track(notesField as Handle<unknown>);

  const clearPreview = (): void => {
    while (previewCleanups.length > 0) {
      previewCleanups.pop()?.();
    }
    previewPane.replaceChildren();
  };

  const renderPreview = (): void => {
    clearPreview();
    const sections: Array<[string, string]> = [
      ['Description', draft.description],
      ['Design', draft.design],
      ['Acceptance Criteria', draft.acceptanceCriteria],
      ['Notes', draft.notes],
    ];
    for (const [labelText, value] of sections) {
      const sec = document.createElement('div');
      sec.className = 'ocbd-section';
      const title = document.createElement('div');
      title.className = 'ocbd-section-title';
      title.textContent = labelText;
      const box = document.createElement('div');
      box.className = 'ocbd-preview-box';
      if (value.trim()) {
        previewCleanups.push(renderSafeMarkdown(box, value, actions.onOpenUrl));
      } else {
        const empty = document.createElement('div');
        empty.className = 'ocbd-empty-inline';
        empty.textContent = 'Empty';
        box.appendChild(empty);
      }
      sec.append(title, box);
      previewPane.appendChild(sec);
    }
  };

  const syncMdVisibility = (): void => {
    if (mdTab === 'preview') {
      editPane.classList.add('ocbd-hidden');
      previewPane.classList.remove('ocbd-hidden');
      renderPreview();
    } else {
      previewPane.classList.add('ocbd-hidden');
      editPane.classList.remove('ocbd-hidden');
    }
  };

  // Footer
  const footer = document.createElement('div');
  footer.className = 'ocbd-editor-footer';
  shell.appendChild(footer);

  track(
    mountButton(footer, {
      label: 'Cancel',
      variant: 'outline',
      size: 'sm',
      disabled: state.saving,
      onClick: tryCancel,
    }) as Handle<unknown>,
  );

  track(
    mountButton(footer, {
      label: isEdit ? 'Save changes' : 'Create bead',
      variant: 'default',
      size: 'sm',
      loading: state.saving,
      onClick: () => {
        if (!draft.title.trim()) {
          titleField.update({ error: 'Title is required.' });
          return;
        }
        void actions.onSave();
      },
    }) as Handle<unknown>,
  );

  return () => {
    clearPreview();
    for (const h of discardHandles) h.dispose();
    for (const h of handles) h.dispose();
    shell.remove();
  };
}
