// Helpers for the unit tests.

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

// Do not use new URL(path, import.meta.url) here: Vite changes that form into an asset URL.
export const DESKTOP_ROOT = resolve(import.meta.dirname, '..');
export const REPO_ROOT = resolve(DESKTOP_ROOT, '../..');
export const MINIMAL_FIXTURE = join(REPO_ROOT, 'fixtures/projects/minimal');

/** List all files in a folder, as relative paths with forward slashes. */
export function listFiles(dir: string, root = dir): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return listFiles(path, root);
    return [relative(root, path).split(sep).join('/')];
  });
}

export function readText(path: string): string {
  return readFileSync(path, 'utf8');
}

export function readJson<T>(path: string): T {
  return JSON.parse(readText(path)) as T;
}
