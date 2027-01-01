# AGENTS.md

## Overview

`openchamber-beads` is an OpenChamber extension integrating the Beads (`bd`) issue tracker.

- **Manifest:** `package.json` (`"openchamber"` block) declares the extension's UI surfaces, capabilities, and host service (`permissions.exec: ["bd"]`).
- **Shared code (`src/shared/`):** Normalized domain types (`types.ts`) and OpenChamber context/URL helpers (`format.ts`).
- **Host service (`src/service/` → `service/main.js`):** Node HTTP service on `127.0.0.1` that wraps the `bd` CLI behind Bearer-token authentication and a per-database async queue (`KeyedQueue`).
- **UI (`src/panel/` → `panel/main.js`):** Sandboxed browser UI built with `@openchamber/sdk` and `@openchamber/sdk/ui`.
- **Scripts (`scripts/`):** `build.mjs` (esbuild bundler) and `check-package.mjs` (manifest + built-artifact validator).
- **Tests (`test/`):** Node 22 native TypeScript test suites covering formatters, queueing, mocked `bd` client behavior, HTTP server auth/routes, package validation, and isolated real `bd` CLI integration tests.

## Development & Packaging

- **Runtime:** Node.js `>=22.0.0`. Relative imports in `src/` and `test/` use `.ts` extensions and `import type` so `tsc`, `esbuild`, and `node --test` all resolve identically.
- **No build step on install:** OpenChamber loads built artifacts directly without running `npm install` or compiling TypeScript.
  - Browser entries (`panel/main.js`) must be bundled as classic IIFE scripts (no top-level ESM `import`/`export`).
  - Service entries (`service/main.js`) must be self-contained Node 22 ESM with `@openchamber/sdk` bundled inline (only `node:*` built-ins external).
  - Built bundles (`panel/main.js`, `service/main.js`) are checked into `main` so direct Git URL installs work out of the box (marked `linguist-generated=true` in `.gitattributes`).
- **Available scripts:**
  - `npm run typecheck` — `tsc --noEmit`
  - `npm run build` — rebuilds `panel/main.js` and `service/main.js`
  - `npm run check:package` — validates the `openchamber` manifest via `@openchamber/sdk/schemas` and checks all declared HTML/SVG/JS artifacts
  - `npm test` — runs `node --test "test/*.test.ts"`
  - `npm run verify` — runs all four checks in sequence

## Engineering Invariants

- **Spawning `bd` (`src/service/`):** Always spawn `bd` with `shell: false` and explicit argument arrays using `cwd` rather than `-C <dir>`, and avoid version-specific flags like `--dolt-auto-commit`. This prevents shell-injection and Windows quoting bugs while keeping the extension compatible across older and newer `bd` releases.
- **Concurrency (`src/service/queue.ts`):** Route `bd` operations for the same resolved database path through `KeyedQueue` to avoid embedded Dolt lock contention across concurrent requests or worktrees.
- **Service security (`src/service/server.ts`):** Bind strictly to `127.0.0.1` on `OPENCHAMBER_SERVICE_PORT` and require timing-safe Bearer authentication (`OPENCHAMBER_SERVICE_TOKEN`) on every route including `/health`.
- **UI safety & theming (`src/panel/`):** Never render untrusted bead content via `innerHTML`; use DOM construction and `@openchamber/sdk/ui`'s `mountText` (`onOpenUrl` forwarded to `host.openUrl`). Style exclusively with OpenChamber host CSS tokens (`--oc-*`) and dispose mounted UI handles cleanly on view changes.

## Issue Tracking (Beads) & Git Policy

- This project uses Beads (`bd`) to track its own development while also building an OpenChamber extension for Beads. Keep this repository's `.beads/` workspace completely separate from extension tests (tests must always use isolated temporary directories).
- Run `bd prime` when you need current Beads CLI workflow context, or `bd bootstrap` on a fresh clone to pull synced issue state from `refs/dolt/data` once a remote is configured.
- Do not run `git commit`, `git push`, or `bd dolt push` unless explicitly requested.
