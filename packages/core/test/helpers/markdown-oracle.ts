// The Pandoc oracle: normalize a Pandoc JSON document and a Panelscribe tree, then compare them
// (docs/M2-DESIGN.md Section 12.2).
//
// The oracle script (scripts/markdown-oracle.mjs) and the tests use this file. Node runs the
// script with type stripping. Thus this file has no value imports, and its syntax is only
// TypeScript that Node can strip (no enums, no namespaces, no parameter properties).

import type { MdBlock, MdInline, MdRoot } from '../../src/markdown/types.js';

// ---------------------------------------------------------------------------------------
// The normalized form
// ---------------------------------------------------------------------------------------

/** A mark of a normalized run. The order is the schema order: link, bold, code, italic. */
export type OracleMark =
  | { type: 'link'; url: string; title: string | null }
  | { type: 'bold' }
  | { type: 'code' }
  | { type: 'italic' };

/** One item of a citation. The prefix and the suffix are runs with no space at the ends. */
export interface OracleCitation {
  id: string;
  mode: 'AuthorInText' | 'SuppressAuthor' | 'NormalCitation';
  prefix: OracleInline[];
  suffix: OracleInline[];
}

/**
 * A normalized inline item. `raw` occurs only on the Panelscribe side: it is a wildcard.
 * `other` is a Pandoc node that only raw syntax gives, for example `RawInline` or `Superscript`.
 */
export type OracleInline =
  | { k: 'text'; text: string; marks: OracleMark[] }
  | { k: 'break'; marks: OracleMark[] }
  | { k: 'math'; display: boolean; tex: string; marks: OracleMark[] }
  | { k: 'cite'; items: OracleCitation[]; marks: OracleMark[] }
  | { k: 'note'; blocks: OracleBlock[]; marks: OracleMark[] }
  | { k: 'other'; type: string; value: unknown; marks: OracleMark[] }
  | { k: 'raw' };

/** A normalized block. `raw` occurs only on the Panelscribe side: it is a wildcard. */
export type OracleBlock =
  | { k: 'para'; content: OracleInline[] }
  | { k: 'heading'; level: number; content: OracleInline[] }
  | { k: 'quote'; blocks: OracleBlock[] }
  | { k: 'bulletList'; items: OracleBlock[][] }
  | { k: 'orderedList'; start: number; style: string; delimiter: string; items: OracleBlock[][] }
  | { k: 'code'; lang: string | null; value: string }
  | { k: 'rule' }
  | {
      k: 'table';
      align: string[];
      /** The relative column widths, or null for default widths. */
      widths: number[] | null;
      /** The header row, or no row if all header cells are empty (Pandoc drops such a row). */
      head: OracleInline[][][];
      body: OracleInline[][][];
    }
  | { k: 'other'; type: string; value: unknown }
  | { k: 'raw' };

/** The normalized result of a Pandoc run. The oracle files contain this object. */
export interface OracleDocument {
  /** The normalized Pandoc metadata (title blocks and YAML blocks give metadata). */
  meta: unknown;
  blocks: OracleBlock[];
}

// ---------------------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------------------

const MARK_RANK: Record<OracleMark['type'], number> = { link: 0, bold: 1, code: 2, italic: 3 };

function sameMark(a: OracleMark, b: OracleMark): boolean {
  if (a.type === 'link' && b.type === 'link') return a.url === b.url && a.title === b.title;
  return a.type === b.type;
}

function sameMarks(a: readonly OracleMark[], b: readonly OracleMark[]): boolean {
  return a.length === b.length && a.every((mark, index) => sameMark(mark, b[index] as OracleMark));
}

/** Add a mark. The result is in schema order and has each mark type one time only. */
function addMark(marks: readonly OracleMark[], mark: OracleMark): OracleMark[] {
  const kept = marks.filter((other) => other.type !== mark.type);
  kept.push(mark);
  return kept.sort((a, b) => MARK_RANK[a.type] - MARK_RANK[b.type]);
}

/** Rule 1 of Section 12.2: a run of white space is one space. */
function collapseText(text: string): string {
  return text.replace(/[ \t\n\r]+/g, ' ');
}

/**
 * Rule 10 of Section 12.2: in code, math and raw values, a run of spaces and tabs is one space.
 * Spaces next to a line end do not count. The value has no white space at the ends.
 */
export function collapseValue(value: string): string {
  return value
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

/** A code block value: a run of spaces and tabs is one space. Line ends stay. */
function collapseCode(value: string): string {
  return value.replace(/[ \t]+/g, ' ').replace(/^\n+|\n+$/g, '');
}

function isSpaceText(item: OracleInline | undefined): boolean {
  return item?.k === 'text' && item.text.trim() === '';
}

/**
 * Finish a list of inline items. These are the steps:
 *
 * 1. Join adjacent text runs with the same marks.
 * 2. Collapse white space.
 * 3. Move white space at the ends of a bold or italic span out of the span (N4).
 * 4. Remove white space next to a hard break and at the two ends of the content (N2).
 */
function finishInlines(input: OracleInline[]): OracleInline[] {
  let items = joinRuns(input);
  for (const type of ['bold', 'italic'] as const) items = releaseSpaces(items, type);
  items = joinRuns(items);
  // White space next to a hard break, and at the start and the end of the content.
  const result: OracleInline[] = [];
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index] as OracleInline;
    if (item.k !== 'text') {
      result.push(item);
      continue;
    }
    let text = item.text;
    const before = items[index - 1];
    const after = items[index + 1];
    if (before === undefined || before.k === 'break') text = text.replace(/^ +/, '');
    if (after === undefined || after.k === 'break') text = text.replace(/ +$/, '');
    if (text !== '') result.push({ ...item, text });
  }
  return joinRuns(result);
}

function joinRuns(input: OracleInline[]): OracleInline[] {
  const result: OracleInline[] = [];
  for (const item of input) {
    if (item.k === 'text') {
      const text = collapseText(item.text);
      if (text === '') continue;
      const previous = result[result.length - 1];
      if (previous?.k === 'text' && sameMarks(previous.marks, item.marks)) {
        result[result.length - 1] = {
          ...previous,
          text: collapseText(previous.text + text),
        };
        continue;
      }
      result.push({ ...item, text });
      continue;
    }
    result.push(item);
  }
  return result;
}

function hasMarkType(item: OracleInline | undefined, type: OracleMark['type']): boolean {
  return item !== undefined && 'marks' in item && item.marks.some((mark) => mark.type === type);
}

function dropMarkType(item: OracleInline, type: OracleMark['type']): OracleInline {
  if (!('marks' in item)) return item;
  return { ...item, marks: item.marks.filter((mark) => mark.type !== type) } as OracleInline;
}

/** Normal form N4: spaces at the two ends of a span with the mark lose the mark. */
function releaseSpaces(items: OracleInline[], type: 'bold' | 'italic'): OracleInline[] {
  const result: OracleInline[] = [];
  let index = 0;
  while (index < items.length) {
    if (!hasMarkType(items[index], type)) {
      result.push(items[index] as OracleInline);
      index += 1;
      continue;
    }
    let end = index;
    while (end < items.length && hasMarkType(items[end], type)) end += 1;
    const span = items.slice(index, end);
    const before: OracleInline[] = [];
    const after: OracleInline[] = [];
    const first = span[0];
    if (first?.k === 'text') {
      const match = /^ +/.exec(first.text);
      if (match) {
        before.push(dropMarkType({ ...first, text: match[0] }, type));
        span[0] = { ...first, text: first.text.slice(match[0].length) };
      }
    }
    const last = span[span.length - 1];
    if (last?.k === 'text') {
      const match = / +$/.exec(last.text);
      if (match) {
        after.push(dropMarkType({ ...last, text: match[0] }, type));
        span[span.length - 1] = { ...last, text: last.text.slice(0, -match[0].length) };
      }
    }
    result.push(
      ...before,
      ...span.filter((item) => item.k !== 'text' || item.text !== ''),
      ...after,
    );
    index = end;
  }
  return result;
}

/** Trim the white space at the two ends of an affix. */
function trimAffix(items: OracleInline[]): OracleInline[] {
  const result = [...items];
  const first = result[0];
  if (first?.k === 'text') result[0] = { ...first, text: first.text.replace(/^ +/, '') };
  const last = result[result.length - 1];
  if (last?.k === 'text') {
    result[result.length - 1] = { ...last, text: last.text.replace(/ +$/, '') };
  }
  return result.filter((item) => item.k !== 'text' || item.text !== '');
}

// ---------------------------------------------------------------------------------------
// Pandoc side
// ---------------------------------------------------------------------------------------

interface PandocNode {
  t: string;
  c?: unknown;
}

/** The Pandoc JSON document. */
export interface PandocDocument {
  'pandoc-api-version'?: unknown;
  meta: Record<string, unknown>;
  blocks: PandocNode[];
}

const PANDOC_INLINES = new Set([
  'Str',
  'Emph',
  'Underline',
  'Strong',
  'Strikeout',
  'Superscript',
  'Subscript',
  'SmallCaps',
  'Quoted',
  'Cite',
  'Code',
  'Space',
  'SoftBreak',
  'LineBreak',
  'Math',
  'RawInline',
  'Link',
  'Image',
  'Note',
  'Span',
]);

const PANDOC_BLOCKS = new Set([
  'Plain',
  'Para',
  'LineBlock',
  'CodeBlock',
  'RawBlock',
  'BlockQuote',
  'OrderedList',
  'BulletList',
  'DefinitionList',
  'Header',
  'HorizontalRule',
  'Table',
  'Figure',
  'Div',
]);

function isNodeList(value: unknown, kinds: Set<string>): value is PandocNode[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every(
      (item) =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as PandocNode).t === 'string' &&
        kinds.has((item as PandocNode).t),
    )
  );
}

/**
 * Normalize a value of a Pandoc node that only raw syntax gives. Lists of inlines and blocks get the
 * normal form. All other values stay, but the text of raw nodes gets rule 10.
 */
function genericValue(value: unknown): unknown {
  if (isNodeList(value, PANDOC_INLINES)) return pandocInlines(value);
  if (isNodeList(value, PANDOC_BLOCKS)) return pandocBlocks(value);
  if (Array.isArray(value)) return value.map(genericValue);
  if (typeof value === 'object' && value !== null) {
    const node = value as PandocNode;
    if (typeof node.t === 'string') {
      return node.c === undefined ? { t: node.t } : { t: node.t, c: genericValue(node.c) };
    }
    const result: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      result[key] = genericValue((value as Record<string, unknown>)[key]);
    }
    return result;
  }
  return value;
}

function rawValue(node: PandocNode): unknown {
  const [format, text] = node.c as [unknown, string];
  return [genericValue(format), collapseValue(text)];
}

function pandocInlines(nodes: PandocNode[]): OracleInline[] {
  const items: OracleInline[] = [];
  const stack: { nodes: PandocNode[]; index: number; marks: OracleMark[] }[] = [
    { nodes, index: 0, marks: [] },
  ];
  while (stack.length > 0) {
    const frame = stack[stack.length - 1] as (typeof stack)[number];
    const node = frame.nodes[frame.index];
    if (node === undefined) {
      stack.pop();
      continue;
    }
    frame.index += 1;
    const marks = frame.marks;
    switch (node.t) {
      case 'Str':
        items.push({ k: 'text', text: node.c as string, marks });
        break;
      case 'Space':
      case 'SoftBreak':
        items.push({ k: 'text', text: ' ', marks });
        break;
      case 'LineBreak':
        items.push({ k: 'break', marks });
        break;
      case 'Emph':
        stack.push({
          nodes: node.c as PandocNode[],
          index: 0,
          marks: addMark(marks, { type: 'italic' }),
        });
        break;
      case 'Strong':
        stack.push({
          nodes: node.c as PandocNode[],
          index: 0,
          marks: addMark(marks, { type: 'bold' }),
        });
        break;
      case 'Span':
        stack.push({ nodes: (node.c as [unknown, PandocNode[]])[1], index: 0, marks });
        break;
      case 'Link': {
        const [, content, [url, title]] = node.c as [unknown, PandocNode[], [string, string]];
        const mark: OracleMark = { type: 'link', url, title: title === '' ? null : title };
        stack.push({ nodes: content, index: 0, marks: addMark(marks, mark) });
        break;
      }
      case 'Code': {
        const text = (node.c as [unknown, string])[1].trim();
        items.push({ k: 'text', text, marks: addMark(marks, { type: 'code' }) });
        break;
      }
      case 'Math': {
        const [kind, tex] = node.c as [PandocNode, string];
        items.push({
          k: 'math',
          display: kind.t === 'DisplayMath',
          tex: collapseValue(tex),
          marks,
        });
        break;
      }
      case 'Cite': {
        const [citations] = node.c as [
          {
            citationId: string;
            citationMode: PandocNode;
            citationPrefix: PandocNode[];
            citationSuffix: PandocNode[];
          }[],
        ];
        items.push({
          k: 'cite',
          items: citations.map((citation) => ({
            id: citation.citationId,
            mode: citation.citationMode.t as OracleCitation['mode'],
            prefix: trimAffix(finishInlines(pandocInlines(citation.citationPrefix))),
            suffix: trimAffix(finishInlines(pandocInlines(citation.citationSuffix))),
          })),
          marks,
        });
        break;
      }
      case 'Note':
        items.push({ k: 'note', blocks: pandocBlocks(node.c as PandocNode[]), marks });
        break;
      case 'RawInline':
        items.push({ k: 'other', type: node.t, value: rawValue(node), marks });
        break;
      default:
        items.push({ k: 'other', type: node.t, value: genericValue(node.c ?? null), marks });
        break;
    }
  }
  return finishInlines(items);
}

const ALIGN: Record<string, string> = {
  AlignLeft: 'left',
  AlignRight: 'right',
  AlignCenter: 'center',
  AlignDefault: 'default',
};

type PandocCell = [unknown, unknown, number, number, PandocNode[]];
type PandocRow = [unknown, PandocCell[]];

function cellInlines(cell: PandocCell): OracleInline[] {
  const blocks = pandocBlocks(cell[4]);
  const result: OracleInline[] = [];
  for (const block of blocks) {
    if (block.k === 'para') result.push(...block.content);
  }
  return finishInlines(result);
}

function pandocTable(node: PandocNode): OracleBlock {
  const [, caption, specs, head, bodies, foot] = node.c as [
    unknown,
    [unknown, PandocNode[]],
    [PandocNode, PandocNode][],
    [unknown, PandocRow[]],
    [unknown, unknown, PandocRow[], PandocRow[]][],
    [unknown, PandocRow[]],
  ];
  // A caption or a table foot comes only from raw syntax (`table-caption`).
  if (caption[1].length > 0 || foot[1].length > 0) {
    return { k: 'other', type: 'Table', value: genericValue(node.c) };
  }
  const align = specs.map(([alignment]) => ALIGN[alignment.t] ?? alignment.t);
  const widths = specs.every(([, width]) => width.t === 'ColWidthDefault')
    ? null
    : specs.map(([, width]) => (width.t === 'ColWidth' ? Number(width.c) : 0));
  const rows = (list: PandocRow[]): OracleInline[][][] =>
    list.map(([, cells]) => cells.map(cellInlines));
  return {
    k: 'table',
    align,
    widths,
    head: rows(head[1]),
    body: bodies.flatMap((body) => [...rows(body[2]), ...rows(body[3])]),
  };
}

function pandocBlocks(nodes: PandocNode[]): OracleBlock[] {
  const result: OracleBlock[] = [];
  for (const node of nodes) {
    switch (node.t) {
      case 'Para':
      case 'Plain':
        result.push({ k: 'para', content: pandocInlines(node.c as PandocNode[]) });
        break;
      case 'Header': {
        const [level, , content] = node.c as [number, unknown, PandocNode[]];
        result.push({ k: 'heading', level, content: pandocInlines(content) });
        break;
      }
      case 'BlockQuote':
        result.push({ k: 'quote', blocks: pandocBlocks(node.c as PandocNode[]) });
        break;
      case 'BulletList':
        result.push({ k: 'bulletList', items: (node.c as PandocNode[][]).map(pandocBlocks) });
        break;
      case 'OrderedList': {
        const [[start, style, delimiter], items] = node.c as [
          [number, PandocNode, PandocNode],
          PandocNode[][],
        ];
        result.push({
          k: 'orderedList',
          start,
          style: style.t,
          delimiter: delimiter.t,
          items: items.map(pandocBlocks),
        });
        break;
      }
      case 'CodeBlock': {
        const [[, classes], value] = node.c as [[string, string[]], string];
        result.push({ k: 'code', lang: classes[0] ?? null, value: collapseCode(value) });
        break;
      }
      case 'HorizontalRule':
        result.push({ k: 'rule' });
        break;
      case 'Table':
        result.push(pandocTable(node));
        break;
      case 'Div':
        result.push(...pandocBlocks((node.c as [unknown, PandocNode[]])[1]));
        break;
      case 'RawBlock':
        result.push({ k: 'other', type: node.t, value: rawValue(node) });
        break;
      default:
        result.push({ k: 'other', type: node.t, value: genericValue(node.c ?? null) });
        break;
    }
  }
  return result;
}

/** Normalize a Pandoc JSON document (Section 12.2, rules 1 to 11). */
export function normalizePandoc(document: PandocDocument): OracleDocument {
  return { meta: genericValue(document.meta), blocks: pandocBlocks(document.blocks) };
}

// ---------------------------------------------------------------------------------------
// Panelscribe side
// ---------------------------------------------------------------------------------------

/** Parse the Markdown text of an affix into inline nodes. The test gives `parseMarkdown`. */
export type AffixParser = (affix: string) => MdInline[];

/** The Pandoc function `toLanguageId`. */
export function pandocLanguage(lang: string | null): string | null {
  if (lang === null) return null;
  const lower = lang.toLowerCase();
  if (lower === 'c++') return 'cpp';
  if (lower === 'objective-c') return 'objectivec';
  return lower;
}

interface TreeContext {
  notes: Map<string, MdBlock[]>;
  parseAffix: AffixParser;
}

function treeAffix(affix: string, context: TreeContext): OracleInline[] {
  if (affix.trim() === '') return [];
  return trimAffix(treeInlines(context.parseAffix(affix), context));
}

function treeInlines(nodes: readonly MdInline[], context: TreeContext): OracleInline[] {
  const items: OracleInline[] = [];
  const stack: { nodes: readonly MdInline[]; index: number; marks: OracleMark[] }[] = [
    { nodes, index: 0, marks: [] },
  ];
  while (stack.length > 0) {
    const frame = stack[stack.length - 1] as (typeof stack)[number];
    const node = frame.nodes[frame.index];
    if (node === undefined) {
      stack.pop();
      continue;
    }
    frame.index += 1;
    const marks = frame.marks;
    switch (node.type) {
      case 'text':
        items.push({ k: 'text', text: node.value, marks });
        break;
      case 'break':
        items.push({ k: 'break', marks });
        break;
      case 'emphasis':
        stack.push({ nodes: node.children, index: 0, marks: addMark(marks, { type: 'italic' }) });
        break;
      case 'strong':
        stack.push({ nodes: node.children, index: 0, marks: addMark(marks, { type: 'bold' }) });
        break;
      case 'link': {
        const mark: OracleMark = {
          type: 'link',
          url: pandocUrl(node.url),
          title: node.title === '' ? null : node.title,
        };
        stack.push({ nodes: node.children, index: 0, marks: addMark(marks, mark) });
        break;
      }
      case 'inlineCode':
        items.push({ k: 'text', text: node.value.trim(), marks: addMark(marks, { type: 'code' }) });
        break;
      case 'inlineMath':
      case 'displayMath':
        items.push({
          k: 'math',
          display: node.type === 'displayMath',
          tex: collapseValue(node.value),
          marks,
        });
        break;
      case 'citationGroup':
        items.push({
          k: 'cite',
          items: node.items.map((item, index) => ({
            id: item.key,
            mode: item.suppressAuthor
              ? 'SuppressAuthor'
              : node.mode === 'textual' && index === 0
                ? 'AuthorInText'
                : 'NormalCitation',
            prefix: treeAffix(item.prefix, context),
            suffix: treeAffix(item.suffix, context),
          })),
          marks,
        });
        break;
      case 'footnoteReference': {
        const blocks = context.notes.get(node.label);
        if (blocks === undefined) {
          items.push({ k: 'text', text: `[^${node.label}]`, marks });
        } else {
          items.push({ k: 'note', blocks: treeBlocks(blocks, context), marks });
        }
        break;
      }
      case 'rawInline':
        items.push({ k: 'raw' });
        break;
      default:
        items.push({
          k: 'other',
          type: (node as { type: string }).type,
          value: null,
          marks,
        });
        break;
    }
  }
  return finishInlines(items);
}

function onlyRaw(content: OracleInline[]): boolean {
  return (
    content.some((item) => item.k === 'raw') &&
    content.every((item) => item.k === 'raw' || isSpaceText(item))
  );
}

function treeBlocks(nodes: readonly MdBlock[], context: TreeContext): OracleBlock[] {
  const result: OracleBlock[] = [];
  for (const node of nodes) {
    switch (node.type) {
      case 'paragraph': {
        const content = treeInlines(node.children, context);
        // A paragraph with only raw inlines is a raw block (Section 12.2, "Compare").
        if (onlyRaw(content)) result.push({ k: 'raw' });
        else if (content.length > 0) result.push({ k: 'para', content });
        break;
      }
      case 'heading':
        result.push({
          k: 'heading',
          level: node.depth,
          content: treeInlines(node.children, context),
        });
        break;
      case 'blockquote':
        result.push({ k: 'quote', blocks: treeBlocks(node.children, context) });
        break;
      case 'list': {
        const items = node.children.map((item) => treeBlocks(item.children, context));
        if (node.ordered) {
          result.push({
            k: 'orderedList',
            start: node.start ?? 1,
            style: 'Decimal',
            delimiter: node.delimiter === 'paren' ? 'OneParen' : 'Period',
            items,
          });
        } else {
          result.push({ k: 'bulletList', items });
        }
        break;
      }
      case 'code':
        result.push({
          k: 'code',
          lang: pandocLanguage(node.lang),
          value: collapseCode(node.value),
        });
        break;
      case 'thematicBreak':
        result.push({ k: 'rule' });
        break;
      case 'table': {
        const sum = node.columnWidths?.reduce((total, width) => total + width, 0) ?? 0;
        const rows = node.children.map((row) =>
          row.children.map((cell) => treeInlines(cell.children, context)),
        );
        const [header, ...body] = rows;
        const emptyHeader = header === undefined || header.every((cell) => cell.length === 0);
        result.push({
          k: 'table',
          align: node.align.map((align) => align ?? 'default'),
          widths:
            node.columnWidths === null || sum === 0
              ? null
              : node.columnWidths.map((width) => width / sum),
          head: emptyHeader ? [] : [header],
          body,
        });
        break;
      }
      case 'footnoteDefinition':
        // Pandoc puts the note at its reference. A note with no reference is not in the export.
        break;
      case 'rawBlock':
        result.push({ k: 'raw' });
        break;
      default:
        result.push({ k: 'other', type: (node as { type: string }).type, value: null });
        break;
    }
  }
  return result;
}

/**
 * Collect the footnote definitions of a tree by label. A label with two or more definitions gives
 * the last definition (rule F6). The walk uses a stack, not recursion.
 */
function collectNotes(tree: MdRoot): Map<string, MdBlock[]> {
  const notes = new Map<string, MdBlock[]>();
  const stack: MdBlock[] = [...tree.children].reverse();
  while (stack.length > 0) {
    const node = stack.pop() as MdBlock;
    if (node.type === 'footnoteDefinition') notes.set(node.label, node.children);
    const children: MdBlock[] = [];
    if (node.type === 'blockquote' || node.type === 'footnoteDefinition') {
      children.push(...node.children);
    }
    if (node.type === 'list') for (const item of node.children) children.push(...item.children);
    stack.push(...children.reverse());
  }
  return notes;
}

/**
 * Pandoc writes a percent escape for white space and for the characters `<>|"{}[]^` and the
 * backtick in a link URL (escapeURI). The tree side gets the same escapes.
 */
function pandocUrl(url: string): string {
  return url.replace(/[\s<>|"{}[\]^`]/gu, (character) => encodeURIComponent(character));
}

/**
 * Normalize a Panelscribe tree in the same way as a Pandoc result. A footnote reference gets the
 * blocks of its definition. Raw nodes become wildcards.
 */
export function normalizeTreeForOracle(tree: MdRoot, parseAffix: AffixParser): OracleBlock[] {
  const context: TreeContext = { notes: collectNotes(tree), parseAffix };
  return treeBlocks(tree.children, context);
}

// ---------------------------------------------------------------------------------------
// Compare
// ---------------------------------------------------------------------------------------

/** One unit of a sequence compare: a block, an inline atom or one character of a text run. */
type Unit =
  | { kind: 'wild' }
  | { kind: 'char'; char: string; marks: OracleMark[]; optional: boolean }
  | { kind: 'item'; item: OracleInline | OracleBlock };

function inlineUnits(items: OracleInline[], treeSide: boolean): Unit[] {
  const units: Unit[] = [];
  items.forEach((item, index) => {
    if (item.k === 'raw') {
      units.push({ kind: 'wild' });
      return;
    }
    if (item.k !== 'text') {
      units.push({ kind: 'item', item });
      return;
    }
    const nextToWild = (position: number): boolean => items[position]?.k === 'raw';
    const chars = [...item.text];
    chars.forEach((char, charIndex) => {
      // White space next to a wildcard is optional (Section 12.2).
      const optional =
        treeSide &&
        char === ' ' &&
        ((charIndex === 0 && nextToWild(index - 1)) ||
          (charIndex === chars.length - 1 && nextToWild(index + 1)));
      units.push({ kind: 'char', char, marks: item.marks, optional });
    });
  });
  return units;
}

function blockUnits(blocks: OracleBlock[]): Unit[] {
  return blocks.map((block) =>
    block.k === 'raw' ? { kind: 'wild' } : { kind: 'item', item: block },
  );
}

/** Match a tree sequence (with wildcards) against a Pandoc sequence. Dynamic programming. */
function matchUnits(left: Unit[], right: Unit[]): boolean {
  // row[j] is true if left[i..] matches right[j..]. The loop goes from the end to the start.
  let next = new Array<boolean>(right.length + 1).fill(false);
  next[right.length] = true;
  for (let i = left.length - 1; i >= 0; i -= 1) {
    const unit = left[i] as Unit;
    const row = new Array<boolean>(right.length + 1).fill(false);
    for (let j = right.length; j >= 0; j -= 1) {
      if (unit.kind === 'wild') {
        row[j] = Boolean(next[j]) || (j < right.length && Boolean(row[j + 1]));
        continue;
      }
      let ok = false;
      if (unit.kind === 'char' && unit.optional) ok = Boolean(next[j]);
      if (!ok && j < right.length && Boolean(next[j + 1])) {
        ok = matchUnit(unit, right[j] as Unit);
      }
      row[j] = ok;
    }
    next = row;
  }
  return Boolean(next[0]);
}

function matchUnit(left: Unit, right: Unit): boolean {
  if (left.kind === 'char') {
    return right.kind === 'char' && left.char === right.char && sameMarks(left.marks, right.marks);
  }
  if (left.kind === 'item' && right.kind === 'item') return matchItem(left.item, right.item);
  return false;
}

/** True if a tree inline list (with wildcards) agrees with a Pandoc inline list. */
export function matchInlines(tree: OracleInline[], pandoc: OracleInline[]): boolean {
  if (!tree.some((item) => item.k === 'raw')) {
    if (tree.length !== pandoc.length) return false;
    return tree.every((item, index) => matchItem(item, pandoc[index] as OracleInline));
  }
  return matchUnits(inlineUnits(tree, true), inlineUnits(pandoc, false));
}

/** True if a tree block list (with wildcards) agrees with a Pandoc block list. */
export function matchBlocks(tree: OracleBlock[], pandoc: OracleBlock[]): boolean {
  if (!tree.some((block) => block.k === 'raw')) {
    if (tree.length !== pandoc.length) return false;
    return tree.every((block, index) => matchItem(block, pandoc[index] as OracleBlock));
  }
  return matchUnits(blockUnits(tree), blockUnits(pandoc));
}

function matchRows(tree: OracleInline[][][], pandoc: OracleInline[][][]): boolean {
  if (tree.length !== pandoc.length) return false;
  return tree.every((row, rowIndex) => {
    const other = pandoc[rowIndex] as OracleInline[][];
    if (row.length !== other.length) return false;
    return row.every((cell, cellIndex) => matchInlines(cell, other[cellIndex] as OracleInline[]));
  });
}

function matchWidths(a: number[] | null, b: number[] | null): boolean {
  if (a === null || b === null) return a === b;
  return (
    a.length === b.length && a.every((width, index) => Math.abs(width - (b[index] ?? NaN)) < 1e-9)
  );
}

function matchItem(left: OracleInline | OracleBlock, right: OracleInline | OracleBlock): boolean {
  if (left.k !== right.k) return false;
  if ('marks' in left && 'marks' in right && !sameMarks(left.marks, right.marks)) return false;
  switch (left.k) {
    case 'text':
      return right.k === 'text' && left.text === right.text;
    case 'break':
    case 'rule':
      return true;
    case 'math':
      return right.k === 'math' && left.display === right.display && left.tex === right.tex;
    case 'cite':
      return (
        right.k === 'cite' &&
        left.items.length === right.items.length &&
        left.items.every((item, index) => {
          const other = right.items[index] as OracleCitation;
          return (
            item.id === other.id &&
            item.mode === other.mode &&
            matchInlines(item.prefix, other.prefix) &&
            matchInlines(item.suffix, other.suffix)
          );
        })
      );
    case 'note':
      return right.k === 'note' && matchBlocks(left.blocks, right.blocks);
    case 'para':
      return right.k === 'para' && matchInlines(left.content, right.content);
    case 'heading':
      return (
        right.k === 'heading' &&
        left.level === right.level &&
        matchInlines(left.content, right.content)
      );
    case 'quote':
      return right.k === 'quote' && matchBlocks(left.blocks, right.blocks);
    case 'bulletList':
      return (
        right.k === 'bulletList' &&
        left.items.length === right.items.length &&
        left.items.every((item, index) => matchBlocks(item, right.items[index] as OracleBlock[]))
      );
    case 'orderedList':
      return (
        right.k === 'orderedList' &&
        left.start === right.start &&
        left.style === right.style &&
        left.delimiter === right.delimiter &&
        left.items.length === right.items.length &&
        left.items.every((item, index) => matchBlocks(item, right.items[index] as OracleBlock[]))
      );
    case 'code':
      return right.k === 'code' && left.lang === right.lang && left.value === right.value;
    case 'table':
      return (
        right.k === 'table' &&
        JSON.stringify(left.align) === JSON.stringify(right.align) &&
        matchWidths(left.widths, right.widths) &&
        matchRows(left.head, right.head) &&
        matchRows(left.body, right.body)
      );
    case 'other':
      return (
        right.k === 'other' && left.type === right.type && oracleEqual(left.value, right.value)
      );
    case 'raw':
      return false;
  }
}

/**
 * Deep equality of two normalized values. Numbers are equal if the difference is less than 1e-9
 * (column widths). The A10 check uses this function.
 */
export function oracleEqual(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 1e-9;
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, index) => oracleEqual(item, b[index]))
    );
  }
  if (typeof a === 'object' && a !== null && typeof b === 'object' && b !== null) {
    const keysA = Object.keys(a).sort();
    const keysB = Object.keys(b).sort();
    return (
      oracleEqual(keysA, keysB) &&
      keysA.every((key) =>
        oracleEqual((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]),
      )
    );
  }
  return a === b;
}

/** A short text of a normalized value for a failure message. */
export function oracleText(value: unknown, limit = 6000): string {
  const text = JSON.stringify(value);
  return text.length > limit ? `${text.slice(0, limit)}...` : text;
}
