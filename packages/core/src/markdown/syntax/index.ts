// The micromark extension and the mdast extension of the Pandoc syntax (docs/M2-DESIGN.md
// Section 7.1).

import type { CompileContext, Extension as MdastExtension, Token } from 'mdast-util-from-markdown';
import { gfmFootnote } from 'micromark-extension-gfm-footnote';
import type { Construct, Extension } from 'micromark-util-types';
import type { MdCitationItem, RawBlockReason } from '../types.js';
import {
  createNoteMarkerText,
  createReferenceCheck,
  createSourceCheck,
  type OpaqueConstructs,
} from './brackets.js';
import { isWhite } from './chars.js';
import { parseBracketedGroup, parseTextualGroup, scanCiteKey } from './citation-grammar.js';
import { createCitations } from './citation.js';
import { createDivs } from './div.js';
import { createSpans } from './span.js';
import { createMath, mathValue } from './math.js';
import { createPipeTable } from './pipe-table.js';
import { createRawBlocks } from './raw-block.js';
import { createRawInlines } from './raw-inline.js';
import { containerBlockSource, type ParseState } from './state.js';
import { createWrappedConstructs, DISABLED_CONSTRUCTS } from './wrap.js';

/** The source text of nodes, from `sliceSerialize` of their tokens (rules R1 and R2). */
export type SourceRecord = WeakMap<object, string>;

function listOf(value: Construct | Construct[] | undefined): Construct[] {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

/** The greatest length of a GFM footnote label, with "^" and the brackets. */
const MAX_FOOTNOTE_LABEL = 1002;

/**
 * True if the "]" at `offset` can end the label of `![^label]`. A label has no white space and no
 * unescaped bracket. The test is conservative: an escaped bracket gives true.
 */
function mayEndImageNoteLabel(source: string, offset: number): boolean {
  const limit = Math.max(0, offset - MAX_FOOTNOTE_LABEL);
  for (let at = offset - 1; at >= limit; at -= 1) {
    const char = source[at];
    if (char === '\\') continue;
    if (char === '[' || char === ']') {
      if (source[at - 1] === '\\') return true;
      return char === '[' && source[at - 1] === '!' && source[at + 1] === '^';
    }
    if (isWhite(char)) return false;
  }
  return false;
}

/**
 * The GFM construct for `![^label]` reads all earlier events at each "]". Thus a text with many
 * "]" took quadratic time (rule M6). This guard checks the source first.
 */
function guardPotentialCall(construct: Construct, state: ParseState): Construct {
  return {
    ...construct,
    tokenize(effects, ok, nok) {
      if (!mayEndImageNoteLabel(state.source, this.now().offset)) return nok;
      return construct.tokenize.call(this, effects, ok, nok);
    },
  };
}

/** The flow constructs for the digits "0" to "9". */
function digitConstructs(flow: Record<number, Construct[]>): Record<number, Construct[]> {
  const result: Record<number, Construct[]> = {};
  for (let code = 48; code <= 57; code += 1) result[code] = listOf(flow[code]);
  return result;
}

/** Make the micromark extension for one parse (rule M2). */
export function pandocSyntax(state: ParseState): Extension {
  const wrapped = createWrappedConstructs(state);
  const math = createMath(state);
  const opaque: OpaqueConstructs = { math: [math.display, math.inline], tex: math.display };
  const raw = createRawInlines(state, () => opaque);
  opaque.tex = raw.tex;
  const citations = createCitations(state, opaque, {
    source: createSourceCheck(state),
    reference: createReferenceCheck(state, opaque),
  });
  const blocks = createRawBlocks(state);
  const divs = createDivs(state);
  const spans = createSpans(state);
  const footnoteText = gfmFootnote().text ?? {};
  const footnoteCall = listOf(footnoteText[91]);
  const noteMarker = createNoteMarkerText(state);
  const potentialCall = listOf(footnoteText[93]).map((construct) =>
    guardPotentialCall(construct, state),
  );

  return {
    document: wrapped.document,
    contentInitial: wrapped.contentInitial,
    flow: {
      ...digitConstructs(wrapped.flow),
      35: [...listOf(wrapped.flow[35]), blocks.atxLevel],
      37: [blocks.title],
      42: listOf(wrapped.flow[42]),
      43: [blocks.gridTable],
      45: [blocks.yaml, blocks.dashTable, ...listOf(wrapped.flow[45])],
      58: [divs.open, divs.close],
      60: listOf(wrapped.flow[60]),
      61: listOf(wrapped.flow[61]),
      92: [blocks.tex],
      95: listOf(wrapped.flow[95]),
      96: listOf(wrapped.flow[96]),
      124: [createPipeTable(state, true), blocks.lineBlock],
      126: listOf(wrapped.flow[126]),
      null: [
        createPipeTable(state, false),
        blocks.simpleTable,
        blocks.definitionList,
        blocks.listMarker,
      ],
    },
    text: {
      33: [noteMarker.bang],
      36: [math.display, math.inline],
      42: [spans.attention],
      45: [citations.textual],
      64: [citations.textual],
      91: [...footnoteCall, noteMarker.bracket, citations.group, raw.span],
      92: [raw.tex, raw.escape],
      93: [spans.reference, spans.end, ...potentialCall],
      94: raw.caret,
      95: [spans.attention],
      123: [raw.attributes],
      126: raw.tilde,
    },
    disable: { null: [...DISABLED_CONSTRUCTS] },
  };
}

type Context = CompileContext;

/** Enter a node of the Panelscribe tree. The mdast types do not know these node types. */
function enterNode(context: Context, node: object, token: Token): void {
  context.enter(node as Parameters<Context['enter']>[0], token);
}

/** The node at the top of the stack. */
function top(context: Context): Record<string, unknown> {
  return context.stack[context.stack.length - 1] as unknown as Record<string, unknown>;
}

/** Make the mdast extension for one parse. */
export function pandocFromMarkdown(state: ParseState, sources: SourceRecord): MdastExtension {
  /** Enter a node and record the source of its token. */
  function opener(create: () => object, buffer = false) {
    return function (this: Context, token: Token): undefined {
      const node = create();
      enterNode(this, node, token);
      sources.set(node, this.sliceSerialize(token));
      if (buffer) this.buffer();
    };
  }

  function closer(this: Context, token: Token): undefined {
    this.exit(token);
  }

  /** Enter a node with a buffer: the content of the token goes to a fragment, not to the node. */
  function opaqueOpener(create: (context: Context, token: Token) => object) {
    return function (this: Context, token: Token): undefined {
      enterNode(this, create(this, token), token);
      this.buffer();
    };
  }

  function opaqueCloser(
    finish: (node: Record<string, unknown>, source: string, token: Token) => void,
  ) {
    return function (this: Context, token: Token): undefined {
      this.resume();
      const node = top(this);
      const source = this.sliceSerialize(token);
      sources.set(node, source);
      finish(node, source, token);
      this.exit(token);
    };
  }

  /** The items of a citation. `next` is the character after a textual citation (rule C1). */
  function citationItems(source: string, textual: boolean, next = ''): MdCitationItem[] {
    const items = textual ? parseTextualGroup(source, next) : parseBracketedGroup(source);
    if (items) return items;
    // The construct found the group with the same grammar. Thus this branch does not run.
    const key = scanCiteKey(source, textual ? 0 : 1);
    return key
      ? [
          {
            key: key.key,
            kind: 'citation',
            suppressAuthor: key.suppressAuthor,
            prefix: '',
            suffix: '',
          },
        ]
      : [];
  }

  function rawBlockOpener(this: Context, token: Token): undefined {
    const reason: RawBlockReason = state.rawBlockReasons.get(token.start.offset) ?? 'html-block';
    enterNode(this, { type: 'rawBlock', value: '', reason }, token);
    this.buffer();
  }

  function rawBlockCloser(this: Context, token: Token): undefined {
    this.resume();
    top(this).value = indentBefore(token) + this.sliceSerialize(token);
    this.exit(token);
  }

  /**
   * The spaces between the container prefixes and the start of a raw block on its first line. The
   * raw block keeps them: they can change the meaning, for example the alignment of a simple table,
   * or a `:::` line that is not a fence (rule D1).
   */
  function indentBefore(token: Token): string {
    const start = state.lineContent.get(token.start.line);
    if (start === undefined || start >= token.start.offset) return '';
    const indent = state.source.slice(start, token.start.offset);
    return /^ {1,3}$/.test(indent) ? indent : '';
  }

  /** A fence of a fenced div. Step P15 makes the `div` nodes from the fences. */
  function divFenceOpener(fence: 'open' | 'close') {
    return function (this: Context, token: Token): undefined {
      const block = fence === 'open' ? state.divOpeners.get(token.start.offset) : undefined;
      enterNode(this, { type: 'divFence', fence, block, value: '' }, token);
      this.buffer();
    };
  }

  function divFenceCloser(this: Context, token: Token): undefined {
    this.resume();
    top(this).value = this.sliceSerialize(token);
    this.exit(token);
  }

  /** The start of a span (rule SP1), or of the raw node `image` (rule SP4). */
  function spanStart(this: Context, token: Token): undefined {
    if (token.type === 'pandocSpanImage') {
      enterNode(this, { type: 'rawInline', value: '', reason: 'image' }, token);
      this.buffer();
      return;
    }
    enterNode(this, { type: 'span', attributes: null, children: [] }, token);
  }

  /** The span end closes the node of the span start. */
  function spanEnd(this: Context, token: Token): undefined {
    this.resume();
    const open = this.tokenStack[this.tokenStack.length - 1]?.[0];
    if (!open) return;
    if (open.type === 'pandocSpanImage') this.resume();
    const node = top(this);
    const start = open.start.offset;
    if (open.type === 'pandocSpanImage') {
      // The chunks of the text tokenizer do not contain the container prefixes of the next lines
      // (`> ` and the indentation of list items and footnotes), as the M2a raw inlines.
      node.value = this.sliceSerialize({ start: open.start, end: token.end });
    } else {
      const attributes = state.spans.get(start)?.attributes;
      const children = node.children as unknown[] | undefined;
      if (
        attributes?.classes.length === 1 &&
        attributes.classes[0] === 'comment-end' &&
        children !== undefined &&
        children.length > 0
      ) {
        // The source without container prefixes, for the exception of rule CA3 (step P17).
        const slice = this.sliceSerialize;
        const range = { start: open.start, end: token.end };
        state.commentEndSources.set(node, () => slice(range));
      }
      node.attributes = attributes
        ? {
            id: attributes.id,
            classes: [...attributes.classes],
            keyValues: attributes.keyValues.map(([key, value]) => [key, value]),
          }
        : { id: null, classes: [], keyValues: [] };
    }
    this.exit(open);
    // Copy only the public fields of the point. The micromark point also has private fields.
    const position = node.position as { end: unknown } | undefined;
    if (position) {
      position.end = { line: token.end.line, column: token.end.column, offset: token.end.offset };
    }
  }

  function tableCloser(this: Context, token: Token): undefined {
    const node = top(this);
    const info = state.tables.get(token.start.offset);
    const reason = state.rawBlockReasons.get(token.start.offset);
    if (reason) {
      for (const key of Object.keys(node)) {
        if (key !== 'position') delete node[key];
      }
      node.type = 'rawBlock';
      node.value = this.sliceSerialize(token);
      node.reason = reason;
      this.exit(token);
      return;
    }
    const align = info?.align ?? [];
    node.align = align;
    node.columnWidths = info?.columnWidths ?? null;
    // Rule T7: put each cell in its column, and add empty cells.
    const rows = node.children as Record<string, unknown>[];
    for (const row of rows) {
      const cells = row.children as Record<string, unknown>[];
      const columns: Record<string, unknown>[] = align.map(() => ({
        type: 'tableCell',
        children: [],
      }));
      for (const cell of cells) {
        const position = cell.position as { start: { offset: number } } | undefined;
        const column = position ? state.tableCells.get(position.start.offset) : undefined;
        if (column !== undefined && column < columns.length) columns[column] = cell;
      }
      row.children = columns;
    }
    this.exit(token);
  }

  return {
    canContainEols: ['span'],
    enter: {
      atxHeading: opener(() => ({ type: 'heading', depth: 0, children: [] })),
      autolink: opener(() => ({ type: 'link', title: null, url: '', children: [] })),
      codeFenced: opener(() => ({ type: 'code', lang: null, meta: null, value: '' })),
      codeText: opener(() => ({ type: 'inlineCode', value: '' }), true),
      definition: opener(() => ({
        type: 'definition',
        identifier: '',
        label: null,
        title: null,
        url: '',
      })),
      pandocLenientDefinition: opener(() => ({
        type: 'definition',
        identifier: '',
        label: null,
        title: null,
        url: '',
      })),
      htmlFlow: opener(() => ({ type: 'html', value: '' }), true),
      htmlText: opener(() => ({ type: 'html', value: '' }), true),
      image: opener(() => ({ type: 'image', title: null, url: '', alt: null })),
      link: opener(() => ({ type: 'link', title: null, url: '', children: [] })),
      paragraph: opener(() => ({ type: 'paragraph', children: [] })),
      setextHeading: opener(() => ({ type: 'heading', depth: 0, children: [] })),

      pandocDisplayMath: opaqueOpener(() => ({ type: 'displayMath', value: '' })),
      pandocInlineMath: opaqueOpener(() => ({ type: 'inlineMath', value: '' })),
      pandocCitationGroup: opaqueOpener(() => ({
        type: 'citationGroup',
        mode: 'bracketed',
        items: [],
      })),
      pandocTextualCitation: opaqueOpener(() => ({
        type: 'citationGroup',
        mode: 'textual',
        items: [],
      })),
      pandocRawInline: opaqueOpener((_context, token) => ({
        type: 'rawInline',
        value: '',
        reason: state.rawInlineReasons.get(token.start.offset) ?? 'tex-inline',
      })),
      pandocAttributes: opaqueOpener(() => ({
        type: 'rawInline',
        value: '',
        reason: 'attributes',
        pending: true,
      })),
      pandocNonBreakingSpace: opaqueOpener(() => ({ type: 'text', value: ' ' })),
      pandocEscape: opaqueOpener(() => ({ type: 'text', value: '' })),
      pandocRawBlock: rawBlockOpener,
      pandocDivOpen: divFenceOpener('open'),
      pandocSpanStart: spanStart,
      pandocSpanImage: spanStart,
      pandocSpanEnd: function (this: Context): undefined {
        this.buffer();
      },
      pandocDivClose: divFenceOpener('close'),
      pandocTable: opaqueOpenerTable(),
      pandocTableRow: function (this: Context, token: Token): undefined {
        enterNode(this, { type: 'tableRow', children: [] }, token);
      },
      pandocTableCell: function (this: Context, token: Token): undefined {
        enterNode(this, { type: 'tableCell', children: [] }, token);
      },
      gfmFootnoteDefinition: function (this: Context, token: Token): undefined {
        enterNode(this, { type: 'footnoteDefinition', label: '', children: [] }, token);
        // The token is a container token of the document: take its source from the text.
        sources.set(top(this), containerBlockSource(state, token.start.offset, token.end.offset));
      },
      gfmFootnoteDefinitionLabelString: function (this: Context): undefined {
        this.buffer();
      },
      gfmFootnoteCall: function (this: Context, token: Token): undefined {
        enterNode(this, { type: 'footnoteReference', label: '' }, token);
      },
      gfmFootnoteCallString: function (this: Context): undefined {
        this.buffer();
      },
    },
    exit: {
      lineSuffix: tabBreak,
      pandocLenientDefinition: closer,
      pandocDisplayMath: opaqueCloser((node, source) => {
        node.value = mathValue(source, true);
      }),
      pandocInlineMath: opaqueCloser((node, source) => {
        node.value = mathValue(source, false);
      }),
      pandocCitationGroup: opaqueCloser((node, source) => {
        node.items = citationItems(source, false);
      }),
      pandocTextualCitation: opaqueCloser((node, source, token) => {
        node.items = citationItems(source, true, state.source[token.end.offset] ?? '');
      }),
      pandocRawInline: opaqueCloser((node, source) => {
        node.value = source;
      }),
      pandocAttributes: opaqueCloser((node, source) => {
        node.value = source;
      }),
      pandocNonBreakingSpace: opaqueCloser(() => undefined),
      pandocEscape: opaqueCloser((node, source) => {
        node.value = source.slice(1);
      }),
      pandocRawBlock: rawBlockCloser,
      pandocDivOpen: divFenceCloser,
      pandocSpanEnd: spanEnd,
      pandocDivClose: divFenceCloser,
      pandocTable: tableCloser,
      pandocTableRow: closer,
      pandocTableCell: closer,
      gfmFootnoteDefinition: closer,
      gfmFootnoteDefinitionLabelString: function (this: Context, token: Token): undefined {
        this.resume();
        top(this).label = this.sliceSerialize(token);
      },
      gfmFootnoteCall: closer,
      gfmFootnoteCallString: function (this: Context, token: Token): undefined {
        this.resume();
        top(this).label = this.sliceSerialize(token);
      },
    },
  };

  /**
   * Rule I5: Pandoc expands each tab to the next tab stop (4 columns) before it looks for a hard
   * break. Thus white space with a tab at the end of a paragraph line is a hard break if its width
   * is 2 or more. CommonMark never reads a hard break from a tab.
   */
  function tabBreak(this: Context, token: Token): undefined {
    const start = token.start.offset;
    const end = token.end.offset;
    if (!state.source.slice(start, end).includes('\t')) return;
    let paragraph: Token | undefined;
    for (let index = this.tokenStack.length - 1; index >= 0 && !paragraph; index -= 1) {
      const open = this.tokenStack[index]?.[0];
      if (open?.type === 'paragraph') paragraph = open;
    }
    // A line suffix at the end of the paragraph is not a break.
    if (paragraph === undefined || end >= paragraph.end.offset) return;
    const lineStart = state.source.lastIndexOf('\n', start - 1) + 1;
    let column = 0;
    let startColumn = 0;
    for (let at = lineStart; at < end; at += 1) {
      if (at === start) startColumn = column;
      column = state.source[at] === '\t' ? column + 4 - (column % 4) : column + 1;
    }
    if (column - startColumn < 2) return;
    this.enter({ type: 'break' }, token);
    this.exit(token);
    this.data.atHardBreak = true;
  }

  function opaqueOpenerTable() {
    return function (this: Context, token: Token): undefined {
      enterNode(this, { type: 'table', align: [], columnWidths: null, children: [] }, token);
    };
  }
}
