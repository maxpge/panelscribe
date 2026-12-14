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
