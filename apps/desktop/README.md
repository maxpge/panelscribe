# @panelscribe/desktop

The desktop user interface of Panelscribe. The same build runs in the Tauri WebView and in a normal browser.

## Platform adapter

The user interface reads files only through a platform adapter (`src/platform/`).

- In the Tauri WebView, the global object `__TAURI_INTERNALS__` exists. Then the application uses the Tauri adapter. It calls the three commands of `docs/IPC.md`.
- In a normal browser, the application uses the mock adapter. The mock adapter has the platform `browser` and no sidecars. It opens an in-memory copy of `fixtures/projects/minimal` as `/mock/x-growth-paper`.

The IPC contract of M0 has no command that lists a folder. Thus the Tauri build checks only `panelscribe.yaml` and the Result files of the story. The mock adapter can list folders, so the browser build runs the full check of `@panelscribe/core`.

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

The e2e tests write screenshots of the start screen and the open project, in light and dark mode, to `e2e/screenshots/`. The tests do not compare these files.

## Content Security Policy

`csp.ts` contains the production policy. The preview server sends it, so that the e2e tests run under the same policy as Tauri. A unit test makes sure that `csp.ts` and `src-tauri/tauri.conf.json` agree.
