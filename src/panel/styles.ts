const STYLE_ID = 'ocbd-panel-styles';

export function injectPanelStyles(doc: Document = document): void {
  if (doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
*, *::before, *::after {
  box-sizing: border-box;
}

html, body {
  margin: 0;
  padding: 0;
  height: 100%;
  background: var(--oc-bg);
  color: var(--oc-fg);
  font-family: var(--oc-font);
  overflow: hidden;
}

#app {
  height: 100%;
  display: flex;
  flex-direction: column;
  min-width: 0;
  overflow: hidden;
}

.ocbd-shell {
  height: 100%;
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
}

.ocbd-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--oc-border);
  flex-shrink: 0;
}

.ocbd-header-left,
.ocbd-header-right {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.ocbd-title {
  font-size: 0.92rem;
  font-weight: 600;
  color: var(--oc-fg);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ocbd-subtitle {
  font-size: 0.72rem;
  color: var(--oc-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ocbd-toolbar {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px 8px;
  border-bottom: 1px solid var(--oc-border);
  flex-shrink: 0;
}

.ocbd-tabs-wrap {
  overflow-x: auto;
  padding-bottom: 2px;
}

.ocbd-filters-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 6px;
}

.ocbd-scroll {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 10px 12px 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.ocbd-list-scroll {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 6px 8px 14px;
}

.ocbd-center {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 28px 16px;
  text-align: center;
  color: var(--oc-muted);
}

.ocbd-banner-wrap {
  padding: 8px 12px 0;
  flex-shrink: 0;
}

.ocbd-badges {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.ocbd-detail-title {
  margin: 0;
  font-size: 1rem;
  font-weight: 600;
  line-height: 1.35;
  color: var(--oc-fg);
  word-break: break-word;
}

.ocbd-meta-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 12px;
  font-size: 0.74rem;
  color: var(--oc-muted);
}

.ocbd-meta-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.ocbd-meta-key {
  color: var(--oc-subtle);
}

.ocbd-actions-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.ocbd-card {
  border: 1px solid var(--oc-border);
  border-radius: var(--oc-radius);
  background: var(--oc-elevated);
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.ocbd-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ocbd-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.ocbd-section-title {
  font-size: 0.72rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--oc-muted);
}

.ocbd-empty-inline {
  font-size: 0.8rem;
  color: var(--oc-subtle);
  font-style: italic;
}

.ocbd-md {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 0.84rem;
  line-height: 1.48;
  color: var(--oc-fg);
  word-break: break-word;
}

.ocbd-md h1,
.ocbd-md h2,
.ocbd-md h3 {
  margin: 4px 0 2px;
  font-weight: 600;
  line-height: 1.3;
  color: var(--oc-fg);
}

.ocbd-md h1 { font-size: 0.96rem; }
.ocbd-md h2 { font-size: 0.89rem; }
.ocbd-md h3 { font-size: 0.84rem; }

.ocbd-md p {
  margin: 0;
}

.ocbd-md ul,
.ocbd-md ol {
  margin: 0;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.ocbd-md pre {
  margin: 2px 0;
  padding: 8px 10px;
  border-radius: var(--oc-radius);
  background: var(--oc-muted-surface);
  border: 1px solid var(--oc-border);
  font-family: var(--oc-mono);
  font-size: 0.76rem;
  line-height: 1.4;
  overflow-x: auto;
  white-space: pre;
}

.ocbd-md code {
  font-family: var(--oc-mono);
  font-size: 0.8em;
  background: var(--oc-muted-surface);
  padding: 1px 4px;
  border-radius: 3px;
}

.ocbd-md pre code {
  background: transparent;
  padding: 0;
}

.ocbd-md blockquote {
  margin: 2px 0;
  padding-left: 10px;
  border-left: 2px solid var(--oc-border);
  color: var(--oc-muted);
}

.ocbd-link-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 9px;
  border: 1px solid var(--oc-border);
  border-radius: var(--oc-radius);
  background: var(--oc-bg);
}

.ocbd-link-info {
  min-width: 0;
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.ocbd-link-title {
  font-size: 0.82rem;
  font-weight: 500;
  color: var(--oc-fg);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ocbd-link-meta {
  font-size: 0.72rem;
  color: var(--oc-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ocbd-link-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.ocbd-dep-btn {
  appearance: none;
  width: 100%;
  text-align: left;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 8px;
  border: 1px solid var(--oc-border);
  border-radius: var(--oc-radius);
  background: var(--oc-bg);
  color: var(--oc-fg);
  font-family: inherit;
  font-size: 0.8rem;
  cursor: pointer;
}

.ocbd-dep-btn:hover {
  background: var(--oc-hover);
}

.ocbd-dep-btn:focus-visible {
  outline: 2px solid var(--oc-focus);
  outline-offset: 1px;
}

.ocbd-dep-id {
  font-family: var(--oc-mono);
  font-size: 0.74rem;
  color: var(--oc-primary-text);
  flex-shrink: 0;
}

.ocbd-dep-title {
  min-width: 0;
  flex: 1 1 auto;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ocbd-comment {
  border: 1px solid var(--oc-border);
  border-radius: var(--oc-radius);
  background: var(--oc-bg);
  padding: 8px 9px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.ocbd-comment-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 0.72rem;
  color: var(--oc-muted);
}

.ocbd-comment-author {
  font-weight: 600;
  color: var(--oc-fg);
}

.ocbd-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.ocbd-field-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 8px;
}

.ocbd-editor-footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  padding: 9px 12px;
  border-top: 1px solid var(--oc-border);
  background: var(--oc-bg);
  flex-shrink: 0;
}

.ocbd-label-chip {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 0.7rem;
  color: var(--oc-muted);
  background: var(--oc-muted-surface);
  border: 1px solid var(--oc-border);
}

.ocbd-mono {
  font-family: var(--oc-mono);
}

.ocbd-preview-box {
  border: 1px solid var(--oc-border);
  border-radius: var(--oc-radius);
  background: var(--oc-elevated);
  padding: 9px 10px;
  min-height: 60px;
}

.ocbd-hidden {
  display: none !important;
}
`;
  doc.head.appendChild(style);
}
