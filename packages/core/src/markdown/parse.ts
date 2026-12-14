// The parser and the post-pass (docs/M2-DESIGN.md Sections 7.1 and 7.11).

import { fromMarkdown } from 'mdast-util-from-markdown';
import { pandocFromMarkdown, pandocSyntax, type SourceRecord } from './syntax/index.js';
import { htmlTagAt, isMathEnvironment, isPandocBlockTag } from './syntax/raw.js';
import { createParseState, type ParseState } from './syntax/state.js';
import { fenceLanguage } from './syntax/wrap.js';
import { normalizeText } from './text.js';
import type { MdPosition, MdRoot, RawInlineReason } from './types.js';

/** The greatest number of parses for one text (rule M6: constructs with no closing line). */
const MAX_PASSES = 8;

/** A node of the tree during the post-pass. */
interface Node {
  type: string;
  children?: Node[];
  position?: MdPosition;
  value?: string;
  [key: string]: unknown;
}

/** Parse body text: normalize it, then parse it. */
export function parseBody(body: string): MdRoot {
  return parseNormalized(normalizeText(body).text);
}

/** Parse normalized text. Positions refer to the text. */
export function parseNormalized(text: string): MdRoot {
  const disabled = new Set<number>();
  for (let pass = 1; ; pass += 1) {
    const state = createParseState(text, disabled);
    const sources: SourceRecord = new WeakMap();
    const tree = fromMarkdown(text, {
      extensions: [pandocSyntax(state)],
      mdastExtensions: [pandocFromMarkdown(state, sources)],
    }) as unknown as Node;
    const fresh = [...state.unclosed].filter((offset) => !disabled.has(offset));
    if (fresh.length === 0 || pass >= MAX_PASSES) {
      postPass(tree, state, sources);
      return tree as unknown as MdRoot;
    }
    for (const offset of fresh) disabled.add(offset);
  }
}

// ---------------------------------------------------------------------------------------
// Post-pass
// ---------------------------------------------------------------------------------------

const INLINE_CONTAINERS = new Set(['emphasis', 'strong', 'link']);

function startOffset(node: Node): number {
  return node.position?.start.offset ?? -1;
}

function endOffset(node: Node): number {
  return node.position?.end.offset ?? -1;
}

/** Rule F1: a footnote label has no white space, no "^", no "[" and no "]". */
function isValidFootnoteLabel(label: string): boolean {
  if (label === '') return false;
  for (const char of label) {
    if (char === '^' || char === '[' || char === ']' || /\s/u.test(char)) return false;
  }
  return true;
}

/** Make a node into a different node in place. The position stays. */
function replaceNode(node: Node, fields: Record<string, unknown>): void {
  for (const key of Object.keys(node)) {
    if (key !== 'position') delete node[key];
  }
  Object.assign(node, fields);
}

interface CallRecord {
  node: Node;
  inNote: boolean;
}

class PostPass {
  private readonly definitions = new Set<string>();
  private readonly calls: CallRecord[] = [];

  constructor(
    private readonly state: ParseState,
    private readonly sources: SourceRecord,
  ) {}

  private source(node: Node): string {
    return this.sources.get(node) ?? node.value ?? '';
  }

  run(root: Node): void {
    const stack: { node: Node; inNote: boolean }[] = [{ node: root, inNote: false }];
    while (stack.length > 0) {
      const { node, inNote } = stack.pop() as { node: Node; inNote: boolean };
      const children = node.children ?? [];
      for (let index = 0; index < children.length; index += 1) {
        const child = children[index] as Node;
        this.block(child, inNote);
        switch (child.type) {
          case 'blockquote':
          case 'listItem':
            stack.push({ node: child, inNote });
            break;
          case 'footnoteDefinition':
            stack.push({ node: child, inNote: true });
            break;
          case 'list':
            stack.push({ node: child, inNote });
            break;
          default:
            break;
        }
      }
      if (node.type !== 'list') this.joinLists(children);
      else this.listItems(node);
    }
    this.footnoteCalls();
    cleanUp(root);
  }

  /** The steps for one block: P1, P2, P3 (definitions), P12, code, B2. */
  private block(node: Node, inNote: boolean): void {
    switch (node.type) {
      case 'html': {
        // Rule R1: no line end at the end. An HTML block with no end condition (`<!x` or
        // `<!--`) reads to the end of the text, also the last line end.
        let value = this.source(node);
        while (value.endsWith('\n')) value = value.slice(0, -1);
        replaceNode(node, { type: 'rawBlock', value, reason: 'html-block' });
        return;
      }
      case 'definition':
        replaceNode(node, {
          type: 'rawBlock',
          value: this.source(node),
          reason: 'reference-definition',
        });
        return;
      case 'code':
        this.code(node);
        return;
      case 'footnoteDefinition': {
        const label = String(node.label ?? '');
        if (!isValidFootnoteLabel(label)) {
          replaceNode(node, {
            type: 'rawBlock',
            value: this.source(node),
            reason: 'footnote-definition',
          });
        } else {
          this.definitions.add(label);
        }
        return;
      }
      case 'paragraph':
        this.paragraph(node, inNote);
        return;
      case 'heading':
        this.inline(node, inNote, []);
        this.closingHashes(node);
        return;
      case 'table':
        for (const row of node.children ?? []) {
          for (const cell of row.children ?? []) this.inline(cell, inNote, []);
        }
        return;
      default:
        return;
    }
  }

  private code(node: Node): void {
    const source = this.sources.get(node);
    if (source === undefined) {
      node.lang = null;
      return;
    }
    if (this.state.rawBlockReasons.get(startOffset(node)) === 'fenced-code-attributes') {
      replaceNode(node, { type: 'rawBlock', value: source, reason: 'fenced-code-attributes' });
      return;
    }
    const firstLine = source.split('\n', 1)[0] ?? '';
    let at = 0;
    while (firstLine[at] === ' ' || firstLine[at] === '\t') at += 1;
    const fence = firstLine[at];
    while (firstLine[at] === fence) at += 1;
    node.lang = fenceLanguage(firstLine.slice(at));
  }

  /** Rule B2: a run of "#" at the end of an ATX heading line is not content. */
  private closingHashes(node: Node): void {
    const source = this.sources.get(node);
    if (source === undefined || !source.startsWith('#')) return;
    let end = source.length;
    while (end > 0 && (source[end - 1] === ' ' || source[end - 1] === '\t')) end -= 1;
    let run = 0;
    while (end - run > 0 && source[end - run - 1] === '#') run += 1;
    let slashes = 0;
    while (source[end - run - slashes - 1] === '\\') slashes += 1;
    if (run === 0 || slashes % 2 === 1) return;
    const children = node.children ?? [];
    const last = children[children.length - 1];
    if (!last || last.type !== 'text' || !last.value?.endsWith('#'.repeat(run))) return;
    // The run is the end of the heading content only if it is the end of the line.
    if (endOffset(last) !== startOffset(node) + end) return;
    let value = last.value.slice(0, last.value.length - run);
    let trimmed = value.length;
    while (trimmed > 0 && (value[trimmed - 1] === ' ' || value[trimmed - 1] === '\t')) trimmed -= 1;
    value = value.slice(0, trimmed);
    last.value = value;
    if (last.position) {
      const removed = run + (end - run - (startOffset(last) + value.length) - startOffset(node));
      last.position.end = {
        line: last.position.end.line,
        column: last.position.end.column - removed,
        offset: last.position.end.offset - removed,
      };
    }
  }

  /** P12: a paragraph with a block tag or a TeX environment becomes a raw block. */
  private paragraph(node: Node, inNote: boolean): void {
    const calls: CallRecord[] = [];
    const reason = this.inline(node, inNote, calls);
    if (reason) {
      replaceNode(node, { type: 'rawBlock', value: this.source(node), reason });
      return;
    }
    this.calls.push(...calls);
  }

  /**
   * The inline steps of one inline container and its inline descendants: P1, P2, P11, the
   * attribute blocks and the footnote calls. Gives the P12 reason, if there is one.
   */
  private inline(
    container: Node,
    inNote: boolean,
    calls: CallRecord[],
  ): 'html-block' | 'tex-block' | null {
    let reason: 'html-block' | 'tex-block' | null = null;
    const stack: Node[] = [container];
    const collect = container.type === 'paragraph' ? calls : this.calls;
    while (stack.length > 0) {
      const node = stack.pop() as Node;
      const children = node.children ?? [];
      const result: Node[] = [];
      for (const child of children) {
        this.inlineNode(child);
        if (child.type === 'rawInline' && child.pending === true) {
          this.attributes(child, result, container);
          continue;
        }
        if (child.type === 'citationGroup' && child.mode === 'textual') {
          const previous = result[result.length - 1];
          if (
            previous &&
            (previous.type === 'emphasis' || previous.type === 'strong') &&
            endOffset(previous) === startOffset(child)
          ) {
            // P11: rule C3.
            replaceNode(child, { type: 'text', value: this.source(child) });
          }
        }
        if (child.type === 'footnoteReference') collect.push({ node: child, inNote });
        if (child.type === 'rawInline' && reason === null) reason = blockReason(child);
        if (INLINE_CONTAINERS.has(child.type)) stack.push(child);
        result.push(child);
      }
      node.children = result;
    }
    return container.type === 'paragraph' ? reason : null;
  }

  /** P1 and P2 for one inline node. */
  private inlineNode(node: Node): void {
    switch (node.type) {
      case 'html':
        replaceNode(node, { type: 'rawInline', value: this.source(node), reason: 'html-inline' });
        return;
      case 'linkReference':
        replaceNode(node, { type: 'rawInline', value: this.source(node), reason: 'reference-link' });
        return;
      case 'image':
      case 'imageReference':
        replaceNode(node, { type: 'rawInline', value: this.source(node), reason: 'image' });
        return;
      default:
        return;
    }
  }

  /** An attribute block: merge it with the node before it, or keep it as a raw inline. */
  private attributes(node: Node, result: Node[], container: Node): void {
    delete node.pending;
    const previous = result[result.length - 1];
    const adjacent = previous !== undefined && endOffset(previous) === startOffset(node);
    if (adjacent && (previous.type === 'inlineCode' || previous.type === 'link')) {
      const merged: Node = {
        type: 'rawInline',
        value: this.source(previous) + (node.value ?? ''),
        reason: 'attributes',
      };
      if (previous.position && node.position) {
        merged.position = { start: previous.position.start, end: node.position.end };
      }
      result[result.length - 1] = merged;
      return;
    }
    if (adjacent && previous.type === 'rawInline' && previous.reason === 'image') {
      previous.value = (previous.value ?? '') + (node.value ?? '');
      if (previous.position && node.position) previous.position.end = node.position.end;
      return;
    }
    let mathBefore = previous;
    if (mathBefore?.type === 'text' && /^[ \t]+$/.test(mathBefore.value ?? '')) {
      mathBefore = result[result.length - 2];
    }
    let reason: RawInlineReason = 'attributes';
    if (mathBefore?.type === 'displayMath') reason = 'math-attributes';
    else if (container.type === 'heading') reason = 'heading-attributes';
    node.reason = reason;
    result.push(node);
  }

  /** P3: rules F1, F2, F5 and F6 for the footnote calls. */
  private footnoteCalls(): void {
    for (const { node, inNote } of this.calls) {
      const label = String(node.label ?? '');
      const text = `[^${label}]`;
      if (!isValidFootnoteLabel(label)) {
        replaceNode(node, { type: 'rawInline', value: text, reason: 'reference-link' });
      } else if (inNote || !this.definitions.has(label)) {
        replaceNode(node, { type: 'text', value: text });
      }
    }
  }

  /** P4: adjacent lists of the same kind join (rule B7). */
  private joinLists(children: Node[]): void {
    for (const child of children) {
      if (child.type === 'list') this.listFields(child);
    }
    let write = 0;
    for (let read = 0; read < children.length; read += 1) {
      const child = children[read] as Node;
      const previous = write > 0 ? children[write - 1] : undefined;
      if (
        previous &&
        previous.type === 'list' &&
        child.type === 'list' &&
        previous.ordered === child.ordered &&
        previous.delimiter === child.delimiter
      ) {
        const blank =
          previous.position && child.position
            ? child.position.start.line > previous.position.end.line + 1
            : false;
        previous.children = [...(previous.children ?? []), ...(child.children ?? [])];
        previous.spread = Boolean(previous.spread) || Boolean(child.spread) || blank;
        if (previous.position && child.position) previous.position.end = child.position.end;
        continue;
      }
      children[write] = child;
      write += 1;
    }
    children.length = write;
  }

  /** The fields of a list: start and delimiter. */
  private listFields(node: Node): void {
    if (!node.ordered) {
      node.start = null;
      node.delimiter = null;
      return;
    }
    let at = startOffset(node);
    const source = this.state.source;
    while (source[at] === ' ' || source[at] === '\t') at += 1;
    while (source[at] !== undefined && source[at]! >= '0' && source[at]! <= '9') at += 1;
    node.delimiter = source[at] === ')' ? 'paren' : 'period';
    if (typeof node.start !== 'number') node.start = 1;
  }

  /** P7 and P8 for the items of a list. */
  private listItems(list: Node): void {
    let spread = Boolean(list.spread);
    for (const item of list.children ?? []) {
      if (item.spread === true) spread = true;
      this.taskMarker(item);
    }
    list.spread = spread;
  }

  /** P7: `[ ]`, `[x]` or `[X]` at the start of the first paragraph of an item. */
  private taskMarker(item: Node): void {
    const paragraph = item.children?.[0];
    if (!paragraph || paragraph.type !== 'paragraph') return;
    const source = this.sources.get(paragraph) ?? '';
    const marker = source.slice(0, 3);
    if (marker !== '[ ]' && marker !== '[x]' && marker !== '[X]') return;
    const after = source[3];
    if (after !== undefined && after !== ' ' && after !== '\t' && after !== '\n') return;
    const first = paragraph.children?.[0];
    if (!first || first.type !== 'text' || !first.value?.startsWith(marker)) return;
    const raw: Node = { type: 'rawInline', value: marker, reason: 'task-marker' };
    if (first.position) {
      const start = first.position.start;
      const middle = { line: start.line, column: start.column + 3, offset: start.offset + 3 };
      raw.position = { start, end: middle };
      first.position = { start: middle, end: first.position.end };
    }
    first.value = first.value.slice(3);
    paragraph.children = [raw, ...(paragraph.children ?? [])];
  }
}

/** The P12 reason of a raw inline, or null. */
function blockReason(node: Node): 'html-block' | 'tex-block' | null {
  const value = node.value ?? '';
  if (node.reason === 'html-inline') {
    const tag = htmlTagAt(value);
    return tag && isPandocBlockTag(tag) ? 'html-block' : null;
  }
  if (node.reason === 'tex-inline' && value.startsWith('\\begin{')) {
    const close = value.indexOf('}');
    const name = value.slice(7, close < 0 ? 7 : close);
    return name !== '' && !isMathEnvironment(name) ? 'tex-block' : null;
  }
  return null;
}

/** The fields that the tree types do not have (P10). */
const EXTRA_FIELDS = ['checked', 'meta', 'identifier', 'label', 'referenceType', 'data', 'pending'];

/** P8, P9 and P10 for the full tree. */
function cleanUp(root: Node): void {
  const stack: Node[] = [root];
  while (stack.length > 0) {
    const node = stack.pop() as Node;
    for (const field of EXTRA_FIELDS) {
      if (field === 'label' && (node.type === 'footnoteDefinition' || node.type === 'footnoteReference')) {
        continue;
      }
      if (field in node) delete node[field];
    }
    if (node.type === 'listItem') delete node.spread;
    if (node.type === 'code' && node.lang === undefined) node.lang = null;
    // CommonMark: a line end in a code span is a space.
    if (node.type === 'inlineCode' && node.value?.includes('\n')) node.value = node.value.split('\n').join(' ');
    const children = node.children;
    if (!children) continue;
    // P9: join adjacent text nodes, and remove empty text nodes.
    const result: Node[] = [];
    for (const child of children) {
      if (child.type === 'text') {
        if (child.value === '') continue;
        const previous = result[result.length - 1];
        if (previous?.type === 'text') {
          previous.value = (previous.value ?? '') + (child.value ?? '');
          if (previous.position && child.position) previous.position.end = child.position.end;
          continue;
        }
      }
      result.push(child);
    }
    node.children = result;
    for (const child of result) stack.push(child);
  }
}

function postPass(root: Node, state: ParseState, sources: SourceRecord): void {
  new PostPass(state, sources).run(root);
}
