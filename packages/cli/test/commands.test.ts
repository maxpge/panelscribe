import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createTranslator, loadCatalog, mergeCatalogs } from '@panelscribe/core';
import { entriesFromText, runCheckText } from '../src/commands/check-text.js';
import {
  EXIT_ERRORS,
  EXIT_OK,
  EXIT_UNEXPECTED,
  EXIT_USAGE,
  runCliAndReport,
} from '../src/index.js';
import { REPO_ROOT, allText, run } from './helpers.js';

const t = createTranslator(loadCatalog());
const work = mkdtempSync(join(tmpdir(), 'panelscribe-cli-text-'));

afterAll(() => rmSync(work, { recursive: true, force: true }));

interface CheckJson {
  count: number;
  errorCount: number;
  warningCount: number;
  issues: { id: string; rule: string; severity: string; message: string }[];
}

describe('panelscribe check-text', () => {
  it('finds no errors in the text catalog', async () => {
    const result = await run(['check-text']);
    expect(result.code).toBe(EXIT_OK);
    expect(result.stdout.at(-1)).toBe(t('cli.check_text.result_ok'));
  });

  it('gives a JSON report with the number of checked catalog entries', async () => {
    const result = await run(['check-text', '--json']);
    const report = JSON.parse(result.stdout.join('\n')) as CheckJson;
    expect(result.code).toBe(EXIT_OK);
    expect(report.count).toBe(Object.keys(loadCatalog().messages).length);
    expect(report.errorCount).toBe(0);
  });

  it('finds errors in a JSON file and gives exit code 1', async () => {
    const file = join(work, 'bad.json');
    writeFileSync(
      file,
      JSON.stringify({ 'x.one': 'Oops! Something went wrong.', 'x.two': 'Start Zotero.' }),
    );
    const result = await run(['check-text', '--json', file]);
    const report = JSON.parse(result.stdout.join('\n')) as CheckJson;
    expect(result.code).toBe(EXIT_ERRORS);
    expect(report.count).toBe(2);
    const rules = report.issues.map((issue) => `${issue.id.split('#')[1]}:${issue.rule}`);
    expect(rules).toContain('x.one:exclamation');
    expect(rules).toContain('x.one:word-list');
    expect(rules.some((rule) => rule.startsWith('x.two'))).toBe(false);
  });

  it('prints each issue with its text', async () => {
    const file = join(work, 'bad.txt');
    writeFileSync(file, 'Start Zotero.\nDo not utilize the export dialog.\n');
    const result = await run(['check-text', file]);
    expect(result.code).toBe(EXIT_ERRORS);
    expect(result.stdout[0]).toBe(
      t('cli.check_text.issue', {
        severity: t('cli.severity.error'),
        id: `${file}:2`,
        message: t('ste.word_replace', { word: 'utilize', suggestion: 'use' }),
        rule: 'word-list',
      }),
    );
    expect(result.stdout[1]).toBe(`  ${t('cli.check_text.excerpt', { excerpt: 'utilize' })}`);
    expect(result.stdout).toContain(
      t('cli.check_text.summary', { count: 2, errors: 1, warnings: 0 }),
    );
  });

  it('ignores code blocks, comments and link targets in Markdown files', () => {
    const markdown = [
      '# Build the application',
      '',
      '```sh',
      'echo "Oops! This is code."',
      '```',
      '<!-- Oops! A comment. -->',
      'Read [the guide](https://example.org/simply-a-path).',
      '| Tool | Use |',
      '|---|---|',
      '| pandoc | Make DOCX files. |',
      '- **Signatures.** The installers have no signature.',
    ].join('\n');
    const entries = entriesFromText('a.md', markdown);
    expect(entries).toEqual([
      { id: 'a.md:1', text: 'Build the application' },
      { id: 'a.md:7', text: 'Read the guide.' },
      { id: 'a.md:8', text: 'Tool\nUse' },
      { id: 'a.md:10', text: 'pandoc\nMake DOCX files.' },
      { id: 'a.md:11', text: '- Signatures. The installers have no signature.' },
    ]);
  });

  it('gives exit code 2 for a file that does not exist', async () => {
    const result = await run(['check-text', join(work, 'missing.md')]);
    expect(result.code).toBe(EXIT_USAGE);
    expect(result.stderr).toEqual([t('cli.error.file_read', { path: join(work, 'missing.md') })]);
  });

  it('gives exit code 2 for a JSON file that is not a flat object of texts', async () => {
    const file = join(work, 'nested.json');
    writeFileSync(file, JSON.stringify({ a: { b: 'Text.' } }));
    const result = await run(['check-text', file]);
    expect(result.code).toBe(EXIT_USAGE);
    expect(result.stderr).toEqual([t('cli.error.json_file', { path: file })]);
  });

  it('reports a key that is in two catalog files as an error', async () => {
    const catalog = mergeCatalogs({
      common: { 'x.same': 'Start Zotero.' },
      cli: { 'x.same': 'Start Zotero.' },
    });
    const lines: string[] = [];
    const code = await runCheckText(
      [],
      { json: false, catalog },
      { stdout: (line) => lines.push(line), stderr: (line) => lines.push(line), cwd: REPO_ROOT },
    );
    expect(code).toBe(EXIT_ERRORS);
    expect(lines[0]).toContain(
      t('cli.check_text.problem.duplicate_key', { key: 'x.same', files: 'common, cli' }),
    );
  });
});

describe('panelscribe version', () => {
  it('shows the CLI version and the pinned sidecar versions from sidecars.json', async () => {
    const manifest = JSON.parse(readFileSync(join(REPO_ROOT, 'sidecars.json'), 'utf8')) as Record<
      string,
      { version: string }
    >;
    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'packages/cli/package.json'), 'utf8')) as {
      version: string;
    };
    const result = await run(['version']);
    expect(result.code).toBe(EXIT_OK);
    expect(result.stdout).toEqual([
      t('cli.version.tool', { version: pkg.version }),
      t('cli.version.sidecars'),
      `  ${t('cli.version.sidecar', { name: 'pandoc', version: manifest.pandoc?.version ?? '' })}`,
      `  ${t('cli.version.sidecar', { name: 'typst', version: manifest.typst?.version ?? '' })}`,
    ]);
    expect(manifest.pandoc?.version).toBe('3.14');
    expect(manifest.typst?.version).toBe('0.15.1');
  });

  it('gives exit code 2 for an argument', async () => {
    const result = await run(['version', 'extra']);
    expect(result.code).toBe(EXIT_USAGE);
  });
});

describe('help and usage errors', () => {
  it('shows the main help for --help and for "help"', async () => {
    const help = await run(['--help']);
    expect(help.code).toBe(EXIT_OK);
    expect(help.stdout[0]).toMatch(/^Panelscribe CLI /);
    expect(help.stdout.join('\n')).toContain(t('cli.command.validate.summary'));
    expect(help.stdout.join('\n')).toContain(t('cli.command.check_text.summary'));
    expect(help.stdout.join('\n')).toContain(t('cli.command.version.summary'));
    expect((await run(['help'])).stdout).toEqual(help.stdout);
    expect((await run(['-h'])).stdout).toEqual(help.stdout);
  });

  it.each(['validate', 'check-text', 'version'])(
    'shows the help of the command %s',
    async (name) => {
      const result = await run([name, '--help']);
      expect(result.code).toBe(EXIT_OK);
      expect(result.stdout[0]).toMatch(new RegExp(`^Usage: panelscribe ${name}`));
      expect((await run(['help', name])).stdout).toEqual(result.stdout);
    },
  );

  it('gives exit code 2 with no command', async () => {
    const result = await run([]);
    expect(result.code).toBe(EXIT_USAGE);
    expect(result.stderr).toEqual([t('cli.error.no_command')]);
  });

  it('gives exit code 2 for an unknown command', async () => {
    const result = await run(['export']);
    expect(result.code).toBe(EXIT_USAGE);
    expect(result.stderr).toEqual([t('cli.error.unknown_command', { command: 'export' })]);
    expect((await run(['help', 'export'])).code).toBe(EXIT_USAGE);
  });

  it('gives exit code 2 for an unknown option before the command', async () => {
    const result = await run(['--json', 'validate']);
    expect(result.code).toBe(EXIT_USAGE);
    expect(result.stderr).toEqual([t('cli.error.unknown_main_option', { option: '--json' })]);
  });

  it.each(['validate', 'check-text', 'version'])(
    'shows the exit code 3 in the help of the command %s',
    async (name) => {
      const result = await run([name, '--help']);
      expect(result.stdout.join('\n')).toContain(t('cli.exit.unexpected'));
    },
  );

  it('gives exit code 3 and a message for an unexpected error', async () => {
    const stderr: string[] = [];
    const code = await runCliAndReport(['version'], {
      stdout: () => {
        throw new Error('the output is closed');
      },
      stderr: (line) => stderr.push(line),
      cwd: REPO_ROOT,
    });
    expect(code).toBe(EXIT_UNEXPECTED);
    expect(stderr).toEqual([t('cli.error.unexpected', { message: 'the output is closed' })]);
  });

  it('takes all output text from the catalog', async () => {
    const runs = await Promise.all([
      run(['--help']),
      run(['validate', '--help']),
      run(['check-text', '--help']),
      run(['version', '--help']),
      run(['validate', 'fixtures/projects/invalid-lock-json']),
      run(['check-text']),
      run(['version']),
      run(['nothing']),
    ]);
    for (const result of runs) expect(allText(result)).not.toContain('[[');
    const keys = Object.keys(loadCatalog().messages).filter((key) => key.startsWith('cli.'));
    expect(keys.every((key) => loadCatalog().sources[key] === 'cli')).toBe(true);
  });
});
