// The ProseMirror schema of the Markdown mapper (docs/M2-DESIGN.md Section 11.2 and Section 11.3).
//
// The node names and the mark names are the names of Tiptap v3 (StarterKit, the table extension and the
// Mathematics extension). M3 uses this schema as the reference for the editor schema (Section 11.6).
// The schema uses no DOM: it has no `toDOM` and no `parseDOM`. M3 adds them in the editor.

import {
  Schema,
  type AttributeSpec,
  type MarkSpec,
  type NodeSpec,
  type SchemaSpec,
} from 'prosemirror-model';
import { RAW_BLOCK_REASONS, RAW_INLINE_REASONS } from '../types.js';
import type { MdAttributes, MdCitationItem, PmMarkName, PmNodeName } from '../types.js';

// ---------------------------------------------------------------------------------------
// Attribute checks
// ---------------------------------------------------------------------------------------

/** Make the error that an attribute check gives. `Node.check()` and `Node.fromJSON()` throw it. */
function attributeError(node: string, attribute: string, expected: string): RangeError {
  return new RangeError(`The attribute ${attribute} of ${node} must be ${expected}.`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isInteger(value: unknown, minimum: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum;
}

function isString(value: unknown): value is string {
  return typeof value === 'string';
}

function isStringOrNull(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

/** True for a valid Pandoc attribute block (`MdAttributes`). */
function isMdAttributes(value: unknown): value is MdAttributes {
  if (!isRecord(value)) return false;
  if (!isStringOrNull(value.id)) return false;
  if (!Array.isArray(value.classes) || !value.classes.every(isString)) return false;
  if (!Array.isArray(value.keyValues)) return false;
  return value.keyValues.every(
    (pair) => Array.isArray(pair) && pair.length === 2 && isString(pair[0]) && isString(pair[1]),
  );
}

/** True for a valid citation item (`MdCitationItem`). */
function isMdCitationItem(value: unknown): value is MdCitationItem {
  return (
    isRecord(value) &&
    isString(value.key) &&
    (value.kind === 'citation' || value.kind === 'reference') &&
    typeof value.suppressAuthor === 'boolean' &&
    isString(value.prefix) &&
    isString(value.suffix)
  );
}

/** Make an attribute spec with a default value and a check function. */
function attr(
  node: string,
  name: string,
  defaultValue: unknown,
  expected: string,
  test: (value: unknown) => boolean,
): AttributeSpec {
  return {
    default: defaultValue,
    validate: (value: unknown) => {
      if (!test(value)) throw attributeError(node, name, expected);
    },
  };
}

function oneOf(values: readonly unknown[]): (value: unknown) => boolean {
  return (value) => values.includes(value);
}

const ALIGN_VALUES = [null, 'left', 'right', 'center'] as const;

/** The attributes of `tableHeader` and `tableCell`. They are the attributes of the Tiptap table cells and `align`. */
function cellAttrs(node: string): Record<string, AttributeSpec> {
  return {
    colspan: attr(node, 'colspan', 1, 'an integer of 1 or more', (v) => isInteger(v, 1)),
    rowspan: attr(node, 'rowspan', 1, 'an integer of 1 or more', (v) => isInteger(v, 1)),
    colwidth: attr(
      node,
      'colwidth',
      null,
      'null or a list of numbers',
      (v) => v === null || (Array.isArray(v) && v.every((n) => typeof n === 'number')),
    ),
    align: attr(node, 'align', null, 'null, "left", "right" or "center"', oneOf(ALIGN_VALUES)),
  };
}

function attributesAttr(node: string): AttributeSpec {
  return attr(
    node,
    'attributes',
    null,
    'null or a Pandoc attribute block',
    (v) => v === null || isMdAttributes(v),
  );
}

function stringAttr(node: string, name: string, defaultValue: string): AttributeSpec {
  return attr(node, name, defaultValue, 'a string', isString);
}

function booleanAttr(node: string, name: string, defaultValue: boolean): AttributeSpec {
  return attr(node, name, defaultValue, 'true or false', (v) => typeof v === 'boolean');
}

// ---------------------------------------------------------------------------------------
// Nodes and marks
// ---------------------------------------------------------------------------------------

/**
 * The node specs, in schema order. The first block node in the `block` group is `paragraph`. Thus
 * ProseMirror makes a paragraph where it must fill a block.
 */
const NODES: Record<PmNodeName, NodeSpec> = {
  doc: { content: 'block+' },
  paragraph: { group: 'block', content: 'inline*' },
  heading: {
    group: 'block',
    content: 'inline*',
    defining: true,
    attrs: {
      level: attr(
        'heading',
        'level',
        1,
        'an integer from 1 to 6',
        (v) => isInteger(v, 1) && v <= 6,
      ),
      attributes: attributesAttr('heading'),
    },
  },
  blockquote: { group: 'block', content: 'block+', defining: true },
  bulletList: {
    group: 'block list',
    content: 'listItem+',
    attrs: { tight: booleanAttr('bulletList', 'tight', true) },
  },
  orderedList: {
    group: 'block list',
    content: 'listItem+',
    attrs: {
      start: attr('orderedList', 'start', 1, 'an integer of 0 or more', (v) => isInteger(v, 0)),
      delimiter: attr(
        'orderedList',
        'delimiter',
        'period',
        '"period" or "paren"',
        oneOf(['period', 'paren']),
      ),
      tight: booleanAttr('orderedList', 'tight', true),
    },
  },
  listItem: { content: 'paragraph block*', defining: true },
  codeBlock: {
    group: 'block',
    content: 'text*',
    marks: '',
    code: true,
    defining: true,
    attrs: {
      language: attr('codeBlock', 'language', null, 'null or a string', isStringOrNull),
    },
  },
  horizontalRule: { group: 'block' },
  table: {
    group: 'block',
    content: 'tableRow+',
    tableRole: 'table',
    isolating: true,
    attrs: {
      columnWidths: attr(
        'table',
        'columnWidths',
        null,
        'null or a list of integers of 1 or more',
        (v) => v === null || (Array.isArray(v) && v.every((n) => isInteger(n, 1))),
      ),
    },
  },
  tableRow: { content: '(tableCell | tableHeader)*', tableRole: 'row' },
  tableHeader: {
    content: 'paragraph',
    tableRole: 'header_cell',
    isolating: true,
    attrs: cellAttrs('tableHeader'),
  },
  tableCell: {
    content: 'paragraph',
    tableRole: 'cell',
    isolating: true,
    attrs: cellAttrs('tableCell'),
  },
  footnoteDefinition: {
    group: 'block',
    content: 'block*',
    defining: true,
    isolating: true,
    attrs: { label: stringAttr('footnoteDefinition', 'label', '') },
  },
  rawBlock: {
    group: 'block',
    atom: true,
    attrs: {
      value: stringAttr('rawBlock', 'value', ''),
      reason: attr(
        'rawBlock',
        'reason',
        'html-block',
        'a raw block reason',
        oneOf(RAW_BLOCK_REASONS),
      ),
    },
  },
  text: { group: 'inline' },
  hardBreak: { group: 'inline', inline: true, selectable: false },
  citation: {
    group: 'inline',
    inline: true,
    atom: true,
    attrs: {
      mode: attr(
        'citation',
        'mode',
        'bracketed',
        '"bracketed" or "textual"',
        oneOf(['bracketed', 'textual']),
      ),
      items: attr(
        'citation',
        'items',
        Object.freeze([]),
        'a list of citation items',
        (v) => Array.isArray(v) && v.every(isMdCitationItem),
      ),
    },
  },
  inlineMath: {
    group: 'inline',
    inline: true,
    atom: true,
    attrs: { latex: stringAttr('inlineMath', 'latex', '') },
  },
  displayMath: {
    group: 'inline',
    inline: true,
    atom: true,
    attrs: {
      latex: stringAttr('displayMath', 'latex', ''),
      attributes: attributesAttr('displayMath'),
    },
  },
  footnoteReference: {
    group: 'inline',
    inline: true,
    atom: true,
    attrs: { label: stringAttr('footnoteReference', 'label', '') },
  },
  rawInline: {
    group: 'inline',
    inline: true,
    atom: true,
    attrs: {
      value: stringAttr('rawInline', 'value', ''),
      reason: attr(
        'rawInline',
        'reason',
        'html-inline',
        'a raw inline reason',
        oneOf(RAW_INLINE_REASONS),
      ),
    },
  },
};

/**
 * The mark specs. The order is the mark rank: link, bold, code, italic (the order of the Tiptap v3
 * StarterKit schema). M2b adds new marks at the end, so the rank of these marks does not change.
 */
const MARKS: Record<PmMarkName, MarkSpec> = {
  link: {
    inclusive: false,
    attrs: {
      href: { validate: 'string' },
      title: attr('link', 'title', null, 'null or a string', isStringOrNull),
    },
  },
  bold: {},
  code: {},
  italic: {},
};

/** The node names in schema order. */
export const PM_NODE_NAMES: readonly PmNodeName[] = Object.freeze(
  Object.keys(NODES) as PmNodeName[],
);

/** The mark names in rank order. */
export const PM_MARK_NAMES: readonly PmMarkName[] = Object.freeze(
  Object.keys(MARKS) as PmMarkName[],
);

/**
 * The ProseMirror schema spec of the Markdown mapper. M3 compares the Tiptap schema with this spec.
 * Do not change the objects of the spec. To change a node spec (for example, to add `toDOM`), make a copy.
 */
export const proseMirrorSchemaSpec: Readonly<SchemaSpec<PmNodeName, PmMarkName>> = Object.freeze({
  nodes: NODES,
  marks: MARKS,
  topNode: 'doc',
});

/** Make a new `Schema` of prosemirror-model from `proseMirrorSchemaSpec`. */
export function createProseMirrorSchema(): Schema<PmNodeName, PmMarkName> {
  return new Schema<PmNodeName, PmMarkName>(proseMirrorSchemaSpec);
}

let sharedSchema: Schema<PmNodeName, PmMarkName> | null = null;

/** The schema that the mapper uses. The function makes it at the first call. The schema does not change. */
export function mapperSchema(): Schema<PmNodeName, PmMarkName> {
  sharedSchema ??= createProseMirrorSchema();
  return sharedSchema;
}
