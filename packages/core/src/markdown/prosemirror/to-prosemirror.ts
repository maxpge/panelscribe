// Map a Markdown tree to ProseMirror JSON (docs/M2-DESIGN.md Section 11.4 and docs/M2B-DESIGN.md
// Section 11.2).
//
// The mapper uses an explicit stack, not recursion, for the blocks and for the text of comment
// starts. Thus deep nesting does not overflow the call stack in this module. Inline content is a
// flat list of runs (Section 9.3).

import { sameAttributes } from '../attributes.js';
import { MarkdownTreeError, ProseMirrorMapError } from '../errors.js';
import { normalizeMarkdownTree } from '../index.js';
import { inlineToRuns } from '../runs.js';
import { childPath, pathArray, type PathLink } from './path.js';
import type {
  MdAttributes,
  MdBlock,
  MdCitationItem,
  MdInline,
  MdInlineAtom,
  MdListItem,
  MdRoot,
  MdTable,
  PmDocJson,
  PmMarkJson,
  PmMarkName,
  PmNodeJson,
  SemanticMark,
} from '../types.js';

/**
 * The rank of each mark in the schema. The mapper writes the marks of a node in this order. The
 * sort is stable, thus the span marks keep their order from the outside to the inside (rule N19).
 */
const MARK_RANK: Readonly<Record<PmMarkName, number>> = {
  link: 0,
  bold: 1,
  code: 2,
  italic: 3,
  span: 4,
};

/** Copy a Pandoc attribute block. The JSON then shares no object with the tree. */
export function copyAttributes(attributes: MdAttributes): MdAttributes {
  return {
    id: attributes.id,
    classes: [...attributes.classes],
    keyValues: attributes.keyValues.map(([key, value]): [string, string] => [key, value]),
  };
}

/** Copy a citation item with only the fields of `MdCitationItem`. */
export function copyCitationItem(item: MdCitationItem): MdCitationItem {
  return {
    key: item.key,
    kind: item.kind,
    suppressAuthor: item.suppressAuthor,
    prefix: item.prefix,
    suffix: item.suffix,
  };
}

function markJson(mark: SemanticMark): PmMarkJson {
  switch (mark.type) {
    case 'link':
      return { type: 'link', attrs: { href: mark.url, title: mark.title } };
    case 'span':
      return { type: 'span', attrs: { attributes: copyAttributes(mark.attributes) } };
    default:
      return { type: mark.type };
  }
}

/** Make the JSON marks of a run, in rank order. */
function marksJson(marks: readonly SemanticMark[]): PmMarkJson[] {
  return [...marks].sort((a, b) => MARK_RANK[a.type] - MARK_RANK[b.type]).map(markJson);
}

function sameMark(mark: PmMarkJson, other: PmMarkJson | undefined): boolean {
  if (other === undefined || other.type !== mark.type) return false;
  if (mark.type === 'link' && other.type === 'link') {
    return mark.attrs.href === other.attrs.href && mark.attrs.title === other.attrs.title;
  }
  if (mark.type === 'span' && other.type === 'span') {
    return sameAttributes(mark.attrs.attributes, other.attrs.attributes);
  }
  return true;
}

function sameMarks(a: readonly PmMarkJson[] | undefined, b: readonly PmMarkJson[]): boolean {
  const left = a ?? [];
  if (left.length !== b.length) return false;
  return left.every((mark, index) => sameMark(mark, b[index]));
}

/**
 * Add the JSON of the text of a comment start to the list of jobs. The JSON array `content` gets
 * the nodes later. Thus nested comments do not use recursion.
 */
type AddCommentJob = (children: MdInline[], content: PmNodeJson[]) => void;

/** Map an inline atom to its ProseMirror node, with no marks. */
function atomJson(node: MdInlineAtom, path: PathLink | null, addJob: AddCommentJob): PmNodeJson {
  switch (node.type) {
    case 'break':
      return { type: 'hardBreak' };
    case 'inlineMath':
      return { type: 'inlineMath', attrs: { latex: node.value } };
    case 'displayMath':
      return {
        type: 'displayMath',
        attrs: {
          latex: node.value,
          attributes: node.attributes === undefined ? null : copyAttributes(node.attributes),
        },
      };
    case 'citationGroup':
      return {
        type: 'citation',
        attrs: { mode: node.mode, items: node.items.map(copyCitationItem) },
      };
    case 'footnoteReference':
      return { type: 'footnoteReference', attrs: { label: node.label } };
    case 'rawInline':
      return { type: 'rawInline', attrs: { value: node.value, reason: node.reason } };
    case 'span':
      // Rule N16: a span with no content is an atom.
      return { type: 'spanAnchor', attrs: { attributes: copyAttributes(node.attributes) } };
    case 'commentStart': {
      const content: PmNodeJson[] = [];
      addJob(node.children, content);
      return {
        type: 'commentStart',
        attrs: { attributes: copyAttributes(node.attributes), content },
      };
    }
    case 'commentEnd':
      return { type: 'commentEnd', attrs: { attributes: copyAttributes(node.attributes) } };
    default:
      throw unknownNode((node as { type: unknown }).type, path);
  }
}

function unknownNode(type: unknown, path: PathLink | null): ProseMirrorMapError {
  return new ProseMirrorMapError(
    `The tree has a node of the type ${String(type)}. The ProseMirror schema has no node for this type.`,
    pathArray(path),
  );
}

/**
 * Map inline content to ProseMirror inline nodes. Each run becomes one node with the marks of the run.
 * Adjacent text nodes with the same marks become one node, as in `Node.toJSON()`. The text of a
 * comment start becomes the attribute `content` of its node (docs/M2B-DESIGN.md Section 11.2).
 */
function inlineJson(children: MdInline[], path: PathLink | null): PmNodeJson[] {
  const result: PmNodeJson[] = [];
  const jobs: { children: MdInline[]; out: PmNodeJson[] }[] = [{ children, out: result }];
  const addJob: AddCommentJob = (content, out) => jobs.push({ children: content, out });
  for (let job = jobs.pop(); job !== undefined; job = jobs.pop()) {
    const out = job.out;
    for (const run of inlineToRuns(job.children)) {
      const marks = marksJson(run.marks);
      if (run.kind === 'text') {
        if (run.text === '') continue;
        const last = out.at(-1);
        if (last?.type === 'text' && sameMarks(last.marks, marks)) {
          last.text = `${last.text ?? ''}${run.text}`;
          continue;
        }
        out.push(withMarks({ type: 'text', text: run.text }, marks));
      } else {
        out.push(withMarks(atomJson(run.node, path, addJob), marks));
      }
    }
  }
  return result;
}

function withMarks(node: PmNodeJson, marks: PmMarkJson[]): PmNodeJson {
  if (marks.length > 0) node.marks = marks;
  return node;
}

/** Make a node with the inline content. A node with no content has no `content` field. */
function withInline(node: PmNodeJson, children: MdInline[], path: PathLink | null): PmNodeJson {
  const content = inlineJson(children, path);
  if (content.length > 0) node.content = content;
  return node;
}

const EMPTY_PARAGRAPH: Readonly<PmNodeJson> = Object.freeze({ type: 'paragraph' });

function emptyParagraph(): PmNodeJson {
  return { ...EMPTY_PARAGRAPH };
}

/** A block or a list item that waits for its conversion. The result goes to `target[slot]`. */
interface Task {
  node: MdBlock | MdListItem;
  target: PmNodeJson[];
  slot: number;
  path: PathLink;
}

/**
 * The blocks that the mapper keeps: a list with no items has no content and no ProseMirror form.
 * The function gives each kept block with its index in the tree.
 */
function keptBlocks<T extends MdBlock | MdListItem>(children: readonly T[]): [T, number][] {
  const kept: [T, number][] = [];
  children.forEach((child, index) => {
    if (child.type === 'list' && child.children.length === 0) return;
    kept.push([child, index]);
  });
  return kept;
}

function tableJson(table: MdTable, path: PathLink): PmNodeJson {
  const columns = table.align.length;
  if (columns === 0 || table.children.length === 0) {
    throw new MarkdownTreeError([{ code: 'table-shape', path: pathArray(path) }]);
  }
  const rows = table.children.map((row, rowIndex): PmNodeJson => {
    const cellType = rowIndex === 0 ? 'tableHeader' : 'tableCell';
    const cells = row.children.map((cell, cellIndex): PmNodeJson => {
      const cellPath = childPath(childPath(path, rowIndex), cellIndex);
      return {
        type: cellType,
        attrs: { colspan: 1, rowspan: 1, colwidth: null, align: table.align[cellIndex] ?? null },
        content: [withInline({ type: 'paragraph' }, cell.children, cellPath)],
      };
    });
    const json: PmNodeJson = { type: 'tableRow' };
    if (cells.length > 0) json.content = cells;
    return json;
  });
  return {
    type: 'table',
    attrs: { columnWidths: table.columnWidths === null ? null : [...table.columnWidths] },
    content: rows,
  };
}

/**
 * Map a tree to ProseMirror JSON. The function calls `normalizeMarkdownTree` first.
 * Throws `MarkdownTreeError` with the problem `table-shape` for a table with no rows or no columns.
 * Throws `ProseMirrorMapError` for a node type that the schema does not know.
 */
export function mdastToProseMirror(tree: MdRoot): PmDocJson {
  const root = normalizeMarkdownTree(tree);
  const stack: Task[] = [];

  /** Reserve one slot in `target` for each block, and put a task for each block on the stack. */
  const schedule = (
    blocks: readonly [MdBlock | MdListItem, number][],
    target: PmNodeJson[],
    path: PathLink | null,
  ): void => {
    const start = target.length;
    for (let i = 0; i < blocks.length; i += 1) target.push(EMPTY_PARAGRAPH);
    for (let i = blocks.length - 1; i >= 0; i -= 1) {
      const [node, index] = blocks[i] as [MdBlock | MdListItem, number];
      stack.push({ node, target, slot: start + i, path: childPath(path, index) });
    }
  };

  /** Make a container node. Its children go on the stack. */
  const container = (
    node: PmNodeJson,
    children: readonly [MdBlock | MdListItem, number][],
    path: PathLink,
    firstContent: PmNodeJson[] = [],
  ): PmNodeJson => {
    const content = firstContent;
    schedule(children, content, path);
    if (content.length > 0) node.content = content;
    return node;
  };

  const convert = (task: Task): PmNodeJson => {
    const { node, path } = task;
    switch (node.type) {
      case 'paragraph':
        return withInline({ type: 'paragraph' }, node.children, path);
      case 'heading':
        return withInline(
          {
            type: 'heading',
            attrs: {
              level: node.depth,
              attributes: node.attributes === undefined ? null : copyAttributes(node.attributes),
            },
          },
          node.children,
          path,
        );
      case 'thematicBreak':
        return { type: 'horizontalRule' };
      case 'div': {
        const kept = keptBlocks(node.children);
        // The schema needs one or more blocks. An empty paragraph keeps a div with no blocks.
        return container(
          { type: 'div', attrs: { attributes: copyAttributes(node.attributes) } },
          kept,
          path,
          kept.length === 0 ? [emptyParagraph()] : [],
        );
      }
      case 'blockquote': {
        const kept = keptBlocks(node.children);
        // The schema needs one or more blocks. An empty paragraph keeps an empty block quote.
        return container(
          { type: 'blockquote' },
          kept,
          path,
          kept.length === 0 ? [emptyParagraph()] : [],
        );
      }
      case 'list': {
        const tight = !node.spread;
        const json: PmNodeJson = node.ordered
          ? {
              type: 'orderedList',
              attrs: { start: node.start ?? 1, delimiter: node.delimiter ?? 'period', tight },
            }
          : { type: 'bulletList', attrs: { tight } };
        return container(json, keptBlocks(node.children), path);
      }
      case 'listItem': {
        const kept = keptBlocks(node.children);
        // The schema needs a paragraph first. The inverse map removes this empty paragraph.
        const first = kept[0]?.[0];
        const prefix = first?.type === 'paragraph' ? [] : [emptyParagraph()];
        return container({ type: 'listItem' }, kept, path, prefix);
      }
      case 'code': {
        const json: PmNodeJson = { type: 'codeBlock', attrs: { language: node.lang } };
        if (node.value !== '') json.content = [{ type: 'text', text: node.value }];
        return json;
      }
      case 'table':
        return tableJson(node, path);
      case 'footnoteDefinition':
        return container(
          { type: 'footnoteDefinition', attrs: { label: node.label } },
          keptBlocks(node.children),
          path,
        );
      case 'rawBlock':
        return { type: 'rawBlock', attrs: { value: node.value, reason: node.reason } };
      default:
        throw unknownNode((node as { type: unknown }).type, path);
    }
  };

  const content: PmNodeJson[] = [];
  schedule(keptBlocks(root.children), content, null);
  for (let task = stack.pop(); task !== undefined; task = stack.pop()) {
    task.target[task.slot] = convert(task);
  }
  // The schema needs one or more blocks. A tree with no blocks gives one empty paragraph.
  if (content.length === 0) content.push(emptyParagraph());
  return { type: 'doc', content };
}
