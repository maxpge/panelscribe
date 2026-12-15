// The command "panelscribe markdown <file> [--check] [--json]" (docs/M2-DESIGN.md Section 14 and
// docs/M2B-DESIGN.md Section 14). The command reads a Markdown file and writes its canonical form. It
// does not change the file.

import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  listCitations,
  listLabels,
  listRawNodes,
  MarkdownTreeError,
  readMarkdownFile,
  writeMarkdownFile,
} from '@panelscribe/core';
import { EXIT_ERRORS, EXIT_OK, EXIT_USAGE, type CliIo } from '../io.js';
import { t } from '../text.js';

export interface MarkdownOptions {
  /** Compare the file with its canonical form. Do not write the canonical form. */
  check: boolean;
  /** Write the result as JSON. */
  json: boolean;
}

/**
 * Decode UTF-8 and keep a byte order mark in the text. Thus `readMarkdownFile` can report it, and a file
 * with a byte order mark is not in canonical form.
 */
const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** Read a Markdown file and write its canonical form, or compare the file with it. Return the exit code. */
export async function runMarkdown(
  file: string,
  options: MarkdownOptions,
  io: CliIo,
): Promise<number> {
  const path = resolve(io.cwd, file);
  let bytes: Uint8Array;
  try {
    bytes = await readFile(path);
  } catch {
    io.stderr(t('cli.error.file_read', { path: file }));
    return EXIT_USAGE;
  }
  let text: string;
  try {
    text = UTF8.decode(bytes);
  } catch {
    io.stderr(t('cli.error.file_not_utf8', { path: file }));
    return EXIT_USAGE;
  }

  const parsed = readMarkdownFile(text);
  let output: string;
  try {
    output = writeMarkdownFile({ frontMatter: parsed.frontMatter, tree: parsed.tree });
  } catch (error) {
    // A parsed tree has no problems (Section 10.11). Open issue O15 gives a known exception.
    if (!(error instanceof MarkdownTreeError)) throw error;
    io.stderr(t('cli.markdown.not_writable', { path: file, count: error.problems.length }));
    return EXIT_ERRORS;
  }
  // The original text is the reference. Thus a byte order mark or a CR character makes the file not canonical.
  const canonical = output === text;
  const exitCode = options.check && !canonical ? EXIT_ERRORS : EXIT_OK;

  if (options.json) {
    const report = {
      file: path,
      canonical,
      hadByteOrderMark: parsed.hadByteOrderMark,
      hadCarriageReturns: parsed.hadCarriageReturns,
      frontMatterUnclosed: parsed.frontMatterUnclosed,
      citations: listCitations(parsed.tree),
      labels: listLabels(parsed.tree),
      rawNodes: listRawNodes(parsed.tree),
      ...(options.check ? {} : { output }),
    };
    io.stdout(JSON.stringify(report, null, 2));
    return exitCode;
  }

  if (options.check) {
    io.stdout(
      t('cli.markdown.summary', {
        citations: listCitations(parsed.tree).length,
        labels: listLabels(parsed.tree).length,
        raw: listRawNodes(parsed.tree).length,
      }),
    );
    io.stdout(
      t(canonical ? 'cli.markdown.result_canonical' : 'cli.markdown.result_not_canonical', {
        path: file,
      }),
    );
    return exitCode;
  }

  // The output ends with one LF, or it is empty. `io.stdout` adds the LF of the last line.
  if (output !== '') io.stdout(output.endsWith('\n') ? output.slice(0, -1) : output);
  return EXIT_OK;
}
