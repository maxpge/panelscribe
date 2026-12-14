// Files with front matter (docs/M2-DESIGN.md Sections 6.5 and 10.10).

import { splitFrontMatter } from '../parse/front-matter.js';
import { parseBody } from './parse.js';
import { normalizeText } from './text.js';
import type { MarkdownFile, MdRoot } from './types.js';
import { writeChecked } from './check.js';

/** Normalize the text, split the front matter and parse the body. */
export function readMarkdownFile(text: string): MarkdownFile {
  const normalized = normalizeText(text);
  const split = splitFrontMatter(normalized.text);
  let frontMatter: string | null = null;
  let body = normalized.text;
  if (split.kind === 'ok') {
    body = split.body;
    frontMatter = normalized.text.slice(0, normalized.text.length - body.length);
  }
  return {
    frontMatter,
    body,
    tree: parseBody(body),
    hadByteOrderMark: normalized.hadByteOrderMark,
    hadCarriageReturns: normalized.hadCarriageReturns,
    frontMatterUnclosed: split.kind === 'unclosed',
  };
}

/**
 * Write the front matter text, then one blank line, then the canonical body.
 * The front matter keeps its bytes. If it does not end with LF, the function adds LF.
 */
export function writeMarkdownFile(file: { frontMatter: string | null; tree: MdRoot }): string {
  const body = writeChecked(file.tree);
  if (file.frontMatter === null) return body;
  const frontMatter = file.frontMatter.endsWith('\n') ? file.frontMatter : `${file.frontMatter}\n`;
  if (body === '') return frontMatter;
  return `${frontMatter}\n${body}`;
}
