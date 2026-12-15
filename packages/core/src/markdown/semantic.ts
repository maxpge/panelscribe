// The semantic tree (docs/M2-DESIGN.md Section 9.2).
//
// The round-trip tests compare semantic trees. The function uses an explicit stack, not recursion.

import { copyAttributes } from './attributes.js';
import { normalizeTree, type OriginMap } from './normalize.js';
import { inlineToRuns } from './runs.js';
import type {
  MdBlock,
  MdInline,
  MdRoot,
  SemanticBlock,
  SemanticInline,
  SemanticMark,
  SemanticTree,
} from './types.js';

function copyMarks(marks: readonly SemanticMark[]): SemanticMark[] {
  return marks.map((mark): SemanticMark => {
    switch (mark.type) {
      case 'link':
        return { type: 'link', url: mark.url, title: mark.title };
      case 'span':
        return { type: 'span', attributes: copyAttributes(mark.attributes) };
      default:
        return { type: mark.type };
    }
  });
}

/**
 * Make the semantic inline items of inline content in normal form. The text of a comment start is
 * a new inline content: the function uses a list of jobs, not recursion.
 */
function semanticInline(
  children: MdInline[],
  numbers: ReadonlyMap<string, number>,
): SemanticInline[] {
  const result: SemanticInline[] = [];
  const jobs: { children: MdInline[]; items: SemanticInline[] }[] = [{ children, items: result }];
  for (let job = jobs.pop(); job !== undefined; job = jobs.pop()) {
    semanticRuns(job.children, job.items, numbers, (content, items) =>
      jobs.push({ children: content, items }),
    );
  }
  return result;
}

/** The semantic items of one inline content. `addJob` gets the text of each comment start. */
function semanticRuns(
  children: MdInline[],
  items: SemanticInline[],
  numbers: ReadonlyMap<string, number>,
  addJob: (children: MdInline[], items: SemanticInline[]) => void,
): void {
  for (const run of inlineToRuns(children)) {
    const marks = copyMarks(run.marks);
    if (run.kind === 'text') {
      items.push({ kind: 'text', text: run.text, marks });
      continue;
    }
    const node = run.node;
    switch (node.type) {
      case 'break':
        items.push({ kind: 'break', marks });
        break;
      case 'inlineMath':
        items.push({ kind: 'inlineMath', tex: node.value, marks });
        break;
      case 'displayMath':
        items.push(
          node.attributes === undefined
            ? { kind: 'displayMath', tex: node.value, marks }
            : {
                kind: 'displayMath',
                tex: node.value,
                attributes: copyAttributes(node.attributes),
                marks,
              },
        );
        break;
      case 'span':
        items.push({ kind: 'spanAnchor', attributes: copyAttributes(node.attributes), marks });
        break;
      case 'commentStart': {
        const content: SemanticInline[] = [];
        items.push({
          kind: 'commentStart',
          attributes: copyAttributes(node.attributes),
          content,
          marks,
        });
        addJob(node.children, content);
        break;
      }
      case 'commentEnd':
        items.push({ kind: 'commentEnd', attributes: copyAttributes(node.attributes), marks });
        break;
      case 'citationGroup':
        items.push({
          kind: 'citation',
          mode: node.mode,
          items: node.items.map((item) => ({ ...item })),
          marks,
        });
        break;
      case 'footnoteReference':
        items.push({ kind: 'footnote', number: numbers.get(node.label) ?? 0, marks });
        break;
      case 'rawInline':
        items.push({ kind: 'raw', value: node.value, reason: node.reason, marks });
        break;
      default:
        // A node type that this version does not know has no semantic item.
        break;
    }
  }
}

function greatestCommonDivisor(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y > 0) {
    const rest = x % y;
    x = y;
    y = rest;
  }
  return x;
}

/** The column widths divided by their greatest common divisor. */
function reducedWidths(widths: readonly number[] | null): number[] | null {
  if (widths === null) return null;
  const divisor = widths.reduce((value, width) => greatestCommonDivisor(value, width), 0);
  return divisor > 0 ? widths.map((width) => width / divisor) : [...widths];
}

interface Job {
  blocks: readonly MdBlock[];
  target: SemanticBlock[];
}

/** Make the semantic blocks of a list of blocks. The function uses an explicit stack. */
function semanticBlocks(
  blocks: readonly MdBlock[],
  numbers: ReadonlyMap<string, number>,
  onBlock?: (block: MdBlock, semantic: SemanticBlock) => void,
): SemanticBlock[] {
  const result: SemanticBlock[] = [];
  const stack: Job[] = [{ blocks, target: result }];
  while (stack.length > 0) {
    const job = stack.pop();
    if (job === undefined) break;
    for (const block of job.blocks) {
      let semantic: SemanticBlock | null = null;
      switch (block.type) {
        case 'paragraph':
          semantic = { kind: 'paragraph', content: semanticInline(block.children, numbers) };
          break;
        case 'heading':
          semantic = {
            kind: 'heading',
            depth: block.depth,
            content: semanticInline(block.children, numbers),
          };
          if (block.attributes !== undefined) {
            semantic.attributes = copyAttributes(block.attributes);
          }
          break;
        case 'div': {
          const children: SemanticBlock[] = [];
          semantic = { kind: 'div', attributes: copyAttributes(block.attributes), children };
          stack.push({ blocks: block.children, target: children });
          break;
        }
        case 'thematicBreak':
          semantic = { kind: 'thematicBreak' };
          break;
        case 'blockquote': {
          const children: SemanticBlock[] = [];
          semantic = { kind: 'blockquote', children };
          stack.push({ blocks: block.children, target: children });
          break;
        }
        case 'list': {
          const items: SemanticBlock[][] = block.children.map(() => []);
          semantic = {
            kind: 'list',
            ordered: block.ordered,
            start: block.start,
            delimiter: block.delimiter,
            spread: block.spread,
            items,
          };
          block.children.forEach((item, index) => {
            const target = items[index];
            if (target) stack.push({ blocks: item.children, target });
          });
          break;
        }
        case 'code':
          semantic = { kind: 'code', lang: block.lang, value: block.value };
          break;
        case 'table':
          semantic = {
            kind: 'table',
            align: [...block.align],
            columnWidths: reducedWidths(block.columnWidths),
            rows: block.children.map((row) =>
              row.children.map((cell) => semanticInline(cell.children, numbers)),
            ),
          };
          break;
        case 'rawBlock':
          semantic = { kind: 'raw', value: block.value, reason: block.reason };
          break;
        default:
          // Footnote definitions go into `footnotes`. A type that this version does not know has no item.
          break;
      }
      if (semantic !== null) {
        job.target.push(semantic);
        onBlock?.(block, semantic);
      }
    }
  }
  return result;
}

/** The semantic tree of a tree that is already in normal form. */
export function semanticOfNormalForm(
  normal: MdRoot,
  onBlock?: (block: MdBlock, semantic: SemanticBlock) => void,
): SemanticTree {
  const numbers = new Map<string, number>();
  const definitions: MdBlock[] = [];
  for (const block of normal.children) {
    if (block.type !== 'footnoteDefinition') continue;
    definitions.push(block);
    const number = Number(block.label);
    if (Number.isInteger(number) && number > 0 && !numbers.has(block.label))
      numbers.set(block.label, number);
  }
  const blocks = semanticBlocks(
    normal.children.filter((block) => block.type !== 'footnoteDefinition'),
    numbers,
    onBlock,
  );
  const footnotes = definitions.map((definition) =>
    definition.type === 'footnoteDefinition'
      ? semanticBlocks(definition.children, numbers, onBlock)
      : [],
  );
  return { blocks, footnotes };
}

/** Make the tree that the round-trip tests compare (Section 9.2). */
export function semanticTree(tree: MdRoot, origins?: OriginMap): SemanticTree {
  return semanticOfNormalForm(normalizeTree(tree, origins));
}
