// Compare a Panelscribe tree with a Pandoc JSON result (docs/M2-DESIGN.md Section 12.2).
//
// The unit tests of part A use this helper with the committed Pandoc results in
// `test/golden/`. The tests do not run Pandoc. A raw node of the tree is a wildcard: it matches
// any sequence of Pandoc items at its level, also an empty sequence.

import type { MdBlock, MdInline, MdRoot } from '../../src/markdown/types.js';

/** A normalized inline item. */
export type NormInline =
  | { k: 'text'; text: string; marks: string[]; looseStart?: boolean; looseEnd?: boolean }
  | { k: 'break'; marks: string[] }
  | { k: 'math'; display: boolean; tex: string; marks: string[] }
  | { k: 'cite'; items: string[]; marks: string[] }
  | { k: 'note'; blocks: NormBlock[]; marks: string[] }
  | { k: 'raw' }
  | { k: 'other'; type: string };

/** A normalized block. */
export type NormBlock =
  | { k: 'para'; content: NormInline[] }
  | { k: 'heading'; depth: number; content: NormInline[] }
  | { k: 'quote'; blocks: NormBlock[] }
  | { k: 'list'; ordered: boolean; start: number | null; items: NormBlock[][] }
  | { k: 'code'; lang: string | null; value: string }
  | { k: 'rule' }
  | {
      k: 'table';
      align: string[];
      widths: number[] | null;
      rows: NormInline[][][];
    }
  | { k: 'raw' }
  | { k: 'other'; type: string };

interface PandocNode {
  t: string;
  c?: unknown;
}

const space = (text: string): string => text.replace(/[ \t\n]+/g, ' ');

/** Join adjacent text items with equal marks. */
function joinText(items: NormInline[]): NormInline[] {
  const result: NormInline[] = [];
  for (const item of items) {
    const previous = result[result.length - 1];
    if (
      item.k === 'text' &&
      previous?.k === 'text' &&
      previous.marks.join('|') === item.marks.join('|')
    ) {
      previous.text = space(previous.text + item.text);
      continue;
    }
    result.push(item.k === 'text' ? { ...item, text: space(item.text) } : item);
  }
  // White space next to a wildcard is optional.
  for (let index = 0; index < result.length; index += 1) {
    const item = result[index];
    if (item?.k !== 'text') continue;
    const before = result[index - 1];
    const after = result[index + 1];
    if (before && (before.k === 'raw' || before.k === 'other')) {
      item.text = item.text.trimStart();
      if (before.k === 'raw') item.looseStart = true;
    }
    if (after && (after.k === 'raw' || after.k === 'other')) {
      item.text = item.text.trimEnd();
      if (after.k === 'raw') item.looseEnd = true;
    }
  }
  return result.filter((item) => item.k !== 'text' || item.text !== '');
}

function withMarks(items: NormInline[], mark: string): NormInline[] {
  return items.map((item) =>
    'marks' in item ? { ...item, marks: [...item.marks, mark].sort() } : item,
  );
}

// ---------------------------------------------------------------------------------------
// Pandoc side
// ---------------------------------------------------------------------------------------

function pandocInlines(nodes: PandocNode[]): NormInline[] {
  const result: NormInline[] = [];
  for (const node of nodes) {
    switch (node.t) {
      case 'Str': {
        // Pandoc changes a task marker to a box character (raw inline `task-marker`).
        const text = node.c as string;
        if (result.length === 0 && (text.startsWith('\u2610') || text.startsWith('\u2612'))) {
          result.push({ k: 'other', type: 'TaskMarker' });
          if (text.length > 1) result.push({ k: 'text', text: text.slice(1), marks: [] });
          break;
        }
        result.push({ k: 'text', text, marks: [] });
        break;
      }
      case 'Space':
      case 'SoftBreak':
        result.push({ k: 'text', text: ' ', marks: [] });
        break;
      case 'LineBreak':
        result.push({ k: 'break', marks: [] });
        break;
      case 'Emph':
        result.push(...withMarks(pandocInlines(node.c as PandocNode[]), 'italic'));
        break;
      case 'Strong':
        result.push(...withMarks(pandocInlines(node.c as PandocNode[]), 'bold'));
        break;
      case 'Code': {
        const [, text] = node.c as [unknown, string];
        result.push({ k: 'text', text: text.trim(), marks: ['code'] });
        break;
      }
      case 'Link': {
        const [attr, content, target] = node.c as [unknown, PandocNode[], [string, string]];
        void attr;
        result.push(...withMarks(pandocInlines(content), `link:${target[0]}`));
        break;
      }
      case 'Math': {
        const [kind, tex] = node.c as [PandocNode, string];
        result.push({ k: 'math', display: kind.t === 'DisplayMath', tex: space(tex), marks: [] });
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
        result.push({
          k: 'cite',
          items: citations.map(
            (citation) =>
              `${citation.citationMode.t}:${citation.citationId}:${inlineText(citation.citationPrefix)}:${inlineText(citation.citationSuffix)}`,
          ),
          marks: [],
        });
        break;
      }
      case 'Note':
        result.push({ k: 'note', blocks: pandocBlocks(node.c as PandocNode[]), marks: [] });
        break;
      case 'Span':
        result.push(...pandocInlines((node.c as [unknown, PandocNode[]])[1]));
        break;
      default:
        result.push({ k: 'other', type: node.t });
        break;
    }
  }
  return joinText(result);
}

/** The plain text of Pandoc inlines, for affixes. */
function inlineText(nodes: PandocNode[]): string {
  let text = '';
  for (const node of nodes) {
    if (node.t === 'Str') text += node.c as string;
    else if (node.t === 'Space' || node.t === 'SoftBreak') text += ' ';
    else if (node.t === 'Math') text += `$${(node.c as [unknown, string])[1]}$`;
    else if (node.t === 'Code') text += (node.c as [unknown, string])[1];
    else if (Array.isArray(node.c)) {
      const content = node.c.find((part) => Array.isArray(part)) as PandocNode[] | undefined;
      if (node.t === 'Emph' || node.t === 'Strong') text += inlineText(node.c as PandocNode[]);
      else if (content) text += inlineText(content);
    }
  }
  return space(text).trim();
}

const ALIGN: Record<string, string> = {
  AlignLeft: 'left',
  AlignRight: 'right',
  AlignCenter: 'center',
  AlignDefault: 'null',
};

function pandocBlocks(nodes: PandocNode[]): NormBlock[] {
  const result: NormBlock[] = [];
  for (const node of nodes) {
    switch (node.t) {
      case 'Para':
      case 'Plain':
        result.push({ k: 'para', content: pandocInlines(node.c as PandocNode[]) });
        break;
      case 'Header': {
        const [depth, , content] = node.c as [number, unknown, PandocNode[]];
        result.push({ k: 'heading', depth, content: pandocInlines(content) });
        break;
      }
      case 'BlockQuote':
        result.push({ k: 'quote', blocks: pandocBlocks(node.c as PandocNode[]) });
        break;
      case 'BulletList':
        result.push({
          k: 'list',
          ordered: false,
          start: null,
          items: (node.c as PandocNode[][]).map(pandocBlocks),
        });
        break;
      case 'OrderedList': {
        const [[start], items] = node.c as [[number], PandocNode[][]];
        result.push({ k: 'list', ordered: true, start, items: items.map(pandocBlocks) });
        break;
      }
      case 'CodeBlock': {
        const [[, classes], value] = node.c as [[string, string[]], string];
        result.push({ k: 'code', lang: classes[0] ?? null, value: space(value) });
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
      default:
        result.push({ k: 'other', type: node.t });
        break;
    }
  }
  return result;
}

type PandocCell = [unknown, unknown, number, number, PandocNode[]];
type PandocRow = [unknown, PandocCell[]];

function pandocTable(node: PandocNode): NormBlock {
  const [, , specs, head, bodies] = node.c as [
    unknown,
    unknown,
    [PandocNode, PandocNode & { c?: number }][],
    [unknown, PandocRow[]],
    [unknown, unknown, PandocRow[], PandocRow[]][],
  ];
  const align = specs.map(([alignment]) => ALIGN[alignment.t] ?? 'null');
  const widths = specs.some(([, width]) => width.t === 'ColWidth')
    ? specs.map(([, width]) => Number(width.c ?? 0))
    : null;
  const rowsOf = (rows: PandocRow[]): NormInline[][][] =>
    rows.map(([, cells]) =>
      cells.map((cell) =>
        pandocBlocks(cell[4]).flatMap((block) => (block.k === 'para' ? block.content : [])),
      ),
    );
  const rows = [...rowsOf(head[1]), ...bodies.flatMap((body) => rowsOf(body[3]))];
  return { k: 'table', align, widths, rows };
}

/** Normalize a Pandoc JSON document. */
export function normalizePandoc(json: { blocks: PandocNode[] }): NormBlock[] {
  return pandocBlocks(json.blocks);
}

// ---------------------------------------------------------------------------------------
// Panelscribe side
// ---------------------------------------------------------------------------------------

function treeInlines(nodes: MdInline[], notes: Map<string, MdBlock[]>): NormInline[] {
  const result: NormInline[] = [];
  for (const node of nodes) {
    switch (node.type) {
      case 'text':
        result.push({ k: 'text', text: node.value, marks: [] });
        break;
      case 'break':
        result.push({ k: 'break', marks: [] });
        break;
      case 'emphasis':
        result.push(...withMarks(treeInlines(node.children, notes), 'italic'));
        break;
      case 'strong':
        result.push(...withMarks(treeInlines(node.children, notes), 'bold'));
        break;
      case 'inlineCode':
        result.push({ k: 'text', text: node.value.trim(), marks: ['code'] });
        break;
      case 'link':
        result.push(
          ...withMarks(treeInlines(node.children, notes), `link:${node.url.replace(/ /g, '%20')}`),
        );
        break;
      case 'inlineMath':
      case 'displayMath':
        result.push({
          k: 'math',
          display: node.type === 'displayMath',
          tex: space(node.value),
          marks: [],
        });
        break;
      case 'citationGroup':
        result.push({
          k: 'cite',
          items: node.items.map((item, index) => {
            const mode =
              node.mode === 'textual' && index === 0
                ? 'AuthorInText'
                : item.suppressAuthor
                  ? 'SuppressAuthor'
                  : 'NormalCitation';
            return `${mode}:${item.key}:${affixText(item.prefix)}:${affixText(item.suffix)}`;
          }),
          marks: [],
        });
        break;
      case 'footnoteReference':
        result.push({
          k: 'note',
          blocks: treeBlocks(notes.get(node.label) ?? [], notes),
          marks: [],
        });
        break;
      case 'rawInline':
        result.push({ k: 'raw' });
        break;
      default:
        result.push({ k: 'other', type: (node as { type: string }).type });
        break;
    }
  }
  return joinText(result);
}

/**
 * The plain text of an affix, for the compare. Emphasis markers, escapes and code markers do not
 * count.
 */
function affixText(affix: string): string {
  return space(affix.replace(/\\(.)/g, '$1').replace(/[*_`]/g, '')).trim();
}

function treeBlocks(nodes: MdBlock[], notes: Map<string, MdBlock[]>): NormBlock[] {
  const result: NormBlock[] = [];
  for (const node of nodes) {
    switch (node.type) {
      case 'paragraph': {
        const content = treeInlines(node.children, notes);
        const onlyRaw =
          content.length > 0 &&
          content.every(
            (item) => item.k === 'raw' || (item.k === 'text' && item.text.trim() === ''),
          );
        result.push(onlyRaw ? { k: 'raw' } : { k: 'para', content });
        break;
      }
      case 'heading':
        result.push({
          k: 'heading',
          depth: node.depth,
          content: treeInlines(node.children, notes),
        });
        break;
      case 'blockquote':
        result.push({ k: 'quote', blocks: treeBlocks(node.children, notes) });
        break;
      case 'list':
        result.push({
          k: 'list',
          ordered: node.ordered,
          start: node.ordered ? node.start : null,
          items: node.children.map((item) => treeBlocks(item.children, notes)),
        });
        break;
      case 'code':
        result.push({ k: 'code', lang: pandocLanguage(node.lang), value: space(node.value) });
        break;
      case 'thematicBreak':
        result.push({ k: 'rule' });
        break;
      case 'table': {
        const sum = node.columnWidths?.reduce((total, width) => total + width, 0) ?? 0;
        result.push({
          k: 'table',
          align: node.align.map((align) => align ?? 'null'),
          widths: node.columnWidths ? node.columnWidths.map((width) => width / sum) : null,
          rows: node.children.map((row) =>
            row.children.map((cell) => treeInlines(cell.children, notes)),
          ),
        });
        break;
      }
      case 'footnoteDefinition':
        break;
      case 'rawBlock':
        result.push({ k: 'raw' });
        break;
      default:
        result.push({ k: 'other', type: (node as { type: string }).type });
        break;
    }
  }
  return result;
}

/** The Pandoc function `toLanguageId`. */
function pandocLanguage(lang: string | null): string | null {
  if (lang === null) return null;
  const lower = lang.toLowerCase();
  if (lower === 'c++') return 'cpp';
  if (lower === 'objective-c') return 'objectivec';
  return lower;
}

/** Normalize a Panelscribe tree. A footnote reference gets the blocks of its definition (F6). */
export function normalizeTree(tree: MdRoot): NormBlock[] {
  const notes = new Map<string, MdBlock[]>();
  const stack: MdBlock[] = [...tree.children];
  while (stack.length > 0) {
    const node = stack.pop() as MdBlock;
    if (node.type === 'footnoteDefinition') {
      if (!notes.has(node.label)) notes.set(node.label, node.children);
    }
    if (node.type === 'blockquote' || node.type === 'footnoteDefinition') {
      stack.push(...node.children);
    }
    if (node.type === 'list') for (const item of node.children) stack.push(...item.children);
  }
  // F6: the last definition wins. The stack visits the last definition first.
  return treeBlocks(tree.children, notes);
}

// ---------------------------------------------------------------------------------------
// Compare
// ---------------------------------------------------------------------------------------

type Item = NormBlock | NormInline;

function isWildcard(item: Item): boolean {
  return item.k === 'raw';
}

/** Compare two sequences. A wildcard on the left side matches any sequence on the right side. */
function matchSequence(left: Item[], right: Item[]): boolean {
  // table[i][j]: left[i..] matches right[j..].
  const rows = left.length + 1;
  const columns = right.length + 1;
  const table: boolean[][] = Array.from({ length: rows }, () =>
    new Array<boolean>(columns).fill(false),
  );
  (table[left.length] as boolean[])[right.length] = true;
  for (let i = left.length; i >= 0; i -= 1) {
    for (let j = right.length; j >= 0; j -= 1) {
      if (i === left.length && j === right.length) continue;
      const row = table[i] as boolean[];
      const leftItem = left[i];
      const rightItem = right[j];
      if (leftItem === undefined) {
        row[j] = false;
        continue;
      }
      if (isWildcard(leftItem)) {
        row[j] = Boolean(table[i + 1]?.[j]) || (rightItem !== undefined && Boolean(row[j + 1]));
        continue;
      }
      row[j] =
        rightItem !== undefined && matchItem(leftItem, rightItem) && Boolean(table[i + 1]?.[j + 1]);
    }
  }
  return Boolean(table[0]?.[0]);
}

function matchItem(left: Item, right: Item): boolean {
  if (left.k !== right.k) return false;
  if (left.k === 'text' && right.k === 'text') {
    let text = right.text;
    if (left.looseStart) text = text.trimStart();
    if (left.looseEnd) text = text.trimEnd();
    return left.text === text && left.marks.join('|') === right.marks.join('|');
  }
  const a = left as Record<string, unknown>;
  const b = right as Record<string, unknown>;
  for (const key of Object.keys(a)) {
    if (key === 'k') continue;
    const x = a[key];
    const y = b[key];
    if (key === 'content' || key === 'blocks') {
      if (!matchSequence(x as Item[], y as Item[])) return false;
    } else if (key === 'items' && Array.isArray(x) && Array.isArray(x[0])) {
      const xs = x as Item[][];
      const ys = y as Item[][];
      if (xs.length !== ys.length) return false;
      if (!xs.every((item, index) => matchSequence(item, ys[index] ?? []))) return false;
    } else if (key === 'rows') {
      const xs = x as Item[][][];
      const ys = y as Item[][][];
      if (xs.length !== ys.length) return false;
      for (let row = 0; row < xs.length; row += 1) {
        const xr = xs[row] ?? [];
        const yr = ys[row] ?? [];
        if (xr.length !== yr.length) return false;
        if (!xr.every((cell, index) => matchSequence(cell, yr[index] ?? []))) return false;
      }
    } else if (key === 'widths') {
      const xs = x as number[] | null;
      const ys = y as number[] | null;
      if ((xs === null) !== (ys === null)) return false;
      if (xs && ys && !xs.every((width, index) => Math.abs(width - (ys[index] ?? 0)) < 1e-9)) {
        return false;
      }
    } else if (JSON.stringify(x) !== JSON.stringify(y)) {
      return false;
    }
  }
  return true;
}

/** True if the tree agrees with the Pandoc result. */
export function agreesWithPandoc(tree: MdRoot, pandoc: { blocks: PandocNode[] }): boolean {
  return matchSequence(normalizeTree(tree), normalizePandoc(pandoc));
}
