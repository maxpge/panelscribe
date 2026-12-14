// The block writer (docs/M2-DESIGN.md Sections 10.1, 10.4, 10.5, 10.6 and 10.9).
//
// The writer uses an explicit stack of tasks, not recursion, because a document can have deep
// nesting (Section 12.5). A stack of container prefixes gives the start of each line.

import type { MdBlock, MdCode, MdList, MdRoot, RawBlockReason } from '../types.js';
import { footnotePrefix } from './footnotes.js';
import { changesLineBefore, writeInlines } from './inlines.js';
import { writeTable } from './table.js';

type Task =
  | { kind: 'block'; node: MdBlock; bodyStart: boolean; nearTable: boolean; itemStart?: boolean }
  | { kind: 'blank' }
  | { kind: 'empty' }
  | { kind: 'push'; first: string; rest: string }
  | { kind: 'pop' };

interface Prefix {
  /** The prefix of the first line of the container. */
  first: string;
  /** The prefix of the other lines. */
  rest: string;
  used: boolean;
}

/** Remove the spaces at the end of a prefix (rule W3: an empty line gets no space at the end). */
function trimSpaces(text: string): string {
  let end = text.length;
  while (end > 0 && text[end - 1] === ' ') end -= 1;
  return text.slice(0, end);
}

class LineWriter {
  readonly lines: string[] = [];
  private readonly prefixes: Prefix[] = [];
  /** The shortest fence run at a line start of a raw block, for each fence character. */
  readonly fenceOpeners = new Map<'`' | '~', number>();

  /** Record the lines of a raw block that could open a code fence (rule W13). */
  addFenceOpeners(value: string): void {
    for (const line of value.split('\n')) {
      const match = /^ {0,3}(`{3,}|~{3,})/.exec(line);
      const run = match?.[1];
      if (run === undefined) continue;
      const char = run[0] === '`' ? '`' : '~';
      this.fenceOpeners.set(char, Math.min(this.fenceOpeners.get(char) ?? run.length, run.length));
    }
  }

  push(first: string, rest: string): void {
    this.prefixes.push({ first, rest, used: false });
  }

  pop(): void {
    this.prefixes.pop();
  }

  /** Write one line with the container prefix. The first line of a container gets its marker. */
  line(text: string): void {
    let prefix = '';
    for (const entry of this.prefixes) {
      prefix += entry.used ? entry.rest : entry.first;
      entry.used = true;
    }
    this.lines.push(text === '' ? trimSpaces(prefix) : prefix + text);
  }

  /** Write a blank line between two blocks. It does not use the marker of a container. */
  blank(): void {
    let prefix = '';
    for (const entry of this.prefixes) prefix += entry.rest;
    this.lines.push(trimSpaces(prefix));
  }

  text(text: string): void {
    for (const line of text.split('\n')) this.line(line);
  }

  /** True if the writer is in a container. */
  inContainer(): boolean {
    return this.prefixes.length > 0;
  }

  /** True if the last container is a block quote. */
  inQuote(): boolean {
    const last = this.prefixes[this.prefixes.length - 1];
    return last !== undefined && trimSpaces(last.rest).endsWith('>');
  }

  /**
   * Write the lines of a paragraph or a raw block. The `lazy` lines (by index) get no container
   * prefix: they are lazy continuation lines (rule W17).
   */
  paragraph(text: string, lazy: ReadonlySet<number>): void {
    text.split('\n').forEach((line, index) => {
      if (index >= 1 && lazy.has(index)) this.lines.push(line);
      else this.line(line);
    });
  }
}

/** The index of the line with the "\end{name}" that closes the "\begin{name}" of the first line. */
function environmentEndLine(lines: readonly string[]): number {
  const match = /^ {0,3}\\begin\{([^{}\s]+)\}/.exec(lines[0] ?? '');
  const name = match?.[1];
  if (name === undefined) return -1;
  const begin = `\\begin{${name}}`;
  const end = `\\end{${name}}`;
  let depth = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    let at = 0;
    for (;;) {
      const nextBegin = line.indexOf(begin, at);
      const nextEnd = line.indexOf(end, at);
      if (nextBegin < 0 && nextEnd < 0) break;
      if (nextBegin >= 0 && (nextEnd < 0 || nextBegin < nextEnd)) {
        depth += 1;
        at = nextBegin + begin.length;
        continue;
      }
      depth -= 1;
      at = nextEnd + end.length;
      if (depth === 0) return index;
    }
  }
  return -1;
}

/** No lazy lines. */
const NO_LAZY_LINES: ReadonlySet<number> = new Set();

/**
 * Rule W17: the lines after the first line that the writer writes as lazy lines. Only in a
 * container, and only for a paragraph or a raw block of step P12 (`html-block` or `tex-block`).
 * In the source, a lazy line can be a part of a paragraph. With the container prefix, the same
 * line can start a different block:
 *
 * - A second line that could make a setext heading, a pipe table or a definition list.
 * - In a block quote, a line of a raw block that starts with white space with a tab. A tab after
 *   the prefix has a smaller width, and the line could start an HTML block.
 * - In a raw block that starts with "\begin{name}": the lines up to the matching "\end{name}",
 *   if more lines follow it. With the prefix, the lines would be a TeX block.
 *
 * A raw block that starts with an HTML block start of CommonMark is not a paragraph of step P12.
 */
function lazyLines(
  writer: LineWriter,
  text: string,
  kind: 'paragraph' | RawBlockReason,
): ReadonlySet<number> {
  if (!writer.inContainer()) return NO_LAZY_LINES;
  if (kind !== 'paragraph' && kind !== 'html-block' && kind !== 'tex-block') return NO_LAZY_LINES;
  if (kind !== 'paragraph' && /^ {0,3}<[A-Za-z/!?]/.test(text)) return NO_LAZY_LINES;
  const lines = text.split('\n');
  const end = kind === 'paragraph' ? -1 : environmentEndLine(lines);
  // A TeX block of rule B20: the lines have the prefix.
  if (end === lines.length - 1) return NO_LAZY_LINES;
  const lazy = new Set<number>();
  const second = lines[1];
  if (second !== undefined && changesLineBefore(second)) lazy.add(1);
  for (let index = 1; index <= end; index += 1) lazy.add(index);
  if (kind !== 'paragraph' && writer.inQuote()) {
    lines.forEach((line, index) => {
      if (index > 0 && /^ *\t/.test(line)) lazy.add(index);
    });
  }
  return lazy;
}

/** The fence of a code block with `char`: 3 characters, or 1 more than the longest run at a line start. */
function fenceOf(value: string, char: '`' | '~'): string {
  let longest = 0;
  for (const line of value.split('\n')) {
    let at = 0;
    while (at < 3 && line[at] === ' ') at += 1;
    let run = 0;
    while (line[at + run] === char) run += 1;
    longest = Math.max(longest, run);
  }
  return char.repeat(Math.max(3, longest + 1));
}

/**
 * The fence of a code block: backticks (rule W7). Rule W13: a raw block before the code block can
 * have a line that opens a fence with no closing fence. The fence of the code block must not close
 * it. Then the fence is shorter than that line, or it uses the other character.
 */
export function codeFence(
  value: string,
  openers: ReadonlyMap<'`' | '~', number> = new Map(),
): string {
  const backticks = fenceOf(value, '`');
  if (backticks.length < (openers.get('`') ?? Infinity)) return backticks;
  const tildes = fenceOf(value, '~');
  if (tildes.length < (openers.get('~') ?? Infinity)) return tildes;
  return backticks;
}

function writeCode(writer: LineWriter, node: MdCode): void {
  const fence = codeFence(node.value, writer.fenceOpeners);
  writer.line(`${fence}${node.lang ?? ''}`);
  if (node.value !== '') writer.text(node.value);
  writer.line(fence);
}

/** The marker of each item of a list (rules L1 and L2). */
export function listMarkers(list: MdList): string[] {
  return list.children.map((_, index) => {
    if (!list.ordered) return '-';
    const delimiter = list.delimiter === 'paren' ? ')' : '.';
    return `${(list.start ?? 1) + index}${delimiter}`;
  });
}

/** A text that starts with a definition line: up to 3 spaces, ":" or "~", then white space or the end. */
const DEFINITION_LINE = /^ {0,3}[:~](?:[ \t\n]|$)/;

/**
 * Rule W10: a raw block that starts with a definition line gets two blank lines before it. After
 * one blank line, the block before it would become the term of a definition list.
 */
function blankLinesBefore(node: MdBlock): number {
  return node.type === 'rawBlock' && DEFINITION_LINE.test(node.value) ? 2 : 1;
}

/** The raw block reasons of tables that Pandoc reads as a table. A caption can follow them. */
const TABLE_REASONS: ReadonlySet<RawBlockReason> = new Set([
  'pandoc-table',
  'pipe-table-shape',
  'table-caption',
]);

function isTableLike(node: MdBlock | undefined): boolean {
  return node?.type === 'table' || (node?.type === 'rawBlock' && TABLE_REASONS.has(node.reason));
}

/** True if the block before or after the block at `index` is a table (Pandoc `tableCaption`). */
function nearTable(blocks: readonly MdBlock[], index: number): boolean {
  return isTableLike(blocks[index - 1]) || isTableLike(blocks[index + 1]);
}

/** Push the tasks of a list of blocks, with blank lines between them, in reverse order. */
function pushBlocks(
  stack: Task[],
  blocks: readonly MdBlock[],
  blankLines: boolean,
  inItem = false,
): void {
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const node = blocks[index];
    if (node === undefined) continue;
    stack.push({
      kind: 'block',
      node,
      bodyStart: false,
      nearTable: nearTable(blocks, index),
      itemStart: inItem && index === 0,
    });
    if (index > 0 && blankLines) {
      for (let count = blankLinesBefore(node); count > 0; count -= 1) stack.push({ kind: 'blank' });
    }
  }
}

/** Write the blocks of a tree in normal form. The result is "" for no blocks, else it ends with LF. */
export function writeBlocks(root: MdRoot): string {
  const writer = new LineWriter();
  const stack: Task[] = [];
  for (let index = root.children.length - 1; index >= 0; index -= 1) {
    const node = root.children[index];
    if (node === undefined) continue;
    stack.push({
      kind: 'block',
      node,
      bodyStart: index === 0,
      nearTable: nearTable(root.children, index),
    });
    if (index > 0) {
      for (let count = blankLinesBefore(node); count > 0; count -= 1) stack.push({ kind: 'blank' });
    }
  }
  while (stack.length > 0) {
    const task = stack.pop();
    if (task === undefined) break;
    switch (task.kind) {
      case 'blank':
        writer.blank();
        break;
      case 'empty':
        writer.line('');
        break;
      case 'push':
        writer.push(task.first, task.rest);
        break;
      case 'pop':
        writer.pop();
        break;
      case 'block':
        writeBlock(writer, stack, task);
        break;
    }
  }
  if (writer.lines.length === 0) return '';
  // Rule W18: Pandoc reads "%" at the start of the text as a title block. A raw block that starts
  // with "%" and is not a title block comes after an empty line. The same applies to a raw block
  // that starts with U+FEFF, because the parser removes U+FEFF at the start of the text.
  const first = root.children[0];
  const lead =
    first?.type === 'rawBlock' &&
    ((first.reason !== 'title-block' && first.value.startsWith('%')) ||
      first.value.startsWith('\uFEFF'))
      ? '\n'
      : '';
  return `${lead}${writer.lines.join('\n')}\n`;
}

function writeBlock(
  writer: LineWriter,
  stack: Task[],
  task: Extract<Task, { kind: 'block' }>,
): void {
  const node = task.node;
  switch (node.type) {
    case 'paragraph': {
      const text = writeInlines(node.children, {
        content: 'paragraph',
        bodyStart: task.bodyStart,
        nearTable: task.nearTable,
        itemStart: task.itemStart === true,
      });
      writer.paragraph(text, lazyLines(writer, text, 'paragraph'));
      break;
    }
    case 'heading': {
      const content = writeInlines(node.children, { content: 'heading' });
      writer.text(`${'#'.repeat(node.depth)}${content === '' ? '' : ` ${content}`}`);
      break;
    }
    case 'thematicBreak':
      writer.line('***');
      break;
    case 'code':
      writeCode(writer, node);
      break;
    case 'rawBlock':
      writer.paragraph(node.value, lazyLines(writer, node.value, node.reason));
      writer.addFenceOpeners(node.value);
      break;
    case 'table':
      for (const line of writeTable(node)) writer.line(line);
      break;
    case 'blockquote':
      stack.push({ kind: 'pop' });
      if (node.children.length === 0) stack.push({ kind: 'empty' });
      pushBlocks(stack, node.children, true);
      stack.push({ kind: 'push', first: '> ', rest: '> ' });
      break;
    case 'list': {
      const markers = listMarkers(node);
      for (let index = node.children.length - 1; index >= 0; index -= 1) {
        const item = node.children[index];
        const marker = markers[index] ?? '-';
        if (item === undefined) continue;
        stack.push({ kind: 'pop' });
        pushBlocks(stack, item.children, node.spread, true);
        // Rule W12: the spaces after a list marker are not content. A first raw block that starts
        // with white space goes on the next line, after a line with the marker only.
        const first = item.children[0];
        if (first === undefined || (first.type === 'rawBlock' && /^[ \t]/.test(first.value))) {
          stack.push({ kind: 'empty' });
        }
        stack.push({ kind: 'push', first: `${marker} `, rest: ' '.repeat(marker.length + 1) });
        if (index > 0 && node.spread) stack.push({ kind: 'blank' });
      }
      break;
    }
    case 'footnoteDefinition': {
      const prefix = footnotePrefix(node.label);
      stack.push({ kind: 'pop' });
      pushBlocks(stack, node.children, true);
      // Rule 10.6: if the first block is not a paragraph, "[^n]:" is alone on its line.
      if (node.children[0]?.type !== 'paragraph') stack.push({ kind: 'empty' });
      stack.push({ kind: 'push', first: prefix.first, rest: prefix.rest });
      break;
    }
    default: {
      // A block type that this version does not know: write its children, if it has children.
      const unknown = node as { children?: MdBlock[] };
      if (Array.isArray(unknown.children)) pushBlocks(stack, unknown.children, true);
    }
  }
}
