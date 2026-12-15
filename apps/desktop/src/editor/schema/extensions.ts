// The Tiptap extensions of the editor (docs/M3-DESIGN.md Sections 6.2 and 6.3).
//
// The structure of the schema comes from the core spec through the Tiptap option `schemaSpec`. The
// extensions give only the DOM behaviour (parse rules, render rules, node views), the commands, the
// shortcuts and the input rules. Each node type and each mark type of the core schema has exactly one
// extension with the same name. The extensions do not set `group`, `content`, `marks`, `inline`,
// `atom`, `code`, `defining`, `isolating`, `excludes` or `inclusive`.

import { Mark, Node, type AnyExtension, type Extensions } from '@tiptap/core';
import Blockquote from '@tiptap/extension-blockquote';
import Bold from '@tiptap/extension-bold';
import Code from '@tiptap/extension-code';
import CodeBlock from '@tiptap/extension-code-block';
import Document from '@tiptap/extension-document';
import HardBreak from '@tiptap/extension-hard-break';
import Heading from '@tiptap/extension-heading';
import HorizontalRule from '@tiptap/extension-horizontal-rule';
import Italic from '@tiptap/extension-italic';
import { BulletList, ListItem, OrderedList } from '@tiptap/extension-list';
import Paragraph from '@tiptap/extension-paragraph';
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import Text from '@tiptap/extension-text';
import type { Node as PmNode } from '@tiptap/pm/model';
import { proseMirrorSchemaSpec, type MdAttributes, type MdCitationItem } from '@panelscribe/core';
import {
  AnchorView,
  CitationView,
  FootnoteReferenceView,
  MathView,
  RawBlockView,
  RawInlineView,
} from '../views/atoms';
import {
  isCitationItem,
  isMdAttributes,
  isSafeLanguage,
  localAttributes,
  parseAlign,
  parseCodeLanguage,
  parseSpan,
  parseStart,
  safeClassList,
  safeLinkHref,
} from './attributes';
import { copyToken, isKnownToken } from './clip';
import { guardInputRules, inlineMathInputRule } from './input-rules';

// ---------------------------------------------------------------------------------------
// Attribute checks with the validate functions of the core spec
// ---------------------------------------------------------------------------------------

type AttrSpecs = Record<string, { validate?: unknown; default?: unknown }>;

/** True if the core validate function of each attribute accepts the value. */
export function coreAttrsValid(
  kind: 'nodes' | 'marks',
  name: string,
  attrs: Record<string, unknown>,
): boolean {
  const specs = (proseMirrorSchemaSpec[kind] as Record<string, { attrs?: AttrSpecs }>)[name]?.attrs;
  if (specs === undefined) return Object.keys(attrs).length === 0;
  for (const key of Object.keys(attrs)) if (!(key in specs)) return false;
  for (const [key, spec] of Object.entries(specs)) {
    const value = key in attrs ? attrs[key] : spec.default;
    if (value === undefined) return false;
    if (typeof spec.validate === 'function') {
      try {
        (spec.validate as (value: unknown) => void)(value);
      } catch {
        return false;
      }
    } else if (typeof spec.validate === 'string') {
      const actual = value === null ? 'null' : typeof value;
      if (!spec.validate.split('|').includes(actual)) return false;
    }
  }
  return true;
}

function parseJson(text: string | null): unknown {
  if (text === null || text.length > 100_000) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/** A citation key that the writer can write. */
const CITATION_KEY = /^[\p{L}\p{N}_](?:[\p{L}\p{N}_:.#$%&+?<>~/-]{0,200}[\p{L}\p{N}_])?$/u;

/** An affix of a pasted citation item with no character that can change the group. */
const SAFE_AFFIX = /^[^[\]@;\n\\$`*_<>{}]{0,200}$/;

/** Read the attributes of a pasted citation chip. Give false if the value is not valid. */
export function parseCitationAttrs(element: HTMLElement): Record<string, unknown> | false {
  const value = parseJson(element.getAttribute('data-ps-citation'));
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  const mode = record.mode;
  if (mode !== 'bracketed' && mode !== 'textual') return false;
  if (!Array.isArray(record.items) || record.items.length === 0 || record.items.length > 50)
    return false;
  const items: MdCitationItem[] = [];
  for (const [index, item] of record.items.entries()) {
    if (!isCitationItem(item) || !CITATION_KEY.test(item.key)) return false;
    const keepAffixes = SAFE_AFFIX.test(item.prefix) && SAFE_AFFIX.test(item.suffix);
    items.push({
      key: item.key,
      kind: item.kind,
      suppressAuthor: item.suppressAuthor,
      prefix: keepAffixes && !(mode === 'textual' && index === 0) ? item.prefix : '',
      suffix: keepAffixes ? item.suffix : '',
    });
  }
  const attrs = { mode, items };
  return coreAttrsValid('nodes', 'citation', attrs) ? attrs : false;
}

function isSafeTex(latex: unknown): latex is string {
  return (
    typeof latex === 'string' &&
    latex.length > 0 &&
    latex.length <= 20_000 &&
    !/^\s|\s$/.test(latex) &&
    !latex.includes('$') &&
    !/\n\s*\n/.test(latex)
  );
}

function parseMathAttrs(element: HTMLElement, display: boolean): Record<string, unknown> | false {
  const value = parseJson(
    element.getAttribute(display ? 'data-ps-display-math' : 'data-ps-math'),
  ) as Record<string, unknown> | undefined;
  if (typeof value !== 'object' || value === null || !isSafeTex(value.latex)) return false;
  const attrs: Record<string, unknown> = { latex: value.latex };
  if (display) attrs.attributes = value.attributes ?? null;
  return coreAttrsValid('nodes', display ? 'displayMath' : 'inlineMath', attrs) ? attrs : false;
}

/** Read the attributes of a raw node or an anchor. Only an element with the token of the last copy. */
function parseClipAttrs(element: HTMLElement, name: string): Record<string, unknown> | false {
  if (!isKnownToken(element.getAttribute('data-ps-clip'))) return false;
  if (element.getAttribute('data-ps-node') !== name) return false;
  const value = parseJson(element.getAttribute('data-ps-attrs'));
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const attrs = value as Record<string, unknown>;
  return coreAttrsValid('nodes', name, attrs) ? attrs : false;
}

/** The DOM attributes of a raw node or an anchor in the clipboard HTML (Section 6.4). */
function clipAttributes(node: PmNode, className: string): Record<string, string> {
  const token = copyToken();
  const result: Record<string, string> = {
    class: className,
    'data-ps-node': node.type.name,
    'data-ps-attrs': JSON.stringify(node.attrs),
  };
  if (token !== null) result['data-ps-clip'] = token;
  return result;
}

// ---------------------------------------------------------------------------------------
// Plain text of the atoms (`renderText`, Section 6.4)
// ---------------------------------------------------------------------------------------

/** The Markdown source of a citation group, for the plain text of the clipboard. */
export function citationSource(mode: unknown, items: readonly MdCitationItem[]): string {
  const itemText = (item: MdCitationItem): string =>
    `${item.prefix === '' ? '' : `${item.prefix} `}${item.suppressAuthor ? '-' : ''}@${item.key}${item.suffix}`;
  if (mode === 'textual') {
    const [first, ...rest] = items;
    if (first === undefined) return '';
    const head = `@${first.key}`;
    const inner = [first.suffix.trim(), ...rest.map(itemText)].filter((part) => part !== '');
    return inner.length === 0 ? head : `${head} [${inner.join('; ')}]`;
  }
  return `[${items.map(itemText).join('; ')}]`;
}

/** The canonical source of display math (FORMAT.md Section 8, rule 10). */
function displayMathSource(latex: string, attributes: MdAttributes | null): string {
  const label = attributes?.id ? ` {#${attributes.id}}` : '';
  if (!latex.includes('\n')) return `$$ ${latex} $$${label}`;
  return `$$\n${latex}\n$$${label}`;
}

// ---------------------------------------------------------------------------------------
// Block nodes
// ---------------------------------------------------------------------------------------

const EditorParagraph = Paragraph.extend({
  addAttributes: () => ({}),
});

const EditorHeading = Heading.extend({
  addAttributes: () => localAttributes(['level', 'attributes'], {}, ['attributes']),
  renderHTML({ node }) {
    const level = Number(node.attrs.level);
    const tag = `h${level >= 1 && level <= 6 ? level : 1}`;
    return [tag, {}, 0];
  },
  addInputRules() {
    return guardInputRules(this.parent?.() ?? []);
  },
}).configure({ levels: [1, 2, 3, 4, 5, 6] });

const EditorBlockquote = Blockquote.extend({
  addAttributes: () => ({}),
  renderHTML: () => ['blockquote', {}, 0],
  addInputRules() {
    return guardInputRules(this.parent?.() ?? []);
  },
});

const Div = Node.create({
  name: 'div',
  addAttributes: () => localAttributes(['attributes']),
  parseHTML: () => [],
  renderHTML({ node }) {
    const classes = ['ps-div', ...safeClassList(node.attrs.attributes as MdAttributes)];
    return ['div', { class: classes.join(' ') }, 0];
  },
});

const EditorBulletList = BulletList.extend({
  addAttributes: () => localAttributes(['tight']),
  renderHTML: () => ['ul', {}, 0],
  addInputRules() {
    return guardInputRules(this.parent?.() ?? []);
  },
});

const EditorOrderedList = OrderedList.extend({
  addAttributes: () => localAttributes(['start', 'delimiter', 'tight'], { start: parseStart }),
  renderHTML({ node }) {
    const start = Number(node.attrs.start);
    return ['ol', Number.isSafeInteger(start) && start !== 1 ? { start: String(start) } : {}, 0];
  },
  addInputRules() {
    return guardInputRules(this.parent?.() ?? []);
  },
});

const EditorListItem = ListItem.extend({
  addAttributes: () => ({}),
  renderHTML: () => ['li', {}, 0],
});

const EditorCodeBlock = CodeBlock.extend({
  addAttributes: () => localAttributes(['language'], { language: parseCodeLanguage }),
  renderHTML({ node }) {
    const language: unknown = node.attrs.language;
    return [
      'pre',
      { class: 'ps-code-block' },
      ['code', isSafeLanguage(language) ? { class: `language-${language}` } : {}, 0],
    ];
  },
  addInputRules() {
    return guardInputRules(this.parent?.() ?? []);
  },
  // No paste plugin: the VS Code paste of Tiptap takes a language name from the clipboard.
  addProseMirrorPlugins: () => [],
}).configure({ enableTabIndentation: true, tabSize: 2 });

const EditorHorizontalRule = HorizontalRule.extend({
  addAttributes: () => ({}),
  renderHTML: () => ['hr', {}],
  addInputRules() {
    return guardInputRules(this.parent?.() ?? []);
  },
});

const EditorTable = Table.extend({
  addAttributes: () => localAttributes(['columnWidths']),
  renderHTML: () => ['table', { class: 'ps-table' }, ['tbody', 0]],
}).configure({ resizable: false, View: null, allowTableNodeSelection: false });

const EditorTableRow = TableRow.extend({
  addAttributes: () => ({}),
  renderHTML: () => ['tr', {}, 0],
});

const cellAttributes = () =>
  localAttributes(['colspan', 'rowspan', 'colwidth', 'align'], {
    colspan: (element) => parseSpan(element, 'colspan'),
    rowspan: (element) => parseSpan(element, 'rowspan'),
    align: parseAlign,
  });

function cellRender(tag: 'th' | 'td') {
  return ({ node }: { node: PmNode }) => {
    const align: unknown = node.attrs.align;
    const attrs: Record<string, string> = {};
    if (align === 'left' || align === 'right' || align === 'center') {
      attrs.class = `ps-align-${align}`;
    }
    return [tag, attrs, 0] as [string, Record<string, string>, 0];
  };
}

const EditorTableHeader = TableHeader.extend({
  addAttributes: cellAttributes,
  renderHTML: cellRender('th'),
});

const EditorTableCell = TableCell.extend({
  addAttributes: cellAttributes,
  renderHTML: cellRender('td'),
});

const FootnoteDefinition = Node.create({
  name: 'footnoteDefinition',
  addAttributes: () => localAttributes(['label']),
  parseHTML: () => [],
  renderHTML: () => ['section', { class: 'ps-note' }, 0],
});

const RawBlock = Node.create({
  name: 'rawBlock',
  addAttributes: () => localAttributes(['value', 'reason']),
  parseHTML: () => [
    {
      tag: 'pre[data-ps-clip]',
      priority: 60,
      getAttrs: (element) => parseClipAttrs(element, 'rawBlock'),
    },
  ],
  renderHTML({ node }) {
    return ['pre', clipAttributes(node, 'ps-raw'), String(node.attrs.value)];
  },
  renderText: ({ node }) => String(node.attrs.value),
  addNodeView: () => (props) => new RawBlockView(props.node),
});

// ---------------------------------------------------------------------------------------
// Inline nodes
// ---------------------------------------------------------------------------------------

const EditorHardBreak = HardBreak.extend({
  addAttributes: () => ({}),
  renderHTML: () => ['br'],
});

const Citation = Node.create({
  name: 'citation',
  addAttributes: () => localAttributes(['mode', 'items']),
  parseHTML: () => [
    {
      tag: 'span[data-ps-citation]',
      priority: 60,
      getAttrs: (element) => parseCitationAttrs(element),
    },
  ],
  renderHTML({ node }) {
    const items = node.attrs.items as MdCitationItem[];
    return [
      'span',
      {
        class: 'ps-citation',
        'data-ps-citation': JSON.stringify({ mode: node.attrs.mode, items }),
      },
      citationSource(node.attrs.mode, items),
    ];
  },
  renderText: ({ node }) => citationSource(node.attrs.mode, node.attrs.items as MdCitationItem[]),
  addNodeView: () => (props) => new CitationView(props.node),
});

const InlineMath = Node.create({
  name: 'inlineMath',
  addAttributes: () => localAttributes(['latex']),
  parseHTML: () => [
    {
      tag: 'span[data-ps-math]',
      priority: 60,
      getAttrs: (element) => parseMathAttrs(element, false),
    },
  ],
  renderHTML({ node }) {
    const latex = String(node.attrs.latex);
    return ['span', { class: 'ps-math', 'data-ps-math': JSON.stringify({ latex }) }, `$${latex}$`];
  },
  renderText: ({ node }) => `$${String(node.attrs.latex)}$`,
  addNodeView: () => (props) => new MathView(props.node, false),
  addInputRules() {
    return [inlineMathInputRule(this.type)];
  },
});

const DisplayMath = Node.create({
  name: 'displayMath',
  addAttributes: () => localAttributes(['latex', 'attributes']),
  parseHTML: () => [
    {
      tag: 'span[data-ps-display-math]',
      priority: 60,
      getAttrs: (element) => parseMathAttrs(element, true),
    },
  ],
  renderHTML({ node }) {
    const latex = String(node.attrs.latex);
    const attributes = (node.attrs.attributes ?? null) as MdAttributes | null;
    return [
      'span',
      { class: 'ps-math', 'data-ps-display-math': JSON.stringify({ latex, attributes }) },
      displayMathSource(latex, attributes),
    ];
  },
  renderText: ({ node }) =>
    displayMathSource(
      String(node.attrs.latex),
      (node.attrs.attributes ?? null) as MdAttributes | null,
    ),
  addNodeView: () => (props) => new MathView(props.node, true),
});

const FootnoteReference = Node.create({
  name: 'footnoteReference',
  addAttributes: () => localAttributes(['label']),
  parseHTML: () => [],
  renderHTML: ({ node }) => ['sup', { class: 'ps-footnote-ref' }, `[^${String(node.attrs.label)}]`],
  renderText: ({ node }) => `[^${String(node.attrs.label)}]`,
  addNodeView: () => (props) => new FootnoteReferenceView(props.node, props.decorations),
});

const RawInline = Node.create({
  name: 'rawInline',
  addAttributes: () => localAttributes(['value', 'reason']),
  parseHTML: () => [
    {
      tag: 'code[data-ps-clip]',
      priority: 60,
      getAttrs: (element) => parseClipAttrs(element, 'rawInline'),
    },
  ],
  renderHTML: ({ node }) => ['code', clipAttributes(node, 'ps-raw'), String(node.attrs.value)],
  renderText: ({ node }) => String(node.attrs.value),
  addNodeView: () => (props) => new RawInlineView(props.node),
});

function anchorNode(name: 'spanAnchor' | 'commentStart' | 'commentEnd', attrs: string[]) {
  return Node.create({
    name,
    addAttributes: () => localAttributes(attrs),
    parseHTML: () => [
      {
        tag: 'span[data-ps-clip]',
        priority: 60,
        getAttrs: (element) => parseClipAttrs(element, name),
      },
    ],
    renderHTML: ({ node }) => ['span', clipAttributes(node, 'ps-anchor')],
    renderText: () => '',
    addNodeView: () => (props) => new AnchorView(props.node),
  });
}

const SpanAnchor = anchorNode('spanAnchor', ['attributes']);
const CommentStart = anchorNode('commentStart', ['attributes', 'content']);
const CommentEnd = anchorNode('commentEnd', ['attributes']);

// ---------------------------------------------------------------------------------------
// Marks
// ---------------------------------------------------------------------------------------

const Link = Mark.create({
  name: 'link',
  addAttributes: () =>
    localAttributes(['href', 'title'], {
      href: (element) => safeLinkHref(element.getAttribute('href')),
      title: (element) => element.getAttribute('title'),
    }),
  parseHTML: () => [
    {
      tag: 'a[href]',
      getAttrs: (element) => (safeLinkHref(element.getAttribute('href')) === null ? false : null),
    },
  ],
  // No href and no title in the DOM: a link never opens by a click (rule S3).
  renderHTML: () => ['span', { class: 'ps-link' }, 0],
});

/**
 * The attribute that keeps the text of a style attribute of pasted HTML. cleanPastedHtml puts this
 * name in place of `style` before the HTML parse. In some Chromium builds, a style attribute in a
 * DOMParser document also gives a CSP error.
 */
export const STYLE_COPY_ATTRIBUTE = 'data-ps-style';

/**
 * The value of a property in the style attribute of an element, in lower case, or null. The
 * function reads the attribute text: under the production CSP ("style-src 'self'"), Chromium does not
 * apply the style attributes of pasted HTML, thus `element.style` is empty (Section 6.4, O12).
 */
export function styleValue(element: HTMLElement, property: string): string | null {
  // cleanPastedHtml keeps the style text in STYLE_COPY_ATTRIBUTE (see there).
  const text = element.getAttribute('style') ?? element.getAttribute(STYLE_COPY_ATTRIBUTE);
  if (text === null) return null;
  let value: string | null = null;
  for (const declaration of text.split(';')) {
    const colon = declaration.indexOf(':');
    if (colon < 0) continue;
    if (declaration.slice(0, colon).trim().toLowerCase() !== property) continue;
    value = declaration
      .slice(colon + 1)
      .replace(/!\s*important\s*$/i, '')
      .trim()
      .toLowerCase();
  }
  return value;
}

/** True for a bold font weight, false for a normal weight, null if the style does not say. */
export function styleBold(element: HTMLElement): boolean | null {
  const value = styleValue(element, 'font-weight');
  if (value === null) return null;
  if (value === 'bold' || value === 'bolder') return true;
  if (value === 'normal' || value === 'lighter') return false;
  const number = Number(value);
  return Number.isFinite(number) && value !== '' ? number >= 500 : null;
}

/** True for an italic font style, false for a normal style, null if the style does not say. */
export function styleItalic(element: HTMLElement): boolean | null {
  const value = styleValue(element, 'font-style');
  if (value === null) return null;
  if (value === 'italic' || value.startsWith('oblique')) return true;
  return value === 'normal' ? false : null;
}

const EditorBold = Bold.extend({
  addAttributes: () => ({}),
  // The rules read the style attribute text, not `element.style` (see styleValue). A `b` tag with a
  // normal weight is not bold: Google Docs puts all copied text in `<b style="font-weight:normal">`.
  parseHTML: () => [
    { tag: 'strong' },
    { tag: 'b', getAttrs: (element) => (styleBold(element) === false ? false : null) },
    {
      tag: '[style]',
      consuming: false,
      getAttrs: (element) => (styleBold(element) === true ? null : false),
    },
  ],
  renderHTML: () => ['strong', {}, 0],
  addInputRules() {
    return guardInputRules(this.parent?.() ?? []);
  },
});

const EditorItalic = Italic.extend({
  addAttributes: () => ({}),
  parseHTML: () => [
    { tag: 'em' },
    { tag: 'i', getAttrs: (element) => (styleItalic(element) === false ? false : null) },
    {
      tag: '[style]',
      consuming: false,
      getAttrs: (element) => (styleItalic(element) === true ? null : false),
    },
  ],
  renderHTML: () => ['em', {}, 0],
  addInputRules() {
    return guardInputRules(this.parent?.() ?? []);
  },
});

const EditorCode = Code.extend({
  addAttributes: () => ({}),
  renderHTML: () => ['code', {}, 0],
  addInputRules() {
    return guardInputRules(this.parent?.() ?? []);
  },
});

const Span = Mark.create({
  name: 'span',
  addAttributes: () => localAttributes(['attributes']),
  parseHTML: () => [],
  renderHTML({ mark }) {
    const attributes = mark.attrs.attributes as MdAttributes;
    const classes = ['ps-span', ...safeClassList(isMdAttributes(attributes) ? attributes : null)];
    return ['span', { class: classes.join(' ') }, 0];
  },
});

/**
 * The extensions of the core node types and mark types, one for each type. The schema test compares
 * the schema of these extensions with the core schema.
 */
export function schemaExtensions(): AnyExtension[] {
  return [
    Document,
    EditorParagraph,
    Text,
    EditorHeading,
    EditorBlockquote,
    Div,
    EditorBulletList,
    EditorOrderedList,
    EditorListItem,
    EditorCodeBlock,
    EditorHardBreak,
    EditorHorizontalRule,
    EditorTable,
    EditorTableRow,
    EditorTableHeader,
    EditorTableCell,
    FootnoteDefinition,
    RawBlock,
    Citation,
    InlineMath,
    DisplayMath,
    FootnoteReference,
    RawInline,
    SpanAnchor,
    CommentStart,
    CommentEnd,
    Link,
    EditorBold,
    EditorCode,
    EditorItalic,
    Span,
  ];
}

/** The editor options of Section 6.2 that each editor uses. */
export const EDITOR_SCHEMA_OPTIONS = {
  schemaSpec: proseMirrorSchemaSpec,
  injectCSS: false,
  enableContentCheck: false,
  emitContentError: false,
  enablePasteRules: false,
  content: null,
} as const;

export type { Extensions };
