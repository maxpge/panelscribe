// The block writer (docs/M2-DESIGN.md Sections 10.1, 10.4, 10.5, 10.6 and 10.9, and
// docs/M2B-DESIGN.md Section 10.2 for fenced divs).
//
// The writer uses an explicit stack of tasks, not recursion, because a document can have deep
// nesting (Section 12.5). A stack of container prefixes gives the start of each line.

import type { MdBlock, MdCode, MdDiv, MdList, MdRoot, RawBlockReason } from '../types.js';
import { divName, writeAttributeBlock } from './attributes.js';
import { footnotePrefix } from './footnotes.js';
import { changesLineBefore, writeInlines } from './inlines.js';
import { writeTable } from './table.js';

type Task =
  | { kind: 'block'; node: MdBlock; bodyStart: boolean; nearTable: boolean; itemStart?: boolean }
  | { kind: 'blank' }
  | { kind: 'empty' }
  | { kind: 'line'; text: string }
  | { kind: 'push'; first: string; rest: string; widen?: boolean }
  | { kind: 'pop' };

interface Prefix {
  /** The prefix of the first line of the container. */
  first: string;
  /** The prefix of the other lines. */
  rest: string;
  used: boolean;
  /** Rule W34: the content of the item can move one column to the right. */
  widen?: boolean;
  /** The index of the first line of the container. */
  start?: number;
  /** The column after the prefix of the container on its first line. */
  startColumn?: number;
  /** The column after the prefix of the container on its other lines. */
  restColumn?: number;
}

/**
 * The text after the prefix of an item: "-", then only "-" and spaces. With the item prefix of 3
 * spaces, Pandoc reads the line as a simple table separator line (indentation of 3 or less).
 */
const DASH_LINE = /^-[ -]*$/;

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

  /** The indexes of the lazy continuation lines (rule W17). They have no container prefix. */
  private readonly lazy = new Set<number>();

  push(first: string, rest: string, widen = false): void {
    this.prefixes.push({ first, rest, used: false, widen });
  }

  pop(): void {
    const entry = this.prefixes.pop();
    if (entry?.widen === true) this.widen(entry);
  }

  /**
   * Rule W34: Pandoc tries a simple table before an ordered list. If the second line of the first
   * item is only "-" and spaces, Pandoc reads the marker line as a table header. Then the content
   * of the item moves one column to the right: the second line has 4 spaces before the "-", and
   * Pandoc does not read a separator line.
   */
  private widen(entry: Prefix): void {
    const { start, startColumn, restColumn } = entry;
    if (start === undefined || startColumn === undefined || restColumn === undefined) return;
    const first = this.lines[start] ?? '';
    const second = this.lines[start + 1];
    if (first.length <= startColumn - 1 || second === undefined || this.lazy.has(start + 1)) return;
    if (!DASH_LINE.test(second.slice(restColumn))) return;
    this.lines[start] = `${first.slice(0, startColumn)} ${first.slice(startColumn)}`;
    for (let index = start + 1; index < this.lines.length; index += 1) {
      const line = this.lines[index] ?? '';
      if (this.lazy.has(index) || line.length <= restColumn) continue;
      this.lines[index] = `${line.slice(0, restColumn)} ${line.slice(restColumn)}`;
    }
  }

  /** Write one line with the container prefix. The first line of a container gets its marker. */
  line(text: string): void {
    let prefix = '';
    let rest = 0;
    for (const entry of this.prefixes) {
      if (!entry.used && entry.widen === true) {
        entry.start = this.lines.length;
        entry.startColumn = prefix.length + entry.first.length;
        entry.restColumn = rest + entry.rest.length;
      }
      prefix += entry.used ? entry.rest : entry.first;
      rest += entry.rest.length;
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
      if (index >= 1 && lazy.has(index)) {
        this.lazy.add(this.lines.length);
        this.lines.push(line);
      } else {
        this.line(line);
      }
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

/**
 * Rule W25: a fence has at most 3 + 29 = 32 colons. The length of a fence does not change the
 * meaning (rule D5). Without a limit, the text of deep divs grows with the square of the depth
 * (docs/M2B-DESIGN.md Section 12.4).
 */
const MAX_FENCE_HEIGHT = 29;

/**
 * Rule W25: the nesting height of each div. The height is 0 for a div with no div children. Else
 * it is 1 plus the greatest height of the div children. Only the divs that are direct children
 * count. The function uses an explicit stack: it visits the divs in document order, then it
 * calculates the heights from the last div to the first.
 */
function divHeights(root: MdRoot): Map<MdDiv, number> {
  const divs: MdDiv[] = [];
  const stack: (readonly MdBlock[])[] = [root.children];
  for (let blocks = stack.pop(); blocks !== undefined; blocks = stack.pop()) {
    for (const block of blocks) {
      if (block.type === 'div') divs.push(block);
      if (block.type === 'list') for (const item of block.children) stack.push(item.children);
      else if (
        block.type === 'div' ||
        block.type === 'blockquote' ||
        block.type === 'footnoteDefinition'
      )
        stack.push(block.children);
    }
  }
  const heights = new Map<MdDiv, number>();
  for (let index = divs.length - 1; index >= 0; index -= 1) {
    const div = divs[index] as MdDiv;
    let height = 0;
    for (const child of div.children) {
      if (child.type === 'div') height = Math.max(height, (heights.get(child) ?? 0) + 1);
    }
    heights.set(div, height);
  }
  return heights;
}

/**
 * Rule W26: the opening fence. The name form is for one class with no ID and no pair, if the class
 * is an identifier (rule AT3) or has white space that only the name form can keep (`divName`).
 * Else the fence has the attribute block.
 */
export function divOpening(div: MdDiv, colons: string): string {
  const name = divName(div.attributes);
  if (name !== null) return `${colons} ${name}`;
  return `${colons} ${writeAttributeBlock(div.attributes)}`;
}

/** Write the blocks of a tree in normal form. The result is "" for no blocks, else it ends with LF. */
export function writeBlocks(root: MdRoot): string {
  const writer = new LineWriter();
  const heights = divHeights(root);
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
      case 'line':
        writer.line(task.text);
        break;
      case 'push':
        writer.push(task.first, task.rest, task.widen);
        break;
      case 'pop':
        writer.pop();
        break;
      case 'block':
        writeBlock(writer, stack, task, heights);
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
  heights: ReadonlyMap<MdDiv, number>,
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
      // Rules W30 and W31 (docs/M2B-DESIGN.md): the heading attributes follow the content after
      // one space. With no heading attributes, a label or a raw inline `math-attributes` at the
      // end of the content gets " {}". Else Pandoc reads it as the heading attributes.
      const content = writeInlines(node.children, { content: 'heading' });
      const last = node.children[node.children.length - 1];
      let attributes = '';
      if (node.attributes !== undefined) attributes = writeAttributeBlock(node.attributes);
      else if (
        (last?.type === 'displayMath' && last.attributes !== undefined) ||
        (last?.type === 'rawInline' && last.reason === 'math-attributes')
      )
        attributes = '{}';
      const text = [content, attributes].filter((part) => part !== '').join(' ');
      writer.text(`${'#'.repeat(node.depth)}${text === '' ? '' : ` ${text}`}`);
      break;
    }
    case 'div': {
      // Rules W24 to W28 (docs/M2B-DESIGN.md Section 10.2).
      const colons = ':'.repeat(3 + Math.min(heights.get(node) ?? 0, MAX_FENCE_HEIGHT));
      stack.push({ kind: 'line', text: colons });
      // Rule W27: a blank line ends a raw block before the closing fence.
      if (node.children[node.children.length - 1]?.type === 'rawBlock') {
        stack.push({ kind: 'blank' });
      }
      pushBlocks(stack, node.children, true);
      stack.push({ kind: 'line', text: divOpening(node, colons) });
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
        // Rule W34: the first item of an ordered list with a marker of 2 characters.
        const widen = node.ordered && index === 0 && marker.length < 3;
        stack.push({
          kind: 'push',
          first: `${marker} `,
          rest: ' '.repeat(marker.length + 1),
          widen,
        });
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
