// Shared test fixtures for the e2e tests.
// Each test fails if the page writes an error to the console, throws an error or reports a CSP violation.

import { readFileSync } from 'node:fs';
import { createTranslator, mergeCatalogs } from '@panelscribe/core';
import { test as base, expect, type Page } from '@playwright/test';

function readCatalogFile(name: string): unknown {
  const url = new URL(`../../../packages/core/src/ui-text/en/${name}.json`, import.meta.url);
  return JSON.parse(readFileSync(url, 'utf8'));
}

/** The text of the user interface, from the same catalog files as the application. */
export const text = createTranslator(
  mergeCatalogs({ common: readCatalogFile('common'), app: readCatalogFile('app') }),
);

/**
 * The text of the editor (en/editor.json). The editor chunks add these keys at run time
 * (apps/desktop/src/text/editor.ts). The e2e tests of the editor use this translator.
 */
export const editorText = createTranslator(
  mergeCatalogs({
    common: readCatalogFile('common'),
    app: readCatalogFile('app'),
    editor: readCatalogFile('editor'),
  }),
);

/** The values of the example project in fixtures/projects/minimal. */
export const EXAMPLE = {
  folder: 'x-growth-paper',
  title: 'X drives tumour growth in mice',
  authors: ['Ada Example', 'Ben Sample'],
  profile: 'nature',
  story: ['X is up in tumours', 'Tumour growth needs X'],
} as const;

/** The controls of the mock adapter in the page (src/platform/mock-adapter.ts, MockControls). */
export interface PageMockControls {
  scenario: string | null;
  externalWrite(path: string, text: string): void;
  externalDelete(path: string): void;
  addConflictCopy(path: string, originalPath: string, provider: string): void;
  writeLinkedFile(absolutePath: string, text: string): void;
  readLinkedFile(absolutePath: string): string | null;
  readFile(path: string): string | null;
  readRestoredFile(relativePath: string): string | null;
  /** Read a file of a snapshot (M3: the before-save and before-load snapshots of a conflict). */
  readSnapshotFile(snapshotId: string, path: string): string | null;
  /** The next calls of a method fail (M3: the "Cannot save" paths). */
  failNext(method: string, count?: number, error?: unknown): void;
  /** The user closes the window (M3: Section 7.7). */
  requestClose(): void;
  /** The state of the window: the close requests, the answers and the closed flag. */
  windowState(): { closeRequests: number; answers: boolean[]; closed: boolean };
  /** The URLs that openExternalLink() opened, in order. */
  openedLinks(): string[];
  /** The calls of recordEdit(), takeSnapshotWithText() and writeProjectFile(), in order. */
  writeCalls(): { method: string; path: string; length: number }[];
}

declare global {
  interface Window {
    /** The CSP violations that the init script records. */
    __cspViolations?: string[];
    /** The controls of the mock adapter. Only the browser build has them. */
    __panelscribeMock?: PageMockControls;
  }
}

/** Record each "securitypolicyviolation" event of the page in window.__cspViolations. */
export async function recordCspViolations(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const violations: string[] = [];
    window.__cspViolations = violations;
    document.addEventListener('securitypolicyviolation', (event) => {
      violations.push(`${event.effectiveDirective} ${event.blockedURI}`);
    });
  });
}

/** Give the CSP violations that the page recorded. */
export async function cspViolations(page: Page): Promise<string[]> {
  return page.evaluate(() => window.__cspViolations ?? []);
}

interface PageProblems {
  console: string[];
  errors: string[];
}

export const test = base.extend<{ pageProblems: PageProblems }>({
  pageProblems: [
    async ({ page }, use) => {
      const problems: PageProblems = { console: [], errors: [] };
      page.on('console', (message) => {
        if (message.type() === 'error') problems.console.push(message.text());
      });
      page.on('pageerror', (error) => problems.errors.push(error.message));
      await recordCspViolations(page);
      await use(problems);
      expect(problems.console, 'console errors').toEqual([]);
      expect(problems.errors, 'page errors').toEqual([]);
      if (!page.isClosed()) expect(await cspViolations(page), 'CSP violations').toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

/** Open the application and wait for the shell. */
export async function openApp(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByRole('banner')).toBeVisible();
}

/** Open the example project with the start screen button. */
export async function openExampleProject(page: Page): Promise<void> {
  await page.getByRole('button', { name: text('start.open'), exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: EXAMPLE.title })).toBeVisible();
}

/** Open the command palette with the keyboard and run the command with this label. */
export async function runCommand(page: Page, label: string): Promise<void> {
  await page.keyboard.press('Control+K');
  const palette = page.getByRole('dialog', { name: text('palette.label') });
  await expect(palette).toBeVisible();
  await page.keyboard.type(label);
  await page.keyboard.press('Enter');
  await expect(palette).toBeHidden();
}

/** Open the application with a scenario of the mock adapter and open the example project. */
export async function openScenario(page: Page, scenario: string): Promise<void> {
  await page.goto(`/?mockScenario=${scenario}`);
  await expect(page.getByRole('banner')).toBeVisible();
  await page.getByRole('button', { name: text('start.open'), exact: true }).click();
}

/** Simulate a different program that writes a project file. */
export async function externalWrite(page: Page, path: string, content: string): Promise<void> {
  await page.evaluate(([file, value]) => window.__panelscribeMock?.externalWrite(file, value), [
    path,
    content,
  ] as const);
}

/** Read a project file from the mock adapter. */
export async function readMockFile(page: Page, path: string): Promise<string> {
  const content = await page.evaluate((file) => window.__panelscribeMock?.readFile(file), path);
  if (typeof content !== 'string') throw new Error(`The mock project has no file ${path}.`);
  return content;
}

/** Open the Inspector and select a tab. */
export async function showInspectorTab(page: Page, tab: string): Promise<void> {
  const toggle = page.getByRole('button', { name: text('topbar.inspector'), exact: true });
  if ((await toggle.getAttribute('aria-pressed')) !== 'true') await toggle.click();
  await page.getByRole('tab', { name: tab }).click();
  await expect(page.getByRole('tab', { name: tab })).toHaveAttribute('aria-selected', 'true');
}

// ---------------------------------------------------------------------------------------------
// Editor helpers (M3, docs/M3-DESIGN.md Sections 16.2)
// ---------------------------------------------------------------------------------------------

/** Open the example project and wait for the editor sessions to be ready. */
export async function openEditorProject(page: Page, scenario?: string): Promise<void> {
  await page.goto(scenario === undefined ? '/' : `/?mockScenario=${scenario}`);
  await expect(page.getByRole('banner')).toBeVisible();
  await page.getByRole('button', { name: text('start.open'), exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: EXAMPLE.title })).toBeVisible();
}

/** Open a section screen from the navigator. The button also shows the word count, so no exact match. */
export async function openSection(page: Page, name: string): Promise<void> {
  await page
    .getByRole('navigation', { name: text('nav.label') })
    .getByRole('button', { name })
    .first()
    .click();
  await expect(page.getByTestId('section-screen')).toBeVisible();
}

/** Open a Result from the navigator results list (the n-th result, counted from 1). */
export async function openResultByNumber(page: Page, number: number): Promise<void> {
  await page
    .getByRole('navigation', { name: text('nav.label') })
    .locator('.nav-result')
    .nth(number - 1)
    .click();
  await expect(page.getByTestId('result-text')).toBeVisible();
}

/** The editor text element. */
export function editorBox(page: Page): ReturnType<Page['locator']> {
  return page.locator('.ps-editor');
}

/** Wait until the editor of a section is ready and give it the focus. The cursor goes to the end. */
export async function focusEditorEnd(page: Page): Promise<void> {
  const editor = editorBox(page);
  await expect(editor).toBeVisible();
  await editor.click();
  await page.keyboard.press('Control+End');
}

/** Read a project file from the mock adapter, or null if it does not exist. */
export async function readMockFileOrNull(page: Page, path: string): Promise<string | null> {
  return page.evaluate((file) => window.__panelscribeMock?.readFile(file) ?? null, path);
}

/** Simulate a different program that removes a project file. */
export async function externalDelete(page: Page, path: string): Promise<void> {
  await page.evaluate((file) => window.__panelscribeMock?.externalDelete(file), path);
}

/** The state of the editor window (M3: Section 7.7). */
export async function windowState(
  page: Page,
): Promise<{ closeRequests: number; answers: boolean[]; closed: boolean }> {
  const state = await page.evaluate(() => window.__panelscribeMock?.windowState());
  if (state === undefined) throw new Error('The mock adapter has no window state.');
  return state;
}
