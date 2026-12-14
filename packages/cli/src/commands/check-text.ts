// The command "panelscribe check-text [files...]".
// With no files, the command checks all entries of the text catalog.
// With files, it checks the texts in the files.

import { readFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { checkText, type Catalog, type TextEntry } from '@panelscribe/core';
import { EXIT_ERRORS, EXIT_OK, EXIT_USAGE, type CliIo } from '../io.js';
import { catalog as defaultCatalog, t } from '../text.js';

export interface CheckTextOptions {
  json: boolean;
  /** The catalog to check if there are no files. Tests can give a different catalog. */
  catalog?: Catalog;
}

/** One problem in the output. The rule "catalog" is for problems in the catalog structure. */
export interface CheckTextIssue {
  id: string;
  rule: string;
  severity: 'error' | 'warning';
  message: string;
  excerpt: string;
  messageKey: string;
  params: Record<string, string | number>;
}

class InputError extends Error {
  constructor(
    readonly messageKey: string,
    readonly path: string,
  ) {
    super(messageKey);
  }
}

/** Find the problems in the structure of the catalog: duplicate keys, invalid keys and values. */
function catalogProblems(catalog: Catalog): CheckTextIssue[] {
  return catalog.problems.map((problem) => {
    const messageKey = `cli.check_text.problem.${problem.kind}`;
    const params = { key: problem.key, files: problem.files.join(', ') };
    return {
      id: problem.key === '' ? problem.files.join(', ') : problem.key,
      rule: 'catalog',
      severity: 'error',
      message: t(messageKey, params),
      excerpt: '',
      messageKey,
      params,
    };
  });
}

/**
 * Make text entries from a Markdown or plain text file. Each line is one entry with the ID "file:line".
 * The function ignores code blocks, HTML comments and table separator lines.
 * It removes the link targets and divides table rows into cells.
 */
export function entriesFromText(name: string, content: string): TextEntry[] {
  const entries: TextEntry[] = [];
  let fence: string | null = null;
  let inComment = false;
  content.split(/\r?\n/).forEach((raw, index) => {
    let line = raw;
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fence !== null) {
      if (fenceMatch?.[1]?.startsWith(fence)) fence = null;
      return;
    }
    if (fenceMatch?.[1] !== undefined) {
      fence = fenceMatch[1];
      return;
    }
    if (inComment) {
      const end = line.indexOf('-->');
      if (end === -1) return;
      line = line.slice(end + 3);
      inComment = false;
    }
    line = line.replace(/<!--.*?-->/g, ' ');
    const start = line.indexOf('<!--');
    if (start !== -1) {
      line = line.slice(0, start);
      inComment = true;
    }
    if (/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(line)) return;
    line = line
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/<(https?:[^>]+)>/g, '$1')
      .replace(/\*\*|__/g, '')
      .replace(/^\s*#{1,6}\s+/, '');
    if (/^\s*\|/.test(line)) {
      line = line
        .replace(/\\\|/g, '\uE000')
        .split('|')
        .map((cell) => cell.trim())
        .filter((cell) => cell !== '')
        .join('\n')
        .replace(/\uE000/g, '|');
    }
    if (line.trim() !== '') entries.push({ id: `${name}:${index + 1}`, text: line });
  });
  return entries;
}

/** Make text entries from a flat JSON catalog file. Each key is one entry with the ID "file#key". */
export function entriesFromJson(name: string, content: string): TextEntry[] {
  let data: unknown;
  try {
    data = JSON.parse(content);
  } catch {
    throw new InputError('cli.error.json_file', name);
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw new InputError('cli.error.json_file', name);
  }
  return Object.entries(data as Record<string, unknown>).map(([key, value]) => {
    if (typeof value !== 'string') throw new InputError('cli.error.json_file', name);
    return { id: `${name}#${key}`, text: value };
  });
}

const UTF8 = new TextDecoder('utf-8', { fatal: true });

async function entriesFromFile(cwd: string, name: string): Promise<TextEntry[]> {
  let bytes: Buffer;
  try {
    bytes = await readFile(resolve(cwd, name));
  } catch {
    throw new InputError('cli.error.file_read', name);
  }
  let content: string;
  try {
    content = UTF8.decode(bytes);
  } catch {
    throw new InputError('cli.error.file_not_utf8', name);
  }
  return extname(name).toLowerCase() === '.json'
    ? entriesFromJson(name, content)
    : entriesFromText(name, content);
}

/** Check the texts. Return the exit code. */
export async function runCheckText(
  files: readonly string[],
  options: CheckTextOptions,
  io: CliIo,
): Promise<number> {
  const issues: CheckTextIssue[] = [];
  let entries: TextEntry[];
  if (files.length === 0) {
    const catalog = options.catalog ?? defaultCatalog;
    issues.push(...catalogProblems(catalog));
    entries = Object.entries(catalog.messages).map(([id, text]) => ({ id, text }));
  } else {
    entries = [];
    try {
      for (const file of files) entries.push(...(await entriesFromFile(io.cwd, file)));
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      io.stderr(t(error.messageKey, { path: error.path }));
      return EXIT_USAGE;
    }
  }

  issues.push(...checkText(entries, { translate: t }));
  const errors = issues.filter((issue) => issue.severity === 'error').length;
  const warnings = issues.length - errors;
  const exitCode = errors > 0 ? EXIT_ERRORS : EXIT_OK;

  if (options.json) {
    const output = { count: entries.length, errorCount: errors, warningCount: warnings, issues };
    io.stdout(JSON.stringify(output, null, 2));
    return exitCode;
  }

  for (const issue of issues) {
    io.stdout(
      t('cli.check_text.issue', {
        severity: t(`cli.severity.${issue.severity}`),
        id: issue.id,
        message: issue.message,
        rule: issue.rule,
      }),
    );
    if (issue.excerpt !== '')
      io.stdout(`  ${t('cli.check_text.excerpt', { excerpt: issue.excerpt })}`);
  }
  io.stdout(t('cli.check_text.summary', { count: entries.length, errors, warnings }));
  io.stdout(t(errors > 0 ? 'cli.check_text.result_errors' : 'cli.check_text.result_ok'));
  return exitCode;
}
