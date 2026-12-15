// Tests of the command "panelscribe markdown" (docs/M2-DESIGN.md Section 14 and docs/M2B-DESIGN.md
// Section 14).

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createTranslator, loadCatalog } from '@panelscribe/core';
import { EXIT_ERRORS, EXIT_OK, EXIT_USAGE } from '../src/index.js';
import { allText, run } from './helpers.js';

const t = createTranslator(loadCatalog());
const work = mkdtempSync(join(tmpdir(), 'panelscribe-cli-markdown-'));

afterAll(() => rmSync(work, { recursive: true, force: true }));

/** Write a file in the work folder and return its path. */
function file(name: string, content: string | Uint8Array): string {
  const path = join(work, name);
  writeFileSync(path, content);
  return path;
}

/** The text that the command wrote to the standard output. Each output line ends with LF. */
function outputText(lines: string[]): string {
  return lines.map((line) => `${line}\n`).join('');
}

interface MarkdownJson {
  file: string;
  canonical: boolean;
  hadByteOrderMark: boolean;
  hadCarriageReturns: boolean;
  frontMatterUnclosed: boolean;
  citations: { key: string; kind: string; mode: string; inComment?: boolean }[];
  labels: { label: string; source: string; prefix: string | null; inFootnote: boolean }[];
  rawNodes: { kind: string; reason: string; value: string }[];
  output?: string;
}

describe('panelscribe markdown', () => {
  it('writes a canonical file with no change', async () => {
    const text = 'Text with *emphasis* and [@smith2020].\n';
    const result = await run(['markdown', file('canonical.md', text)]);
    expect(result.code).toBe(EXIT_OK);
    expect(result.stderr).toEqual([]);
    expect(outputText(result.stdout)).toBe(text);
  });

  it('writes the canonical form of a file and does not change the file', async () => {
    const text = 'Text with _emphasis_\non two lines.\n';
    const path = file('not-canonical.md', text);
    const result = await run(['markdown', path]);
    expect(result.code).toBe(EXIT_OK);
    expect(outputText(result.stdout)).toBe('Text with *emphasis* on two lines.\n');
    expect(readFileSync(path, 'utf8')).toBe(text);
  });

  it('keeps the front matter', async () => {
    const text = '---\ntitle: Results\n---\n\nTumours grow.\n';
    const result = await run(['markdown', file('front-matter.md', text)]);
    expect(result.code).toBe(EXIT_OK);
    expect(outputText(result.stdout)).toBe(text);
  });

  it('writes no output for an empty file', async () => {
    const result = await run(['markdown', file('empty.md', '')]);
    expect(result.code).toBe(EXIT_OK);
    expect(result.stdout).toEqual([]);
  });

  describe('--check', () => {
    it('gives exit code 0 for a file in canonical form', async () => {
      const path = file('check-ok.md', 'Growth [@smith2020; @fig:growth].\n');
      const result = await run(['markdown', path, '--check']);
      expect(result.code).toBe(EXIT_OK);
      expect(result.stdout).toEqual([
        t('cli.markdown.summary', { citations: 2, labels: 0, raw: 0 }),
        t('cli.markdown.result_canonical', { path }),
      ]);
    });

    it('counts the labels of the M2b syntax (M2B-DESIGN Section 14)', async () => {
      const text = [
        '## Imaging {#sec:imaging}',
        '',
        '::: {#box:terms .box}',
        'Terms [@smith2020].',
        ':::',
        '',
        '<div>',
        'raw',
        '</div>',
        '',
      ].join('\n');
      const path = file('check-labels.md', text);
      const result = await run(['markdown', path, '--check']);
      expect(result.code).toBe(EXIT_OK);
      expect(result.stdout).toEqual([
        t('cli.markdown.summary', { citations: 1, labels: 2, raw: 1 }),
        t('cli.markdown.result_canonical', { path }),
      ]);
      expect(result.stdout[0]).toBe('Citations: 1. Labels: 2. Raw nodes: 1.');
    });

    it('gives exit code 1 for a file that is not in canonical form', async () => {
      const path = file('check-bad.md', 'a\nb\n');
      const result = await run(['markdown', '--check', path]);
      expect(result.code).toBe(EXIT_ERRORS);
      expect(result.stdout.at(-1)).toBe(t('cli.markdown.result_not_canonical', { path }));
    });

    it('gives exit code 1 for a byte order mark and for CR characters', async () => {
      const bom = await run(['markdown', '--check', file('bom.md', '﻿Text.\n')]);
      expect(bom.code).toBe(EXIT_ERRORS);
      const crlf = await run(['markdown', '--check', file('crlf.md', 'Text.\r\n')]);
      expect(crlf.code).toBe(EXIT_ERRORS);
    });

    it('gives exit code 0 for an empty file', async () => {
      const result = await run(['markdown', '--check', file('check-empty.md', '')]);
      expect(result.code).toBe(EXIT_OK);
    });
  });

  describe('--json', () => {
    it('gives the result, the citations, the raw nodes and the output', async () => {
      const path = file('json.md', 'See [@smith2020; -@fig:growth].\n\n<div>\nraw\n</div>\n');
      const result = await run(['markdown', path, '--json']);
      expect(result.code).toBe(EXIT_OK);
      const report = JSON.parse(result.stdout.join('\n')) as MarkdownJson;
      expect(report).toMatchObject({
        file: path,
        canonical: true,
        hadByteOrderMark: false,
        hadCarriageReturns: false,
        frontMatterUnclosed: false,
        output: 'See [@smith2020; -@fig:growth].\n\n<div>\nraw\n</div>\n',
      });
      expect(report.citations.map(({ key, kind, mode }) => [key, kind, mode])).toEqual([
        ['smith2020', 'citation', 'bracketed'],
        ['fig:growth', 'reference', 'bracketed'],
      ]);
      expect(report.rawNodes.map(({ kind, reason }) => [kind, reason])).toEqual([
        ['block', 'html-block'],
      ]);
      expect(report.labels).toEqual([]);
    });

    it('gives the labels in source order, and the citations in comment text (M2b)', async () => {
      const text = [
        '## Results {#sec:results}',
        '',
        '::: {#fig:growth .legend}',
        '**Growth.**',
        '',
        '::: {.panel ref="volume"}',
        'Volume[^1].',
        ':::',
        ':::',
        '',
        'The model $$ V = V_0 e^{kt} $$ {#eq:model} fits[a comment [@lee2021]]{.comment-start comment-id="0"} the',
        'data[]{.comment-end comment-id="0"} [@smith2020].',
        '',
        '[^1]: A note with a [span]{#note:a}.',
        '',
      ].join('\n');
      const path = file('json-labels.md', text);
      const result = await run(['markdown', path, '--json']);
      expect(result.code).toBe(EXIT_OK);
      const report = JSON.parse(result.stdout.join('\n')) as MarkdownJson;
      expect(
        report.labels.map(({ label, source, prefix, inFootnote }) => [
          label,
          source,
          prefix,
          inFootnote,
        ]),
      ).toEqual([
        ['sec:results', 'heading', 'sec:', false],
        ['fig:growth', 'div', 'fig:', false],
        ['volume', 'panel', null, false],
        ['note:a', 'span', 'note:', true],
        ['eq:model', 'equation', 'eq:', false],
      ]);
      expect(report.citations.map(({ key, inComment }) => [key, inComment])).toEqual([
        ['lee2021', true],
        ['smith2020', false],
      ]);
      expect(report.rawNodes).toEqual([]);
    });

    it('reports a byte order mark and CR characters', async () => {
      const path = file('json-bom.md', '﻿Text.\r\nMore.\r\n');
      const result = await run(['markdown', path, '--json']);
      const report = JSON.parse(result.stdout.join('\n')) as MarkdownJson;
      expect(report).toMatchObject({
        canonical: false,
        hadByteOrderMark: true,
        hadCarriageReturns: true,
        output: 'Text. More.\n',
      });
    });

    it('gives no output text with --check and gives the exit code of the check', async () => {
      const path = file('json-check.md', 'a\nb\n');
      const result = await run(['markdown', path, '--json', '--check']);
      expect(result.code).toBe(EXIT_ERRORS);
      const report = JSON.parse(result.stdout.join('\n')) as MarkdownJson;
      expect(report.canonical).toBe(false);
      expect(report).not.toHaveProperty('output');
    });
  });

  describe('errors', () => {
    it('gives exit code 2 with no file', async () => {
      const result = await run(['markdown']);
      expect(result.code).toBe(EXIT_USAGE);
      expect(result.stderr).toEqual([t('cli.error.missing_file')]);
    });

    it('gives exit code 2 for a file that does not exist', async () => {
      const path = join(work, 'missing.md');
      const result = await run(['markdown', path]);
      expect(result.code).toBe(EXIT_USAGE);
      expect(result.stderr).toEqual([t('cli.error.file_read', { path })]);
    });

    it('gives exit code 2 for a folder', async () => {
      const result = await run(['markdown', work]);
      expect(result.code).toBe(EXIT_USAGE);
      expect(result.stderr).toEqual([t('cli.error.file_read', { path: work })]);
    });

    it('gives exit code 2 for a file that is not UTF-8', async () => {
      const path = file('latin1.md', new Uint8Array([0x54, 0xe9, 0x0a]));
      const result = await run(['markdown', path]);
      expect(result.code).toBe(EXIT_USAGE);
      expect(result.stderr).toEqual([t('cli.error.file_not_utf8', { path })]);
    });

    it('gives exit code 2 for two files and for an unknown option', async () => {
      const path = file('two.md', 'a\n');
      const two = await run(['markdown', path, path]);
      expect(two.code).toBe(EXIT_USAGE);
      expect(two.stderr).toEqual([
        t('cli.error.unexpected_argument', { command: 'markdown', argument: path }),
      ]);
      const option = await run(['markdown', path, '--fix']);
      expect(option.code).toBe(EXIT_USAGE);
      expect(option.stderr).toEqual([
        t('cli.error.unknown_option', { option: '--fix', command: 'markdown' }),
      ]);
    });

    it('reads a relative path from the working folder', async () => {
      file('relative.md', 'Text.\n');
      const result = await run(['markdown', 'relative.md', '--check'], work);
      expect(result.code).toBe(EXIT_OK);
    });
  });

  describe('help', () => {
    it('shows the command in the main help', async () => {
      const help = await run(['--help']);
      expect(help.stdout.join('\n')).toContain(t('cli.command.markdown.summary'));
    });

    it('shows the options and the exit codes of the command', async () => {
      const result = await run(['markdown', '--help']);
      expect(result.code).toBe(EXIT_OK);
      expect(result.stdout[0]).toBe(t('cli.markdown.usage'));
      const text = result.stdout.join('\n');
      for (const key of [
        'cli.markdown.description',
        'cli.markdown.description_check',
        'cli.option.check',
        'cli.option.json',
        'cli.markdown.exit.ok',
        'cli.markdown.exit.not_canonical',
        'cli.markdown.exit.usage',
        'cli.exit.unexpected',
      ]) {
        expect(text).toContain(t(key));
      }
      expect((await run(['help', 'markdown'])).stdout).toEqual(result.stdout);
    });

    it('takes all output text from the catalog', async () => {
      const path = file('catalog.md', 'a\nb\n');
      const runs = await Promise.all([
        run(['markdown', '--help']),
        run(['markdown', path, '--check']),
        run(['markdown']),
        run(['markdown', join(work, 'missing.md')]),
      ]);
      for (const result of runs) expect(allText(result)).not.toContain('[[');
    });
  });
});
