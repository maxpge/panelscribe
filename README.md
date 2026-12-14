# Panelscribe

Panelscribe is a desktop application for scientific manuscripts. It shows each figure together with its supporting figures, its Results text and its legend on one screen. The application calculates all figure numbers and panel letters. Later milestones add the connection to Zotero for citations.

**Status:** milestone M0 (skeleton). The application does not yet edit manuscripts.

The full plan is in [docs/PLAN.md](docs/PLAN.md).

To build and test Panelscribe, see [docs/BUILD.md](docs/BUILD.md).

## Repository structure

| Folder | Content |
|---|---|
| `packages/core` | Pure TypeScript core: data model, schemas, text catalog, text check, platform adapter interface |
| `packages/cli` | Command-line tool `panelscribe` |
| `apps/desktop` | Desktop application: React user interface and Tauri shell (`src-tauri`) |
| `crates/backend` | Rust backend library with no Tauri dependency |
| `docs` | Plan, project format, build steps, security rules, IPC contract, text standard, glossary, installer sizes |
| `scripts` | Build scripts, for example the sidecar download |

## Licence

AGPL-3.0-or-later. See [LICENSE](LICENSE).
