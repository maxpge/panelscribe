// The check of a tree before a write (docs/M2-DESIGN.md Section 10.11).
//
// Step 1 checks the local rules. Step 2 writes the tree, parses the result and compares the semantic
// trees. Step 3 gives one problem for the first block that is different.

import { isEmptyAttributes, normalizeAttributes } from './attributes.js';
import { MarkdownTreeError } from './errors.js';
import { normalizeTree, type OriginMap } from './normalize.js';
import { childPath, pathArray, type PathLink } from './path.js';
import { parseBody } from './parse.js';
import { semanticOfNormalForm, semanticTree } from './semantic.js';
import { isMathLabel, textMathLabel } from './syntax/attributes.js';
import { isBracedKeyValid, scanBareKey } from './syntax/citation-grammar.js';
import type {
  MarkdownTreeProblem,
  MdAttributes,
  MdBlock,
  MdInline,
  MdRoot,
  SemanticBlock,
  SemanticInline,
  SemanticTree,
} from './types.js';
import { divName, isAttributesInvalid } from './write/attributes.js';
import { writeBlocks } from './write/blocks.js';

type ProblemCode = MarkdownTreeProblem['code'];

/** True if the grammar can read the key: as a bare key (rule C1) or in braces (rule C2). */
export function isKeyWritable(key: string): boolean {
  return scanBareKey(key, 0) === key.length || isBracedKeyValid(key);
}

/** True if a code language can follow a backtick fence (rule B11). */
export function isCodeLanguageValid(lang: string | null): boolean {
  return lang === null || (lang !== '' && !/[\s`{}]/u.test(lang));
}

interface WalkItem {
  node: { type: string; children?: unknown[] };
  path: PathLink | null;
}

/** The class of a comment start and of a comment end (rules CA1 and CA2). */
const COMMENT_CLASS: Record<string, string> = {
  commentStart: 'comment-start',
  commentEnd: 'comment-end',
};

/**
 * The problem of the attributes of a node (docs/M2B-DESIGN.md Section 10.5), or null. Display math
 * needs one label of rule MA1. A comment start and a comment end need their exact class. A span
 * must not have exactly the class of a comment start or of a comment end.
 */
function attributesProblem(node: { type: string; attributes?: unknown }): ProblemCode | null {
  const attributes = node.attributes;
  switch (node.type) {
    case 'heading':
    case 'displayMath':
      if (attributes === undefined) return null;
      break;
    case 'div':
    case 'span':
    case 'commentStart':
    case 'commentEnd':
      break;
    default:
      return null;
  }
  // Rule W26: the name form of a div can have a class with white space of rule AT5.
  if (node.type === 'div' && divName(attributes) !== null) return null;
  if (isAttributesInvalid(attributes)) return 'attributes-invalid';
  const { id, classes, keyValues } = normalizeAttributes(attributes as MdAttributes);
  // Rule N15: empty attributes of a heading or of display math are no attributes.
  if (
    (node.type === 'heading' || node.type === 'displayMath') &&
    isEmptyAttributes({ id, classes, keyValues })
  )
    return null;
  const comment = COMMENT_CLASS[node.type];
  if (comment !== undefined && (classes.length !== 1 || classes[0] !== comment)) {
    return 'attributes-invalid';
  }
  // Rule SP6: a span with exactly one of these classes is a comment anchor, not a span.
  if (
    node.type === 'span' &&
    classes.length === 1 &&
    (classes[0] === COMMENT_CLASS.commentStart || classes[0] === COMMENT_CLASS.commentEnd)
  ) {
    return 'attributes-invalid';
  }
  if (
    node.type === 'displayMath' &&
    (id === null || !isMathLabel(`{#${id}}`) || classes.length > 0 || keyValues.length > 0)
  ) {
    return 'math-label-invalid';
  }
  return null;
}

/**
 * Rules W32 and MA5 for the children of one node: the index of each display math that the next
 * text makes invalid. After a label, the text must start with white space. After display math with
 * no label, the text must not start with a label, because Pandoc reads it as the label.
 */
function mathTextProblems(children: readonly unknown[]): number[] {
  const indexes: number[] = [];
  children.forEach((child, index) => {
    const node = child as { type?: unknown; attributes?: unknown } | null;
    if (node?.type !== 'displayMath') return;
    // The text after the display math: the values of the next text nodes.
    let text = '';
    let next = index + 1;
    for (; ; next += 1) {
      const sibling = children[next] as { type?: unknown; value?: unknown } | undefined;
      if (sibling?.type !== 'text' || typeof sibling.value !== 'string') break;
      text += sibling.value;
    }
    const after = (children[next] as { type?: unknown } | undefined)?.type;
    if (node.attributes !== undefined) {
      if (text !== '' && !/^[ \t\n]/.test(text)) indexes.push(index);
    } else if (textMathLabel(text, after === undefined || after === 'break') !== null) {
      indexes.push(index);
    }
  });
  return indexes;
}

/** Step 1: the local rules. The walk uses an explicit stack. */
function localProblems(tree: MdRoot): MarkdownTreeProblem[] {
  const problems: MarkdownTreeProblem[] = [];
  const stack: WalkItem[] = [{ node: tree, path: null }];
  const add = (code: ProblemCode, path: PathLink | null): void => {
    problems.push({ code, path: pathArray(path) });
  };
  while (stack.length > 0) {
    const item = stack.pop();
    if (item === undefined) break;
    const node = item.node as MdBlock | MdInline | MdRoot;
    switch (node.type) {
      case 'citationGroup':
        if (node.items.length === 0) add('empty-group', item.path);
        if (node.mode === 'textual' && (node.items[0]?.prefix ?? '') !== '')
          add('textual-prefix', item.path);
        if (node.items.some((citation) => !isKeyWritable(citation.key)))
          add('citation-key-invalid', item.path);
        break;
      case 'code':
        if (!isCodeLanguageValid(node.lang)) add('code-language-invalid', item.path);
        break;
      case 'table':
        if (
          node.align.length === 0 ||
          node.children.some((row) => row.children.length > node.align.length)
        ) {
          add('table-shape', item.path);
        }
        break;
      default:
        break;
    }
    const attributes = attributesProblem(node);
    if (attributes !== null) add(attributes, item.path);
    const children = item.node.children;
    if (Array.isArray(children)) {
      for (const index of mathTextProblems(children))
        add('math-label-invalid', childPath(item.path, index));
      for (let index = children.length - 1; index >= 0; index -= 1) {
        const child = children[index] as WalkItem['node'] | undefined;
        if (child !== undefined && typeof child === 'object')
          stack.push({ node: child, path: childPath(item.path, index) });
      }
    }
  }
  return problems.sort((a, b) => comparePaths(a.path, b.path));
}

function comparePaths(a: readonly number[], b: readonly number[]): number {
  for (let index = 0; index < Math.min(a.length, b.length); index += 1) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return a.length - b.length;
}

/** Deep equality of two JSON values. The function uses an explicit stack. */
export function deepEqual(left: unknown, right: unknown): boolean {
  const stack: [unknown, unknown][] = [[left, right]];
  while (stack.length > 0) {
    const pair = stack.pop();
    if (pair === undefined) break;
    const [a, b] = pair;
    if (a === b) continue;
    if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    if (Array.isArray(a) && Array.isArray(b)) {
      if (a.length !== b.length) return false;
      a.forEach((value, index) => stack.push([value, b[index]]));
      continue;
    }
    const aRecord = a as Record<string, unknown>;
    const bRecord = b as Record<string, unknown>;
    const aKeys = Object.keys(aRecord).filter((key) => aRecord[key] !== undefined);
    const bKeys = Object.keys(bRecord).filter((key) => bRecord[key] !== undefined);
    if (aKeys.length !== bKeys.length) return false;
    for (const key of aKeys) {
      if (!Object.prototype.hasOwnProperty.call(bRecord, key)) return false;
      stack.push([aRecord[key], bRecord[key]]);
    }
  }
  return true;
}

/** The first pair of semantic blocks that are different, as deep as the containers agree. */
function firstDifference(
  input: readonly SemanticBlock[],
  output: readonly SemanticBlock[],
): {
  input: SemanticBlock | undefined;
  output: SemanticBlock | undefined;
  parentInput: SemanticBlock | undefined;
} | null {
  let inputs = input;
  let outputs = output;
  let parentInput: SemanticBlock | undefined;
  for (;;) {
    const count = Math.max(inputs.length, outputs.length);
    let index = 0;
    while (index < count && deepEqual(inputs[index], outputs[index])) index += 1;
    if (index >= count) return null;
    const a = inputs[index];
    const b = outputs[index];
    if (a?.kind === 'blockquote' && b?.kind === 'blockquote') {
      parentInput = a;
      inputs = a.children;
      outputs = b.children;
      continue;
    }
    if (a?.kind === 'div' && b?.kind === 'div' && deepEqual(a.attributes, b.attributes)) {
      parentInput = a;
      inputs = a.children;
      outputs = b.children;
      continue;
    }
    if (
      a?.kind === 'list' &&
      b?.kind === 'list' &&
      a.items.length === b.items.length &&
      a.ordered === b.ordered &&
      a.start === b.start &&
      a.delimiter === b.delimiter &&
      a.spread === b.spread
    ) {
      let item = 0;
      while (item < a.items.length && deepEqual(a.items[item], b.items[item])) item += 1;
      parentInput = a;
      inputs = a.items[item] ?? [];
      outputs = b.items[item] ?? [];
      continue;
    }
    return { input: a, output: b, parentInput };
  }
}

/** The problem code of a difference in inline content (step 3). */
function inlineCode(
  input: readonly SemanticInline[],
  output: readonly SemanticInline[],
): ProblemCode {
  let index = 0;
  while (index < input.length && deepEqual(input[index], output[index])) index += 1;
  const item = input[index] ?? input[index - 1];
  switch (item?.kind) {
    case 'citation':
      return 'affix-breaks-group';
    case 'inlineMath':
    case 'displayMath':
      return 'math-tex-invalid';
    case 'raw':
      return 'raw-value-invalid';
    default:
      return 'inline-not-writable';
  }
}

function inlineItems(block: SemanticBlock): SemanticInline[] | null {
  if (block.kind === 'paragraph' || block.kind === 'heading') return block.content;
  if (block.kind === 'table') return block.rows.flat(2);
  return null;
}

/** Step 3: the code of the first difference. */
function differenceCode(
  input: SemanticBlock | undefined,
  output: SemanticBlock | undefined,
): ProblemCode {
  if (input === undefined) return 'block-not-writable';
  if (input.kind === 'raw') return 'raw-value-invalid';
  if (output === undefined || input.kind !== output.kind) return 'block-not-writable';
  if (input.kind === 'heading' && output.kind === 'heading' && input.depth !== output.depth) {
    return 'block-not-writable';
  }
  if (input.kind === 'table' && output.kind === 'table') {
    const sameShape =
      deepEqual(input.align, output.align) &&
      deepEqual(input.columnWidths, output.columnWidths) &&
      input.rows.length === output.rows.length &&
      input.rows.every((row, index) => row.length === output.rows[index]?.length);
    if (!sameShape) return 'block-not-writable';
  }
  const inputItems = inlineItems(input);
  const outputItems = inlineItems(output);
  if (inputItems === null || outputItems === null) return 'block-not-writable';
  return inlineCode(inputItems, outputItems);
}

/** Steps 2 and 3: write, parse and compare. Also gives the written text. */
function roundTrip(tree: MdRoot): { problems: MarkdownTreeProblem[]; text: string } {
  const origins: OriginMap = new WeakMap();
  const normal = normalizeTree(tree, origins);
  const blockOf = new Map<SemanticBlock, MdBlock>();
  const before: SemanticTree = semanticOfNormalForm(normal, (block, semantic) =>
    blockOf.set(semantic, block),
  );
  const text = writeBlocks(normal);
  const after = semanticTree(parseBody(text));
  if (deepEqual(before, after)) return { problems: [], text };
  let difference = firstDifference(before.blocks, after.blocks);
  if (difference === null) {
    const count = Math.max(before.footnotes.length, after.footnotes.length);
    for (let index = 0; index < count && difference === null; index += 1) {
      difference = firstDifference(before.footnotes[index] ?? [], after.footnotes[index] ?? []);
      if (
        difference !== null &&
        difference.input === undefined &&
        difference.parentInput === undefined
      ) {
        // A missing footnote: give the path of its first block, if it has one.
        const first = before.footnotes[index]?.[0];
        if (first !== undefined)
          difference = { input: first, output: undefined, parentInput: undefined };
      }
    }
  }
  const code = differenceCode(difference?.input, difference?.output);
  const semantic = difference?.input ?? difference?.parentInput;
  const block = semantic === undefined ? undefined : blockOf.get(semantic);
  const path = block === undefined ? [] : pathArray(origins.get(block) ?? null);
  return { problems: [{ code, path }], text };
}

/** Find the problems that stop a correct write (Section 10.11). */
export function checkTree(tree: MdRoot): MarkdownTreeProblem[] {
  const local = localProblems(tree);
  if (local.length > 0) return local;
  return roundTrip(tree).problems;
}

/** Check the tree, then write it. Throws `MarkdownTreeError` if the check finds problems. */
export function writeChecked(tree: MdRoot): string {
  const local = localProblems(tree);
  if (local.length > 0) throw new MarkdownTreeError(local);
  const { problems, text } = roundTrip(tree);
  if (problems.length > 0) throw new MarkdownTreeError(problems);
  return text;
}
