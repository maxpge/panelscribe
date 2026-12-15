// The parser and the post-pass (docs/M2-DESIGN.md Sections 7.1 and 7.11).

import { fromMarkdown } from 'mdast-util-from-markdown';
import { pandocFromMarkdown, pandocSyntax, type SourceRecord } from './syntax/index.js';
import { hasPandocScheme, htmlTagAt, isMathEnvironment, isPandocBlockTag } from './syntax/raw.js';
import {
  decodedCharAt,
  isMathLabel,
  scanAttributeBlock,
  stringView,
  textMathLabel,
  type AttributeBlock,
} from './syntax/attributes.js';
import {
  containerBlockSource,
  createParseState,
  inlineView,
  lineIndexAt,
  type ParseState,
} from './syntax/state.js';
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

/**
 * Parse normalized text. Positions refer to the text. `divide` turns step P13 on. The step parses a
 * part of a paragraph again with `divide` off, so that it does not parse a part of a part.
 */
export function parseNormalized(text: string, divide = true): MdRoot {
  // micromark removes U+FEFF at the start of the text, and then its positions do not agree with
  // the text. normalizeText removes only one U+FEFF, and Pandoc reads a second one as text. Thus
  // the parser reads a placeholder (unicode white space, as U+FEFF) and then puts U+FEFF back.
  const leadingMark = text.startsWith(BYTE_ORDER_MARK);
  const input = leadingMark ? `${MARK_PLACEHOLDER}${text.slice(1)}` : text;
  const disabled = new Set<number>();
  for (let pass = 1; ; pass += 1) {
    const state = createParseState(input, disabled);
    const sources: SourceRecord = new WeakMap();
    const tree = fromMarkdown(input, {
      extensions: [pandocSyntax(state)],
      mdastExtensions: [pandocFromMarkdown(state, sources)],
    }) as unknown as Node;
    const fresh = [...state.unclosed].filter((offset) => !disabled.has(offset));
    if (fresh.length === 0 || pass >= MAX_PASSES) {
      new PostPass(state, sources, divide).run(tree);
      if (leadingMark) restoreLeadingMark(tree);
      return tree as unknown as MdRoot;
    }
    for (const offset of fresh) disabled.add(offset);
  }
}

const BYTE_ORDER_MARK = '\uFEFF';
const MARK_PLACEHOLDER = '\u3000';

/** Put U+FEFF back in place of the placeholder in the first node at offset 0. */
function restoreLeadingMark(root: Node): void {
  let node: Node | undefined = root;
  while (node !== undefined) {
    if (
      typeof node.value === 'string' &&
      node.value.startsWith(MARK_PLACEHOLDER) &&
      node.position?.start.offset === 0
    ) {
      node.value = `${BYTE_ORDER_MARK}${node.value.slice(1)}`;
      return;
    }
    node = node.children?.[0];
  }
}

// ---------------------------------------------------------------------------------------
// Post-pass
// ---------------------------------------------------------------------------------------

/** True for a raw inline with an HTML comment or `<?...?>` (rule B14). */
function isMarkupInline(node: Node): boolean {
  if (node.type !== 'rawInline' || node.reason !== 'html-inline') return false;
  const value = node.value ?? '';
  return value.startsWith('<!--') || value.startsWith('<?');
}

/** True if the source of an HTML block is markup with text after its end text (rule B14). */
function markupHasTextAfterEnd(source: string): boolean {
  const end = source.startsWith('<!--')
    ? source.indexOf('-->', 4) + 3
    : source.startsWith('<?')
      ? source.indexOf('?>', 2) + 2
      : -1;
  if (end < 3) return false;
  const lineEnd = source.indexOf('\n', end);
  return /\S/.test(source.slice(end, lineEnd < 0 ? source.length : lineEnd));
}

/**
 * True if the last line of a TeX block (rule B20) has text after the matching `\end{name}`.
 * Pandoc reads this text and the next lines as a paragraph.
 */
function texHasTextAfterEnd(value: string): boolean {
  const name = /^\\begin\{([^{}\s]+)\}/.exec(value)?.[1];
  if (name === undefined) return false;
  const begin = `\\begin{${name}}`;
  const end = `\\end{${name}}`;
  let depth = 0;
  let at = 0;
  for (;;) {
    const nextBegin = value.indexOf(begin, at);
    const nextEnd = value.indexOf(end, at);
    if (nextEnd < 0) return false;
    if (nextBegin >= 0 && nextBegin < nextEnd) {
      depth += 1;
      at = nextBegin + begin.length;
      continue;
    }
    depth -= 1;
    at = nextEnd + end.length;
    if (depth === 0) break;
  }
  const rest = value.slice(at);
  return !rest.includes('\n') && /\S/.test(rest);
}

/** Remove white space and line ends at the start of a text node, and move its start. */
function trimStart(node: Node | undefined): void {
  if (node?.type !== 'text') return;
  const value = node.value ?? '';
  let count = 0;
  while (count < value.length && /[ \t\n]/.test(value[count] ?? '')) count += 1;
  if (count === 0) return;
  node.value = value.slice(count);
  const start = node.position?.start;
  if (!start) return;
  let { line, column } = start;
  for (const char of value.slice(0, count)) {
    if (char === '\n') {
      line += 1;
      column = 1;
    } else {
      column += 1;
    }
  }
  start.line = line;
  start.column = column;
  start.offset = (start.offset ?? 0) + count;
}

const INLINE_CONTAINERS = new Set(['emphasis', 'strong', 'link', 'span', 'commentStart']);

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
  /** Step P13: the blocks that replace a paragraph. */
  private readonly replacements = new Map<Node, Node[]>();

  constructor(
    private readonly state: ParseState,
    private readonly sources: SourceRecord,
    private readonly divide: boolean,
  ) {}

  private source(node: Node): string {
    return this.sources.get(node) ?? node.value ?? '';
  }

  run(root: Node): void {
    const stack: { node: Node; inNote: boolean }[] = [{ node: root, inNote: false }];
    while (stack.length > 0) {
      const { node, inNote } = stack.pop() as { node: Node; inNote: boolean };
      const children = node.children ?? [];
      this.divs(children);
      this.joinMarkupLines(children);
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
          case 'div':
            stack.push({ node: child, inNote });
            break;
          default:
            break;
        }
      }
      this.replaceBlocks(children);
      if (node.type !== 'list') this.joinLists(children);
      else this.listItems(node);
    }
    this.footnoteCalls();
    cleanUp(root);
    textMathLabels(root, this.state);
  }

  /**
   * Step P15 (docs/M2B-DESIGN.md): the fences of the fenced divs in one block list become `div`
   * nodes. A closing fence takes the innermost opening fence of the list. An opening fence with no
   * closing fence makes a div to the end of the list (rule D9). A closing fence with no opening
   * fence becomes a paragraph (K2). Step P18: an attribute block of rule AT10 keeps the M2a raw node.
   */
  private divs(children: Node[]): void {
    if (!children.some((child) => child.type === 'divFence')) return;
    const result: Node[] = [];
    const frames: { fence: Node; children: Node[] }[] = [];
    const target = (): Node[] => frames[frames.length - 1]?.children ?? result;
    for (const child of children) {
      if (child.type !== 'divFence') {
        target().push(child);
      } else if (child.fence === 'open') {
        frames.push({ fence: child, children: [] });
      } else {
        const frame = frames.pop();
        if (frame) target().push(this.div(frame.fence, frame.children, child));
        else target().push(fenceParagraph(child));
      }
    }
    // Step P18: an unclosed raw `fenced-div` takes the closing fences of the divs around it. Thus
    // these divs also stay in the raw block, to the end of the list.
    let raw = false;
    for (let frame = frames.pop(); frame; frame = frames.pop()) {
      const node = this.div(frame.fence, frame.children, null, raw);
      raw = node.type === 'rawBlock';
      target().push(node);
    }
    children.length = 0;
    for (const child of result) children.push(child);
  }

  /** Make a `div` node, or for rule AT10 (or `raw`) the raw block `fenced-div` (step P18). */
  private div(open: Node, children: Node[], close: Node | null, raw = false): Node {
    const block = open.block as AttributeBlock | undefined;
    const last = close ?? children[children.length - 1] ?? open;
    const position: MdPosition | undefined =
      open.position && last.position
        ? { start: open.position.start, end: last.position.end }
        : undefined;
    if (raw || !block || block.attributes === null || block.idItems > 1) {
      return {
        type: 'rawBlock',
        value: containerBlockSource(this.state, startOffset(open), endOffset(last)),
        reason: 'fenced-div',
        ...(position ? { position } : {}),
      };
    }
    const attributes = block.attributes;
    return {
      type: 'div',
      attributes: {
        id: attributes.id,
        classes: [...attributes.classes],
        keyValues: attributes.keyValues.map(([key, value]) => [key, value]),
      },
      children,
      ...(position ? { position } : {}),
    };
  }

  /** The steps for one block: P1, P2, P3 (definitions), P12, code, B2. */
  private block(node: Node, inNote: boolean): void {
    switch (node.type) {
      case 'html': {
        // Rule R1: no line end at the end. An HTML block with no end condition (`<!x` or
        // `<!--`) reads to the end of the text, also the last line end.
        // The white space before the tag has no meaning. A tab in it can change its width in a
        // new container prefix, thus the value starts at the tag.
        let value = this.source(node).replace(/^[ \t]+/, '');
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
        if (!this.headingAttributes(node)) this.closingHashes(node);
        this.trailingBreak(node);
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

  /** P12: a paragraph with a block tag or a TeX environment becomes a raw block. Then P13. */
  private paragraph(node: Node, inNote: boolean): void {
    const calls: CallRecord[] = [];
    const reason = this.inline(node, inNote, calls);
    if (reason) {
      replaceNode(node, { type: 'rawBlock', value: this.source(node), reason });
      return;
    }
    if (this.divide && this.divideMarkup(node)) return;
    this.trailingBreak(node);
    this.calls.push(...calls);
  }

  /**
   * Pandoc reads a backslash at the end of a paragraph or a heading as a hard break. Step N2 then
   * removes the hard break. Without this step, the writer escapes the backslash, and Pandoc shows
   * it as text.
   */
  private trailingBreak(node: Node): void {
    const children = node.children ?? [];
    const last = children[children.length - 1];
    if (last === undefined || !this.endsWithBreakBackslash(last)) return;
    last.value = String(last.value).slice(0, -1);
    children.push({ type: 'break' });
  }

  /** True if a text node ends with a backslash that is not escaped in the source. */
  private endsWithBreakBackslash(node: Node): boolean {
    if (node.type !== 'text' || typeof node.value !== 'string' || !node.value.endsWith('\\')) {
      return false;
    }
    const end = node.position?.end.offset;
    if (end === undefined) return false;
    let run = 0;
    while (this.state.source[end - 1 - run] === '\\') run += 1;
    return run % 2 === 1;
  }

  /** True if a node is a text with only a backslash that is not escaped in the source. */
  private isTrailingBackslash(node: Node | undefined): boolean {
    return node !== undefined && node.value === '\\' && this.endsWithBreakBackslash(node);
  }

  /**
   * Step P13 (rule B14). Pandoc reads a comment or `<?...?>` at the start of a paragraph as a raw
   * block. Then it reads the rest as the start of a new block. If the rest is a paragraph, the step
   * makes a raw block of each comment, and the paragraph keeps the rest. Else the full paragraph
   * becomes one raw block, as in step P12. Gives true if the paragraph is a raw block now.
   */
  private divideMarkup(node: Node): boolean {
    const children = node.children ?? [];
    const first = children[0];
    if (first === undefined || !isMarkupInline(first)) return false;
    if (startOffset(first) !== startOffset(node)) return false;
    const source = this.source(node);
    // Markup after white space: Pandoc reads one paragraph with raw HTML. A paragraph that starts
    // with markup is not writable, thus the full paragraph becomes a raw block with the white space.
    const indent = this.state.indentedMarkup.get(startOffset(node));
    if (indent !== undefined) {
      replaceNode(node, { type: 'rawBlock', value: indent + source, reason: 'html-block' });
      return true;
    }
    const markup: Node[] = [];
    let at = 0;
    let index = 0;
    for (; index < children.length; index += 1) {
      const child = children[index] as Node;
      while (/[ \t\n]/.test(source[at] ?? '')) at += 1;
      if (isMarkupInline(child) && source.startsWith(child.value ?? '', at)) {
        markup.push(child);
        at += (child.value ?? '').length;
      } else if (child.type !== 'text' || /\S/.test(child.value ?? '')) {
        break;
      }
    }
    const rest = source.slice(at).replace(/^[ \t\n]+/, '');
    if (rest === '') return false;
    const blocks = parseNormalized(rest, false).children as unknown as Node[];
    if (blocks.length !== 1 || blocks[0]?.type !== 'paragraph') {
      replaceNode(node, { type: 'rawBlock', value: source, reason: 'html-block' });
      return true;
    }
    const kept = children.slice(index);
    trimStart(kept[0]);
    const paragraph: Node = { type: 'paragraph', children: kept };
    const restStart = kept[0]?.position?.start;
    if (node.position && restStart) {
      paragraph.position = { start: { ...restStart }, end: node.position.end };
    }
    const raws: Node[] = markup.map((item) => ({
      type: 'rawBlock',
      value: item.value ?? '',
      reason: 'html-block',
      ...(item.position ? { position: item.position } : {}),
    }));
    this.replacements.set(node, [...raws, paragraph]);
    return false;
  }

  /** Put the blocks of step P13 in place of their paragraphs. */
  private replaceBlocks(children: Node[]): void {
    if (this.replacements.size === 0) return;
    const result: Node[] = [];
    for (const child of children) {
      const blocks = this.replacements.get(child);
      if (blocks === undefined) {
        result.push(child);
        continue;
      }
      this.replacements.delete(child);
      result.push(...blocks);
    }
    children.length = 0;
    children.push(...result);
  }

  /**
   * Step P13 for markup with a blank line in it (rule B14). The HTML block ends at the line with the
   * end text. If text follows the end text on that line, Pandoc reads this text and the next lines
   * as a paragraph. The step joins the next paragraph to the raw block, so that the writer keeps
   * the lines together. A TeX block (rule B20) with text after its `\end{name}` gets the same step.
   */
  private joinMarkupLines(children: Node[]): void {
    let write = 0;
    for (let read = 0; read < children.length; read += 1) {
      const child = children[read] as Node;
      const previous = write > 0 ? children[write - 1] : undefined;
      if (
        child.type === 'paragraph' &&
        previous?.position &&
        child.position &&
        child.position.start.line === previous.position.end.line + 1
      ) {
        if (previous.type === 'html' && markupHasTextAfterEnd(this.source(previous))) {
          this.sources.set(previous, `${this.source(previous)}\n${this.source(child)}`);
          previous.position.end = child.position.end;
          continue;
        }
        if (
          previous.type === 'rawBlock' &&
          previous.reason === 'tex-block' &&
          texHasTextAfterEnd(previous.value ?? '')
        ) {
          previous.value = `${previous.value ?? ''}\n${this.source(child)}`;
          previous.position.end = child.position.end;
          continue;
        }
      }
      children[write] = child;
      write += 1;
    }
    children.length = write;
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
      const children = moveCommentEndContent(node.children ?? [], this.state);
      const result: Node[] = [];
      for (const child of children) {
        this.inlineNode(child);
        commentStart(child);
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
      node.children = this.mathLabels(
        result,
        node === container && node.type === 'heading',
        node === container && node.type === 'paragraph',
      );
    }
    return container.type === 'paragraph' ? reason : null;
  }

  /**
   * Step P16, rules MA1 to MA3 (docs/M2B-DESIGN.md): a raw inline `math-attributes` with the text
   * `{#eq:ID}` becomes the label of the display math before it. Only white space with at most one
   * line end can be between them, and a space, a tab, a line end or a hard break or nothing comes
   * after it. After a hard break, the attribute block is text. In a heading, the attribute block
   * at the end of the line is the heading attributes (rule H4).
   */
  private mathLabels(children: Node[], headingLine: boolean, paragraph = false): Node[] {
    if (!children.some((child) => child.type === 'rawInline' && child.reason === 'math-attributes'))
      return children;
    const result: Node[] = [];
    for (let index = 0; index < children.length; index += 1) {
      const child = children[index] as Node;
      if (child.type !== 'rawInline' || child.reason !== 'math-attributes') {
        result.push(child);
        continue;
      }
      if (headingLine && index === children.length - 1) {
        child.reason = 'heading-attributes';
        result.push(child);
        continue;
      }
      let before = result.length;
      let hardBreak = false;
      let lineEnds = 0;
      for (; before > 0; before -= 1) {
        const node = result[before - 1] as Node;
        if (node.type === 'break') hardBreak = true;
        else if (node.type === 'text' && /^[ \t\n]*$/.test(node.value ?? ''))
          lineEnds += (node.value ?? '').split('\n').length - 1;
        else break;
      }
      const math = result[before - 1];
      if (hardBreak) {
        replaceNode(child, { type: 'text', value: child.value ?? '' });
        result.push(child);
        continue;
      }
      const next = children[index + 1];
      // A backslash at the end of a paragraph becomes a hard break later (`trailingBreak`).
      const nextValid =
        next === undefined ||
        next.type === 'break' ||
        (next.type === 'text' && /^[ \t\n]/.test(next.value ?? '')) ||
        (paragraph && index + 2 === children.length && this.isTrailingBackslash(next));
      const value = String(child.value ?? '');
      if (
        math?.type !== 'displayMath' ||
        math.attributes !== undefined ||
        lineEnds > 1 ||
        !nextValid ||
        !isMathLabel(value)
      ) {
        result.push(child);
        continue;
      }
      math.attributes = { id: value.slice(2, -1), classes: [], keyValues: [] };
      if (math.position && child.position) math.position.end = child.position.end;
      result.length = before;
    }
    return result;
  }

  /**
   * Step P16, rules H1 to H6: the attribute block at the end of a heading line becomes the heading
   * attributes. The white space before it goes away. In an ATX heading, a closing run of `#` can
   * come before it (H3). An attribute block of rule AT10 keeps the raw node (step P18). Gives true
   * if the heading had an attribute block.
   */
  private headingAttributes(node: Node): boolean {
    const children = node.children ?? [];
    const last = children[children.length - 1];
    if (last?.type !== 'rawInline' || last.reason !== 'heading-attributes') return false;
    const block = scanAttributeBlock(stringView(String(last.value ?? '')), 0);
    if (!block || block.attributes === null || block.idItems > 1) return false;
    children.pop();
    const blockStart = startOffset(last);
    const source = this.state.source;
    // The white space and a closing run of "#" before the block are not text.
    let cut = blockStart;
    while (source[cut - 1] === ' ' || source[cut - 1] === '\t') cut -= 1;
    if (this.sources.get(node)?.startsWith('#')) {
      let run = cut;
      while (source[run - 1] === '#') run -= 1;
      let slashes = 0;
      while (source[run - slashes - 1] === '\\') slashes += 1;
      if (run < cut && slashes % 2 === 0) {
        cut = run;
        while (source[cut - 1] === ' ' || source[cut - 1] === '\t') cut -= 1;
      }
    }
    const text = children[children.length - 1];
    if (text?.type === 'text' && endOffset(text) === blockStart && startOffset(text) <= cut) {
      const removed = blockStart - Math.max(cut, startOffset(text));
      const value = String(text.value ?? '');
      text.value = value.slice(0, Math.max(0, value.length - removed));
      if (text.position) {
        text.position.end = {
          line: text.position.end.line,
          column: text.position.end.column - removed,
          offset: text.position.end.offset - removed,
        };
      }
      if (text.value === '') children.pop();
    } else if (text?.type === 'text' && endOffset(text) === blockStart) {
      children.pop();
    }
    const attributes = block.attributes;
    if (
      attributes.id !== null ||
      attributes.classes.length > 0 ||
      attributes.keyValues.length > 0
    ) {
      node.attributes = {
        id: attributes.id,
        classes: [...attributes.classes],
        keyValues: attributes.keyValues.map(([key, value]) => [key, value]),
      };
    }
    return true;
  }

  /** P1 and P2 for one inline node. */
  private inlineNode(node: Node): void {
    switch (node.type) {
      case 'html':
        replaceNode(node, { type: 'rawInline', value: this.source(node), reason: 'html-inline' });
        return;
      case 'linkReference':
        replaceNode(node, {
          type: 'rawInline',
          value: this.source(node),
          reason: 'reference-link',
        });
        return;
      case 'image':
      case 'imageReference':
        replaceNode(node, { type: 'rawInline', value: this.source(node), reason: 'image' });
        return;
      case 'link': {
        // Pandoc reads an autolink with a scheme that it does not know as raw HTML or as text.
        const source = this.source(node);
        const url = String(node.url ?? '');
        if (source.startsWith('<') && !url.startsWith('mailto:') && !hasPandocScheme(url)) {
          replaceNode(node, { type: 'rawInline', value: source, reason: 'html-inline' });
        }
        return;
      }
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
    // White space with a line end or a hard break can come before a label (step P16).
    let before = result.length;
    while (
      before > 0 &&
      (result[before - 1]?.type === 'break' ||
        (result[before - 1]?.type === 'text' && /^[ \t\n]+$/.test(result[before - 1]?.value ?? '')))
    )
      before -= 1;
    const mathBefore = result[before - 1];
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
    // mdast-util-from-markdown 2.1.0 also sets `list.spread` for blank lines at the end of a list
    // in a block quote. Thus the post-pass uses only the items: an item with a blank line between
    // its children, or a blank line between two items.
    let spread = false;
    let previous: Node | undefined;
    for (const item of list.children ?? []) {
      if (item.spread === true) spread = true;
      if (previous?.position && item.position) {
        if (item.position.start.line > previous.position.end.line + 1) spread = true;
      }
      previous = item;
      this.taskMarker(item);
    }
    list.spread = spread;
  }

  /**
   * P7: `[ ]`, `[x]` or `[X]` at the start of the first paragraph of an item. Pandoc reads the
   * inline content, thus a bracket can have a backslash escape. Text must follow the marker on its
   * line, or the paragraph must end after the marker.
   */
  private taskMarker(item: Node): void {
    const paragraph = item.children?.[0];
    if (!paragraph || paragraph.type !== 'paragraph') return;
    const source = this.sources.get(paragraph) ?? '';
    const match = /^(\\?\[)[ xX](\\?\])(?=[ \t\n]|$)/.exec(source);
    if (match === null) return;
    const marker = match[0];
    // A marker with no text after it on its line is text if the paragraph continues (Pandoc).
    const lineEnd = source.indexOf('\n');
    const rest = lineEnd < 0 ? '' : source.slice(lineEnd);
    if (/^[ \t]*$/.test(source.slice(marker.length, lineEnd < 0 ? undefined : lineEnd))) {
      if (/\S/.test(rest)) return;
    }
    const children = paragraph.children ?? [];
    const start = paragraph.position?.start.offset;
    if (start === undefined) return;
    const end = start + marker.length;
    // Remove the marker from the text nodes at the start. A text node that starts at the marker
    // can contain the marker and more text, with the escapes of the marker resolved.
    const visible = marker.replace(/\\/g, '');
    let index = 0;
    for (; index < children.length; index += 1) {
      const child = children[index] as Node;
      const childStart = child.position?.start.offset;
      const childEnd = child.position?.end.offset;
      if (child.type !== 'text' || childStart === undefined || childEnd === undefined) return;
      if (childEnd <= end) continue;
      if (childStart >= end) break;
      const value = child.value ?? '';
      if (childStart !== start || !value.startsWith(visible)) return;
      child.value = value.slice(visible.length);
      const position = child.position as MdPosition;
      position.start = {
        line: position.start.line,
        column: position.start.column + marker.length,
        offset: end,
      };
      break;
    }
    const raw: Node = { type: 'rawInline', value: marker, reason: 'task-marker' };
    const first = paragraph.position?.start;
    if (first) {
      raw.position = {
        start: { ...first },
        end: { line: first.line, column: first.column + marker.length, offset: end },
      };
    }
    paragraph.children = [raw, ...children.slice(index)];
  }
}

/** True if the classes of a span node are exactly `name` (rules CA1 and CA2). */
function hasOnlyClass(node: Node, name: string): boolean {
  if (node.type !== 'span') return false;
  const classes = (node.attributes as { classes?: string[] } | undefined)?.classes;
  return classes !== undefined && classes.length === 1 && classes[0] === name;
}

/** Step P17, rule CA1: a span with exactly the class `comment-start` is the start of a comment. */
function commentStart(node: Node): void {
  if (hasOnlyClass(node, 'comment-start')) node.type = 'commentStart';
}

/** The last node of the content of a comment end after rule CA3, or the comment end. */
function lastMovedNode(node: Node): Node {
  let last = node;
  for (;;) {
    const content = last.children ?? [];
    const child = content[content.length - 1];
    if (!hasOnlyClass(last, 'comment-end') || child === undefined) return last;
    last = child;
  }
}

/**
 * Step P17, rules CA2 and CA3: a span with exactly the class `comment-end` is the end of a comment.
 * Its content goes directly after it. Gives the new list of children.
 *
 * Exception: if the content ends with a citation group and a citation group follows the span, the
 * two groups become adjacent. The writer cannot write two adjacent groups so that Pandoc reads two
 * groups. Thus the span keeps the M2a raw node `bracketed-span`.
 */
function moveCommentEndContent(children: Node[], state: ParseState): Node[] {
  if (!children.some((child) => hasOnlyClass(child, 'comment-end'))) return children;
  for (let index = 0; index + 1 < children.length; index += 1) {
    const child = children[index] as Node;
    if (children[index + 1]?.type !== 'citationGroup' || !hasOnlyClass(child, 'comment-end')) {
      continue;
    }
    const source = state.commentEndSources.get(child);
    if (source === undefined || lastMovedNode(child).type !== 'citationGroup') continue;
    const raw: Node = { type: 'rawInline', value: source(), reason: 'bracketed-span' };
    if (child.position) raw.position = child.position;
    children[index] = raw;
  }
  const result: Node[] = [];
  const stack: { list: Node[]; index: number }[] = [{ list: children, index: 0 }];
  while (stack.length > 0) {
    const top = stack[stack.length - 1] as { list: Node[]; index: number };
    const child = top.list[top.index];
    if (child === undefined) {
      stack.pop();
      continue;
    }
    top.index += 1;
    result.push(child);
    if (hasOnlyClass(child, 'comment-end')) {
      const content = child.children ?? [];
      child.type = 'commentEnd';
      delete child.children;
      if (content.length > 0) stack.push({ list: content, index: 0 });
    }
  }
  return result;
}

/** Step P15: a closing fence with no opening fence is a paragraph with the text of the line. */
function fenceParagraph(fence: Node): Node {
  const value = String(fence.value ?? '').replace(/[ \t]+$/, '');
  return {
    type: 'paragraph',
    children: [{ type: 'text', value, ...(fence.position ? { position: fence.position } : {}) }],
    ...(fence.position ? { position: fence.position } : {}),
  };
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

/**
 * Rule MA5 (docs/M2B-DESIGN.md): text `{#eq:ID}` after display math with no label. Pandoc reads a
 * `Str`, and pandoc-crossref reads the label from it. Examples: `$$x$$ \{#eq:a}` and
 * `$$x$$ {#eq:a&#125;`. The step runs after P9, thus each text is one node. The walk uses an
 * explicit stack.
 */
function textMathLabels(root: Node, state: ParseState): void {
  const stack: Node[] = [root];
  while (stack.length > 0) {
    const node = stack.pop() as Node;
    const children = node.children;
    if (!children) continue;
    for (let index = children.length - 1; index >= 0; index -= 1) {
      const child = children[index] as Node;
      stack.push(child);
      const next = children[index + 1];
      if (child.type !== 'displayMath' || child.attributes !== undefined) continue;
      if (next?.type !== 'text' || startOffset(next) !== endOffset(child)) continue;
      const after = children[index + 2];
      const label = textMathLabel(next.value ?? '', after === undefined || after.type === 'break');
      if (label === null) continue;
      const parts = textLabel(state, child, next, label.start, label.end);
      if (parts !== null) children.splice(index + 1, 1, ...parts);
    }
  }
}

/**
 * Rule MA5 for one text after display math. The text starts with a label (`start` to `end`). If
 * the source has spaces, tabs and line ends before and after the label, the label goes to the
 * display math, as in rule MA1. If a character reference gives the white space, Pandoc reads text:
 * then the source from the reference to the label becomes a raw inline `math-attributes`. Gives
 * the nodes that replace the text, or null if the source does not agree with the text.
 */
function textLabel(
  state: ParseState,
  math: Node,
  text: Node,
  start: number,
  end: number,
): Node[] | null {
  const view = inlineView(state);
  const source = state.source;
  const value = text.value ?? '';
  const textStart = startOffset(text);
  const textEnd = endOffset(text);
  // The source of the white space, with LF in place of each line end and its container prefixes.
  let gap = '';
  let reference = false;
  let at = textStart;
  for (;;) {
    if (source[at] === '\n') {
      const next = view.next(at);
      if (next < 0) return null;
      gap += '\n';
      at = next;
      continue;
    }
    if (source[at] === ' ' || source[at] === '\t') {
      gap += source[at];
      at += 1;
      continue;
    }
    const char = decodedCharAt(view, at);
    if (!/^[ \t\n]+$/.test(char.value)) break;
    reference = true;
    gap += source.slice(at, char.end);
    at = char.end;
  }
  const labelStart = at;
  for (const expected of value.slice(start, end)) {
    const char = decodedCharAt(view, at);
    if (char.value !== expected) return null;
    at = char.end;
  }
  if (at > textEnd) return null;
  let rest = value.slice(end);
  const labelEnd = at;
  // A text that ends with the label can have a backslash after it in the source: a hard break.
  if (rest !== '' && source[at] !== ' ' && source[at] !== '\t' && source[at] !== '\n') {
    // A character reference after the label.
    const char = decodedCharAt(view, at);
    if (!rest.startsWith(char.value)) return null;
    rest = rest.slice(char.value.length);
    reference = true;
    at = char.end;
  }
  const point = (offset: number): MdPosition['start'] => {
    const line = lineIndexAt(state, offset);
    return { line: line + 1, column: offset - (state.lineStarts[line] ?? 0) + 1, offset };
  };
  const parts: Node[] = [];
  if (!reference) {
    math.attributes = { id: value.slice(start + 2, end - 1), classes: [], keyValues: [] };
    if (math.position) math.position.end = point(labelEnd);
  } else {
    parts.push({
      type: 'rawInline',
      reason: 'math-attributes',
      value: gap + source.slice(labelStart, at),
      position: { start: point(textStart), end: point(at) },
    });
  }
  if (rest !== '') {
    parts.push({ type: 'text', value: rest, position: { start: point(at), end: point(textEnd) } });
  }
  return parts;
}

/** The fields that the tree types do not have (P10). */
const EXTRA_FIELDS = ['checked', 'meta', 'identifier', 'label', 'referenceType', 'data', 'pending'];

/** P8, P9 and P10 for the full tree. */
function cleanUp(root: Node): void {
  const stack: Node[] = [root];
  while (stack.length > 0) {
    const node = stack.pop() as Node;
    for (const field of EXTRA_FIELDS) {
      if (
        field === 'label' &&
        (node.type === 'footnoteDefinition' || node.type === 'footnoteReference')
      ) {
        continue;
      }
      if (field in node) delete node[field];
    }
    if (node.type === 'listItem') delete node.spread;
    if (node.type === 'code' && node.lang === undefined) node.lang = null;
    // CommonMark: a line end in a code span is a space.
    if (node.type === 'inlineCode' && node.value?.includes('\n'))
      node.value = node.value.split('\n').join(' ');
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
