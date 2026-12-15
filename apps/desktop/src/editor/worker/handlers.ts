// The work of the Markdown workers (docs/M3-DESIGN.md Sections 7.1, 7.2, 7.3 and 7.9).
//
// These functions are pure. The worker module calls them for each message. The unit tests call them
// directly. They use only the core package: no DOM, no Tiptap.

import {
  MarkdownTreeError,
  ProseMirrorMapError,
  countManuscriptWords,
  findExportChanges,
  listCitations,
  listLabels,
  mdastToProseMirror,
  parseMarkdown,
  proseMirrorToMdast,
  readMarkdownFile,
  writeMarkdownFile,
  writeMarkdownFileUnchecked,
  type MdRoot,
  type PmDocJson,
} from '@panelscribe/core';
import {
  WORKER_LIMITS,
  type CompareBlock,
  type FileFacts,
  type WorkerRequest,
  type WorkerResult,
} from './protocol';

/**
 * The depth of a tree: the largest number of nested nodes with children (block containers and inline
 * containers). The function uses an explicit stack (Section 7.9, step OP4).
 */
export function treeDepth(root: { children?: unknown }): number {
  let max = 0;
  const stack: { node: unknown; depth: number }[] = [{ node: root, depth: 0 }];
  for (let item = stack.pop(); item !== undefined; item = stack.pop()) {
    const children = (item.node as { children?: unknown }).children;
    if (!Array.isArray(children)) continue;
    const depth = item.depth + 1;
    if (depth > max) max = depth;
    for (const child of children) stack.push({ node: child, depth });
  }
  return max;
}

/** The depth of ProseMirror JSON: the largest number of nested nodes with content. */
export function jsonDepth(root: unknown): number {
  let max = 0;
  const stack: { node: unknown; depth: number }[] = [{ node: root, depth: 0 }];
  for (let item = stack.pop(); item !== undefined; item = stack.pop()) {
    const content = (item.node as { content?: unknown } | null)?.content;
    if (!Array.isArray(content)) continue;
    const depth = item.depth + 1;
    if (depth > max) max = depth;
    for (const child of content) stack.push({ node: child, depth });
  }
  return max;
}

function facts(tree: MdRoot): FileFacts {
  return {
    labels: listLabels(tree),
    citations: listCitations(tree),
    words: countManuscriptWords(tree),
  };
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Steps OP3 to OP7b of the open (Section 7.1). */
export function openFile(text: string, kind: 'section' | 'result'): WorkerResult {
  const file = readMarkdownFile(text);
  if (kind === 'result' && (file.frontMatter === null || file.frontMatterUnclosed)) {
    return readOnly('frontMatter');
  }
  const depth = treeDepth(file.tree);
  if (depth > WORKER_LIMITS.depth) return { ...readOnly('tooDeep'), depth };
  let written: string;
  try {
    written = writeMarkdownFile({ frontMatter: file.frontMatter, tree: file.tree });
  } catch (error) {
    if (error instanceof MarkdownTreeError) {
      return { ...readOnly('check'), problems: error.problems, message: error.message };
    }
    throw error;
  }
  const canonical = written === text;
  // The full text gives line numbers that count the front matter (request of part B).
  const exportChanges = canonical ? [] : findExportChanges(text, written);
  const doc = mdastToProseMirror(file.tree);
  // OP7b: the editor form of the file must give the same text again.
  try {
    const again = writeMarkdownFile({
      frontMatter: file.frontMatter,
      tree: proseMirrorToMdast(doc),
    });
    if (again !== written) return { ...readOnly('check'), mappingChange: true };
  } catch (error) {
    if (error instanceof MarkdownTreeError || error instanceof ProseMirrorMapError) {
      return {
        ...readOnly('check'),
        mappingChange: true,
        problems: error instanceof MarkdownTreeError ? error.problems : [],
        message: error.message,
      };
    }
    throw error;
  }
  return {
    type: 'open',
    doc,
    frontMatter: file.frontMatter,
    savedText: written,
    canonical,
    exportChanges,
    facts: facts(file.tree),
  };
}

function readOnly(
  reason: 'check' | 'tooDeep' | 'frontMatter',
): Extract<WorkerResult, { type: 'openReadOnly' }> {
  return {
    type: 'openReadOnly',
    reason,
    problems: [],
    depth: null,
    mappingChange: false,
    message: null,
  };
}

/** A node of the tree with the fields that G11 reads. */
interface TreeNode {
  type: string;
  children?: TreeNode[];
  spread?: boolean;
}

/** True if a list item has no text: no blocks, or one paragraph with no content. */
function isEmptyItem(item: TreeNode | undefined): boolean {
  if (item?.type !== 'listItem') return false;
  const [first, ...rest] = item.children ?? [];
  if (first === undefined) return true;
  return rest.length === 0 && first.type === 'paragraph' && (first.children ?? []).length === 0;
}

/**
 * G11: copy a node with no empty first item in a list after a block of a list item. `afterBlock` is
 * true for a block after the first block of an item of a tight list: no blank line comes before it.
 */
function copyWithoutEmptyFirstItems(
  node: TreeNode,
  afterBlock: boolean,
  changes: { count: number },
): TreeNode | null {
  if (node.children === undefined) return node;
  let current = node;
  while (current.type === 'list' && afterBlock && isEmptyItem(current.children?.[0])) {
    changes.count += 1;
    const items = (current.children ?? []).slice(1);
    if (items.length === 0) return null;
    // An ordered list keeps its start number: a list that starts with a number other than 1 cannot
    // start in a paragraph.
    current = { ...current, children: items };
  }
  const children: TreeNode[] = [];
  for (const child of current.children ?? []) {
    const copy =
      current.type === 'list' && child.type === 'listItem'
        ? copyItem(child, current.spread !== true, changes)
        : copyWithoutEmptyFirstItems(child, false, changes);
    if (copy !== null) children.push(copy);
  }
  return { ...current, children };
}

/** G11: copy a list item. In an item of a tight list, no blank line separates the blocks. */
function copyItem(item: TreeNode, tight: boolean, changes: { count: number }): TreeNode {
  const children: TreeNode[] = [];
  for (const [index, child] of (item.children ?? []).entries()) {
    const copy = copyWithoutEmptyFirstItems(child, tight && index > 0, changes);
    if (copy !== null) children.push(copy);
  }
  return { ...item, children };
}

/**
 * G11 (docs/M3-DESIGN.md Section 6.7): a copy of the tree with no empty first item in a list that
 * comes after a block of a list item. In a tight list item, no Markdown text gives this item: after
 * the paragraph line of the item, a lone "-" is a setext underline, and an empty item cannot start a
 * list in a paragraph. The item has no text, thus the file loses no text. The editor keeps the item
 * until the user types its text or removes it. The function returns null if the tree has no such item.
 */
export function withoutEmptyFirstItems(tree: MdRoot): MdRoot | null {
  const changes = { count: 0 };
  const copy = copyWithoutEmptyFirstItems(tree as unknown as TreeNode, false, changes);
  return changes.count > 0 && copy !== null ? (copy as unknown as MdRoot) : null;
}

/** SV4: map the document to a tree and write it with the check. */
export function serializeDoc(doc: unknown, frontMatter: string | null): WorkerResult {
  let tree: MdRoot;
  try {
    tree = proseMirrorToMdast(doc as PmDocJson);
  } catch (error) {
    if (error instanceof ProseMirrorMapError) {
      return { type: 'serializeFailed', problems: [], path: error.path, message: error.message };
    }
    throw error;
  }
  try {
    const text = writeMarkdownFile({ frontMatter, tree });
    return { type: 'serialize', text, checked: true, facts: facts(tree) };
  } catch (error) {
    if (error instanceof MarkdownTreeError) {
      const reduced = withoutEmptyFirstItems(tree);
      if (reduced !== null) {
        try {
          const text = writeMarkdownFile({ frontMatter, tree: reduced });
          return { type: 'serialize', text, checked: true, facts: facts(reduced) };
        } catch (second) {
          if (!(second instanceof MarkdownTreeError)) throw second;
        }
      }
      const first = error.problems[0];
      return {
        type: 'serializeFailed',
        problems: error.problems,
        path: first ? first.path : null,
        message: error.message,
      };
    }
    throw error;
  }
}

/** Section 7.3: the writer with no check, only for the recovery log. */
export function serializeUnchecked(doc: unknown, frontMatter: string | null): WorkerResult {
  const mapped = proseMirrorToMdast(doc as PmDocJson);
  // G11: the recovery log also gets no empty first item, thus a restore reads the same lists.
  const tree = withoutEmptyFirstItems(mapped) ?? mapped;
  return {
    type: 'serializeUnchecked',
    text: writeMarkdownFileUnchecked({ frontMatter, tree }),
    checked: false,
    problems: [],
  };
}

/** The labels and the word count of a file for the label index (Section 7.9). */
export function fileLabels(text: string): WorkerResult {
  const file = readMarkdownFile(text);
  if (treeDepth(file.tree) > WORKER_LIMITS.depth) {
    throw new RangeError('The text has too many levels.');
  }
  return { type: 'labels', labels: listLabels(file.tree), words: countManuscriptWords(file.tree) };
}

/** "Paste as Markdown" (Section 6.4): the blocks of the text as ProseMirror JSON. */
export function pasteMarkdown(text: string): WorkerResult {
  if (text.length > WORKER_LIMITS.pasteChars) throw new RangeError('The text is too large.');
  const tree = parseMarkdown(text);
  const depth = treeDepth(tree);
  if (depth > WORKER_LIMITS.depth) return { type: 'pasteMarkdown', slice: [], depth };
  // The main thread loads the document with nodeFromJson and inserts its content (SectionEditor).
  const doc = mdastToProseMirror(tree);
  return { type: 'pasteMarkdown', slice: doc, depth };
}

/** Split a canonical text into its blocks: the parts between blank lines. */
export function textBlocks(text: string): string[] {
  return text
    .split(/\n{2,}/)
    .map((block) => block.replace(/\n+$/, ''))
    .filter((block) => block !== '');
}

/** The largest product of block counts for the full comparison. Larger texts use a simpler one. */
const COMPARE_LIMIT = 4_000_000;

/** Compare two texts by block (the conflict dialog, Section 5.5). */
export function compareTexts(mine: string, theirs: string): CompareBlock[] {
  const a = textBlocks(mine);
  const b = textBlocks(theirs);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }
  const out: CompareBlock[] = a.slice(0, start).map((text) => ({ kind: 'same', text }));
  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  if (midA.length * midB.length > COMPARE_LIMIT) {
    for (const text of midA) out.push({ kind: 'mine', text });
    for (const text of midB) out.push({ kind: 'theirs', text });
  } else {
    out.push(...lcsBlocks(midA, midB));
  }
  for (const text of a.slice(endA)) out.push({ kind: 'same', text });
  return out;
}

function lcsBlocks(a: readonly string[], b: readonly string[]): CompareBlock[] {
  const n = a.length;
  const m = b.length;
  const table = new Uint32Array((n + 1) * (m + 1));
  const at = (i: number, j: number): number => table[i * (m + 1) + j] ?? 0;
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i * (m + 1) + j] =
        a[i] === b[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }
  const out: CompareBlock[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ kind: 'same', text: a[i] as string });
      i += 1;
      j += 1;
    } else if (at(i + 1, j) >= at(i, j + 1)) {
      out.push({ kind: 'mine', text: a[i] as string });
      i += 1;
    } else {
      out.push({ kind: 'theirs', text: b[j] as string });
      j += 1;
    }
  }
  for (; i < n; i += 1) out.push({ kind: 'mine', text: a[i] as string });
  for (; j < m; j += 1) out.push({ kind: 'theirs', text: b[j] as string });
  return out;
}

/** Run one request. Throws for an unknown request type or an unexpected error. */
export function handleRequest(request: WorkerRequest): WorkerResult {
  switch (request.type) {
    case 'open':
      return openFile(request.text, request.kind);
    case 'serialize':
      return serializeDoc(request.doc, request.frontMatter);
    case 'serializeUnchecked':
      return serializeUnchecked(request.doc, request.frontMatter);
    case 'labels':
      return fileLabels(request.text);
    case 'pasteMarkdown':
      return pasteMarkdown(request.text);
    case 'compare':
      return { type: 'compare', blocks: compareTexts(request.mine, request.theirs) };
    default:
      throw new TypeError('Unknown request type.');
  }
}

export { message as errorMessage };
