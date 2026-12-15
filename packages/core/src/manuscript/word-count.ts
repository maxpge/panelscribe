// Word counts of a manuscript file (docs/M3-DESIGN.md Section 8).
//
// The function is pure and uses an explicit stack, not recursion. Thus a deep tree does not overflow
// the call stack. The editor worker runs it after each open and each save.

import type { MdBlock, MdCitationGroup, MdInline, MdRoot } from '../markdown/types.js';

/** The word counts of one Markdown file (docs/M3-DESIGN.md Section 8.1). */
export interface ManuscriptWordCount {
  /** The words of the text: paragraphs, headings, lists, quotes and divs. No footnotes, no tables. */
  text: number;
  /** The words in footnote definitions. */
  footnotes: number;
  /** The words in table cells. */
  tables: number;
  /** The words before the first heading. */
  beforeFirstHeading: number;
  /** One part for each heading, in source order, also for headings in divs. */
  parts: WordCountPart[];
}

/** The words of one heading and the text after it (docs/M3-DESIGN.md Section 8.1). */
export interface WordCountPart {
  /** The index of the heading in source order, from 0. The editor uses it to find the heading. */
  headingIndex: number;
  level: 1 | 2 | 3 | 4 | 5 | 6;
  /** The plain text of the heading (inlinePlainText): math gives its TeX text, a citation its keys. */
  title: string;
  /** The words from this heading to the next heading of any level, the heading included. */
  own: number;
  /**
   * `own` and the `own` of the parts with a higher level number that follow, up to the next heading
   * of this level or a lower level number.
   */
  total: number;
}

const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;
/** The white space of rule WC1. It includes the line end, the tab and the no-break space. */
const WHITE_SPACE = /\s+/u;
/**
 * The text that stands for one word in the joined text (rules WC4 and WC5). It has a letter, and it
 * has no white space. Thus WC1 counts it as one word, also next to punctuation.
 */
const ONE_WORD = 'W';

/** Count the words of a text with rule WC1: groups between white space with a letter or a digit. */
export function countTextWords(text: string): number {
  let count = 0;
  for (const token of text.split(WHITE_SPACE)) if (LETTER_OR_DIGIT.test(token)) count += 1;
  return count;
}

/** The text of a citation group in the joined text (rules WC3 and WC4). */
function citationText(group: MdCitationGroup): string {
  const affixes = group.items
    .flatMap((item) => [item.prefix, item.suffix])
    .filter((text) => text !== '')
    .join(' ');
  const hasReference = group.items.some((item) => item.kind === 'reference');
  // Rule WC4: a group with a reference counts 2 words ("Fig. 1a"). Rule WC3: a group of citations
  // counts 0 words, but the reader sees its prefixes and suffixes.
  const words = hasReference ? `${ONE_WORD} ${ONE_WORD}` : '';
  const text = [affixes, words].filter((part) => part !== '').join(' ');
  return text === '' ? '' : ` ${text} `;
}

/**
 * Join the text of inline nodes as the reader sees it (rule WC2). Atoms become the text of
 * rules WC3 to WC10. The function uses an explicit stack.
 */
export function inlineWordText(children: readonly MdInline[]): string {
  let text = '';
  const stack: MdInline[] = [...children].reverse();
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    switch (node.type) {
      case 'text':
        text += node.value;
        break;
      case 'inlineCode':
        // Rule WC6: inline code counts by rule WC1.
        text += node.value;
        break;
      case 'break':
        // Rule WC2: a hard break is white space.
        text += ' ';
        break;
      case 'inlineMath':
        // Rule WC5: inline math counts 1 word.
        text += ONE_WORD;
        break;
      case 'displayMath':
        // Rule WC5: display math counts 0 words. It ends a word.
        text += ' ';
        break;
      case 'citationGroup':
        text += citationText(node);
        break;
      case 'emphasis':
      case 'strong':
      case 'link':
      case 'span':
        // Rule WC10: the text of a link counts, its URL does not.
        for (let index = node.children.length - 1; index >= 0; index -= 1) {
          stack.push(node.children[index] as MdInline);
        }
        break;
      default:
        // Rules WC7 and WC9: footnote references, raw nodes, comment anchors and nodes of a later
        // milestone count 0 words.
        break;
    }
  }
  return text;
}

/** The text of a citation group in a heading title: the keys with "@", for example "@fig:a; @smith2020". */
function citationTitle(group: MdCitationGroup): string {
  return group.items.map((item) => `${item.suppressAuthor ? '-' : ''}@${item.key}`).join('; ');
}

/**
 * The plain text of inline nodes for a heading title in the outline. Math gives its TeX text, a citation
 * group gives its keys. Footnote references, raw nodes and anchors give no text. Explicit stack.
 */
export function inlinePlainText(children: readonly MdInline[]): string {
  let text = '';
  const stack: MdInline[] = [...children].reverse();
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    switch (node.type) {
      case 'text':
      case 'inlineCode':
      case 'inlineMath':
      case 'displayMath':
        text += node.value;
        break;
      case 'break':
        text += ' ';
        break;
      case 'citationGroup':
        text += citationTitle(node);
        break;
      case 'emphasis':
      case 'strong':
      case 'link':
      case 'span':
        for (let index = node.children.length - 1; index >= 0; index -= 1) {
          stack.push(node.children[index] as MdInline);
        }
        break;
      default:
        break;
    }
  }
  return text.replace(/\s+/gu, ' ').trim();
}

type Area = 'text' | 'footnotes' | 'tables';

interface Frame {
  block: MdBlock;
  area: Area;
}

/** The children of a block that contains other blocks, or null. */
function childBlocks(block: MdBlock): readonly MdBlock[] | null {
  switch (block.type) {
    case 'blockquote':
    case 'footnoteDefinition':
    case 'div':
      return block.children;
    case 'list':
      return block.children.flatMap((item) => item.children);
    default:
      return null;
  }
}

/**
 * Count the words of a Markdown tree (docs/M3-DESIGN.md Section 8, rules WC1 to WC12). The front matter
 * of a Result file is not in the tree (rule WC12). Headings in footnote definitions count in
 * `footnotes` and have no part.
 */
export function countManuscriptWords(tree: MdRoot): ManuscriptWordCount {
  const result: ManuscriptWordCount = {
    text: 0,
    footnotes: 0,
    tables: 0,
    beforeFirstHeading: 0,
    parts: [],
  };
  let current: WordCountPart | null = null;
  const addText = (count: number): void => {
    result.text += count;
    if (current === null) result.beforeFirstHeading += count;
    else current.own += count;
  };
  const stack: Frame[] = [];
  const pushChildren = (blocks: readonly MdBlock[], area: Area): void => {
    for (let index = blocks.length - 1; index >= 0; index -= 1) {
      stack.push({ block: blocks[index] as MdBlock, area });
    }
  };
  pushChildren(tree.children, 'text');
  for (let frame = stack.pop(); frame !== undefined; frame = stack.pop()) {
    const { block, area } = frame;
    switch (block.type) {
      case 'paragraph': {
        const count = countTextWords(inlineWordText(block.children));
        if (area === 'text') addText(count);
        else result[area] += count;
        break;
      }
      case 'heading': {
        const count = countTextWords(inlineWordText(block.children));
        if (area !== 'text') {
          result[area] += count;
          break;
        }
        current = {
          headingIndex: result.parts.length,
          level: block.depth,
          title: inlinePlainText(block.children),
          own: 0,
          total: 0,
        };
        result.parts.push(current);
        // Rule WC11: a heading counts in the text and in its part.
        addText(count);
        break;
      }
      case 'table': {
        // Rule WC8: table cells count in `tables`.
        for (const row of block.children) {
          for (const cell of row.children) {
            result.tables += countTextWords(inlineWordText(cell.children));
          }
        }
        break;
      }
      case 'footnoteDefinition':
        // Rule WC7: footnote definitions count in `footnotes`.
        pushChildren(block.children, 'footnotes');
        break;
      default: {
        // Rules WC6 and WC9: code blocks, raw blocks and thematic breaks count 0 words.
        const children = childBlocks(block);
        if (children !== null) pushChildren(children, area);
        break;
      }
    }
  }
  // The total of each part: its own words and the words of the deeper parts that follow it.
  const open: WordCountPart[] = [];
  for (const part of result.parts) {
    while (open.length > 0 && (open[open.length - 1] as WordCountPart).level >= part.level) {
      open.pop();
    }
    part.total = part.own;
    for (const parent of open) parent.total += part.own;
    open.push(part);
  }
  return result;
}
