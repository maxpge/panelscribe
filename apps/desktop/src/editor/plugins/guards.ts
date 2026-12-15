// The guards of docs/M3-DESIGN.md Section 6.7. G1 and G7 are in schema/input-rules.ts.
//
// Each guard looks only at the changed ranges of a transaction, thus a key press does not walk the
// full document.

import { Extension } from '@tiptap/core';
import { isHistoryTransaction } from '@tiptap/pm/history';
import type { Mark, Node as PmNode, ResolvedPos } from '@tiptap/pm/model';
import {
  NodeSelection,
  Plugin,
  PluginKey,
  Selection,
  TextSelection,
  type EditorState,
  type Transaction,
} from '@tiptap/pm/state';
import { AttrStep, ReplaceAroundStep, ReplaceStep, type Step } from '@tiptap/pm/transform';
import { WORKER_LIMITS } from '../worker/protocol';
import { notice } from './notices';

/** The meta of a transaction that can change comment anchors and raw nodes (M11). */
export const ALLOW_ANCHORS_META = 'panelscribe:allowAnchors';

const RAW_TYPES = new Set(['rawBlock', 'rawInline']);
const LIST_TYPES = new Set(['bulletList', 'orderedList']);

interface Range {
  from: number;
  to: number;
}

/** The ranges in the new document that the transactions changed. */
export function changedRanges(transactions: readonly Transaction[], doc: PmNode): Range[] {
  const ranges: Range[] = [];
  for (const tr of transactions) {
    if (!tr.docChanged) continue;
    // Map the earlier ranges through this transaction.
    for (const range of ranges) {
      range.from = tr.mapping.map(range.from, -1);
      range.to = tr.mapping.map(range.to, 1);
    }
    tr.mapping.maps.forEach((map, index) => {
      map.forEach((_oldStart, _oldEnd, newStart, newEnd) => {
        let from = newStart;
        let to = newEnd;
        for (let later = index + 1; later < tr.mapping.maps.length; later += 1) {
          from = tr.mapping.maps[later]?.map(from, -1) ?? from;
          to = tr.mapping.maps[later]?.map(to, 1) ?? to;
        }
        ranges.push({ from, to });
      });
    });
  }
  const size = doc.content.size;
  return ranges.map((range) => ({
    from: Math.max(0, Math.min(range.from, size)),
    to: Math.max(0, Math.min(Math.max(range.to, range.from), size)),
  }));
}

/** The textblocks and the top-level blocks around the changed ranges. */
function blocksAround(doc: PmNode, ranges: readonly Range[]): { node: PmNode; pos: number }[] {
  const seen = new Set<number>();
  const result: { node: PmNode; pos: number }[] = [];
  for (const range of ranges) {
    const $from = doc.resolve(range.from);
    const $to = doc.resolve(range.to);
    const start = $from.depth > 0 ? $from.before(1) : range.from;
    const end = $to.depth > 0 ? $to.after(1) : range.to;
    doc.nodesBetween(start, Math.max(start, end), (node, pos) => {
      if (pos < start - 1) return true;
      if (!seen.has(pos) && !node.isText) {
        seen.add(pos);
        result.push({ node, pos });
      }
      return !node.isTextblock;
    });
  }
  return result;
}

/** The depth of a fragment of a slice: the number of nested nodes. */
function fragmentDepth(content: PmNode['content']): number {
  let max = 0;
  const stack: { content: PmNode['content']; depth: number }[] = [{ content, depth: 0 }];
  while (stack.length > 0) {
    const item = stack.pop();
    if (item === undefined) break;
    item.content.forEach((child) => {
      const depth = item.depth + 1;
      if (depth > max) max = depth;
      if (child.childCount > 0) stack.push({ content: child.content, depth });
    });
  }
  return max;
}

/** G9: the depth of the document after the step. */
function stepDepth(step: Step, doc: PmNode): number {
  if (step instanceof ReplaceStep || step instanceof ReplaceAroundStep) {
    const slice = step.slice;
    if (slice.size === 0) return 0;
    const base = doc.resolve(step.from).depth - slice.openStart;
    return base + fragmentDepth(slice.content);
  }
  return 0;
}

/**
 * G8: true if the step changes the attributes of a raw node. `setNodeMarkup` on a leaf node gives a
 * ReplaceStep that puts a different node of the same type in the place of the raw node. A deletion
 * and an insertion (for example a paste or an undo) of a raw node are permitted.
 *
 * A raw node is a leaf. Thus a ReplaceAroundStep cannot change it: the step keeps the content of its
 * gap with no change and only moves it (a lift, a wrap, a join, or the inverse step of an undo).
 */
export function changesRawNode(step: Step, doc: PmNode): boolean {
  if (step instanceof ReplaceAroundStep) return false;
  if (step instanceof AttrStep) {
    const target = doc.nodeAt(step.pos);
    return target !== null && RAW_TYPES.has(target.type.name);
  }
  if (step instanceof ReplaceStep) {
    const target = doc.nodeAt(step.from);
    if (target === null || !RAW_TYPES.has(target.type.name)) return false;
    if (step.to !== step.from + target.nodeSize) return false;
    const replacement = step.slice.content;
    if (replacement.childCount !== 1) return false;
    const node = replacement.firstChild;
    return node !== null && node.type === target.type && !node.eq(target);
  }
  return false;
}

const ANCHOR_TYPES = new Set(['commentStart', 'commentEnd']);

/** Add the comment anchors of a fragment or a range of a document to the counts, by ID and kind. */
function countAnchors(
  counts: Map<string, number>,
  sign: 1 | -1,
  each: (visit: (node: PmNode) => boolean) => void,
): void {
  each((node) => {
    if (!ANCHOR_TYPES.has(node.type.name)) return true;
    const id = commentId(node);
    if (id !== null) {
      const key = `${node.type.name} ${id}`;
      counts.set(key, (counts.get(key) ?? 0) + sign);
    }
    return false;
  });
}

/**
 * G5: true if the transaction removes one anchor of a comment and keeps the other. The removal of
 * the full comment (both anchors) is permitted. A step that moves an anchor removes and inserts it.
 */
export function removesHalfComment(tr: Transaction): boolean {
  const counts = new Map<string, number>();
  tr.steps.forEach((step, index) => {
    const doc = tr.docs[index];
    if (doc === undefined) return;
    step.getMap().forEach((oldStart, oldEnd) => {
      if (oldEnd > oldStart) {
        countAnchors(counts, 1, (visit) => doc.nodesBetween(oldStart, oldEnd, visit));
      }
    });
    if (step instanceof ReplaceStep || step instanceof ReplaceAroundStep) {
      countAnchors(counts, -1, (visit) => step.slice.content.descendants(visit));
    }
  });
  for (const [key, removed] of counts) {
    if (removed <= 0) continue;
    const [kind, id] = key.split(' ') as [string, string];
    const partner = `${kind === 'commentStart' ? 'commentEnd' : 'commentStart'} ${id}`;
    if ((counts.get(partner) ?? 0) !== removed) return true;
  }
  return false;
}

/** G5, G8 and G9: stop the removal of half a comment, a change of a raw node and a document that is too deep. */
function filterGuard(tr: Transaction): boolean {
  if (!tr.docChanged || tr.getMeta(ALLOW_ANCHORS_META) === true) return true;
  // Undo and redo give back a state of the document that the guards accepted before. A stopped undo
  // breaks the history: each later undo stops at the same item.
  if (isHistoryTransaction(tr)) return true;
  for (let index = 0; index < tr.steps.length; index += 1) {
    const step = tr.steps[index];
    const doc = tr.docs[index];
    if (step === undefined || doc === undefined) continue;
    if (changesRawNode(step, doc)) {
      notice('editor.guard.raw');
      return false;
    }
    if (stepDepth(step, doc) > WORKER_LIMITS.depth) {
      notice('editor.guard.depth');
      return false;
    }
  }
  if (removesHalfComment(tr)) {
    notice('editor.guard.comment');
    return false;
  }
  return true;
}

/** The comment anchors that the steps removed, by ID. */
function removedCommentIds(transactions: readonly Transaction[]): Set<string> {
  const ids = new Set<string>();
  for (const tr of transactions) {
    if (!tr.docChanged || tr.getMeta(ALLOW_ANCHORS_META) === true) continue;
    tr.steps.forEach((step, index) => {
      const doc = tr.docs[index];
      if (doc === undefined) return;
      step.getMap().forEach((oldStart, oldEnd) => {
        if (oldEnd <= oldStart) return;
        doc.nodesBetween(oldStart, oldEnd, (node) => {
          if (node.type.name === 'commentStart' || node.type.name === 'commentEnd') {
            const id = commentId(node);
            if (id !== null) ids.add(id);
          }
          return true;
        });
      });
    });
  }
  return ids;
}

/** The value of the key `comment-id` of a comment anchor (FORMAT.md Section 7.2), or null. */
function commentId(node: PmNode): string | null {
  const attributes = node.attrs.attributes as { keyValues?: unknown } | null;
  const pairs = Array.isArray(attributes?.keyValues) ? (attributes.keyValues as unknown[]) : [];
  for (const pair of pairs) {
    if (Array.isArray(pair) && pair[0] === 'comment-id' && typeof pair[1] === 'string') {
      return pair[1];
    }
  }
  return null;
}

/**
 * G5, second line of defence: a comment anchor with no partner goes too. The filter stops a
 * transaction that removes half a comment, thus this function acts only if a step is not a replace
 * step.
 */
function fixCommentPairs(tr: Transaction, ids: ReadonlySet<string>): void {
  if (ids.size === 0) return;
  const found = new Map<string, { start: number[]; end: number[] }>();
  tr.doc.descendants((node, pos) => {
    if (node.type.name !== 'commentStart' && node.type.name !== 'commentEnd') return true;
    const id = commentId(node);
    if (id === null || !ids.has(id)) return false;
    const entry = found.get(id) ?? { start: [], end: [] };
    (node.type.name === 'commentStart' ? entry.start : entry.end).push(pos);
    found.set(id, entry);
    return false;
  });
  const remove: number[] = [];
  for (const entry of found.values()) {
    if (entry.start.length === 0) remove.push(...entry.end);
    if (entry.end.length === 0) remove.push(...entry.start);
  }
  for (const pos of remove.sort((a, b) => b - a)) tr.delete(pos, pos + 1);
}

/** The ID of a span mark, or null. */
function spanId(mark: Mark): string | null {
  if (mark.type.name !== 'span') return null;
  const attributes = mark.attrs.attributes as { id?: unknown } | null;
  return typeof attributes?.id === 'string' && attributes.id !== '' ? attributes.id : null;
}

/** True if a changed range has a span mark with an ID. */
function touchesSpanId(doc: PmNode, ranges: readonly Range[]): boolean {
  for (const range of ranges) {
    let found = false;
    doc.nodesBetween(
      Math.max(0, range.from - 1),
      Math.min(doc.content.size, range.to + 1),
      (node) => {
        if (found) return false;
        if (node.isText && node.marks.some((mark) => spanId(mark) !== null)) found = true;
        return !found;
      },
    );
    if (found) return true;
  }
  return false;
}

/** G3: each span ID is unique. A second span with the same ID loses the ID. */
function fixSpanIds(tr: Transaction): void {
  const seen = new Set<string>();
  const changes: { from: number; to: number; old: Mark; mark: Mark }[] = [];
  tr.doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    let previous: { mark: Mark; end: number } | null = null;
    node.forEach((child, offset) => {
      const start = pos + 1 + offset;
      const mark = child.marks.find((item) => spanId(item) !== null) ?? null;
      if (mark === null) {
        previous = null;
        return;
      }
      const id = spanId(mark) as string;
      const continues = previous !== null && previous.mark.eq(mark) && previous.end === start;
      if (!continues) {
        if (seen.has(id)) {
          const attributes = { ...(mark.attrs.attributes as Record<string, unknown>), id: null };
          changes.push({
            from: start,
            to: start + child.nodeSize,
            old: mark,
            mark: mark.type.create({ attributes }),
          });
        }
        seen.add(id);
      } else if (changes.length > 0 && changes[changes.length - 1]?.to === start) {
        const last = changes[changes.length - 1];
        if (last !== undefined) last.to = start + child.nodeSize;
      }
      previous = { mark, end: start + child.nodeSize };
    });
    return false;
  });
  for (const change of changes) {
    tr.removeMark(change.from, change.to, change.old);
    tr.addMark(change.from, change.to, change.mark);
  }
}

/** The block types with a Pandoc attribute block that can have an ID (G3). */
const BLOCK_ID_TYPES = new Set(['heading', 'div']);

function blockId(node: PmNode): string | null {
  if (!BLOCK_ID_TYPES.has(node.type.name)) return null;
  const attributes = node.attrs.attributes as { id?: unknown } | null;
  return typeof attributes?.id === 'string' && attributes.id !== '' ? attributes.id : null;
}

/** True if a changed range starts a heading or a div with an ID. */
function touchesBlockId(doc: PmNode, ranges: readonly Range[]): boolean {
  return ranges.some((range) => {
    let found = false;
    doc.nodesBetween(
      Math.max(0, range.from - 1),
      Math.min(doc.content.size, range.to + 1),
      (node) => {
        if (found) return false;
        if (blockId(node) !== null) found = true;
        return !found && !node.isTextblock;
      },
    );
    if (!found) {
      // A textblock that the range is in: a split of a heading starts the new heading in the range.
      const $from = doc.resolve(range.from);
      for (let depth = $from.depth; depth > 0 && !found; depth -= 1) {
        if (blockId($from.node(depth)) !== null) found = true;
      }
    }
    return found;
  });
}

/**
 * G3 for headings and divs: each ID is unique. If two blocks have the same ID, the block that starts
 * in a changed range loses the ID: the second part of a split and a pasted copy. If all start in a
 * changed range, the first block keeps the ID. The classes and the key-value pairs stay.
 */
function fixBlockIds(tr: Transaction, ranges: readonly Range[]): void {
  const groups = new Map<string, { node: PmNode; pos: number }[]>();
  tr.doc.descendants((node, pos) => {
    const id = blockId(node);
    if (id !== null) {
      const group = groups.get(id) ?? [];
      group.push({ node, pos });
      groups.set(id, group);
    }
    return !node.isTextblock;
  });
  const isNew = (pos: number): boolean =>
    ranges.some((range) => pos >= range.from - 1 && pos < range.to);
  const changes: { node: PmNode; pos: number }[] = [];
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const keep = group.find((item) => !isNew(item.pos)) ?? group[0];
    for (const item of group) if (item !== keep) changes.push(item);
  }
  for (const { node, pos } of changes) {
    const attributes = node.attrs.attributes as {
      classes: string[];
      keyValues: [string, string][];
    };
    const empty = attributes.classes.length === 0 && attributes.keyValues.length === 0;
    const next = node.type.name === 'heading' && empty ? null : { ...attributes, id: null };
    tr.setNodeMarkup(pos, undefined, { ...node.attrs, attributes: next });
  }
}

/** True if a node is a display math node with a label or a span anchor (G4). */
function needsSpaceAfter(node: PmNode): boolean {
  if (node.type.name === 'spanAnchor') return true;
  if (node.type.name !== 'displayMath') return false;
  const attributes = node.attrs.attributes as { id?: unknown } | null;
  return typeof attributes?.id === 'string' && attributes.id !== '';
}

const WORD_START = /^[\p{L}\p{N}]/u;

/** G2, G4, G6 and G10 in the blocks around the changes. */
/** True if the block at this position is in a table cell. */
function inCell(doc: PmNode, pos: number): boolean {
  const $pos = doc.resolve(pos);
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    const name = $pos.node(depth).type.name;
    if (name === 'tableCell' || name === 'tableHeader') return true;
  }
  return false;
}

/** The child of a node that starts at this offset, or null. */
function nextChild(node: PmNode, offset: number): PmNode | null {
  if (offset >= node.content.size) return null;
  return node.childAfter(offset).node;
}

function fixBlocks(tr: Transaction, ranges: readonly Range[]): void {
  const blocks = blocksAround(tr.doc, ranges);
  const inserts: { pos: number; text: string }[] = [];
  const deletes: { from: number; to: number }[] = [];
  const paragraphs: number[] = [];
  const tables: { node: PmNode; pos: number }[] = [];
  const breaks: { pos: number; space: boolean; marks: readonly Mark[] }[] = [];
  for (const { node, pos } of blocks) {
    if (node.type.name === 'table') tables.push({ node, pos });
    if (node.type.name === 'listItem' && node.childCount === 1) {
      const child = node.firstChild;
      if (child !== null && LIST_TYPES.has(child.type.name) && child.textContent === '') {
        paragraphs.push(pos + 1);
      }
    }
    if (!node.isTextblock) continue;
    const noBreaks = node.type.name === 'heading' || inCell(tr.doc, pos);
    let previous: PmNode | null = null;
    node.forEach((child, offset) => {
      const start = pos + 1 + offset;
      if (child.type.name === 'inlineMath' && String(child.attrs.latex) === '') {
        deletes.push({ from: start, to: start + child.nodeSize });
      }
      if (noBreaks && child.type.name === 'hardBreak') {
        // G12: the file keeps no line break in a heading or a cell (rule N12 of the writer). The
        // editor shows what the file keeps: a space.
        const before = previous?.isText === true && /\s$/.test(previous.text ?? '');
        const next = nextChild(node, offset + child.nodeSize);
        const after = next?.isText === true && /^\s/.test(next.text ?? '');
        // The space gets the marks of the break, else the marks of the text on the two sides.
        const marks =
          child.marks.length > 0 || previous === null || next === null
            ? child.marks
            : previous.marks.filter((mark) => mark.isInSet(next.marks));
        breaks.push({ pos: start, space: !before && !after, marks });
      }
      if (
        previous !== null &&
        needsSpaceAfter(previous) &&
        child.isText &&
        WORD_START.test(child.text ?? '')
      ) {
        inserts.push({ pos: start, text: ' ' });
      }
      previous = child;
    });
  }
  const schema = tr.doc.type.schema;
  const paragraph = schema.nodes.paragraph;
  const edits: { pos: number; run: () => void }[] = [
    ...inserts.map((item) => ({ pos: item.pos, run: () => tr.insertText(item.text, item.pos) })),
    ...deletes.map((item) => ({ pos: item.from, run: () => tr.delete(item.from, item.to) })),
    ...breaks.map((item) => ({
      pos: item.pos,
      run: () => {
        if (item.space) tr.replaceWith(item.pos, item.pos + 1, schema.text(' ', item.marks));
        else tr.delete(item.pos, item.pos + 1);
      },
    })),
    ...paragraphs.map((pos) => ({
      pos,
      run: () => {
        if (paragraph !== undefined) tr.insert(pos, paragraph.create());
      },
    })),
  ];
  const stepStart = tr.steps.length;
  for (const edit of edits.sort((a, b) => b.pos - a.pos)) edit.run();
  for (const { pos } of tables.sort((a, b) => b.pos - a.pos)) {
    const mapped = tr.mapping.slice(stepStart).map(pos);
    const table = tr.doc.nodeAt(mapped);
    if (table !== null && table.type.name === 'table') fixTable(tr, table, mapped);
  }
}

/** G10: each cell has colspan 1 and rowspan 1, and each row has the same number of cells. */
export function fixTable(tr: Transaction, table: PmNode, pos: number): void {
  let width = 0;
  table.forEach((row) => {
    width = Math.max(width, row.childCount);
  });
  const rows: { row: PmNode; pos: number }[] = [];
  table.forEach((row, offset) => rows.push({ row, pos: pos + 1 + offset }));
  for (const { row, pos: rowPos } of rows.reverse()) {
    const cellType = row.lastChild?.type ?? tr.doc.type.schema.nodes.tableCell;
    if (row.childCount < width && cellType !== undefined) {
      const missing = width - row.childCount;
      const cells: PmNode[] = [];
      for (let index = 0; index < missing; index += 1) {
        const cell = cellType.createAndFill();
        if (cell !== null) cells.push(cell);
      }
      tr.insert(rowPos + row.nodeSize - 1, cells);
    }
    const cells: { cell: PmNode; pos: number }[] = [];
    row.forEach((cell, offset) => cells.push({ cell, pos: rowPos + 1 + offset }));
    for (const { cell, pos: cellPos } of cells.reverse()) {
      if (cell.attrs.colspan !== 1 || cell.attrs.rowspan !== 1) {
        tr.setNodeMarkup(cellPos, undefined, {
          ...cell.attrs,
          colspan: 1,
          rowspan: 1,
          colwidth: null,
        });
      }
    }
  }
}

function appendGuard(
  transactions: readonly Transaction[],
  _oldState: EditorState,
  newState: EditorState,
): Transaction | null {
  if (!transactions.some((tr) => tr.docChanged)) return null;
  if (transactions.some((tr) => tr.getMeta('panelscribe:load') === true)) return null;
  const tr = newState.tr;
  fixCommentPairs(tr, removedCommentIds(transactions));
  const ranges = changedRanges(transactions, newState.doc).map((range) => ({
    from: tr.mapping.map(range.from, -1),
    to: tr.mapping.map(range.to, 1),
  }));
  if (touchesSpanId(tr.doc, ranges)) fixSpanIds(tr);
  if (touchesBlockId(tr.doc, ranges)) fixBlockIds(tr, ranges);
  fixBlocks(tr, ranges);
  return tr.docChanged ? tr.setMeta('addToHistory', true) : null;
}

// ---------------------------------------------------------------------------------------
// Keys next to tables and raw blocks
// ---------------------------------------------------------------------------------------

/** The position before the block that comes before the text block of the cursor, as joinBackward finds it. */
function cutBefore($pos: ResolvedPos): ResolvedPos | null {
  if ($pos.parent.type.spec.isolating === true) return null;
  for (let depth = $pos.depth - 1; depth >= 0; depth -= 1) {
    if ($pos.index(depth) > 0) return $pos.doc.resolve($pos.before(depth + 1));
    if ($pos.node(depth).type.spec.isolating === true) break;
  }
  return null;
}

/** The position after the text block of the cursor, before the next block, as joinForward finds it. */
function cutAfter($pos: ResolvedPos): ResolvedPos | null {
  if ($pos.parent.type.spec.isolating === true) return null;
  for (let depth = $pos.depth - 1; depth >= 0; depth -= 1) {
    const parent = $pos.node(depth);
    if ($pos.index(depth) + 1 < parent.childCount) return $pos.doc.resolve($pos.after(depth + 1));
    if (parent.type.spec.isolating === true) break;
  }
  return null;
}

/** The empty cursor of the state, or null. */
function emptyCursor(state: EditorState): ResolvedPos | null {
  const selection = state.selection;
  return selection instanceof TextSelection && selection.empty ? selection.$from : null;
}

/**
 * Backspace at the start of the block after a table. The default selects the table, and the next
 * typed character removes the text of all cells. The guard moves the cursor to the end of the last
 * cell. An empty block goes away, as it does after a paragraph.
 */
export function backspaceNextToTable(state: EditorState, dispatch?: (tr: Transaction) => void) {
  const $cursor = emptyCursor(state);
  if ($cursor === null || !$cursor.parent.isTextblock || $cursor.parentOffset !== 0) return false;
  const $cut = cutBefore($cursor);
  if ($cut === null || $cut.nodeBefore?.type.name !== 'table') return false;
  if (dispatch !== undefined) {
    const tr = state.tr;
    if ($cursor.parent.content.size === 0 && $cut.depth === $cursor.depth - 1) {
      tr.delete($cursor.before(), $cursor.after());
    }
    const target = Selection.findFrom(tr.doc.resolve($cut.pos), -1, true);
    if (target !== null) tr.setSelection(target);
    dispatch(tr.scrollIntoView());
  }
  return true;
}

/**
 * Delete at the end of the block before a table moves the cursor into the first cell, for the same
 * reason. Delete at the end of a block in a container (a list, a quote or a div) before a raw block
 * selects the raw block. The default moves the raw block into the container. A second Delete
 * removes the selected raw block as one node (Section 5.9).
 */
export function deleteNextToTableOrRaw(state: EditorState, dispatch?: (tr: Transaction) => void) {
  const $cursor = emptyCursor(state);
  if ($cursor === null || !$cursor.parent.isTextblock) return false;
  if ($cursor.parentOffset !== $cursor.parent.content.size) return false;
  const $cut = cutAfter($cursor);
  const after = $cut?.nodeAfter ?? null;
  if ($cut === null || after === null) return false;
  if (after.type.name === 'table') {
    if (dispatch !== undefined) {
      const tr = state.tr;
      let from = $cut.pos;
      if ($cursor.parent.content.size === 0 && $cut.depth === $cursor.depth - 1) {
        tr.delete($cursor.before(), $cursor.after());
        from = tr.mapping.map(from);
      }
      const target = Selection.findFrom(tr.doc.resolve(from), 1, true);
      if (target !== null) tr.setSelection(target);
      dispatch(tr.scrollIntoView());
    }
    return true;
  }
  if (RAW_TYPES.has(after.type.name) && $cut.depth < $cursor.depth - 1) {
    if (dispatch !== undefined) {
      dispatch(state.tr.setSelection(NodeSelection.create(state.doc, $cut.pos)).scrollIntoView());
    }
    return true;
  }
  return false;
}

/** The keys of the guards. They run before the keymaps of Tiptap and of the table extension. */
/** G5: Backspace or Delete next to a comment anchor moves the cursor over the anchor. */
export function jumpOverAnchor(
  state: EditorState,
  dir: -1 | 1,
  dispatch?: (tr: Transaction) => void,
): boolean {
  const $cursor = emptyCursor(state);
  if ($cursor === null) return false;
  let pos = $cursor.pos;
  for (;;) {
    const $pos = state.doc.resolve(pos);
    const node = dir < 0 ? $pos.nodeBefore : $pos.nodeAfter;
    if (node === null || !ANCHOR_TYPES.has(node.type.name)) break;
    pos += dir * node.nodeSize;
  }
  if (pos === $cursor.pos) return false;
  dispatch?.(state.tr.setSelection(TextSelection.create(state.doc, pos)).scrollIntoView());
  return true;
}

export const GuardKeys = Extension.create({
  name: 'panelscribeGuardKeys',
  priority: 1000,
  addKeyboardShortcuts() {
    const backspace = () =>
      jumpOverAnchor(this.editor.state, -1, this.editor.view.dispatch) ||
      backspaceNextToTable(this.editor.state, this.editor.view.dispatch);
    const forward = () =>
      jumpOverAnchor(this.editor.state, 1, this.editor.view.dispatch) ||
      deleteNextToTableOrRaw(this.editor.state, this.editor.view.dispatch);
    return {
      Backspace: backspace,
      'Mod-Backspace': backspace,
      'Shift-Backspace': backspace,
      'Ctrl-h': backspace,
      'Alt-Backspace': backspace,
      Delete: forward,
      'Mod-Delete': forward,
      'Ctrl-d': forward,
      'Ctrl-Alt-Backspace': forward,
      'Alt-Delete': forward,
      'Alt-d': forward,
    };
  },
});

export const guardKey = new PluginKey('panelscribeGuards');

/** The guard plugin (G2 to G6 and G8 to G10). */
export function guardPlugin(): Plugin {
  return new Plugin({
    key: guardKey,
    filterTransaction: (tr) => filterGuard(tr),
    appendTransaction: appendGuard,
  });
}

export const Guards = Extension.create({
  name: 'panelscribeGuards',
  addProseMirrorPlugins: () => [guardPlugin()],
});
