// The writer with no round-trip check, only for the recovery log (docs/M3-DESIGN.md Section 7.3).
//
// `writeMarkdownFile` checks the tree first and throws `MarkdownTreeError` for a tree that it cannot write
// with the same meaning. The editor must not save such a text. But a recovery text that is not perfect is
// better than no text. Thus the editor records the text of this function in the recovery log.

import type { MdRoot } from '../markdown/types.js';
import { writeNormalForm } from '../markdown/write/index.js';

/**
 * Write a full Markdown file as `writeMarkdownFile` does, but with no check. Never save the result to the
 * project file: use it only for the recovery log. The function can throw for a tree that the writer cannot
 * write at all, for example a table with rows of different lengths.
 */
export function writeMarkdownFileUnchecked(file: {
  frontMatter: string | null;
  tree: MdRoot;
}): string {
  const body = writeNormalForm(file.tree);
  if (file.frontMatter === null) return body;
  const frontMatter = file.frontMatter.endsWith('\n') ? file.frontMatter : `${file.frontMatter}\n`;
  if (body === '') return frontMatter;
  return `${frontMatter}\n${body}`;
}
