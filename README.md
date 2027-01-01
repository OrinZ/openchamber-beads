# openchamber-beads

An [OpenChamber](https://openchamber.dev/) extension for integrating the [Beads (`bd`)](https://github.com/gastownhall/beads) issue tracker into your OpenChamber workspace.

> **Status:** Milestone 1 (MVP) implemented and verified — right-hand rail panel, composer `+` attach menu, and version-resilient local `bd` host service.

## Features (MVP)

- **Browse & filter beads:** **Ready** (`bd ready`), **Open**, **Active** (`in_progress`), **Closed**, and **All** tabs, plus search and Type / Priority filters.
- **Inspect beads:** Full detail view with metadata badges, structured Markdown sections (**Description**, **Design**, **Acceptance Criteria**, **Notes**), clickable read-only **Dependencies**, and read-only **Comments**.
- **Create & edit:** First-class creation and editing of all structured fields with an **Edit / Preview** Markdown toggle, unsaved-change confirmation, and external-edit conflict detection (`updated_at` check with **Reload latest** vs. **Overwrite with my edits**).
- **Quick transitions:** **Claim**, **Close** (with optional reason), and **Reopen** (with optional reason).
- **OpenChamber session workflows:**
  - **Attach** a bead to chat (`beads://issue/<id>` + formatted Markdown context) and click its chip to reopen it in the panel.
  - **Start session** in the current directory or in a **new git worktree**.
  - **Link / Unlink** beads to OpenChamber sessions with live **Linked Sessions** status and one-click session opening.
- **Clean degradation & version resilience:** Clear empty states when no project is open, approval is pending, `bd` is missing, or `.beads/` is not initialized (with **Copy `bd init`**). Spawns `bd` with `shell: false` and `cwd` (no `-C` flag), serializes operations per resolved database path, respects repo `bd` config without overriding flags, and falls back gracefully on older `bd` releases lacking `where` or `show --include-*`.

## Prerequisites

- [OpenChamber](https://openchamber.dev/) desktop or web app `>=2.10.0` (tested on `2.12.1`; VS Code does not load third-party OpenChamber extensions)
- `bd` (Beads CLI) available on `PATH` on the machine running OpenChamber
- Node.js `>=22.0.0` (for development only; built bundles are committed to `panel/main.js` and `service/main.js`)

## Install in OpenChamber

1. Open **OpenChamber → Settings → Extensions → Add**.
2. Choose **Local folder** and select this repository root (or install via Git URL).
3. Approve the requested permissions (`sessions` + local service `exec: ["bd"]`).
4. Open any project containing `.beads/` and click the **Beads** icon in the right-hand rail.

## Development

```bash
npm install
npm run verify   # typecheck + esbuild build + package check + node --test suite
```

Individual scripts:

- `npm run typecheck` — `tsc --noEmit`
- `npm run build` — bundles `panel/main.js` (classic IIFE) and `service/main.js` (self-contained Node 22 ESM)
- `npm run check:package` — validates `package.json` manifest via `@openchamber/sdk/schemas` and checks built artifacts
- `npm test` — runs unit, HTTP server, package validation, and isolated end-to-end `bd` CLI tests via `node --test`

## Documentation

- [`docs/requirements.md`](docs/requirements.md) — Ecosystem research, Extension vs. Integration analysis, SDK/distribution constraints, and finalized MVP design decisions.

## License

[MIT](LICENSE)
