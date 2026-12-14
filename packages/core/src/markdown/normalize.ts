// The normal form of a tree (docs/M2-DESIGN.md Section 9.1).
//
// The function makes a copy and changes the copy. It uses explicit stacks, not recursion, because a
// document can have deep nesting (Section 12.5).

import { findReservedPrefix } from '../ids.js';
import { childPath, type PathLink } from './path.js';
import { trimMath } from './syntax/math-grammar.js';
import { collectRuns, joinRuns, releaseSpanSpaces, runsToInline, sameMarks } from './runs.js';
import type {
  MdBlock,
  MdBlockquote,
  MdCitationGroup,
  MdFootnoteDefinition,
  MdHeading,
  MdInline,
  MdInlineAtom,
  MdList,
  MdListItem,
  MdParagraph,
  MdRoot,
  MdRun,
  MdTable,
  MdTableCell,
  MdTableRow,
} from './types.js';
import { isWideWithDefaults } from './write/table.js';

/** The kind of inline content. */
type InlineKind = 'paragraph' | 'heading' | 'cell';

/** A node that has inline content. */
interface InlineHolder {
  node: { children: MdInline[] };
  kind: InlineKind;
  inNote: boolean;
  runs: MdRun[];
}

/** A list of blocks in the copy: the children of the root or of a container. */
interface BlockList {
  blocks: MdBlock[];
  owner: MdRoot | MdBlock | MdListItem;
}

/** The copy of a tree and what the normal form needs to know about it. */
interface Collected {
  root: MdRoot;
  holders: InlineHolder[];
  blockLists: BlockList[];
  definitions: MdFootnoteDefinition[];
  tables: MdTable[];
}

/** A map from each node of the copy to the path of its node in the input tree (null is the root). */
export type OriginMap = WeakMap<object, PathLink | null>;

function isSpaceOrTab(char: string | undefined): boolean {
  return char === ' ' || char === '\t';
}

function trimEndWhite(text: string): string {
  let end = text.length;
  while (end > 0 && /\s/u.test(text[end - 1] ?? '')) {
    // An escaped space ("\ ") stays.
    let backslashes = 0;
    while (text[end - 2 - backslashes] === '\\') backslashes += 1;
    if (backslashes % 2 === 1) break;
    end -= 1;
  }
  return text.slice(0, end);
}

/** A list of blocks to copy, in the explicit stack of `collect`. */
interface Frame {
  source: readonly MdBlock[];
  target: MdBlock[];
  owner: MdRoot | MdBlock | MdListItem;
  index: number;
  inNote: boolean;
  path: PathLink | null;
  visited: boolean;
}

/**
 * Copy the blocks of a tree in document order (depth first). Record the inline content, the block
 * lists (parents before children) and the footnote definitions.
 */
function collect(tree: MdRoot, origins: OriginMap | undefined): Collected {
  const root: MdRoot = { type: 'root', children: [] };
  const result: Collected = { root, holders: [], blockLists: [], definitions: [], tables: [] };
  origins?.set(root, null);
  const stack: Frame[] = [
    {
      source: tree.children,
      target: root.children,
      owner: root,
      index: 0,
      inNote: false,
      path: null,
      visited: false,
    },
  ];
  while (stack.length > 0) {
    const frame = stack[stack.length - 1];
    if (frame === undefined) break;
    if (!frame.visited) {
      frame.visited = true;
      result.blockLists.push({ blocks: frame.target, owner: frame.owner });
    }
    const block = frame.source[frame.index];
    if (block === undefined) {
      stack.pop();
      continue;
    }
    const path = childPath(frame.path, frame.index);
    frame.index += 1;
    const frames: Frame[] = [];
    const copy = copyBlock(block, frame.inNote, path, result, frames);
    origins?.set(copy, path);
    frame.target.push(copy);
    // The first child list must be on the top of the stack.
    for (let index = frames.length - 1; index >= 0; index -= 1) {
      const next = frames[index];
      if (next) stack.push(next);
    }
  }
  return result;
}

function copyBlock(
  block: MdBlock,
  inNote: boolean,
  path: PathLink,
  result: Collected,
  frames: Frame[],
): MdBlock {
  const addInline = (
    node: { children: MdInline[] },
    kind: InlineKind,
    source: MdInline[],
  ): void => {
    result.holders.push({ node, kind, inNote, runs: collectRuns(source) });
  };
  const addBlocks = (
    owner: MdBlock | MdListItem,
    source: readonly MdBlock[],
    target: MdBlock[],
    note: boolean,
    at: PathLink,
  ): void => {
    frames.push({ source, target, owner, index: 0, inNote: note, path: at, visited: false });
  };
  switch (block.type) {
    case 'paragraph': {
      const copy: MdParagraph = { type: 'paragraph', children: [] };
      addInline(copy, 'paragraph', block.children);
      return copy;
    }
    case 'heading': {
      const copy: MdHeading = { type: 'heading', depth: block.depth, children: [] };
      if (block.attributes !== undefined) copy.attributes = block.attributes;
      addInline(copy, 'heading', block.children);
      return copy;
    }
    case 'thematicBreak':
      return { type: 'thematicBreak' };
    case 'code':
      return { type: 'code', lang: block.lang, value: block.value };
    case 'rawBlock':
      return { type: 'rawBlock', value: block.value, reason: block.reason };
    case 'blockquote': {
      const copy: MdBlockquote = { type: 'blockquote', children: [] };
      addBlocks(copy, block.children, copy.children, inNote, path);
      return copy;
    }
    case 'list': {
      const copy: MdList = {
        type: 'list',
        ordered: block.ordered,
        start: block.ordered ? (block.start ?? 1) : null,
        delimiter: block.ordered ? (block.delimiter ?? 'period') : null,
        spread: block.spread,
        children: [],
      };
      block.children.forEach((item, index) => {
        const itemCopy: MdListItem = { type: 'listItem', children: [] };
        copy.children.push(itemCopy);
        addBlocks(itemCopy, item.children, itemCopy.children, inNote, childPath(path, index));
      });
      return copy;
    }
    case 'table': {
      const copy: MdTable = {
        type: 'table',
        align: [...block.align],
        columnWidths: block.columnWidths === null ? null : [...block.columnWidths],
        children: [],
      };
      for (const row of block.children) {
        const rowCopy: MdTableRow = { type: 'tableRow', children: [] };
        for (const cell of row.children) {
          const cellCopy: MdTableCell = { type: 'tableCell', children: [] };
          addInline(cellCopy, 'cell', cell.children);
          rowCopy.children.push(cellCopy);
        }
        copy.children.push(rowCopy);
      }
      result.tables.push(copy);
      return copy;
    }
    case 'footnoteDefinition': {
      const copy: MdFootnoteDefinition = {
        type: 'footnoteDefinition',
        label: block.label,
        children: [],
      };
      result.definitions.push(copy);
      addBlocks(copy, block.children, copy.children, true, path);
      return copy;
    }
    default: {
      // A block type that this version does not know: keep a copy of it.
      return { ...(block as object) } as MdBlock;
    }
  }
}

/** Copy an atom with no position. Steps N11 and N13 change math and citation groups. */
function copyAtom(node: MdInlineAtom): MdInlineAtom | null {
  switch (node.type) {
    case 'break':
      return { type: 'break' };
    case 'inlineMath': {
      const value = trimMath(node.value);
      return value === '' ? null : { type: 'inlineMath', value };
    }
    case 'displayMath': {
      const copy: MdInlineAtom = { type: 'displayMath', value: trimMath(node.value) };
      if (node.attributes !== undefined) copy.attributes = node.attributes;
      return copy;
    }
    case 'citationGroup': {
      const group: MdCitationGroup = {
        type: 'citationGroup',
        mode: node.mode,
        items: node.items.map((item) => ({
          key: item.key,
          kind: findReservedPrefix(item.key) === null ? 'citation' : 'reference',
          suppressAuthor: item.suppressAuthor,
          prefix: item.prefix,
          suffix: trimEndWhite(item.suffix),
        })),
      };
      return group;
    }
    case 'footnoteReference':
      return { type: 'footnoteReference', label: node.label };
    case 'rawInline':
      return { type: 'rawInline', value: node.value, reason: node.reason };
    default: {
      const copy: MdInlineAtom & { position?: unknown } = { ...(node as MdInlineAtom) };
      delete copy.position;
      return copy;
    }
  }
}

function isPlainText(run: MdRun | undefined): run is Extract<MdRun, { kind: 'text' }> {
  return run?.kind === 'text' && !run.marks.some((mark) => mark.type === 'code');
}

/** True for a raw inline HTML comment or processing instruction (`<!--` or `<?`). */
function isMarkupAtom(run: MdRun): boolean {
  if (run.kind !== 'atom' || run.node.type !== 'rawInline') return false;
  return run.node.reason === 'html-inline' && /^<(?:!--|\?)/.test(run.node.value);
}

function isBreak(run: MdRun | undefined): boolean {
  return run?.kind === 'atom' && run.node.type === 'break';
}

/**
 * Step N2: remove spaces, tabs and hard breaks at the start (`fromStart`) or the end of the runs.
 * Pandoc reads a hard break at the start of a paragraph, but the normal form removes it (Section
 * 8.2 lists this difference).
 */
function trimRuns(runs: MdRun[], fromStart: boolean): void {
  let removedBreak: MdRun | undefined;
  for (;;) {
    const index = fromStart ? 0 : runs.length - 1;
    const run = runs[index];
    if (run === undefined) return;
    if (isBreak(run)) {
      removedBreak = run;
      runs.splice(index, 1);
      continue;
    }
    if (!isPlainText(run)) {
      // A comment or "<?" at the start of a paragraph line is a raw block (rule B14). The hard
      // break before it stays: without it, the paragraph cannot be written.
      if (fromStart && removedBreak !== undefined && isMarkupAtom(run)) runs.unshift(removedBreak);
      return;
    }
    let text = run.text;
    if (fromStart) {
      let cut = 0;
      while (isSpaceOrTab(text[cut])) cut += 1;
      text = text.slice(cut);
    } else {
      let cut = text.length;
      while (cut > 0 && isSpaceOrTab(text[cut - 1])) cut -= 1;
      text = text.slice(0, cut);
    }
    if (text === '') {
      runs.splice(index, 1);
      continue;
    }
    runs[index] = { kind: 'text', text, marks: run.marks };
    return;
  }
}

/**
 * Step N2: remove spaces and tabs before and after each hard break. Before the break, only text
 * with the same marks as the break loses its spaces. Pandoc keeps a space before a mark that starts
 * with a break.
 */
function trimAroundBreaks(runs: MdRun[]): void {
  for (let index = 0; index < runs.length; index += 1) {
    const hardBreak = runs[index];
    if (hardBreak === undefined || !isBreak(hardBreak)) continue;
    for (let at = index - 1; at >= 0; at -= 1) {
      const run = runs[at];
      if (!isPlainText(run) || !sameMarks(run.marks, hardBreak.marks)) break;
      let cut = run.text.length;
      while (cut > 0 && isSpaceOrTab(run.text[cut - 1])) cut -= 1;
      runs[at] = { kind: 'text', text: run.text.slice(0, cut), marks: run.marks };
      if (cut > 0) break;
    }
    for (let at = index + 1; at < runs.length; at += 1) {
      const run = runs[at];
      if (!isPlainText(run)) break;
      let cut = 0;
      while (isSpaceOrTab(run.text[cut])) cut += 1;
      runs[at] = { kind: 'text', text: run.text.slice(cut), marks: run.marks };
      if (cut < run.text.length) break;
    }
  }
}

/**
 * Steps N1 to N5, N7, N11 to N13 for one inline content. Each footnote reference outside a
 * footnote definition goes into `references`.
 */
function normalizeRuns(holder: InlineHolder, references: string[]): MdRun[] {
  const runs: MdRun[] = [];
  for (const run of holder.runs) {
    if (run.kind === 'text') {
      const isCode = run.marks.some((mark) => mark.type === 'code');
      if (isCode) {
        if (run.text !== '') runs.push(run); // N11
        continue;
      }
      runs.push({ kind: 'text', text: run.text.split('\n').join(' '), marks: run.marks }); // N1
      continue;
    }
    const node = run.node;
    if (node.type === 'footnoteReference' && holder.inNote) {
      runs.push({ kind: 'text', text: `[^${node.label}]`, marks: run.marks }); // N7
      continue;
    }
    const copy = copyAtom(node);
    if (copy === null) continue;
    if (copy.type === 'footnoteReference') references.push(copy.label);
    runs.push({ kind: 'atom', node: copy, marks: run.marks });
  }
  let result = joinRuns(runs);
  trimAroundBreaks(result);
  if (holder.kind !== 'paragraph') {
    // N2 and N12: a hard break in a heading or a table cell becomes a space.
    result = joinRuns(
      result.map((run) => (isBreak(run) ? { kind: 'text', text: ' ', marks: run.marks } : run)),
    );
  }
  trimRuns(result, true);
  trimRuns(result, false);
  return joinRuns(releaseSpanSpaces(joinRuns(result)));
}

/** Step N8: the new label of each old label, and the definitions in number order. */
function numberFootnotes(
  definitions: readonly MdFootnoteDefinition[],
  references: readonly string[],
): { labels: Map<string, string>; ordered: MdFootnoteDefinition[] } {
  const byLabel = new Map<string, MdFootnoteDefinition[]>();
  for (const definition of definitions) {
    const list = byLabel.get(definition.label);
    if (list) list.push(definition);
    else byLabel.set(definition.label, [definition]);
  }
  const labels = new Map<string, string>();
  const numbers = new Map<MdFootnoteDefinition, number>();
  let next = 1;
  for (const label of references) {
    if (labels.has(label)) continue;
    const list = byLabel.get(label);
    const last = list?.[list.length - 1];
    if (last === undefined) continue;
    numbers.set(last, next);
    labels.set(label, String(next));
    next += 1;
  }
  for (const definition of definitions) {
    if (numbers.has(definition)) continue;
    numbers.set(definition, next);
    next += 1;
  }
  const ordered = [...definitions].sort((a, b) => (numbers.get(a) ?? 0) - (numbers.get(b) ?? 0));
  for (const definition of ordered) definition.label = String(numbers.get(definition) ?? 0);
  return { labels, ordered };
}

/**
 * Rule L6: the pairs of children with no blank line in a tight list item. A raw block with a
 * Pandoc list marker is like a list: the marker ends the paragraph before it (rule B9).
 */
function isTightPair(first: MdBlock, second: MdBlock): boolean {
  const list =
    (second.type === 'list' && (!second.ordered || (second.start ?? 1) === 1)) ||
    (second.type === 'rawBlock' && second.reason === 'list-marker');
  switch (first.type) {
    case 'paragraph':
      return list || second.type === 'code';
    case 'heading':
      return list || second.type === 'code' || second.type === 'paragraph';
    case 'code':
      return list || second.type === 'paragraph';
    default:
      return false;
  }
}

/** Step N9 for one list: loose if an item needs a blank line; tight for one item with one child. */
function listSpread(list: MdList): boolean {
  const only = list.children[0];
  if (list.children.length === 1 && only !== undefined && only.children.length <= 1) return false;
  if (list.spread) return true;
  return list.children.some((item) =>
    item.children.some((child, index) => {
      const next = item.children[index + 1];
      return next !== undefined && !isTightPair(child, next);
    }),
  );
}

/** Rule P4: two lists join if both are bullet lists, or both are ordered with the same delimiter. */
function canJoin(first: MdList, second: MdList): boolean {
  if (first.ordered !== second.ordered) return false;
  return !first.ordered || first.delimiter === second.delimiter;
}

/** Steps N8 (removal), N9 and N10 for one list of blocks. */
function normalizeBlockList(blocks: MdBlock[]): void {
  const result: MdBlock[] = [];
  for (const block of blocks) {
    if (block.type === 'footnoteDefinition') continue;
    if (block.type === 'paragraph' && block.children.length === 0) continue; // N10
    if (block.type === 'list') {
      if (block.children.length === 0) continue;
      const previous = result[result.length - 1];
      if (previous?.type === 'list' && canJoin(previous, block)) {
        // The writer puts a blank line between two blocks. Thus the joined list is loose (P4).
        previous.children.push(...block.children);
        previous.spread = true;
        continue;
      }
    }
    result.push(block);
  }
  for (const block of result) {
    if (block.type === 'list') block.spread = listSpread(block);
  }
  blocks.splice(0, blocks.length, ...result);
}

/** Step N12 for one table: cells for each column, and the column widths of Section 10.7. */
function normalizeTable(table: MdTable): void {
  const columns = table.align.length;
  for (const row of table.children) {
    while (row.children.length < columns) row.children.push({ type: 'tableCell', children: [] });
  }
  const widths = table.columnWidths;
  const valid =
    widths !== null &&
    widths.length === columns &&
    widths.every((width) => Number.isInteger(width) && width > 0);
  table.columnWidths = valid ? widths : null;
  if (table.columnWidths === null && columns > 0 && isWideWithDefaults(table)) {
    table.columnWidths = table.align.map(() => 1);
  }
}

/**
 * Make the canonical form of a tree (Section 9.1). The function does not change its input.
 * If `origins` is given, it maps each block of the result to the path of its block in the input.
 */
export function normalizeTree(tree: MdRoot, origins?: OriginMap): MdRoot {
  const collected = collect(tree, origins);
  const references: string[] = [];
  const runLists = collected.holders.map((holder) => normalizeRuns(holder, references));
  const { labels, ordered } = numberFootnotes(collected.definitions, references);
  collected.holders.forEach((holder, index) => {
    const runs = (runLists[index] ?? []).map((run): MdRun => {
      if (run.kind !== 'atom' || run.node.type !== 'footnoteReference') return run;
      const label = labels.get(run.node.label) ?? run.node.label;
      return { kind: 'atom', node: { type: 'footnoteReference', label }, marks: run.marks };
    });
    holder.node.children = runsToInline(runs);
  });
  for (const table of collected.tables) normalizeTable(table);
  for (let index = collected.blockLists.length - 1; index >= 0; index -= 1) {
    const list = collected.blockLists[index];
    if (list) normalizeBlockList(list.blocks);
  }
  collected.root.children.push(...ordered);
  return collected.root;
}
