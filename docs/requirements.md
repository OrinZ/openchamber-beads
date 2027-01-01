# openchamber-beads — Requirements & Architecture Framing

This document captures initial ecosystem research, OpenChamber platform constraints, and MVP framing established during repository setup. It is intended as the starting point for a thorough requirements and architecture design pass before writing extension code.

---

## 1. Identity & Directory Conventions

Survey of all 145 extensions listed on `https://openchamber.dev/extensions/` (0 existing Beads extensions):
- **Repository / `package.json` name:** `openchamber-beads` (matches the 118/145 = 81% `openchamber-<subject>` convention, e.g. `openchamber-jira`, `openchamber-openspec`, `openchamber-github-projects`).
- **Planned manifest `openchamber.id`:** `beads` (short, unique kebab-case `^[a-z][a-z0-9-]*$`).
- **Planned manifest `openchamber.name`:** `Beads` (concise UI label without repeating "OpenChamber").
- **Directory category:** `Workflow` (submission channel: `feedback@openchamber.dev`).
- **License & distribution:** MIT license, public and OpenChamber-directory-ready.

> **Note:** The `"openchamber"` manifest block is intentionally omitted from `package.json` until `panel/` and `service/` entry files exist, so the repository is never treated as an incomplete/invalid installable extension.

---

## 2. Architectural Choice: OpenChamber Extension (vs. Integration / Fixed Native Tracker)

### Why an OpenChamber Extension rather than an Integrations Catalog entry
OpenChamber's **Settings → Integrations** page groups three distinct mechanisms:
1. Built-in core accounts (GitHub, GitLab, Gitea, Forgejo, Gerrit, Linear).
2. The **Integrations Catalog**, which primarily installs **MCP servers** (and optional OpenCode skills/plugins) so AI agents can call external tools—without adding OpenChamber UI panels, editors, or session-launching buttons.
3. OpenChamber Extensions that surface account cards or built-in install entries.

Because our goal includes interactive UI inside OpenChamber (browsing/updating beads, editing `design`/`acceptance`/`notes`, and launching/linking sessions), an **OpenChamber Extension** is the right vehicle. If agent-side tooling is also useful later, an extension can optionally bundle `contributes.skills` or `contributes.opencodePlugin` in the same package.

### Why Custom Panel/Page Surfaces rather than OpenChamber's Fixed Native Tracker Tab (for MVP)
OpenChamber supports `service.provides: ["tracker"]` + `contributes.tracker`, which adds a tab beside Linear on the built-in **Issues & PRs** board (`Ctrl+K` then `B`). However, OpenChamber owns that board's fixed UI and designed it around cloud trackers (Linear/Jira):
- Wire v1 does **not** support creating issues or editing custom structured fields like `design`, `acceptance`, or `notes` (writes are limited to status transitions and comments).
- Its manifest schema expects web-style URLs (`urls.item`) and constrains identifiers to `key-number | number | short-code` rather than arbitrary local `prefix-hash` IDs (e.g. `recordist-1a2`).

Building custom panel/page surfaces gives full control over Beads workflows while still using `@openchamber/sdk` host APIs for composer **`+` attach**, **launching sessions / worktrees** (`startSession`), and **linking sessions to beads** (`sessionLink`). Native `contributes.tracker` support can be revisited later as an optional secondary surface if warranted.

---

## 3. OpenChamber Platform & Distribution Constraints (`@openchamber/sdk` v2.12.1)

1. **No build or `npm install` step on user install:**
   - OpenChamber installs extensions directly from a local folder, `.zip`, or Git URL (`https://` or `ssh://`, optional `#branch`/`#tag`) without running `npm install` or compiling TypeScript.
   - Browser frames (`panel/main.js`, optional `status/main.js`) run in sandboxed iframes and must be bundled as **classic IIFE scripts** (no runtime ESM imports).
   - Host services (`service/main.js`) run under OpenChamber's embedded Node runtime (`ELECTRON_RUN_AS_NODE` on desktop) and must be bundled as **self-contained Node JS** (no bare `@openchamber/sdk` imports).
   - Public Git-installable extensions ship built JS artifacts either committed on `main` (like `openchamber-jira`, `openchamber-openspec`, `openchamber-github-projects`) or on a dedicated release branch (like `#release` / `#stable`) and/or release ZIPs.
2. **Local Host Service for `bd` CLI:**
   - Sandboxed panel iframes cannot execute local binaries or read arbitrary filesystem paths.
   - Interacting with `bd` requires `contributes.service` (`runtime: "host"`, `permissions: { exec: ["bd"] }`).
   - OpenChamber binds `127.0.0.1` on an ephemeral port and passes `OPENCHAMBER_SERVICE_PORT` and `OPENCHAMBER_SERVICE_TOKEN` to the service process (with a scrubbed environment preserving `PATH`, `HOME`, temp, locale, and Windows system variables).
   - Must handle **Windows-safe process spawning** (`bd.exe`, argument arrays without shell interpolation) and always target the active project directory (`bd -C <dir> ... --json`).
3. **Manifest & Host Compatibility:**
   - Declare `"apiVersion": 1`, semver `"version"`, and `"engines": { "openchamber": ">=..." }`.
   - Validate manifest and built artifacts via `@openchamber/sdk/schemas` (`parseManifestJson`) / `check-guest.ts`.
   - Extensions run on OpenChamber desktop, web, and mobile (when opted in); VS Code does not load third-party OpenChamber extensions.

---

## 4. Toolchain Decision

- **Runtime / Build / Test:** **Node.js 22+**, **TypeScript**, **`esbuild`**, and **`node --test`** (no Bun dependency).
- Note: `@openchamber/sdk`'s `openchamber-guest-bundle` script requires Bun (`Bun.build`), whereas OpenChamber itself runs services on Node. Using `esbuild` directly (matching `openchamber-openspec` and `openchamber-github-projects`) produces the exact required IIFE browser bundles and Node service bundles natively under Node 22.

---

## 5. Scope Framing: MVP vs. Long-Term Workspace

### MVP Focus (First Implementation Milestone)
- **Everyday `bd` reads & mutations:**
  - `bd list` (filtering/searching issues in the active OpenChamber project)
  - `bd show` (full bead inspection including metadata, status, type, labels, dependencies)
  - `bd create` and `bd update` — with first-class creation and editing of structured fields: **`description`**, **`design`**, **`acceptance`**, and **`notes`**
- **OpenChamber session workflows:**
  - Launching a new OpenChamber session (and/or worktree session) from a bead
  - Attaching/linking a bead to an active chat session (`+` picker / session links)
- **Clean degradation:** Clear UX when the active project has no `.beads/` directory or when `bd` is not installed on `PATH`.

### Long-Term Workspace Candidates (Post-MVP / Deeper Planning)
- Full-screen workspace page (`contributes.page: true`) alongside the right-hand rail panel
- Dependency inspection and editing (`blocks`, `parent-child`, `discovered-from`, `related`) / visual graph
- Secondary `bd ready` view (start-of-session unblocked work queue)
- Composer `@` menu mentions (`contributes.mentions`) for inserting bead context inline
- Work Status section (`contributes.statusSection`) and sidebar marks (`contributes.marks`) showing active beads per session/worktree
- Comments (`bd comments` / `bd comment`) and status transitions (`bd close` / `bd reopen`)
- Optional bundled `beads` skill or OpenCode plugin (`contributes.skills` / `contributes.opencodePlugin`)
- Mobile panel opt-in (`panel.mobile: true`)
- Re-evaluating native `contributes.tracker` integration if SDK schema evolves

---

## 6. Open Questions for the Next Requirements Session

Before finalizing the MVP spec and building the first extension skeleton, we should explicitly decide:

1. **Primary MVP UI surface:** Right-hand rail panel only, full-screen page (`contributes.page: true`), or both from day one?
2. **Project & worktree resolution:** How should the service locate `.beads/` when an OpenChamber session is opened inside a git worktree vs. the primary repo checkout (and when switching projects)?
3. **Field editing UX:** Markdown editing/preview behavior for `description`, `design`, `acceptance`, and `notes`; conflict handling if an agent updates a bead via `bd` while it is open in the panel (polling vs. file/Dolt refresh vs. manual refresh).
4. **Dolt / write semantics:** How should mutations interact with `bd`'s Dolt auto-commit setting and `--actor` flag?
5. **Session-to-bead linking model:** Should links live solely in OpenChamber's session link/attach mechanism, in extension persistent data, in bead notes/metadata, or a combination?
6. **Built-artifact Git strategy:** Commit built `panel/main.js` and `service/main.js` directly on `main` (simplest Git URL install) or publish them on a dedicated `#release` branch + GitHub release ZIPs?
7. **Target OpenChamber minimum version:** Check your locally installed OpenChamber version and pin `engines.openchamber` to the lowest version supporting all chosen SDK features.
