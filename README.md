# openchamber-beads

An [OpenChamber](https://openchamber.dev/) extension for integrating the [Beads (`bd`)](https://github.com/steveyegge/beads) issue tracker into your OpenChamber workspace.

> **Status:** Initial repository setup and requirements framing. Extension UI and service implementation will follow once detailed requirements and architecture are finalized.

## Planned Direction

- **MVP focus:** Everyday `bd` workflows inside OpenChamber—browsing and updating issues (`bd list`, `bd show`, `bd create`, `bd update`), creating and editing structured fields (`design`, `acceptance`, `notes`), and launching or linking OpenChamber sessions to beads.
- **Long-term target:** A full Beads workspace inside OpenChamber (see [`docs/requirements.md`](docs/requirements.md) for architecture framing, OpenChamber SDK constraints, and open design questions).

## Prerequisites

- [OpenChamber](https://openchamber.dev/) desktop or web app (VS Code does not load third-party OpenChamber extensions)
- `bd` (Beads CLI) available on `PATH` on the machine running OpenChamber
- Node.js `>=22.0.0` (for development)

## Development

```bash
npm install
npm run verify:env
```

Build, typecheck, manifest validation, and test scripts (`esbuild` + `tsc` + `node --test` + `@openchamber/sdk/schemas`) will be added alongside the first extension skeleton.

## Documentation

- [`docs/requirements.md`](docs/requirements.md) — Ecosystem research, Extension vs. Integration analysis, SDK/distribution constraints, MVP scope, and open questions for deep-dive planning.

## License

[MIT](LICENSE)
