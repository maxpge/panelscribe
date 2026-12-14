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
import { parseBracketedGroup, parseTextualGroup, scanCiteKey } from './citation-grammar.js';
import { createCitations } from './citation.js';
import { createMath, mathValue } from './math.js';
import { createPipeTable } from './pipe-table.js';
import { createRawBlocks } from './raw-block.js';
import { createRawInlines } from './raw-inline.js';
import type { ParseState } from './state.js';
import { createWrappedConstructs, DISABLED_CONSTRUCTS } from './wrap.js';

/** The source text of nodes, from `sliceSerialize` of their tokens (rules R1 and R2). */
export type SourceRecord = WeakMap<object, string>;

function listOf(value: Construct | Construct[] | undefined): Construct[] {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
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
  const footnoteText = gfmFootnote().text ?? {};
  const footnoteCall = listOf(footnoteText[91]);
  const noteMarker = createNoteMarkerText(state);
  const potentialCall = listOf(footnoteText[93]);

  return {
    document: wrapped.document,
    contentInitial: wrapped.contentInitial,
    flow: {
      35: [...listOf(wrapped.flow[35]), blocks.atxLevel],
      37: [blocks.title],
      42: listOf(wrapped.flow[42]),
      43: [blocks.gridTable],
      45: [blocks.yaml, blocks.dashTable, ...listOf(wrapped.flow[45])],
      58: [blocks.fencedDiv],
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
      45: [citations.textual],
      64: [citations.textual],
      91: [...footnoteCall, noteMarker.bracket, citations.group, raw.span],
      92: [raw.tex, raw.escape],
      93: potentialCall,
      94: raw.caret,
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

  function opaqueCloser(finish: (node: Record<string, unknown>, source: string) => void) {
    return function (this: Context, token: Token): undefined {
      this.resume();
      const node = top(this);
      const source = this.sliceSerialize(token);
      sources.set(node, source);
      finish(node, source);
      this.exit(token);
    };
  }

  function citationItems(source: string, textual: boolean): MdCitationItem[] {
    const items = textual ? parseTextualGroup(source) : parseBracketedGroup(source);
    if (items) return items;
    // The construct found the group with the same grammar. Thus this branch does not run.
    const key = scanCiteKey(source, textual ? 0 : 1);
    return key
      ? [{ key: key.key, kind: 'citation', suppressAuthor: key.suppressAuthor, prefix: '', suffix: '' }]
      : [];
  }

  function rawBlockOpener(this: Context, token: Token): undefined {
    const reason: RawBlockReason = state.rawBlockReasons.get(token.start.offset) ?? 'html-block';
    enterNode(this, { type: 'rawBlock', value: '', reason }, token);
    this.buffer();
  }

  function rawBlockCloser(this: Context, token: Token): undefined {
    this.resume();
    top(this).value = this.sliceSerialize(token);
    this.exit(token);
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
      pandocTable: opaqueOpenerTable(),
      pandocTableRow: function (this: Context, token: Token): undefined {
        enterNode(this, { type: 'tableRow', children: [] }, token);
      },
      pandocTableCell: function (this: Context, token: Token): undefined {
        enterNode(this, { type: 'tableCell', children: [] }, token);
      },
      gfmFootnoteDefinition: function (this: Context, token: Token): undefined {
        enterNode(this, { type: 'footnoteDefinition', label: '', children: [] }, token);
        sources.set(top(this), this.sliceSerialize(token));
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
      pandocDisplayMath: opaqueCloser((node, source) => {
        node.value = mathValue(source, true);
      }),
      pandocInlineMath: opaqueCloser((node, source) => {
        node.value = mathValue(source, false);
      }),
      pandocCitationGroup: opaqueCloser((node, source) => {
        node.items = citationItems(source, false);
      }),
      pandocTextualCitation: opaqueCloser((node, source) => {
        node.items = citationItems(source, true);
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

  function opaqueOpenerTable() {
    return function (this: Context, token: Token): undefined {
      enterNode(
        this,
        { type: 'table', align: [], columnWidths: null, children: [] },
        token,
      );
    };
  }
}
