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

declare global {
  interface Window {
    /** The CSP violations that the init script records. */
    __cspViolations?: string[];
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
