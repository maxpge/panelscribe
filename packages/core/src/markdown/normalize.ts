// The normal form of a tree (docs/M2-DESIGN.md Section 9.1).
//
// The function makes a copy and changes the copy. It uses explicit stacks, not recursion, because a
// document can have deep nesting (Section 12.5).

import { findReservedPrefix } from '../ids.js';
import { isEmptyAttributes, normalizeAttributes } from './attributes.js';
import { childPath, type PathLink } from './path.js';
import { trimMath } from './syntax/math-grammar.js';
import {
  collectRuns,
  joinRuns,
  markKey,
  releaseSpanSpaces,
  runsToInline,
  sameMarks,
} from './runs.js';
import type {
  MdAttributes,
  MdBlock,
  MdBlockquote,
  MdCitationGroup,
  MdCommentStart,
  MdDiv,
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
  SemanticMark,
} from './types.js';
import { isWideWithDefaults } from './write/table.js';

/** The kind of inline content. `comment` is the text of a comment start (rule N16). */
type InlineKind = 'paragraph' | 'heading' | 'cell' | 'comment';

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
      const attributes = optionalAttributes(block.attributes);
      if (attributes !== undefined) copy.attributes = attributes;
      addInline(copy, 'heading', block.children);
      return copy;
    }
    case 'div': {
      // Rule N15: a div keeps empty attributes.
      const copy: MdDiv = {
        type: 'div',
        attributes: normalizeAttributes(block.attributes),
        children: [],
      };
      addBlocks(copy, block.children, copy.children, inNote, path);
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

/** Rules N14 and N15: the normal form of heading and math attributes, or undefined if empty. */
function optionalAttributes(attributes: MdAttributes | undefined): MdAttributes | undefined {
  if (attributes === undefined) return undefined;
  const result = normalizeAttributes(attributes);
  return isEmptyAttributes(result) ? undefined : result;
}

/** Rules N14 and N17: the normal form of the span marks. Equal span marks are one mark. */
function normalizeMarks(marks: readonly SemanticMark[]): SemanticMark[] {
  if (!marks.some((mark) => mark.type === 'span')) return [...marks];
  const result: SemanticMark[] = [];
  // The keys of the span marks in the result: the time is linear in the number of marks.
  const spans = new Set<string>();
  for (const mark of marks) {
    if (mark.type !== 'span') {
      result.push(mark);
      continue;
    }
    const span: SemanticMark = { type: 'span', attributes: normalizeAttributes(mark.attributes) };
    const key = markKey(span);
    if (spans.has(key)) continue;
    spans.add(key);
    result.push(span);
  }
  return result;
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
      const attributes = optionalAttributes(node.attributes);
      if (attributes !== undefined) copy.attributes = attributes;
      return copy;
    }
    case 'span':
      // Rule N15: an empty span keeps empty attributes.
      return { type: 'span', attributes: normalizeAttributes(node.attributes), children: [] };
    case 'commentEnd':
      return { type: 'commentEnd', attributes: normalizeAttributes(node.attributes) };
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

/** True for a run in a span (rule N20: N2 does not change the content of a span). */
function inSpan(run: MdRun): boolean {
  return run.marks.some((mark) => mark.type === 'span');
}

/**
 * Step N2: remove spaces, tabs and hard breaks at the start (`fromStart`) or the end of the runs.
 * Pandoc reads a hard break at the start of a paragraph, but the normal form removes it (Section
 * 8.2 lists this difference). Rule N20: the content of a span does not change.
 */
function trimRuns(runs: MdRun[], fromStart: boolean): void {
  let removedBreak: MdRun | undefined;
  for (;;) {
    const index = fromStart ? 0 : runs.length - 1;
    const run = runs[index];
    if (run === undefined || inSpan(run)) return;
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
 * Steps N1 to N5, N7, N11 to N13 and N14 to N20 for one inline content. The text of each comment
 * start becomes a new inline content: `addHolder` gets it (rule N16).
 */
function normalizeRuns(holder: InlineHolder, addHolder: (holder: InlineHolder) => void): MdRun[] {
  const runs: MdRun[] = [];
  for (const input of holder.runs) {
    const run = { ...input, marks: normalizeMarks(input.marks) } as MdRun;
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
    if (node.type === 'commentStart') {
      const copy: MdCommentStart = {
        type: 'commentStart',
        attributes: normalizeAttributes(node.attributes),
        children: [],
      };
      addHolder({
        node: copy,
        kind: 'comment',
        inNote: holder.inNote,
        runs: collectRuns(node.children),
      });
      runs.push({ kind: 'atom', node: copy, marks: run.marks });
      continue;
    }
    const copy = copyAtom(node);
    if (copy === null) continue;
    runs.push({ kind: 'atom', node: copy, marks: run.marks });
  }
  let result = joinRuns(runs);
  // Rule N16: N2 does not apply to the text of a comment.
  if (holder.kind === 'comment') return joinRuns(releaseSpanSpaces(result));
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

/**
 * The labels of the footnote references in document order. The references in the text of a
 * comment start come at the place of the comment start.
 */
function footnoteReferences(
  runLists: readonly MdRun[][],
  commentRuns: ReadonlyMap<object, MdRun[]>,
): string[] {
  const references: string[] = [];
  for (const runs of runLists) {
    const stack: { runs: readonly MdRun[]; index: number }[] = [{ runs, index: 0 }];
    while (stack.length > 0) {
      const frame = stack[stack.length - 1] as { runs: readonly MdRun[]; index: number };
      const run = frame.runs[frame.index];
      if (run === undefined) {
        stack.pop();
        continue;
      }
      frame.index += 1;
      if (run.kind !== 'atom') continue;
      if (run.node.type === 'footnoteReference') references.push(run.node.label);
      const inner = run.node.type === 'commentStart' ? commentRuns.get(run.node) : undefined;
      if (inner) stack.push({ runs: inner, index: 0 });
    }
  }
  return references;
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
  // The holders of the comment texts come after the holders of the blocks.
  const holders = [...collected.holders];
  const runLists: MdRun[][] = [];
  const commentRuns = new Map<object, MdRun[]>();
  for (let index = 0; index < holders.length; index += 1) {
    const holder = holders[index] as InlineHolder;
    const runs = normalizeRuns(holder, (added) => holders.push(added));
    runLists.push(runs);
    if (holder.kind === 'comment') commentRuns.set(holder.node, runs);
  }
  const references = footnoteReferences(runLists.slice(0, collected.holders.length), commentRuns);
  const { labels, ordered } = numberFootnotes(collected.definitions, references);
  holders.forEach((holder, index) => {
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
