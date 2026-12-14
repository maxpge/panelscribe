// The public API of the Markdown mapper (milestone M2a). docs/M2-DESIGN.md gives the rules.
//
// The design step gives the signatures. The bodies throw until part A and part B build them.
// Part A owns the functions in "Part A". Part B owns the functions in "Part B".
// Each part replaces only the bodies of its functions. A body calls a module of the part.

import type {
  CitationOccurrence,
  MarkdownFile,
  MarkdownTreeProblem,
  MdRoot,
  PmDocJson,
  RawNodeOccurrence,
  SemanticTree,
} from './types.js';

export * from './types.js';

/** The text of the error that a function gives until its part builds it. */
export const NOT_BUILT = 'not built yet';

function notBuilt(..._args: unknown[]): never {
  throw new Error(NOT_BUILT);
}

/** `writeMarkdown` gives this error if `checkMarkdownTree` finds problems. */
export class MarkdownTreeError extends Error {
  readonly problems: MarkdownTreeProblem[];

  constructor(problems: MarkdownTreeProblem[]) {
    super(`The Markdown tree has ${problems.length} problems.`);
    this.name = 'MarkdownTreeError';
    this.problems = problems;
  }
}

/** `proseMirrorToMdast` gives this error if the JSON does not agree with the ProseMirror schema. */
export class ProseMirrorMapError extends Error {
  /** The path of content indexes from the doc node to the incorrect node. */
  readonly path: number[];

  constructor(message: string, path: number[]) {
    super(message);
    this.name = 'ProseMirrorMapError';
    this.path = path;
  }
}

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
  return notBuilt(text);
}

/**
 * Parse Markdown body text (no front matter) into a tree.
 * The function first calls `normalizeMarkdownText`. Positions refer to the normalized text.
 * The function never throws for a string input. Syntax that it cannot map becomes a raw node.
 */
export function parseMarkdown(body: string): MdRoot {
  return notBuilt(body);
}

/**
 * Write a tree as canonical Markdown body text (FORMAT.md Section 8).
 * The result is "" for a tree with no blocks. Else it ends with one LF.
 * Throws `MarkdownTreeError` if `checkMarkdownTree` finds problems.
 */
export function writeMarkdown(tree: MdRoot): string {
  return notBuilt(tree);
}

/**
 * Find the problems that stop a correct write: for example, an affix that ends a citation group.
 * A tree from `parseMarkdown` has no problems.
 */
export function checkMarkdownTree(tree: MdRoot): MarkdownTreeProblem[] {
  return notBuilt(tree);
}

/**
 * Make the canonical form of a tree (docs/M2-DESIGN.md Section 9.1).
 * The writer and `semanticTree` use it. The function does not change its input.
 */
export function normalizeMarkdownTree(tree: MdRoot): MdRoot {
  return notBuilt(tree);
}

/** Make the tree that the round-trip tests compare (docs/M2-DESIGN.md Section 9.2). */
export function semanticTree(tree: MdRoot): SemanticTree {
  return notBuilt(tree);
}

/**
 * Read a full Markdown file: normalize the text, split the front matter, parse the body.
 * The front matter text stays as in the file, with LF line ends.
 */
export function readMarkdownFile(text: string): MarkdownFile {
  return notBuilt(text);
}

/**
 * Write a full Markdown file: the front matter text, one blank line, then the canonical body.
 * With no front matter, the result is the canonical body.
 */
export function writeMarkdownFile(file: { frontMatter: string | null; tree: MdRoot }): string {
  return notBuilt(file);
}

/** True if the body text is in canonical form: `writeMarkdown(parseMarkdown(body)) === body`. */
export function isCanonicalMarkdown(body: string): boolean {
  return notBuilt(body);
}

/** List the citation items and reference items in source order. */
export function listCitations(tree: MdRoot): CitationOccurrence[] {
  return notBuilt(tree);
}

/** List the raw nodes in source order. */
export function listRawNodes(tree: MdRoot): RawNodeOccurrence[] {
  return notBuilt(tree);
}

// ---------------------------------------------------------------------------------------
// Part B: ProseMirror schema and mapper
// ---------------------------------------------------------------------------------------
// Part B also exports `proseMirrorSchemaSpec` and `createProseMirrorSchema()` from
// "./prosemirror/schema.js", after it installs prosemirror-model.

/** Map a Markdown tree to ProseMirror JSON. The result agrees with the schema. */
export function mdastToProseMirror(tree: MdRoot): PmDocJson {
  return notBuilt(tree);
}

/**
 * Map ProseMirror JSON to a Markdown tree. The result has no positions.
 * Throws `ProseMirrorMapError` if the JSON does not agree with the schema.
 */
export function proseMirrorToMdast(doc: PmDocJson): MdRoot {
  return notBuilt(doc);
}
