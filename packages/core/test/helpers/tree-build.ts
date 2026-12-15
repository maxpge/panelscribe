// Short functions that make Markdown trees for the unit tests of the writer (docs/M2-DESIGN.md Section 10).
// The trees have no positions, as a tree from ProseMirror.

import { findReservedPrefix } from '../../src/ids.js';
import type {
  MdAlign,
  MdAttributes,
  MdBlock,
  MdCitationGroup,
  MdCitationItem,
  MdCode,
  MdCommentEnd,
  MdCommentStart,
  MdDiv,
  MdFootnoteDefinition,
  MdHeading,
  MdInline,
  MdList,
  MdListItem,
  MdParagraph,
  MdRawBlock,
  MdRawInline,
  MdRoot,
  MdSpan,
  MdTable,
  MdTableRow,
  RawBlockReason,
  RawInlineReason,
} from '../../src/markdown/types.js';

type InlineArgument = MdInline | string;

const inlines = (children: readonly InlineArgument[]): MdInline[] =>
  children.map((child) => (typeof child === 'string' ? { type: 'text', value: child } : child));

export const doc = (...children: MdBlock[]): MdRoot => ({ type: 'root', children });
export const p = (...children: InlineArgument[]): MdParagraph => ({
  type: 'paragraph',
  children: inlines(children),
});
export const h = (depth: MdHeading['depth'], ...children: InlineArgument[]): MdHeading => ({
  type: 'heading',
  depth,
  children: inlines(children),
});
export const hr = (): MdBlock => ({ type: 'thematicBreak' });
export const quote = (...children: MdBlock[]): MdBlock => ({ type: 'blockquote', children });
export const codeBlock = (lang: string | null, value: string): MdCode => ({
  type: 'code',
  lang,
  value,
});
export const rawBlock = (reason: RawBlockReason, value: string): MdRawBlock => ({
  type: 'rawBlock',
  reason,
  value,
});
export const li = (...children: MdBlock[]): MdListItem => ({ type: 'listItem', children });
export const ul = (spread: boolean, ...children: MdListItem[]): MdList => ({
  type: 'list',
  ordered: false,
  start: null,
  delimiter: null,
  spread,
  children,
});
export const ol = (
  start: number,
  delimiter: 'period' | 'paren',
  spread: boolean,
  ...children: MdListItem[]
): MdList => ({ type: 'list', ordered: true, start, delimiter, spread, children });
export const row = (...cells: InlineArgument[][]): MdTableRow => ({
  type: 'tableRow',
  children: cells.map((cell) => ({ type: 'tableCell', children: inlines(cell) })),
});
export const table = (
  align: MdAlign[],
  columnWidths: number[] | null,
  ...rows: MdTableRow[]
): MdTable => ({
  type: 'table',
  align,
  columnWidths,
  children: rows,
});
export const fn = (label: string, ...children: MdBlock[]): MdFootnoteDefinition => ({
  type: 'footnoteDefinition',
  label,
  children,
});

export const t = (value: string): MdInline => ({ type: 'text', value });
export const em = (...children: InlineArgument[]): MdInline => ({
  type: 'emphasis',
  children: inlines(children),
});
export const strong = (...children: InlineArgument[]): MdInline => ({
  type: 'strong',
  children: inlines(children),
});
export const code = (value: string): MdInline => ({ type: 'inlineCode', value });
export const br = (): MdInline => ({ type: 'break' });
export const link = (
  url: string,
  title: string | null,
  ...children: InlineArgument[]
): MdInline => ({
  type: 'link',
  url,
  title,
  children: inlines(children),
});
export const math = (value: string): MdInline => ({ type: 'inlineMath', value });
export const dmath = (value: string): MdInline => ({ type: 'displayMath', value });
export const fnref = (label: string): MdInline => ({ type: 'footnoteReference', label });
export const rawInline = (reason: RawInlineReason, value: string): MdRawInline => ({
  type: 'rawInline',
  reason,
  value,
});

/** A citation item. `key` can start with `-` for SuppressAuthor. */
export const item = (key: string, prefix = '', suffix = ''): MdCitationItem => {
  const suppressAuthor = key.startsWith('-');
  const bare = suppressAuthor ? key.slice(1) : key;
  const kind = findReservedPrefix(bare) === null ? 'citation' : 'reference';
  return { key: bare, kind, suppressAuthor, prefix, suffix };
};
export const cite = (
  mode: MdCitationGroup['mode'],
  ...items: MdCitationItem[]
): MdCitationGroup => ({
  type: 'citationGroup',
  mode,
  items,
});

// M2b (docs/M2B-DESIGN.md Section 5): attributes, divs, spans, comment anchors, heading attributes
// and equation labels.

/** Attributes: `#id`, `.class` and `key=value` items in source order. */
export const attrs = (...items: string[]): MdAttributes => {
  const attributes: MdAttributes = { id: null, classes: [], keyValues: [] };
  for (const entry of items) {
    if (entry.startsWith('#')) attributes.id = entry.slice(1);
    else if (entry.startsWith('.')) attributes.classes.push(entry.slice(1));
    else {
      const at = entry.indexOf('=');
      attributes.keyValues.push([entry.slice(0, at), entry.slice(at + 1)]);
    }
  }
  return attributes;
};
export const div = (attributes: MdAttributes, ...children: MdBlock[]): MdDiv => ({
  type: 'div',
  attributes,
  children,
});
export const span = (attributes: MdAttributes, ...children: InlineArgument[]): MdSpan => ({
  type: 'span',
  attributes,
  children: inlines(children),
});
export const cstart = (
  attributes: MdAttributes,
  ...children: InlineArgument[]
): MdCommentStart => ({
  type: 'commentStart',
  attributes,
  children: inlines(children),
});
export const cend = (attributes: MdAttributes): MdCommentEnd => ({
  type: 'commentEnd',
  attributes,
});
/** A heading with attributes. */
export const ha = (
  depth: MdHeading['depth'],
  attributes: MdAttributes,
  ...children: InlineArgument[]
): MdHeading => ({ type: 'heading', depth, children: inlines(children), attributes });
/** Display math with a label. */
export const dmathLabel = (value: string, label: string): MdInline => ({
  type: 'displayMath',
  value,
  attributes: { id: label, classes: [], keyValues: [] },
});
