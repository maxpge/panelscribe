import { spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadCatalog, createTranslator } from '@panelscribe/core';
import { EXIT_ERRORS, EXIT_OK, EXIT_USAGE, createNodeReader } from '../src/index.js';
import { MAX_TEXT_FILE_MIB } from '../src/node-reader.js';
import { EXPECTED, FIXTURES_DIR, allText, run } from './helpers.js';

const t = createTranslator(loadCatalog());
const INVALID = Object.keys(EXPECTED).filter((name) => name.startsWith('invalid-'));

interface JsonIssue {
  code: string;
  severity: string;
  path: string;
  messageKey: string;
  params: Record<string, string | number>;
  message: string;
}

interface JsonReport {
  project: string;
  ok: boolean;
  errorCount: number;
  warningCount: number;
  exitCode: number;
  issues: JsonIssue[];
}

const temporary: string[] = [];

/** Copy the minimal fixture project to a temporary folder. */
function copyMinimal(): string {
  const dir = mkdtempSync(join(tmpdir(), 'panelscribe-cli-'));
  temporary.push(dir);
  const project = join(dir, 'project');
  cpSync(join(FIXTURES_DIR, 'minimal'), project, { recursive: true });
  return project;
}

afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('panelscribe validate', () => {
  it('finds no errors and no warnings in the minimal project', async () => {
    const result = await run(['validate', 'fixtures/projects/minimal']);
    expect(result.code).toBe(EXIT_OK);
    expect(result.stderr).toEqual([]);
    expect(result.stdout).toEqual([
      t('cli.validate.project', { path: join(FIXTURES_DIR, 'minimal') }),
      t('cli.validate.summary', { errors: 0, warnings: 0 }),
      t('cli.validate.result_ok'),
    ]);
  });

  it('gives a JSON report for the minimal project', async () => {
    const result = await run(['validate', '--json', 'fixtures/projects/minimal']);
    expect(result.code).toBe(EXIT_OK);
    const report = JSON.parse(result.stdout.join('\n')) as JsonReport;
    expect(report).toMatchObject({ ok: true, errorCount: 0, warningCount: 0, exitCode: 0 });
    expect(report.issues).toEqual([]);
  });

  it('has an expected result for each fixture project', () => {
    expect(INVALID.length).toBeGreaterThanOrEqual(20);
  });

  it.each(INVALID)('finds the expected error in %s', async (name) => {
    const expected = EXPECTED[name];
    if (!expected?.issue) throw new Error(`expected.json has no issue for ${name}`);
    const exitCode = expected.issue.code === 'project.file_missing' ? EXIT_USAGE : EXIT_ERRORS;

    const text = await run(['validate', join(FIXTURES_DIR, name)]);
    expect(text.code).toBe(exitCode);
    expect(text.stderr).toEqual([]);
    const issueLines = text.stdout.filter((line) =>
      line.startsWith(`${t('cli.severity.error')}: `),
    );
    expect(issueLines).toHaveLength(expected.errors);
    expect(issueLines[0]).toContain(`${expected.issue.path}: `);
    expect(issueLines[0]).toContain(`(${expected.issue.code})`);
    expect(text.stdout).toContain(
      t('cli.validate.summary', { errors: expected.errors, warnings: expected.warnings }),
    );

    const json = await run(['validate', join(FIXTURES_DIR, name), '--json']);
    expect(json.code).toBe(exitCode);
    const report = JSON.parse(json.stdout.join('\n')) as JsonReport;
    expect(report.ok).toBe(false);
    expect(report.errorCount).toBe(expected.errors);
    expect(report.warningCount).toBe(expected.warnings);
    expect(report.exitCode).toBe(exitCode);
    const issue = report.issues[0];
    expect(issue).toMatchObject({
      code: expected.issue.code,
      path: expected.issue.path,
      severity: 'error',
    });
    expect(issue?.params).toMatchObject(expected.issue.params ?? {});
    expect(issue?.message).toBe(t(issue?.messageKey ?? '', issue?.params));
    expect(issue?.message).not.toContain('[[');
  });

  it('tells the user that a folder with no panelscribe.yaml is not a project', async () => {
    const result = await run(['validate', 'fixtures/projects/invalid-project-file-missing']);
    expect(result.code).toBe(EXIT_USAGE);
    expect(result.stdout.at(-1)).toBe(t('cli.validate.result_no_project'));
  });

  it('gives exit code 2 if the folder does not exist', async () => {
    const result = await run(['validate', 'fixtures/projects/no-such-folder']);
    expect(result.code).toBe(EXIT_USAGE);
    expect(result.stdout).toEqual([]);
    expect(result.stderr).toEqual([
      t('cli.error.folder_not_found', { path: 'fixtures/projects/no-such-folder' }),
    ]);
  });

  it('gives exit code 2 if the path is a file', async () => {
    const result = await run(['validate', 'fixtures/projects/expected.json']);
    expect(result.code).toBe(EXIT_USAGE);
    expect(result.stderr).toEqual([
      t('cli.error.not_a_folder', { path: 'fixtures/projects/expected.json' }),
    ]);
  });

  it('gives exit code 2 if the project folder is missing', async () => {
    const result = await run(['validate']);
    expect(result.code).toBe(EXIT_USAGE);
    expect(result.stderr).toEqual([t('cli.error.missing_project')]);
  });

  it('gives exit code 2 for a second folder', async () => {
    const result = await run(['validate', 'a', 'b']);
    expect(result.code).toBe(EXIT_USAGE);
    expect(result.stderr).toEqual([
      t('cli.error.unexpected_argument', { command: 'validate', argument: 'b' }),
    ]);
  });

  it('gives exit code 2 for an unknown option', async () => {
    const result = await run(['validate', '--strict', 'fixtures/projects/minimal']);
    expect(result.code).toBe(EXIT_USAGE);
    expect(result.stderr).toEqual([
      t('cli.error.unknown_option', { option: '--strict', command: 'validate' }),
    ]);
  });

  it('gives exit code 2 for a value after a flag', async () => {
    const result = await run(['validate', '--json=yes', 'fixtures/projects/minimal']);
    expect(result.code).toBe(EXIT_USAGE);
    expect(result.stderr).toEqual([t('cli.error.option_value', { option: '--json' })]);
  });

  it('accepts a folder name that starts with a hyphen after "--"', async () => {
    const result = await run(['validate', '--', '-no-such-folder']);
    expect(result.code).toBe(EXIT_USAGE);
    expect(result.stderr).toEqual([t('cli.error.folder_not_found', { path: '-no-such-folder' })]);
  });

  it('reports a warning but gives exit code 0 for a project with only warnings', async () => {
    const project = copyMinimal();
    const original = readFileSync(join(project, 'panelscribe.yaml'), 'utf8');
    writeFileSync(join(project, 'panelscribe.yaml'), `${original}unknown_field: 1\n`);
    const result = await run(['validate', project]);
    expect(result.code).toBe(EXIT_OK);
    expect(result.stdout.some((line) => line.startsWith(`${t('cli.severity.warning')}: `))).toBe(
      true,
    );
    expect(result.stdout).toContain(t('cli.validate.summary', { errors: 0, warnings: 1 }));
  });
});

describe('the Node project reader', () => {
  it('reads files and lists folders inside the project', async () => {
    const reader = await createNodeReader(join(FIXTURES_DIR, 'minimal'));
    expect(await reader.readText('panelscribe.yaml')).toContain('format_version');
    expect(await reader.listDir('')).toContain('panelscribe.yaml');
    expect(await reader.readText('no-such-file.md')).toBeNull();
    expect(await reader.listDir('no-such-folder')).toBeNull();
    expect(await reader.listDir('panelscribe.yaml')).toBeNull();
    expect(await reader.readText('results')).toBeNull();
  });

  it('refuses paths outside the project folder', async () => {
    const reader = await createNodeReader(join(FIXTURES_DIR, 'minimal'));
    for (const path of ['../invalid-yaml-syntax/panelscribe.yaml', '/etc/hostname', 'a/../../x']) {
      await expect(reader.readText(path)).rejects.toMatchObject({
        code: 'path.outside_project',
        messageKey: 'error.path_outside_project',
      });
    }
    await expect(reader.listDir('..')).rejects.toMatchObject({ code: 'path.outside_project' });
  });

  it.skipIf(process.platform === 'win32')(
    'refuses a symbolic link to a file outside the project folder',
    async () => {
      const project = copyMinimal();
      const outside = join(project, '..', 'outside.md');
      writeFileSync(outside, '---\nid: outside\n---\n');
      symlinkSync(outside, join(project, 'sections', 'link.md'));
      const reader = await createNodeReader(project);
      await expect(reader.readText('sections/link.md')).rejects.toMatchObject({
        code: 'path.outside_project',
      });
    },
  );

  it.skipIf(process.platform === 'win32')(
    'reports a symbolic link to a file outside the project folder as an error',
    async () => {
      const project = copyMinimal();
      const outside = join(project, '..', 'outside.yaml');
      cpSync(join(project, 'panelscribe.yaml'), outside);
      rmSync(join(project, 'panelscribe.yaml'));
      symlinkSync(outside, join(project, 'panelscribe.yaml'));
      const result = await run(['validate', '--json', project]);
      const report = JSON.parse(result.stdout.join('\n')) as JsonReport;
      expect(result.code).toBe(EXIT_ERRORS);
      expect(report.issues).toEqual([
        expect.objectContaining({
          code: 'path.outside_project',
          path: 'panelscribe.yaml',
          messageKey: 'error.path_outside_project',
        }),
      ]);
    },
  );

  it('reports a file that is not UTF-8 text', async () => {
    const project = copyMinimal();
    writeFileSync(join(project, 'results', 'growth.md'), Buffer.from([0x41, 0xff, 0xfe, 0x42]));
    const result = await run(['validate', '--json', project]);
    const report = JSON.parse(result.stdout.join('\n')) as JsonReport;
    expect(report.issues.map((issue) => issue.code)).toContain('path.not_utf8');
    expect(allText(result)).not.toContain('[[');
  });

  it.skipIf(process.platform === 'win32')(
    'refuses a FIFO and does not block',
    async () => {
      const project = copyMinimal();
      const fifo = join(project, 'results', 'growth.md');
      rmSync(fifo);
      expect(spawnSync('mkfifo', [fifo]).status).toBe(0);
      const reader = await createNodeReader(project);
      await expect(reader.readText('results/growth.md')).rejects.toMatchObject({
        code: 'io.failed',
        messageKey: 'error.not_a_file',
        params: { path: 'results/growth.md' },
      });
      const result = await run(['validate', '--json', project]);
      const report = JSON.parse(result.stdout.join('\n')) as JsonReport;
      expect(report.issues.map((issue) => issue.messageKey)).toContain('error.not_a_file');
    },
    10_000,
  );

  it('refuses a file that is larger than the limit', async () => {
    const project = copyMinimal();
    const big = join(project, 'big.md');
    writeFileSync(big, '');
    // A sparse file uses almost no disk space.
    truncateSync(big, MAX_TEXT_FILE_MIB * 1024 * 1024 + 1);
    const reader = await createNodeReader(project);
    await expect(reader.readText('big.md')).rejects.toMatchObject({
      code: 'io.failed',
      messageKey: 'error.file_too_large',
      params: { path: 'big.md', limit: MAX_TEXT_FILE_MIB },
    });
  });

  it('keeps a byte order mark, as the Rust backend does', async () => {
    const project = copyMinimal();
    writeFileSync(join(project, 'bom.md'), Buffer.from([0xef, 0xbb, 0xbf, 0x41]));
    const reader = await createNodeReader(project);
    expect(await reader.readText('bom.md')).toBe('﻿A');
  });
});
