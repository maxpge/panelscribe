// Types of the Markdown mapper (milestone M2a). docs/M2-DESIGN.md gives the rules.
//
// The tree is a subset of mdast with Panelscribe node types. The file has no imports,
// thus the types do not change when a package version changes.
//
// M2b adds node types and optional fields. It does not change or remove a type or a field.
// Code that reads a tree must accept a node type that it does not know (a default branch).

// ---------------------------------------------------------------------------------------
// Positions
// ---------------------------------------------------------------------------------------

/** A point in the body text. Line and column start at 1. Offset starts at 0 and counts UTF-16 code units. */
export interface MdPoint {
  line: number;
  column: number;
  offset: number;
}

/** The source range of a node in the body text. The end point is after the last character. */
export interface MdPosition {
  start: MdPoint;
  end: MdPoint;
}

interface MdNodeBase {
  /** The parser sets the position. A tree from the ProseMirror mapper has no positions. */
  position?: MdPosition;
}

// ---------------------------------------------------------------------------------------
// Attributes (M2b)
// ---------------------------------------------------------------------------------------

/**
 * A Pandoc attribute block: `{#id .class key="value"}`.
 * M2a declares the type only. The M2a parser makes a raw node from each attribute block.
 */
export interface MdAttributes {
  /** The ID without "#", or null. */
  id: string | null;
  /** The classes without ".", in source order. */
  classes: string[];
  /** The key-value pairs in source order. */
  keyValues: [key: string, value: string][];
}

// ---------------------------------------------------------------------------------------
// Raw nodes
// ---------------------------------------------------------------------------------------

/**
 * Why the parser made a raw node. Section 7.7 of docs/M2-DESIGN.md gives the rule for each reason.
 * M2b removes no reason. M2b makes no raw node for `fenced-div`, `bracketed-span`,
 * `heading-attributes` and `math-attributes` when the syntax is valid.
 */
export const RAW_BLOCK_REASONS = [
  'atx-heading-level',
  'definition-list',
  'fenced-code-attributes',
  'fenced-div',
  'footnote-definition',
  'html-block',
  'line-block',
  'list-marker',
  'pandoc-table',
  'pipe-table-shape',
  'reference-definition',
  'table-caption',
  'tex-block',
  'title-block',
  'yaml-block',
] as const;

export type RawBlockReason = (typeof RAW_BLOCK_REASONS)[number];

export const RAW_INLINE_REASONS = [
  'attributes',
  'bracketed-span',
  'heading-attributes',
  'html-inline',
  'image',
  'inline-note',
  'math-attributes',
  'reference-link',
  'strikeout',
  'subscript',
  'superscript',
  'task-marker',
  'tex-inline',
] as const;

export type RawInlineReason = (typeof RAW_INLINE_REASONS)[number];

/** Markdown text that the application cannot show as formatted text. The value is the exact source text. */
export interface MdRawBlock extends MdNodeBase {
  type: 'rawBlock';
  /** The source lines with no container prefix ("> " or the list indentation). No line end at the end. */
  value: string;
  reason: RawBlockReason;
}

/** Inline Markdown text that the application cannot show as formatted text. */
export interface MdRawInline extends MdNodeBase {
  type: 'rawInline';
  /** The exact source text. A line end in the value is LF. */
  value: string;
  reason: RawInlineReason;
}

// ---------------------------------------------------------------------------------------
// Citations and references
// ---------------------------------------------------------------------------------------

/** One item of a citation group: `see @smith2020, p. 3` or `-@fig:growth`. */
export interface MdCitationItem {
  /**
   * The key without "@" and without braces, for example `smith2020` or `fig:growth.volume`.
   * The writer adds braces (`@{key}`) only where they are necessary.
   */
  key: string;
  /** `reference` if the key starts with a reserved prefix (`fig:`, `tab:`, ...). Else `citation`. */
  kind: 'citation' | 'reference';
  /** True for `-@key` (Pandoc SuppressAuthor). */
  suppressAuthor: boolean;
  /**
   * The Markdown source of the text before the key, with no space at the end.
   * Each line end becomes one space, but a line end in inline math stays.
   * Always "" for the first item of a textual group.
   */
  prefix: string;
  /**
   * The Markdown source of the text after the key.
   * Bracketed group: the text up to the next top-level ";" or "]". It starts with a space or ",".
   * Textual group, first item: the text in the brackets after the key, with no brackets. Can be "".
   * Line ends are as for the prefix.
   */
  suffix: string;
}

/**
 * A citation group.
 * `bracketed`: `[see @a, p. 3; -@b]`.
 * `textual`: `@a`, `@a [p. 3]` or `@a [@b; @c]`. The first item is the author-in-text item.
 */
export interface MdCitationGroup extends MdNodeBase {
  type: 'citationGroup';
  mode: 'bracketed' | 'textual';
  /** One or more items, in source order. */
  items: MdCitationItem[];
}

// ---------------------------------------------------------------------------------------
// Inline nodes (phrasing content)
// ---------------------------------------------------------------------------------------

export interface MdText extends MdNodeBase {
  type: 'text';
  /** The decoded text: escapes and character references are resolved. A soft line end is LF. */
  value: string;
}

export interface MdEmphasis extends MdNodeBase {
  type: 'emphasis';
  children: MdInline[];
}

export interface MdStrong extends MdNodeBase {
  type: 'strong';
  children: MdInline[];
}

export interface MdInlineCode extends MdNodeBase {
  type: 'inlineCode';
  /**
   * The code text after the CommonMark rules: line ends become spaces. If both ends have a space and the
   * text is not only spaces, one space at each end is removed.
   */
  value: string;
}

/** A hard line break. */
export interface MdBreak extends MdNodeBase {
  type: 'break';
}

/** An inline link or an autolink. Reference links are raw nodes in M2a. */
export interface MdLink extends MdNodeBase {
  type: 'link';
  /** The destination after the decoding of escapes and character references. */
  url: string;
  title: string | null;
  children: MdInline[];
}

/** `$TeX$`. */
export interface MdInlineMath extends MdNodeBase {
  type: 'inlineMath';
  /** The TeX text between the delimiters, with no space at the start or the end. */
  value: string;
}

/** `$$TeX$$`. Display math is inline content, as in Pandoc. */
export interface MdDisplayMath extends MdNodeBase {
  type: 'displayMath';
  /** The TeX text between the delimiters, with no white space at the start or the end. */
  value: string;
  /** M2b: the attribute block after the closing `$$`, for example `{#eq:model}`. M2a never sets it. */
  attributes?: MdAttributes;
}

/** `[^label]`. */
export interface MdFootnoteReference extends MdNodeBase {
  type: 'footnoteReference';
  /** The label as written, without "[^" and "]". */
  label: string;
}

/** All inline node types of M2a. M2b adds a bracketed span type. */
export type MdInline =
  | MdText
  | MdEmphasis
  | MdStrong
  | MdInlineCode
  | MdBreak
  | MdLink
  | MdInlineMath
  | MdDisplayMath
  | MdCitationGroup
  | MdFootnoteReference
  | MdRawInline;

/** The inline nodes that are one unit in a run: they have no inline children. */
export type MdInlineAtom =
  MdBreak | MdInlineMath | MdDisplayMath | MdCitationGroup | MdFootnoteReference | MdRawInline;

/**
 * One run of inline content (Section 9.3 of docs/M2-DESIGN.md): a text or an atom, with its marks.
 * `inlineCode` is a text run with the mark `code`. The marks are in schema order: link, bold, code, italic.
 * The normal form, the semantic tree and the ProseMirror mapper use runs.
 */
export type MdRun =
  | { kind: 'text'; text: string; marks: SemanticMark[] }
  | { kind: 'atom'; node: MdInlineAtom; marks: SemanticMark[] };

// ---------------------------------------------------------------------------------------
// Block nodes (flow content)
// ---------------------------------------------------------------------------------------

export interface MdParagraph extends MdNodeBase {
  type: 'paragraph';
  children: MdInline[];
}

export interface MdHeading extends MdNodeBase {
  type: 'heading';
  /** 1 to 6. A heading with 7 or more "#" is a raw node. */
  depth: 1 | 2 | 3 | 4 | 5 | 6;
  children: MdInline[];
  /** M2b: the attribute block at the end of the heading line. M2a never sets it. */
  attributes?: MdAttributes;
}

export interface MdThematicBreak extends MdNodeBase {
  type: 'thematicBreak';
}

export interface MdBlockquote extends MdNodeBase {
  type: 'blockquote';
  children: MdBlock[];
}

/** A bullet list or an ordered list. */
export interface MdList extends MdNodeBase {
  type: 'list';
  ordered: boolean;
  /** The number of the first item of an ordered list. Null for a bullet list. */
  start: number | null;
  /** The delimiter of an ordered list: `1.` is `period`, `1)` is `paren`. Null for a bullet list. */
  delimiter: 'period' | 'paren' | null;
  /** True for a loose list: a blank line separates the items or the blocks in an item. */
  spread: boolean;
  /** One or more items. */
  children: MdListItem[];
}

export interface MdListItem extends MdNodeBase {
  type: 'listItem';
  /** Zero or more blocks. An empty item (`-` only) has no children. */
  children: MdBlock[];
}

/** A fenced or indented code block. */
export interface MdCode extends MdNodeBase {
  type: 'code';
  /** The info word of a fenced code block, as written (for example `c++`). Null if there is no info word. */
  lang: string | null;
  /** The code lines with LF between them. No line end at the end. */
  value: string;
}

export type MdAlign = 'left' | 'right' | 'center' | null;

/** A pipe table. The first row is the header row. */
export interface MdTable extends MdNodeBase {
  type: 'table';
  /** One entry for each column. */
  align: MdAlign[];
  /**
   * The number of characters ("-" and ":") of each cell of the delimiter row.
   * Null if Pandoc gives default column widths: the table is not wide (72 columns or less).
   * Section 10.7 of docs/M2-DESIGN.md gives the rule for "wide".
   */
  columnWidths: number[] | null;
  /** The header row, then the body rows. Each row has one cell for each column. */
  children: MdTableRow[];
}

export interface MdTableRow extends MdNodeBase {
  type: 'tableRow';
  children: MdTableCell[];
}

export interface MdTableCell extends MdNodeBase {
  type: 'tableCell';
  children: MdInline[];
}

/** `[^label]: text`. The definition stays where it is in the source. The writer puts it at the end. */
export interface MdFootnoteDefinition extends MdNodeBase {
  type: 'footnoteDefinition';
  label: string;
  children: MdBlock[];
}

/** All block node types of M2a. M2b adds a fenced div type. */
export type MdBlock =
  | MdParagraph
  | MdHeading
  | MdThematicBreak
  | MdBlockquote
  | MdList
  | MdCode
  | MdTable
  | MdFootnoteDefinition
  | MdRawBlock;

/** The body of a Markdown file. The front matter is not in the tree. */
export interface MdRoot extends MdNodeBase {
  type: 'root';
  children: MdBlock[];
}

/** All node types of the tree. */
export type MdNode = MdRoot | MdBlock | MdListItem | MdTableRow | MdTableCell | MdInline;

// ---------------------------------------------------------------------------------------
// M2b node types (declared now, not in the M2a unions)
// ---------------------------------------------------------------------------------------

/** M2b: `::: {#box:terms .box}` ... `:::`. M2b adds this type to `MdBlock`. */
export interface MdDiv extends MdNodeBase {
  type: 'div';
  attributes: MdAttributes;
  children: MdBlock[];
}

/**
 * M2b: `[text]{.class}`. M2b adds this type to `MdInline`.
 * In ProseMirror, M2b maps a span with text to a mark. An empty span, for example the comment end
 * `[]{.comment-end comment-id="0"}`, becomes an atom node. A `comment-start` span contains the
 * comment text, not the marked text. Section 6.3 of docs/M2-DESIGN.md gives the rules.
 */
export interface MdSpan extends MdNodeBase {
  type: 'span';
  attributes: MdAttributes;
  children: MdInline[];
}

// ---------------------------------------------------------------------------------------
// Results of the file-level functions
// ---------------------------------------------------------------------------------------

/** The result of `readMarkdownFile`. */
export interface MarkdownFile {
  /**
   * The front matter from the first "---" line to the end of the closing line, with its line end.
   * The text is as in the file, but with no byte order mark and with LF line ends. Null if there is no front matter.
   */
  frontMatter: string | null;
  /** The body text after the front matter, with no byte order mark and with LF line ends. */
  body: string;
  /** The parsed body. Positions refer to `body`. */
  tree: MdRoot;
  /** True if the file started with a byte order mark. */
  hadByteOrderMark: boolean;
  /** True if the file had one or more CR characters. */
  hadCarriageReturns: boolean;
  /** True if the file starts with "---" but has no closing line. Then `frontMatter` is null. */
  frontMatterUnclosed: boolean;
}

/**
 * One citation item in source order. The M5 resolver uses this list.
 * The items of a footnote definition come at the place of its first reference (Section 6.4).
 */
export interface CitationOccurrence {
  key: string;
  kind: 'citation' | 'reference';
  mode: 'bracketed' | 'textual';
  suppressAuthor: boolean;
  /** True for the first item of a textual group (Pandoc AuthorInText). */
  authorInText: boolean;
  /** The index of the group in source order, from 0. */
  groupIndex: number;
  /** The index of the item in its group, from 0. */
  itemIndex: number;
  /** The number of items in the group. */
  groupSize: number;
  /** The prefix of the item (`MdCitationItem.prefix`). M5 uses it to find a page locator. */
  prefix: string;
  /** The suffix of the item (`MdCitationItem.suffix`). */
  suffix: string;
  /** True if the group is in a footnote definition. */
  inFootnote: boolean;
  /**
   * True if the group is in a footnote definition with no reference. Pandoc does not show such a
   * definition, thus the citation is not in the output.
   */
  inUnusedFootnote: boolean;
  /**
   * True if the item is in the prefix or the suffix of an item of a bracketed group (`[@a, see
   * @b]`). Pandoc reads it as a citation in the citation. It comes after the items of that group.
   */
  inAffix: boolean;
  /** The position of the group. Undefined for a tree with no positions. */
  position?: MdPosition;
}

/** One raw node in source order. */
export interface RawNodeOccurrence {
  kind: 'block' | 'inline';
  reason: RawBlockReason | RawInlineReason;
  value: string;
  position?: MdPosition;
}

/** A tree that the writer cannot write without a change of meaning. */
export interface MarkdownTreeProblem {
  /** Section 10.11 of docs/M2-DESIGN.md gives the meaning of each code. */
  code:
    | 'affix-breaks-group'
    | 'block-not-writable'
    | 'citation-key-invalid'
    | 'code-language-invalid'
    | 'empty-group'
    | 'inline-not-writable'
    | 'math-tex-invalid'
    | 'raw-value-invalid'
    | 'table-shape'
    | 'textual-prefix';
  /** The path of child indexes from the root to the node. */
  path: number[];
}

// ---------------------------------------------------------------------------------------
// Semantic tree (for the round-trip tests)
// ---------------------------------------------------------------------------------------

/** The marks of the semantic tree. The order is the mark order of the ProseMirror schema. */
export type SemanticMark =
  | { type: 'link'; url: string; title: string | null }
  | { type: 'bold' }
  | { type: 'code' }
  | { type: 'italic' };

/** One inline item of the semantic tree. Adjacent text items with equal marks are one item. */
export type SemanticInline =
  | { kind: 'text'; text: string; marks: SemanticMark[] }
  | { kind: 'break'; marks: SemanticMark[] }
  | { kind: 'inlineMath'; tex: string; marks: SemanticMark[] }
  | { kind: 'displayMath'; tex: string; marks: SemanticMark[] }
  | {
      kind: 'citation';
      mode: 'bracketed' | 'textual';
      items: MdCitationItem[];
      marks: SemanticMark[];
    }
  | { kind: 'footnote'; number: number; marks: SemanticMark[] }
  | { kind: 'raw'; value: string; reason: RawInlineReason; marks: SemanticMark[] };

export type SemanticBlock =
  | { kind: 'paragraph'; content: SemanticInline[] }
  | { kind: 'heading'; depth: number; content: SemanticInline[] }
  | { kind: 'thematicBreak' }
  | { kind: 'blockquote'; children: SemanticBlock[] }
  | {
      kind: 'list';
      ordered: boolean;
      start: number | null;
      delimiter: 'period' | 'paren' | null;
      spread: boolean;
      items: SemanticBlock[][];
    }
  | { kind: 'code'; lang: string | null; value: string }
  | {
      kind: 'table';
      align: MdAlign[];
      /** The column widths divided by their greatest common divisor. */
      columnWidths: number[] | null;
      rows: SemanticInline[][][];
    }
  | { kind: 'raw'; value: string; reason: RawBlockReason };

/**
 * The tree that the round-trip tests compare. It has no positions and no source details.
 * Footnote definitions are not in `blocks`. They are in `footnotes`, in the order of section 9.
 */
export interface SemanticTree {
  blocks: SemanticBlock[];
  footnotes: SemanticBlock[][];
}

// ---------------------------------------------------------------------------------------
// ProseMirror JSON
// ---------------------------------------------------------------------------------------

/** The node names of the ProseMirror schema. The Tiptap names are the same. */
export type PmNodeName =
  | 'doc'
  | 'paragraph'
  | 'text'
  | 'heading'
  | 'blockquote'
  | 'bulletList'
  | 'orderedList'
  | 'listItem'
  | 'codeBlock'
  | 'hardBreak'
  | 'horizontalRule'
  | 'table'
  | 'tableRow'
  | 'tableHeader'
  | 'tableCell'
  | 'citation'
  | 'inlineMath'
  | 'displayMath'
  | 'footnoteReference'
  | 'footnoteDefinition'
  | 'rawBlock'
  | 'rawInline';

/** The mark names, in schema order (rank). */
export type PmMarkName = 'link' | 'bold' | 'code' | 'italic';

export type PmMarkJson =
  | { type: 'link'; attrs: { href: string; title: string | null } }
  | { type: 'bold' }
  | { type: 'code' }
  | { type: 'italic' };

/** The JSON form of a ProseMirror node (`Node.toJSON()`). */
export interface PmNodeJson {
  type: PmNodeName;
  attrs?: Record<string, unknown>;
  content?: PmNodeJson[];
  marks?: PmMarkJson[];
  text?: string;
}

/** The JSON form of a ProseMirror document. */
export interface PmDocJson extends PmNodeJson {
  type: 'doc';
  content: PmNodeJson[];
}

/** The attributes of the `citation` node. */
export interface PmCitationAttrs {
  mode: 'bracketed' | 'textual';
  items: MdCitationItem[];
}

/**
 * The attributes of the `inlineMath` node. The name `latex` is the name of the Tiptap Mathematics extension.
 * M3 must not map `displayMath` to the Tiptap `blockMath` node: display math is inline content.
 */
export interface PmMathAttrs {
  latex: string;
}

/** The attributes of the `displayMath` node. */
export interface PmDisplayMathAttrs extends PmMathAttrs {
  /** M2b: the attribute block after the closing `$$`. Null in M2a. */
  attributes: MdAttributes | null;
}

/** The attributes of the `rawBlock` and `rawInline` nodes. */
export interface PmRawAttrs {
  value: string;
  reason: RawBlockReason | RawInlineReason;
}
