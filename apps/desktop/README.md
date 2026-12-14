# @panelscribe/desktop

The desktop user interface of Panelscribe. The same build runs in the Tauri WebView and in a normal browser.

## Platform adapter

The user interface reads files only through a platform adapter (`src/platform/`).

- In the Tauri WebView, the global object `__TAURI_INTERNALS__` exists. Then the application uses the Tauri adapter. It calls the commands of `docs/IPC.md`. The project events come through a Tauri channel, not through a global event.
- In a normal browser, the application uses the mock adapter. The mock adapter has the platform `browser` and no sidecars. It opens an in-memory copy of `fixtures/projects/minimal` as `/mock/x-growth-paper`.

Both adapters can list folders, so both builds run the full check of `@panelscribe/core`.
The application keeps the file texts and the folder lists of the last check in a cache. After a change from a different program, the check reads only the changed files and the lists of their folders.

### Mock adapter

The mock adapter keeps all M1 data in memory: the session, the files, the snapshots, the trash and the recovery data. It also has an example history: the milestone "First full draft" and an automatic snapshot.

Add `?mockScenario=<name>` to the URL to select a start state:

| Scenario | Start state |
|---|---|
| `recovery` | Two recovered edits. A different program changed the file of the second edit. |
| `interrupted` | A change of many files did not complete. A snapshot has the state before the change. |
| `cloud` | The project is in a Dropbox folder. The user did not select the location of the history store. |
| `too-new` | `panelscribe.yaml` has a newer format version. The project is read-only. |
| `needs-migration` | The application supports format version 2. The project has version 1 and is read-only until the format change. |
| `conflict-copy` | The project has a conflict copy of `sections/introduction.md`. |
| `shared-id` | A copy of the project folder has the same project ID. |
| `read-only-locked` | A different process has the project open. The project is read-only and has no history. |

The browser build has `window.__panelscribeMock`. Its functions simulate a different program:

| Function | What it does |
|---|---|
| `externalWrite(path, text)` | Write a project file. The event `filesChanged` comes after 50 ms. |
| `externalDelete(path)` | Remove a project file or folder. The event `filesChanged` comes after 50 ms. |
| `addConflictCopy(path, originalPath, provider)` | Add a conflict copy. The events `filesChanged` and `conflictCopies` come after 50 ms. |
| `writeLinkedFile(absolutePath, text)` | Change a linked file outside the project, for example `/mock/analysis/fig2.R`. |
| `readFile(path)`, `readLinkedFile(absolutePath)`, `readRestoredFile(relativePath)` | Read the data for a test. |

The Tauri build does not contain the mock adapter and `window.__panelscribeMock`.

## M1 user interface

- The start screen shows the recent projects.
- The Inspector has the tabs Problems, Citations, History and Trash. The arrow keys, Home and End move between the tabs.
- Save milestone: push Ctrl+Shift+S (Cmd+Shift+S on macOS), or use the History tab or the command palette.
- Each snapshot has "Restore". A confirmation dialog comes first.
- The Result screen has "Move to the trash". The Trash tab restores the item.
- Bars at the top of the work area show read-only access, the format change, the cloud folder offer and a failure of the file watcher. The bars are not modal dialogs.
- The problem list shows conflict copies and a shared project ID.
- The status bar shows the last milestone and a quiet message after a change from a different program.

## Text

All visible text comes from `packages/core/src/ui-text/en/app.json` and `en/common.json`. Use `t()` from `src/text`. An ESLint rule refuses literal text in JSX and in the attributes `aria-label`, `title`, `placeholder` and `alt`.

## Commands

Build the core package first: `npm run build -w packages/core`.

| Command | What it does |
|---|---|
| `npm run dev -w apps/desktop` | Start the Vite development server on port 5173. |
| `npm run build -w apps/desktop` | Check the types of `src`, then build into `dist`. |
| `npm run typecheck -w apps/desktop` | Check the types of `src`, the unit tests, the e2e tests and the configuration files. |
| `npm run preview -w apps/desktop` | Serve `dist` on port 4173 with the production Content Security Policy. |
| `npx vitest run --project desktop` | Run the unit tests (jsdom). |
| `npm run test:e2e -w apps/desktop` | Build, start the preview server and run the Playwright tests in Chromium. |
| `npm run tauri -w apps/desktop -- dev` | Start the Tauri application with the development server. |

Set `PANELSCRIBE_E2E_WEBKIT=1` to also run the e2e tests in WebKit. Install WebKit for Playwright first.

The e2e tests write screenshots in light and dark mode to `e2e/screenshots/`. The screenshots show the start screen, the open project, the History tab, the Trash tab and the recovery dialog. The tests do not compare these files.

## Content Security Policy

`csp.ts` contains the production policy. The preview server sends it, so that the e2e tests run under the same policy as Tauri. A unit test makes sure that `csp.ts` and `src-tauri/tauri.conf.json` agree.
