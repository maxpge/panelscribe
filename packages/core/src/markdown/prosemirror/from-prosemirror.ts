// Map ProseMirror JSON to a Markdown tree (docs/M2-DESIGN.md Section 11.5 and docs/M2B-DESIGN.md
// Section 11.2).
//
// The mapper first loads the JSON with the schema. `nodeFromJson` and `checkNode` (./load.ts) do the
// same as `Node.fromJSON` and `Node.check()` of prosemirror-model, but with an explicit stack: thus deep
// nesting does not overflow the call stack (open issue O8). Then the mapper walks the ProseMirror nodes
// with an explicit stack, not recursion. The result has no positions.

import type { Mark, Node as PmNode, Schema } from 'prosemirror-model';
import { ProseMirrorMapError } from '../errors.js';
import { runsToInline } from '../runs.js';
import type {
  MdAlign,
  MdAttributes,
  MdBlock,
  MdCitationItem,
  MdInline,
  MdInlineAtom,
  MdListItem,
  MdRoot,
  MdRun,
  MdTable,
  MdTableRow,
  PmDocJson,
  PmMarkName,
  PmNodeName,
  RawBlockReason,
  RawInlineReason,
  SemanticMark,
} from '../types.js';
import { checkNode, nodeFromJson } from './load.js';
import { commentTextNode, mapperSchema } from './schema.js';
import { childPath, pathArray, type PathLink } from './path.js';
import { copyAttributes, copyCitationItem } from './to-prosemirror.js';

type MapperSchema = Schema<PmNodeName, PmMarkName>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** True if the JSON node loads with the schema and agrees with it. */
function loads(schema: MapperSchema, json: unknown): boolean {
  try {
    checkNode(nodeFromJson(schema, json));
    return true;
  } catch {
    return false;
  }
}

/**
 * Find the path of the node that does not agree with the schema. The function goes down to the first
 * child that does not load. If all children load, the problem is in the node itself.
 */
function findIncorrectPath(schema: MapperSchema, json: unknown): number[] {
  const path: number[] = [];
  let current = json;
  for (;;) {
    const content = isRecord(current) && Array.isArray(current.content) ? current.content : [];
    const next = content.findIndex((child) => !loads(schema, child));
    if (next < 0) return path;
    path.push(next);
    current = content[next];
  }
}

function isStackOverflow(error: unknown): boolean {
  return error instanceof RangeError && /call stack/i.test(error.message);
}

/** Load the JSON with the schema. Throw `ProseMirrorMapError` if it does not agree with the schema. */
function loadDocument(json: unknown): PmNode {
  const schema = mapperSchema();
  if (!isRecord(json) || json.type !== 'doc') {
    throw new ProseMirrorMapError('The ProseMirror JSON is not a node of the type doc.', []);
  }
  try {
    const node = nodeFromJson(schema, json);
    checkNode(node);
    return node;
  } catch (error) {
    if (isStackOverflow(error)) {
      throw new ProseMirrorMapError(
        `The ProseMirror document has too many nested nodes. Error text: ${errorText(error)}`,
        [],
      );
    }
    const path = findIncorrectPath(schema, json);
    throw new ProseMirrorMapError(
      `The ProseMirror document does not agree with the schema at the path [${path.join(', ')}]. ` +
        `Error text: ${errorText(error)}`,
      path,
    );
  }
}

// ---------------------------------------------------------------------------------------
// Inline content
// ---------------------------------------------------------------------------------------

/**
 * Make the semantic marks of a node, in rank order. An atom loses the mark `code`, because only text
 * can be inline code in Markdown.
 */
function semanticMarks(marks: readonly Mark[], atom: boolean): SemanticMark[] {
  const out: SemanticMark[] = [];
  for (const mark of marks) {
    switch (mark.type.name as PmMarkName) {
      case 'link':
        out.push({
          type: 'link',
          url: mark.attrs.href as string,
          title: mark.attrs.title as string | null,
        });
        break;
      case 'bold':
        out.push({ type: 'bold' });
        break;
      case 'code':
        if (!atom) out.push({ type: 'code' });
        break;
      case 'italic':
        out.push({ type: 'italic' });
        break;
      case 'span':
        // An atom keeps its span marks (docs/M2B-DESIGN.md Section 11.2).
        out.push({
          type: 'span',
          attributes: copyAttributes(mark.attrs.attributes as MdAttributes),
        });
        break;
    }
  }
  return out;
}

function attributesOf(value: unknown): MdAttributes | null {
  return value === null || value === undefined ? null : copyAttributes(value as MdAttributes);
}

/** Map an inline atom node to its tree node. */
function atomNode(node: PmNode): MdInlineAtom {
  const attrs = node.attrs;
  switch (node.type.name as PmNodeName) {
    case 'hardBreak':
      return { type: 'break' };
    case 'citation':
      return {
        type: 'citationGroup',
        mode: attrs.mode as 'bracketed' | 'textual',
        items: (attrs.items as MdCitationItem[]).map(copyCitationItem),
      };
    case 'inlineMath':
      return { type: 'inlineMath', value: attrs.latex as string };
    case 'displayMath': {
      const attributes = attributesOf(attrs.attributes);
      return attributes === null
        ? { type: 'displayMath', value: attrs.latex as string }
        : { type: 'displayMath', value: attrs.latex as string, attributes };
    }
    case 'footnoteReference':
      return { type: 'footnoteReference', label: attrs.label as string };
    case 'rawInline':
      return {
        type: 'rawInline',
        value: attrs.value as string,
        reason: attrs.reason as RawInlineReason,
      };
    case 'spanAnchor':
      return {
        type: 'span',
        attributes: copyAttributes(attrs.attributes as MdAttributes),
        children: [],
      };
    case 'commentStart':
      // `inlineContent` adds the comment text to the children.
      return {
        type: 'commentStart',
        attributes: copyAttributes(attrs.attributes as MdAttributes),
        children: [],
      };
    case 'commentEnd':
      return { type: 'commentEnd', attributes: copyAttributes(attrs.attributes as MdAttributes) };
    default:
      // The schema check lets only inline nodes into inline content. Thus this branch cannot occur.
      throw new ProseMirrorMapError(`The node ${node.type.name} is not an inline atom.`, []);
  }
}

/**
 * Map the inline content of a paragraph or a heading. The runs become nodes (Section 9.3). The text
 * of each comment start is a new inline content: the function uses a list of jobs, not recursion.
 */
function inlineContent(node: PmNode): MdInline[] {
  const result: MdInline[] = [];
  const jobs: { node: PmNode; target: MdInline[] }[] = [{ node, target: result }];
  for (let job = jobs.pop(); job !== undefined; job = jobs.pop()) {
    const runs: MdRun[] = [];
    job.node.forEach((child) => {
      if (child.isText) {
        const text = child.text ?? '';
        if (text !== '')
          runs.push({ kind: 'text', text, marks: semanticMarks(child.marks, false) });
        return;
      }
      const atom = atomNode(child);
      if (atom.type === 'commentStart') {
        jobs.push({ node: commentTextNode(child.attrs.content), target: atom.children });
      }
      runs.push({ kind: 'atom', node: atom, marks: semanticMarks(child.marks, true) });
    });
    for (const inline of runsToInline(runs)) job.target.push(inline);
  }
  return result;
}

// ---------------------------------------------------------------------------------------
// Blocks
// ---------------------------------------------------------------------------------------

/** True for an empty paragraph. The mapper removes these (normal form N10). */
function isEmptyParagraph(node: PmNode): boolean {
  return node.type.name === 'paragraph' && node.childCount === 0;
}

/** The value of a reserved slot. The conversion of the task replaces it. */
const PLACEHOLDER: MdBlock = Object.freeze({ type: 'thematicBreak' });

/** A node that waits for its conversion. The result goes to `target[slot]`. */
interface Task {
  node: PmNode;
  target: (MdBlock | MdListItem)[];
  slot: number;
  /** The content indexes from the doc node to the node. */
  path: PathLink;
}

function tableNode(table: PmNode, path: PathLink): MdTable {
  const align: MdAlign[] = [];
  const rows: MdTableRow[] = [];
  table.forEach((row, _offset, rowIndex) => {
    const cells: MdTableRow['children'] = [];
    row.forEach((cell, _cellOffset, cellIndex) => {
      const { colspan, rowspan } = cell.attrs as { colspan: number; rowspan: number };
      if (colspan !== 1 || rowspan !== 1) {
        throw new ProseMirrorMapError(
          'A pipe table cell cannot span two or more columns or rows. Set colspan and rowspan to 1.',
          pathArray(childPath(childPath(path, rowIndex), cellIndex)),
        );
      }
      if (rowIndex === 0) align.push((cell.attrs.align as MdAlign | undefined) ?? null);
      // The schema gives each cell exactly one paragraph.
      const paragraph = cell.firstChild;
      cells.push({
        type: 'tableCell',
        children: paragraph === null ? [] : inlineContent(paragraph),
      });
    });
    rows.push({ type: 'tableRow', children: cells });
  });
  const widths = table.attrs.columnWidths as number[] | null;
  return {
    type: 'table',
    align,
    columnWidths: widths === null ? null : [...widths],
    children: rows,
  };
}

/**
 * Map ProseMirror JSON to a Markdown tree. The result has no positions.
 * Throws `ProseMirrorMapError` if the JSON does not agree with the schema, or if a table cell spans
 * two or more columns or rows.
 */
export function proseMirrorToMdast(doc: PmDocJson): MdRoot {
  const loaded = loadDocument(doc);
  const stack: Task[] = [];

  /** Reserve a slot for each child that the mapper keeps, and put a task on the stack for it. */
  const schedule = (
    parent: PmNode,
    target: (MdBlock | MdListItem)[],
    path: PathLink | null,
  ): void => {
    const kept: [PmNode, number][] = [];
    parent.forEach((child, _offset, index) => {
      if (!isEmptyParagraph(child)) kept.push([child, index]);
    });
    const start = target.length;
    for (let i = 0; i < kept.length; i += 1) target.push(PLACEHOLDER);
    for (let i = kept.length - 1; i >= 0; i -= 1) {
      const [node, index] = kept[i] as [PmNode, number];
      stack.push({ node, target, slot: start + i, path: childPath(path, index) });
    }
  };

  const convert = (task: Task): MdBlock | MdListItem => {
    const { node, path } = task;
    const attrs = node.attrs;
    switch (node.type.name as PmNodeName) {
      case 'paragraph':
        return { type: 'paragraph', children: inlineContent(node) };
      case 'heading': {
        const attributes = attributesOf(attrs.attributes);
        const depth = attrs.level as 1 | 2 | 3 | 4 | 5 | 6;
        const children = inlineContent(node);
        return attributes === null
          ? { type: 'heading', depth, children }
          : { type: 'heading', depth, children, attributes };
      }
      case 'blockquote': {
        const children: MdBlock[] = [];
        schedule(node, children, path);
        return { type: 'blockquote', children };
      }
      case 'div': {
        // A div with only empty paragraphs gives a div with no children (docs/M2B-DESIGN.md 11.2).
        const children: MdBlock[] = [];
        schedule(node, children, path);
        return {
          type: 'div',
          attributes: copyAttributes(attrs.attributes as MdAttributes),
          children,
        };
      }
      case 'bulletList':
      case 'orderedList': {
        const ordered = node.type.name === 'orderedList';
        const children: MdListItem[] = [];
        schedule(node, children, path);
        return {
          type: 'list',
          ordered,
          start: ordered ? (attrs.start as number) : null,
          delimiter: ordered ? (attrs.delimiter as 'period' | 'paren') : null,
          spread: !(attrs.tight as boolean),
          children,
        };
      }
      case 'listItem': {
        const children: MdBlock[] = [];
        schedule(node, children, path);
        return { type: 'listItem', children };
      }
      case 'codeBlock': {
        const language = attrs.language as string | null;
        return {
          type: 'code',
          lang: language === '' ? null : language,
          value: node.textContent,
        };
      }
      case 'horizontalRule':
        return { type: 'thematicBreak' };
      case 'table':
        return tableNode(node, path);
      case 'footnoteDefinition': {
        const children: MdBlock[] = [];
        schedule(node, children, path);
        return { type: 'footnoteDefinition', label: attrs.label as string, children };
      }
      case 'rawBlock':
        return {
          type: 'rawBlock',
          value: attrs.value as string,
          reason: attrs.reason as RawBlockReason,
        };
      default:
        // The schema check lets only block nodes into block content. Thus this branch cannot occur.
        throw new ProseMirrorMapError(
          `The node ${node.type.name} is not a block.`,
          pathArray(path),
        );
    }
  };

  const children: MdBlock[] = [];
  schedule(loaded, children, null);
  for (let task = stack.pop(); task !== undefined; task = stack.pop()) {
    task.target[task.slot] = convert(task);
  }
  return { type: 'root', children };
}
