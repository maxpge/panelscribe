// Find the places where the first save changes how Pandoc reads a file (docs/M3-DESIGN.md Section 5.6,
// docs/M2-DESIGN.md Section 8.2 and docs/M2B-DESIGN.md Section 7.8, the rows with "Save changes Pandoc: Yes").
//
// The function has one rule for each known case. Limits: the rules find only the known cases, and a
// rule can give a place where Pandoc gives the same result (docs/M3-DESIGN.md Section 5.6). M7 can add an
// exact check with Pandoc (open issue O1). The function uses explicit stacks and line scans, not
// recursion, and each scan is linear in the length of the text.

import { readMarkdownFile } from '../markdown/index.js';
import type { MdBlock, MdInline, MdRoot } from '../markdown/types.js';
import { makeIssue, type ValidationIssue } from '../validate/issues.js';

/** The rules of findExportChanges. Each rule is one row or a group of rows of the two design tables. */
export const EXPORT_CHANGE_RULES = [
  /** M2-DESIGN 8.2 (I1): a `*` or `_` that Pandoc can read as emphasis, and nested emphasis. */
  'emphasis',
  /** M2-DESIGN 8.2 (I2): a backtick run that Pandoc can close with a part of a longer run. */
  'backtick-run',
  /** M2-DESIGN 8.2 (I3): a link title in parentheses. */
  'link-title-parentheses',
  /** M2-DESIGN 8.2 (I3): `[x][l](u)` with no definition of `l`. */
  'reference-link',
  /** M2-DESIGN 8.2 (B5, B6, F4): an empty list item, block quote or note, then a lazy or indented line. */
  'empty-container-start',
  /** M2-DESIGN 8.2 (F4): a line that starts with a note reference in a note. */
  'footnote-lazy-call',
  /** M2-DESIGN 8.2 (F4): a heading, a list or a table on the first line of a note. */
  'footnote-first-line',
  /** M2-DESIGN 8.2: a list marker with no `>` after a list in a block quote. */
  'list-after-quote',
  /** M2-DESIGN 8.2: a tab after a list marker. */
  'tab-after-marker',
  /** M2-DESIGN 8.2 (B20): a TeX environment in a paragraph with a blank line in it. */
  'tex-environment',
  /** M2-DESIGN 8.2 (M7): a math brace group more than 64 levels deep. */
  'math-depth',
  /** M2-DESIGN 8.2 (M7): a list more than 100 levels deep. */
  'list-depth',
  /** M2-DESIGN 8.2 (N2): a hard break at the start or the end of a paragraph or a heading. */
  'edge-hard-break',
  /** M2-DESIGN 8.2: a CR line end with no LF. */
  'carriage-return',
  /** M2B-DESIGN 7.8 (K1, K2, K3, K5): a lazy line of a div in a block quote or a list item. */
  'div-lazy-line',
  /** M2B-DESIGN 7.8 (K4): heading attributes on two lines. */
  'heading-attributes-two-lines',
  /** M2B-DESIGN 7.8 (K9): an ordered list item, then a line of dashes. */
  'ordered-item-dashes',
  /** M2B-DESIGN 7.8 (K10, K11): a bracket in a link or in an attribute value in a span. */
  'bracket-in-span',
] as const;

export type ExportChangeRule = (typeof EXPORT_CHANGE_RULES)[number];

/** One place where the first save changes the Pandoc reading. */
export interface ExportChangePlace {
  /** The line in the file text, from 1. */
  line: number;
  /** The column in the line, from 1 (UTF-16 code units). */
  column: number;
  rule: ExportChangeRule;
  /** The start of the line, at most 60 characters. */
  excerpt: string;
}

const LIST_MARKER = /^[ \t]{0,3}(?:[-*+]|\d{1,9}[.)])(?=[ \t]|$)/;
const ORDERED_MARKER = /^[ \t]{0,3}\d{1,9}[.)](?=[ \t]|$)/;
const QUOTE_PREFIX = /^[ \t]{0,3}>/;
const NOTE_START = /^[ \t]{0,3}\[\^[^\]\s]+\]:/;
const BLANK = /^[ \t]*$/;

/** The runs of one character in a source text that no backslash escapes. */
interface DelimiterRun {
  /** The offset of the run in the body. */
  offset: number;
  length: number;
  before: string;
  after: string;
}

function literalRuns(body: string, start: number, end: number, char: string): DelimiterRun[] {
  const runs: DelimiterRun[] = [];
  let index = start;
  while (index < end) {
    const code = body[index];
    if (code === '\\') {
      index += 2;
      continue;
    }
    if (code !== char) {
      index += 1;
      continue;
    }
    let runEnd = index;
    while (runEnd < end && body[runEnd] === char) runEnd += 1;
    runs.push({
      offset: index,
      length: runEnd - index,
      before: index > 0 ? (body[index - 1] ?? '') : '',
      after: body[runEnd] ?? '',
    });
    index = runEnd;
  }
  return runs;
}

const WORD_CHARACTER = /[\p{L}\p{N}]/u;
const SPACE = /^\s?$/u;

/** True if a run can open or close emphasis in Pandoc: it is not between two spaces. */
function canFlank(run: DelimiterRun, char: string): boolean {
  if (SPACE.test(run.before) && SPACE.test(run.after)) return false;
  // Pandoc and CommonMark do not read `_` in a word as emphasis (intraword_underscores).
  if (char === '_' && WORD_CHARACTER.test(run.before) && WORD_CHARACTER.test(run.after))
    return false;
  return true;
}

interface InlineFrame {
  node: MdInline;
  /** The emphasis types around the node. */
  inEmphasis: boolean;
  inStrong: boolean;
  /** True in a span or in the text of a comment start. */
  inSpan: boolean;
}

interface BlockFacts {
  /** The text nodes of the block, with their emphasis context. */
  texts: { start: number; end: number; inEmphasis: boolean; inStrong: boolean }[];
}

/**
 * Find the places where the first save changes how Pandoc reads the file. `text` is the text on the disk.
 * `canonical` is the text or the body that the editor writes at the first save. If it is equal to the
 * text or to the body of the text, the save changes nothing and the result is empty.
 */
export function findExportChanges(text: string, canonical: string): ExportChangePlace[] {
  if (text === canonical) return [];
  const file = readMarkdownFile(text);
  // The body has LF line ends. A file with CR characters changes at the save, also with an equal body.
  if (file.body === canonical && !file.hadCarriageReturns) return [];
  const body = file.body;
  const lineOffset = file.frontMatter === null ? 0 : countLineEnds(file.frontMatter);
  const lineStarts = lineStartsOf(body);
  const places = new Map<string, ExportChangePlace>();
  const lines = body.split('\n');
  const add = (rule: ExportChangeRule, offset: number): void => {
    const lineIndex = lineIndexAt(lineStarts, offset);
    const column = offset - (lineStarts[lineIndex] ?? 0) + 1;
    const line = lineIndex + 1 + lineOffset;
    const key = `${line}\u0000${rule}`;
    if (places.has(key)) return;
    places.set(key, {
      line,
      column,
      rule,
      excerpt: [...(lines[lineIndex] ?? '')].slice(0, 60).join(''),
    });
  };
  const addAtLine = (rule: ExportChangeRule, lineIndex: number): void => {
    add(rule, lineStarts[lineIndex] ?? 0);
  };

  treeRules(file.tree, body, add);
  const codeLines = codeLineSet(file.tree);
  lineRules(lines, codeLines, addAtLine);
  carriageReturn(text, places);

  return [...places.values()].sort((a, b) => a.line - b.line || a.column - b.column);
}

function countLineEnds(text: string): number {
  let count = 0;
  for (const char of text) if (char === '\n') count += 1;
  return count;
}

function lineStartsOf(text: string): number[] {
  const starts = [0];
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === '\n') starts.push(index + 1);
  }
  return starts;
}

function lineIndexAt(starts: readonly number[], offset: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if ((starts[middle] as number) <= offset) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** The lines (from 0) of code blocks and raw blocks, but not the first line. The line rules do not look at them. */
function codeLineSet(tree: MdRoot): Set<number> {
  const result = new Set<number>();
  const stack: MdBlock[] = [...tree.children];
  for (let block = stack.pop(); block !== undefined; block = stack.pop()) {
    if ((block.type === 'code' || block.type === 'rawBlock') && block.position !== undefined) {
      // The first line stays: it can hold a list marker, a note label or a `>` before the block.
      for (let line = block.position.start.line + 1; line <= block.position.end.line; line += 1) {
        result.add(line - 1);
      }
    }
    switch (block.type) {
      case 'blockquote':
      case 'footnoteDefinition':
      case 'div':
        stack.push(...block.children);
        break;
      case 'list':
        for (const item of block.children) stack.push(...item.children);
        break;
      default:
        break;
    }
  }
  return result;
}

/** The inline content of each block that has inline content. */
function inlineBlocks(tree: MdRoot): { block: MdBlock; children: MdInline[] }[] {
  const result: { block: MdBlock; children: MdInline[] }[] = [];
  const stack: MdBlock[] = [...tree.children].reverse();
  for (let block = stack.pop(); block !== undefined; block = stack.pop()) {
    switch (block.type) {
      case 'paragraph':
      case 'heading':
        result.push({ block, children: block.children });
        break;
      case 'table':
        for (const row of block.children)
          for (const cell of row.children) result.push({ block, children: cell.children });
        break;
      case 'blockquote':
      case 'footnoteDefinition':
      case 'div':
        for (let index = block.children.length - 1; index >= 0; index -= 1)
          stack.push(block.children[index] as MdBlock);
        break;
      case 'list':
        for (let item = block.children.length - 1; item >= 0; item -= 1) {
          const children = block.children[item]?.children ?? [];
          for (let index = children.length - 1; index >= 0; index -= 1)
            stack.push(children[index] as MdBlock);
        }
        break;
      default:
        break;
    }
  }
  return result;
}

const DELIMITERS = ['*', '_'] as const;

/** The rules that use the tree and the positions of its nodes. */
function treeRules(
  tree: MdRoot,
  body: string,
  add: (rule: ExportChangeRule, offset: number) => void,
): void {
  for (const { block, children } of inlineBlocks(tree)) {
    // Rule edge-hard-break: a hard break at the start or the end of the content (N2).
    if (block.type === 'paragraph' || block.type === 'heading') {
      // A break that the parser makes from the text has no position. Then the place is the block edge.
      const first = children[0];
      const last = children[children.length - 1];
      const start = block.position?.start.offset ?? 0;
      const end = block.position?.end.offset ?? start;
      if (first?.type === 'break') add('edge-hard-break', first.position?.start.offset ?? start);
      else if (last?.type === 'break')
        add('edge-hard-break', last.position?.start.offset ?? Math.max(start, end - 1));
    }
    const facts: BlockFacts = { texts: [] };
    const stack: InlineFrame[] = children
      .map((node) => ({ node, inEmphasis: false, inStrong: false, inSpan: false }))
      .reverse();
    for (let frame = stack.pop(); frame !== undefined; frame = stack.pop()) {
      const { node } = frame;
      const position = node.position;
      switch (node.type) {
        case 'text':
          if (position)
            facts.texts.push({
              start: position.start.offset,
              end: position.end.offset,
              inEmphasis: frame.inEmphasis,
              inStrong: frame.inStrong,
            });
          break;
        case 'emphasis':
        case 'strong': {
          const strong = node.type === 'strong';
          // Rule emphasis: emphasis in emphasis, or strong in strong. Pandoc nests in a different way.
          if ((strong ? frame.inStrong : frame.inEmphasis) && position)
            add('emphasis', position.start.offset);
          for (let index = node.children.length - 1; index >= 0; index -= 1)
            stack.push({
              node: node.children[index] as MdInline,
              inEmphasis: frame.inEmphasis || !strong,
              inStrong: frame.inStrong || strong,
              inSpan: frame.inSpan,
            });
          break;
        }
        case 'link': {
          if (position) {
            const source = body.slice(position.start.offset, position.end.offset);
            // Rule link-title-parentheses: `[a](u (t))`.
            if (node.title !== null && /\)[ \t]*\)$/.test(source))
              add('link-title-parentheses', position.start.offset);
            // Rule reference-link: `[x][l](u)`. The text `[x]` comes directly before the link.
            if (
              position.start.offset > 0 &&
              body[position.start.offset - 1] === ']' &&
              source.startsWith('[')
            )
              add('reference-link', position.start.offset);
            // Rule bracket-in-span (K10): a bracket with no backslash in the URL or the title of a link in
            // a span.
            if (
              frame.inSpan &&
              /[[\]]/.test(`${node.url}${node.title ?? ''}`) &&
              bracketAfterContent(body, node)
            )
              add('bracket-in-span', position.start.offset);
          }
          for (let index = node.children.length - 1; index >= 0; index -= 1)
            stack.push({ ...frame, node: node.children[index] as MdInline });
          break;
        }
        case 'span':
        case 'commentStart': {
          // Rule bracket-in-span (K11): a bracket in an attribute value of a span in a span.
          if (
            frame.inSpan &&
            position &&
            node.attributes.keyValues.some(([, value]) => /[[\]]/.test(value)) &&
            bracketAfterContent(body, node)
          )
            add('bracket-in-span', position.start.offset);
          for (let index = node.children.length - 1; index >= 0; index -= 1)
            stack.push({ ...frame, inSpan: true, node: node.children[index] as MdInline });
          break;
        }
        default:
          break;
      }
    }
    blockTextRules(block, facts, body, add);
  }
}

/** The rules that look at the literal characters in the text nodes of one block. */
function blockTextRules(
  block: MdBlock,
  facts: BlockFacts,
  body: string,
  add: (rule: ExportChangeRule, offset: number) => void,
): void {
  for (const char of DELIMITERS) {
    const runs: DelimiterRun[] = [];
    for (const text of facts.texts) {
      const found = literalRuns(body, text.start, text.end, char).filter((run) =>
        canFlank(run, char),
      );
      // Rule emphasis: a literal delimiter in emphasis of the same character (`*foo**bar*`).
      if (found.length > 0 && (text.inEmphasis || text.inStrong))
        add('emphasis', (found[0] as DelimiterRun).offset);
      runs.push(...found);
    }
    // Rule emphasis: two literal delimiter runs can be emphasis in Pandoc (`**Terms.**Tumour`).
    if (runs.length >= 2) add('emphasis', (runs[0] as DelimiterRun).offset);
    // Rule emphasis: a literal delimiter in a heading with attributes (`# Effect of *x {#sec:a}`).
    if (runs.length === 1 && block.type === 'heading' && block.attributes !== undefined)
      add('emphasis', (runs[0] as DelimiterRun).offset);
  }
  // Rule backtick-run: a literal backtick run, then a shorter run in the same block.
  const ticks = facts.texts.flatMap((text) => literalRuns(body, text.start, text.end, '`'));
  for (let first = 0; first < ticks.length; first += 1) {
    const run = ticks[first] as DelimiterRun;
    if (ticks.slice(first + 1).some((later) => later.length < run.length)) {
      add('backtick-run', run.offset);
      break;
    }
  }
  for (const text of facts.texts) {
    // Rule math-depth: a literal `$` and a brace group more than 64 levels deep after it.
    for (const dollar of literalRuns(body, text.start, text.end, '$')) {
      if (braceDepth(body, dollar.offset, blockEnd(block, text.end)) > 64) {
        add('math-depth', dollar.offset);
        break;
      }
    }
    // Rule tex-environment: `\begin{x}` in a paragraph, and its `\end{x}` in a later paragraph.
    const source = body.slice(text.start, text.end);
    for (const match of source.matchAll(/\\begin\{([^}\s]{1,64})\}/g)) {
      const name = match[1] ?? '';
      const end = `\\end{${name}}`;
      const after = text.start + (match.index ?? 0);
      const blockStop = blockEnd(block, text.end);
      if (!body.slice(after, blockStop).includes(end) && body.indexOf(end, blockStop) !== -1) {
        add('tex-environment', after);
      }
    }
  }
}

/**
 * True if the source of a link or a span has a bracket with no backslash before it after the content, that
 * is in the destination, the title or the attribute block. Pandoc ends the outer span at this bracket.
 */
function bracketAfterContent(body: string, node: MdInline & { children: MdInline[] }): boolean {
  const position = node.position;
  if (position === undefined) return false;
  const lastChild = node.children[node.children.length - 1];
  // The content ends at the end of the last child. Then `]` closes the content.
  const contentEnd = lastChild?.position?.end.offset ?? position.start.offset + 1;
  for (let index = contentEnd + 1; index < position.end.offset; index += 1) {
    const char = body[index];
    if (char === '\\') index += 1;
    else if (char === '[' || char === ']') return true;
  }
  return false;
}

function blockEnd(block: MdBlock, fallback: number): number {
  return block.position?.end.offset ?? fallback;
}

/** The deepest nesting of `{` and `}` from a start offset to an end offset. Escaped braces do not count. */
function braceDepth(body: string, start: number, end: number): number {
  let depth = 0;
  let deepest = 0;
  for (let index = start; index < end; index += 1) {
    const char = body[index];
    if (char === '\\') index += 1;
    else if (char === '{') deepest = Math.max(deepest, (depth += 1));
    else if (char === '}') depth = Math.max(0, depth - 1);
  }
  return deepest;
}

/** The width of the list marker at the start of a line and the spaces after it, or 0. */
function markerWidth(line: string): number {
  const match = /^([ \t]{0,3}(?:[-*+]|\d{1,9}[.)]))([ \t]*)/.exec(line);
  return match === null ? 0 : (match[1] ?? '').length + Math.max(1, (match[2] ?? '').length);
}

function indentation(line: string): number {
  return /^[ ]*/.exec(line)?.[0].length ?? 0;
}

/** The number of list markers at the start of a line, for example 3 for `- - - a`. */
function leadingMarkers(line: string): number {
  let count = 0;
  let rest = line;
  for (;;) {
    const match = /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+/.exec(rest);
    if (match === null) return count;
    count += 1;
    rest = rest.slice(match[0].length);
  }
}

/** The rules that use the lines of the body. */
function lineRules(
  lines: readonly string[],
  codeLines: ReadonlySet<number>,
  add: (rule: ExportChangeRule, lineIndex: number) => void,
): void {
  let noteParagraph = false;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    const next = lines[index + 1];
    if (codeLines.has(index)) {
      noteParagraph = false;
      continue;
    }
    if (BLANK.test(line)) {
      noteParagraph = false;
      continue;
    }
    // Rule footnote-lazy-call: a line that starts with a note reference in the paragraph of a note.
    if (noteParagraph && /^[ \t]{0,3}\[\^[^\]\s]+\](?!:)/.test(line))
      add('footnote-lazy-call', index);
    if (NOTE_START.test(line)) {
      const rest = line.replace(NOTE_START, '');
      noteParagraph = !BLANK.test(rest);
      // Rule footnote-first-line: a heading, a list or a table on the first line of a note.
      if (/^[ \t]+(?:#{1,6}(?:[ \t]|$)|[-*+][ \t]|\d{1,9}[.)][ \t]|\|)/.test(rest))
        add('footnote-first-line', index);
      // Rule empty-container-start: an empty first line of a note, then a line with 1 to 3 spaces.
      if (BLANK.test(rest) && next !== undefined && /^ {1,3}\S/.test(next))
        add('empty-container-start', index + 1);
    }
    // Rule empty-container-start: an empty list item or block quote, then a lazy line, or a blank line
    // and a line in the content column of the item.
    const emptyMarker = /^[ \t]{0,3}(?:[-*+]|\d{1,9}[.)])[ \t]*$/.test(line);
    const emptyQuote = /^[ \t]{0,3}>[ \t]*$/.test(line);
    if ((emptyMarker || emptyQuote) && next !== undefined && !BLANK.test(next)) {
      if (
        !LIST_MARKER.test(next) &&
        !QUOTE_PREFIX.test(next) &&
        indentation(next) < markerWidth(line) + (emptyQuote ? 2 : 0)
      )
        add('empty-container-start', index + 1);
    }
    if (emptyMarker && next !== undefined && BLANK.test(next)) {
      let later = index + 1;
      while (later < lines.length && BLANK.test(lines[later] ?? '')) later += 1;
      const target = lines[later];
      if (
        target !== undefined &&
        indentation(target) >= markerWidth(line) &&
        indentation(target) < 4 + markerWidth(line)
      )
        add('empty-container-start', later);
    }
    // Rule list-after-quote: a list in a block quote, then a list marker with no `>`.
    if (
      /^[ \t]{0,3}>[ \t]?[ \t]{0,3}(?:[-*+]|\d{1,9}[.)])[ \t]/.test(line) &&
      next !== undefined &&
      LIST_MARKER.test(next) &&
      !BLANK.test(next.replace(LIST_MARKER, ''))
    )
      add('list-after-quote', index + 1);
    // Rule tab-after-marker: a tab after a list marker, then a line of the item.
    if (
      /^[ \t]{0,3}(?:[-*+]|\d{1,9}[.)]) {0,3}\t/.test(line) &&
      next !== undefined &&
      /^[ \t]+\S/.test(next)
    )
      add('tab-after-marker', index);
    // Rule list-depth: a list more than 100 levels deep.
    if (leadingMarkers(line) > 100) add('list-depth', index);
    // Rule heading-attributes-two-lines (K4).
    if (/^[ \t]{0,3}#{1,6}[ \t].*\{[^}]*$/.test(line) && next !== undefined && next.includes('}'))
      add('heading-attributes-two-lines', index);
    // Rule ordered-item-dashes (K9): an ordered list item, then a line of only dashes and spaces.
    if (
      ORDERED_MARKER.test(line) &&
      next !== undefined &&
      /^[ \t]*-{2,}(?:[ \t]+-+)*[ \t]*$/.test(next)
    )
      add('ordered-item-dashes', index);
    // Rule div-lazy-line (K1, K2, K3): a div in a block quote, then a line with no `>`.
    if (/^(?:[ \t]{0,3}>[ \t]?)+:::/.test(line)) {
      for (let later = index + 1; later < lines.length; later += 1) {
        const text = lines[later] ?? '';
        if (BLANK.test(text)) break;
        if (!QUOTE_PREFIX.test(text)) {
          add('div-lazy-line', later);
          break;
        }
      }
    }
    // Rule div-lazy-line (K5): a div in a list item, then a fence line left of the content column.
    if (/^[ \t]{0,3}(?:[-*+]|\d{1,9}[.)])[ \t]+:::/.test(line)) {
      const content = markerWidth(line);
      for (let later = index + 1; later < lines.length; later += 1) {
        const text = lines[later] ?? '';
        if (BLANK.test(text)) break;
        if (indentation(text) < content && /^[ \t]*:::/.test(text)) {
          add('div-lazy-line', later);
          break;
        }
      }
    }
  }
}

/** Rule carriage-return: a CR with no LF after it. Pandoc does not read it as a line end. */
function carriageReturn(text: string, places: Map<string, ExportChangePlace>): void {
  let line = 1;
  let lineStart = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '\r' && text[index + 1] !== '\n') {
      const key = `${line}\u0000carriage-return`;
      if (!places.has(key)) {
        places.set(key, {
          line,
          column: index - lineStart + 1,
          rule: 'carriage-return',
          excerpt: [...text.slice(lineStart, index)].slice(0, 60).join(''),
        });
      }
      return;
    }
    if (char === '\n') {
      line += 1;
      lineStart = index + 1;
    }
  }
}

/** The message key of each rule (catalog file en/common.json). */
const RULE_KEYS: Readonly<Record<ExportChangeRule, string>> = {
  emphasis: 'validate.export_change_emphasis',
  'backtick-run': 'validate.export_change_backtick_run',
  'link-title-parentheses': 'validate.export_change_link_title_parentheses',
  'reference-link': 'validate.export_change_reference_link',
  'empty-container-start': 'validate.export_change_empty_container_start',
  'footnote-lazy-call': 'validate.export_change_footnote_lazy_call',
  'footnote-first-line': 'validate.export_change_footnote_first_line',
  'list-after-quote': 'validate.export_change_list_after_quote',
  'tab-after-marker': 'validate.export_change_tab_after_marker',
  'tex-environment': 'validate.export_change_tex_environment',
  'math-depth': 'validate.export_change_math_depth',
  'list-depth': 'validate.export_change_list_depth',
  'edge-hard-break': 'validate.export_change_edge_hard_break',
  'carriage-return': 'validate.export_change_carriage_return',
  'div-lazy-line': 'validate.export_change_div_lazy_line',
  'heading-attributes-two-lines': 'validate.export_change_heading_attributes_two_lines',
  'ordered-item-dashes': 'validate.export_change_ordered_item_dashes',
  'bracket-in-span': 'validate.export_change_bracket_in_span',
};

/**
 * Make a warning for the problem list from a place (docs/M3-DESIGN.md Section 5.6, "Show the places").
 * The code is `editor.export_change`. The params give the line, the column and the excerpt.
 */
export function exportChangeIssue(path: string, place: ExportChangePlace): ValidationIssue {
  return makeIssue('editor.export_change', 'warning', path, RULE_KEYS[place.rule], {
    line: place.line,
    column: place.column,
    excerpt: place.excerpt,
  });
}
