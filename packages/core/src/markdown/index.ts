// The public API of the Markdown mapper (milestones M2a and M2b). docs/M2-DESIGN.md and
// docs/M2B-DESIGN.md give the rules.
//
// The design step gives the signatures. Part A owns this file and the bodies of the functions below.
// A body calls a module of part A.
// Part B owns "./prosemirror/index.ts". This file exports it, so part B does not change this file.
// "./errors.ts" belongs to the design step.

import { checkTree, writeChecked } from './check.js';
import { readMarkdownFile as readFile, writeMarkdownFile as writeFile } from './file.js';
import { listCitationItems, listLabelItems, listRawNodeItems } from './lists.js';
import { normalizeTree } from './normalize.js';
import { parseBody } from './parse.js';
import { semanticTree as makeSemanticTree } from './semantic.js';
import { normalizeText } from './text.js';
import type {
  CitationOccurrence,
  LabelOccurrence,
  MarkdownFile,
  MarkdownTreeProblem,
  MdRoot,
  RawNodeOccurrence,
  SemanticTree,
} from './types.js';

export * from './types.js';
export { MarkdownTreeError, ProseMirrorMapError } from './errors.js';
export * from './prosemirror/index.js';

// ---------------------------------------------------------------------------------------
// Part A: syntax, parser and canonical writer
// ---------------------------------------------------------------------------------------

/** The result of `normalizeMarkdownText`. */
export interface NormalizedText {
  /** The text with no byte order mark. CRLF and CR are LF. */
  text: string;
  hadByteOrderMark: boolean;
  hadCarriageReturns: boolean;
}

/** Remove a byte order mark at the start. Change each CRLF and each CR to LF. */
export function normalizeMarkdownText(text: string): NormalizedText {
  return normalizeText(text);
}

/**
 * Parse Markdown body text (no front matter) into a tree.
 * The function first calls `normalizeMarkdownText`. Positions refer to the normalized text.
 * The function never throws for a string input. Syntax that it cannot map becomes a raw node.
 */
export function parseMarkdown(body: string): MdRoot {
  return parseBody(body);
}

/**
 * Write a tree as canonical Markdown body text (FORMAT.md Section 8).
 * The result is "" for a tree with no blocks. Else it ends with one LF.
 * Throws `MarkdownTreeError` if `checkMarkdownTree` finds problems.
 */
export function writeMarkdown(tree: MdRoot): string {
  return writeChecked(tree);
}

/**
 * Find the problems that stop a correct write: for example, an affix that ends a citation group.
 * The function checks the local rules, then writes the tree, parses the result and compares the
 * semantic trees (docs/M2-DESIGN.md Section 10.11). A tree from `parseMarkdown` has no problems.
 */
export function checkMarkdownTree(tree: MdRoot): MarkdownTreeProblem[] {
  return checkTree(tree);
}

/**
 * Make the canonical form of a tree (docs/M2-DESIGN.md Section 9.1).
 * The writer and `semanticTree` use it. The function does not change its input.
 */
export function normalizeMarkdownTree(tree: MdRoot): MdRoot {
  return normalizeTree(tree);
}

/** Make the tree that the round-trip tests compare (docs/M2-DESIGN.md Section 9.2). */
export function semanticTree(tree: MdRoot): SemanticTree {
  return makeSemanticTree(tree);
}

/**
 * Read a full Markdown file: normalize the text, split the front matter, parse the body.
 * The front matter text stays as in the file, with LF line ends.
 */
export function readMarkdownFile(text: string): MarkdownFile {
  return readFile(text);
}

/**
 * Write a full Markdown file: the front matter text, one blank line, then the canonical body.
 * With no front matter, the result is the canonical body.
 */
export function writeMarkdownFile(file: { frontMatter: string | null; tree: MdRoot }): string {
  return writeFile(file);
}

/** True if the body text is in canonical form: `writeMarkdown(parseMarkdown(body)) === body`. */
export function isCanonicalMarkdown(body: string): boolean {
  try {
    return writeChecked(parseBody(body)) === body;
  } catch {
    return false;
  }
}

/**
 * List the citation items and reference items in source order.
 * The items of a footnote definition come at the place of its first reference, as in Pandoc.
 * Citations in raw nodes are not in the list. A citation in the text of a comment start has
 * `inComment: true` (docs/M2B-DESIGN.md Section 9.2).
 */
export function listCitations(tree: MdRoot): CitationOccurrence[] {
  return listCitationItems(tree);
}

/**
 * List the labels in source order: the IDs of headings, divs and spans, the labels of display
 * math, and the `ref` values of panels (docs/M2B-DESIGN.md Section 9.1). The function does not
 * check for duplicate labels.
 */
export function listLabels(tree: MdRoot): LabelOccurrence[] {
  return listLabelItems(tree);
}

/** List the raw nodes in source order. */
export function listRawNodes(tree: MdRoot): RawNodeOccurrence[] {
  return listRawNodeItems(tree);
}
