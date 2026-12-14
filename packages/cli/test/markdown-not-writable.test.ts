// Test of the command "panelscribe markdown" for a tree that the writer cannot write
// (docs/M2-DESIGN.md Section 14). A parsed tree has no problems, thus the test replaces the writer.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createTranslator, loadCatalog, MarkdownTreeError } from '@panelscribe/core';
import { EXIT_ERRORS } from '../src/index.js';
import { run } from './helpers.js';

vi.mock('@panelscribe/core', async (importOriginal) => {
  const original = await importOriginal<typeof import('@panelscribe/core')>();
  return {
    ...original,
    writeMarkdownFile: () => {
      throw new original.MarkdownTreeError([{ code: 'block-not-writable', path: [0] }]);
    },
  };
});

const t = createTranslator(loadCatalog());
const work = mkdtempSync(join(tmpdir(), 'panelscribe-cli-not-writable-'));

afterAll(() => rmSync(work, { recursive: true, force: true }));

describe('panelscribe markdown with a tree that the writer cannot write', () => {
  it('gives exit code 1 and a message with the number of problems', async () => {
    expect(new MarkdownTreeError([]).name).toBe('MarkdownTreeError');
    const path = join(work, 'tree.md');
    writeFileSync(path, '- a\n');
    for (const args of [[path], [path, '--check'], [path, '--json']]) {
      const result = await run(['markdown', ...args]);
      expect(result.code).toBe(EXIT_ERRORS);
      expect(result.stdout).toEqual([]);
      expect(result.stderr).toEqual([t('cli.markdown.not_writable', { path, count: 1 })]);
    }
  });
});
