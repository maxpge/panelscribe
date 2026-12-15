// Inline content to runs and back (docs/M2-DESIGN.md Section 9.3).
//
// The design step gives the signatures. Part A owns this file and builds the bodies.
// The normal form (part A) and the ProseMirror mapper (part B) use these functions.
// They are not part of the public API: "./index.ts" does not export this file.

import { sameAttributes } from './attributes.js';
import type { MdInline, MdInlineAtom, MdRun, SemanticMark } from './types.js';

/**
 * The rank of each mark in the schema order. The span marks come last, from the outside to the
 * inside (docs/M2B-DESIGN.md Section 8.2).
 */
const MARK_RANK = new Map<SemanticMark['type'], number>([
  ['link', 0],
  ['bold', 1],
  ['code', 2],
  ['italic', 3],
  ['span', 4],
]);

/**
 * The order of marks with the same length in step 3 of Section 9.3: span, link, bold, italic. A
 * span is outside the other marks (rule N19).
 */
const OPEN_RANK = new Map<SemanticMark['type'], number>([
  ['span', -1],
  ['link', 0],
  ['bold', 1],
  ['italic', 2],
  ['code', 3],
]);

function rankOf(mark: SemanticMark): number {
  return MARK_RANK.get(mark.type) ?? MARK_RANK.size;
}

/**
 * True if two marks are equal. A link mark is equal only to a link with the same URL and title. A
 * span mark is equal only to a span mark with equal attributes (rule N17).
 */
export function sameMark(a: SemanticMark, b: SemanticMark): boolean {
  if (a.type !== b.type) return false;
  if (a.type === 'link' && b.type === 'link') return a.url === b.url && a.title === b.title;
  if (a.type === 'span' && b.type === 'span') return sameAttributes(a.attributes, b.attributes);
  return true;
}

/** True if two mark lists contain the same marks. */
export function sameMarks(a: readonly SemanticMark[], b: readonly SemanticMark[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((mark) => b.some((other) => sameMark(mark, other)));
}

function hasMark(marks: readonly SemanticMark[], mark: SemanticMark): boolean {
  return marks.some((other) => sameMark(mark, other));
}

/**
 * Add a mark to a mark list in schema order. A new link mark replaces an outer link mark. A span
 * mark comes after the span marks of the list. An equal span mark is one mark (rule N17).
 */
export function withMark(marks: readonly SemanticMark[], mark: SemanticMark): SemanticMark[] {
  if (mark.type === 'span' && hasMark(marks, mark)) return [...marks];
  const kept = mark.type === 'span' ? [...marks] : marks.filter((other) => other.type !== mark.type);
  kept.push(mark);
  return kept.sort((a, b) => rankOf(a) - rankOf(b));
}

/** True for a text run with no `code` mark. */
function isPlainText(run: MdRun): run is Extract<MdRun, { kind: 'text' }> {
  return run.kind === 'text' && !run.marks.some((mark) => mark.type === 'code');
}

/**
 * Make the runs of inline content with no change to the text (step N3 only).
 * The normal form uses this function and then changes the runs.
 */
export function collectRuns(children: readonly MdInline[]): MdRun[] {
  const runs: MdRun[] = [];
  const stack: { nodes: readonly MdInline[]; index: number; marks: SemanticMark[] }[] = [
    { nodes: children, index: 0, marks: [] },
  ];
  while (stack.length > 0) {
    const frame = stack[stack.length - 1];
    if (frame === undefined) break;
    const node = frame.nodes[frame.index];
    if (node === undefined) {
      stack.pop();
      continue;
    }
    frame.index += 1;
    const marks = frame.marks;
    switch (node.type) {
      case 'text':
        runs.push({ kind: 'text', text: node.value, marks });
        break;
      case 'inlineCode':
        runs.push({ kind: 'text', text: node.value, marks: withMark(marks, { type: 'code' }) });
        break;
      case 'emphasis':
        stack.push({ nodes: node.children, index: 0, marks: withMark(marks, { type: 'italic' }) });
        break;
      case 'strong':
        stack.push({ nodes: node.children, index: 0, marks: withMark(marks, { type: 'bold' }) });
        break;
      case 'link':
        stack.push({
          nodes: node.children,
          index: 0,
          marks: withMark(marks, { type: 'link', url: node.url, title: node.title }),
        });
        break;
      case 'span':
        // Rule N16: a span with content is a mark. A span with no content is an atom.
        if (node.children.length === 0) {
          runs.push({ kind: 'atom', node: node as MdInlineAtom, marks });
        } else {
          stack.push({
            nodes: node.children,
            index: 0,
            marks: withMark(marks, { type: 'span', attributes: node.attributes }),
          });
        }
        break;
      case 'commentStart':
      case 'commentEnd':
        // Rule N16: comment anchors are atoms. The comment text is not document text.
        runs.push({ kind: 'atom', node, marks });
        break;
      default: {
        // An atom, or a node type that this version does not know (a default branch).
        const unknown = node as { children?: MdInline[] };
        if (Array.isArray(unknown.children)) {
          stack.push({ nodes: unknown.children, index: 0, marks });
        } else {
          runs.push({ kind: 'atom', node: node as MdInlineAtom, marks });
        }
      }
    }
  }
  return runs;
}

function isSpaceOrTab(char: string | undefined): boolean {
  return char === ' ' || char === '\t';
}

/**
 * Step N4: spaces and tabs at the start and the end of a `bold` span or an `italic` span lose that mark.
 * A span is a maximum sequence of runs with the mark.
 */
export function releaseSpanSpaces(input: readonly MdRun[]): MdRun[] {
  let runs = [...input];
  for (const type of ['bold', 'italic'] as const) {
    const mark: SemanticMark = { type };
    const result: MdRun[] = [];
    let index = 0;
    while (index < runs.length) {
      const run = runs[index];
      if (run === undefined) break;
      if (!hasMark(run.marks, mark)) {
        result.push(run);
        index += 1;
        continue;
      }
      let end = index;
      while (end < runs.length && hasMark(runs[end]?.marks ?? [], mark)) end += 1;
      result.push(...trimSpan(runs.slice(index, end), mark));
      index = end;
    }
    runs = result;
  }
  return runs;
}

function withoutMark(marks: readonly SemanticMark[], mark: SemanticMark): SemanticMark[] {
  return marks.filter((other) => !sameMark(other, mark));
}

/** Move the spaces and tabs at the two ends of one span out of the span. */
function trimSpan(span: MdRun[], mark: SemanticMark): MdRun[] {
  const before: MdRun[] = [];
  const after: MdRun[] = [];
  let first = 0;
  while (first < span.length) {
    const run = span[first];
    if (run === undefined || !isPlainText(run)) break;
    let cut = 0;
    while (isSpaceOrTab(run.text[cut])) cut += 1;
    if (cut === 0) break;
    before.push({
      kind: 'text',
      text: run.text.slice(0, cut),
      marks: withoutMark(run.marks, mark),
    });
    if (cut < run.text.length) {
      span[first] = { kind: 'text', text: run.text.slice(cut), marks: run.marks };
      break;
    }
    first += 1;
  }
  let last = span.length - 1;
  while (last >= first) {
    const run = span[last];
    if (run === undefined || !isPlainText(run)) break;
    let cut = run.text.length;
    while (cut > 0 && isSpaceOrTab(run.text[cut - 1])) cut -= 1;
    if (cut === run.text.length) break;
    after.unshift({ kind: 'text', text: run.text.slice(cut), marks: withoutMark(run.marks, mark) });
    if (cut > 0) {
      span[last] = { kind: 'text', text: run.text.slice(0, cut), marks: run.marks };
      break;
    }
    last -= 1;
  }
  return [...before, ...span.slice(first, last + 1), ...after];
}

/** Step N5: adjacent text runs with the same marks join. Empty text runs go. */
export function joinRuns(input: readonly MdRun[]): MdRun[] {
  const runs: MdRun[] = [];
  for (const run of input) {
    if (run.kind === 'text' && run.text === '') continue;
    const previous = runs[runs.length - 1];
    if (
      run.kind === 'text' &&
      previous !== undefined &&
      previous.kind === 'text' &&
      sameMarks(previous.marks, run.marks)
    ) {
      runs[runs.length - 1] = {
        kind: 'text',
        text: previous.text + run.text,
        marks: previous.marks,
      };
      continue;
    }
    runs.push(run);
  }
  return runs;
}

/**
 * Make the run list of inline content (normal form steps N3 to N5).
 * Emphasis, strong and link become marks. `inlineCode` becomes a text run with the mark `code`.
 * Adjacent text runs with the same marks join.
 */
export function inlineToRuns(children: MdInline[]): MdRun[] {
  return joinRuns(releaseSpanSpaces(joinRuns(collectRuns(children))));
}

/** An open mark of step 2 of Section 9.3, with the node that it made. */
interface OpenMark {
  mark: SemanticMark;
  children: MdInline[];
}

function markNode(mark: SemanticMark, children: MdInline[]): MdInline | null {
  switch (mark.type) {
    case 'link':
      return { type: 'link', url: mark.url, title: mark.title, children };
    case 'bold':
      return { type: 'strong', children };
    case 'italic':
      return { type: 'emphasis', children };
    case 'span':
      return { type: 'span', attributes: mark.attributes, children };
    default:
      return null;
  }
}

/** The number of runs from `index` that have the mark. */
function markLength(runs: readonly MdRun[], index: number, mark: SemanticMark): number {
  let end = index;
  while (end < runs.length && hasMark(runs[end]?.marks ?? [], mark)) end += 1;
  return end - index;
}

function appendNode(target: MdInline[], node: MdInline): void {
  const previous = target[target.length - 1];
  if (node.type === 'text' && previous?.type === 'text') {
    target[target.length - 1] = { type: 'text', value: previous.value + node.value };
    return;
  }
  target.push(node);
}

/**
 * Make inline nodes from runs with the algorithm of Section 9.3.
 * The result has one canonical nesting. The nodes have no positions.
 */
export function runsToInline(runs: MdRun[]): MdInline[] {
  const root: MdInline[] = [];
  const open: OpenMark[] = [];
  const target = (): MdInline[] => open[open.length - 1]?.children ?? root;
  for (let index = 0; index < runs.length; index += 1) {
    const run = runs[index];
    if (run === undefined) continue;
    const stackMarks = run.marks.filter((mark) => mark.type !== 'code');
    // Step 2: keep the longest start of the stack whose marks are all in the run.
    let keep = 0;
    while (keep < open.length && hasMark(stackMarks, open[keep]?.mark ?? { type: 'code' }))
      keep += 1;
    open.length = keep;
    // Step 3: open the other marks. A longer mark is outside.
    const toOpen = stackMarks
      .filter((mark) => !open.some((entry) => sameMark(entry.mark, mark)))
      .map((mark) => ({ mark, length: markLength(runs, index, mark) }))
      .sort(
        (a, b) =>
          b.length - a.length ||
          (OPEN_RANK.get(a.mark.type) ?? 0) - (OPEN_RANK.get(b.mark.type) ?? 0),
      );
    for (const { mark } of toOpen) {
      const children: MdInline[] = [];
      const node = markNode(mark, children);
      if (node === null) continue;
      target().push(node);
      open.push({ mark, children });
    }
    // Steps 4 and 5: the content of the run.
    if (run.kind === 'text') {
      if (run.marks.some((mark) => mark.type === 'code')) {
        target().push({ type: 'inlineCode', value: run.text });
      } else if (run.text !== '') {
        appendNode(target(), { type: 'text', value: run.text });
      }
    } else {
      target().push(run.node);
    }
  }
  return root;
}
