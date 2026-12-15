// The escape rules of the canonical writer (docs/M2-DESIGN.md Section 10.3).
//
// The table is data: each row gives the characters, the context and the condition. The inline writer
// asks `needsEscape` for each character of a text node. A unit test checks each row in two directions.

import { charAt, isLetter, isLetterOrDigit } from '../syntax/chars.js';

/** The context of a rule. Section 10.3 defines "line start" and "paragraph start". */
export type EscapeContext =
  | 'everywhere'
  | 'table-cell'
  | 'line-start'
  | 'heading-end'
  | 'paragraph-start'
  | 'after-link-or-group'
  | 'body-start';

/** What the writer knows about one character of a text node. */
export interface EscapeView {
  char: string;
  /** The output character before this character, or undefined at the start of the content. */
  before: string | undefined;
  /** The first output character after this character, or undefined at the end of an output line. */
  after: string | undefined;
  /** The output text after this character, up to 40 characters (for character references). */
  following: string;
  /** True if the next output item is a textual citation group. */
  nextIsTextualGroup: boolean;
  /** True if the output item before is a link or a bracketed citation group. */
  afterLinkOrGroup: boolean;
  /** The kind of inline content. */
  content: 'paragraph' | 'heading' | 'cell';
  /** The source text from the start of the output line to this character. Null if the line is long. */
  lineBefore: string | null;
  /** The source text from this character to the end of the output line. */
  lineRest: string;
  /** True if the output line starts at the paragraph start or after a hard break. */
  paragraphLine: boolean;
  /** True if this character is the last character of the inline content. */
  last: boolean;
  /** True if the inline content is the first block of the body. */
  bodyStart: boolean;
  /** True if a table is directly before or after the paragraph. */
  nearTable: boolean;
}

/** One row of the escape table. */
export interface EscapeRule {
  /** A short name for the tests. */
  name: string;
  chars: readonly string[];
  context: EscapeContext;
  /** The condition of Section 10.3. The context check is part of the condition. */
  applies(view: EscapeView): boolean;
}

function isSpaceTabOrEnd(char: string | undefined): boolean {
  return char === undefined || char === ' ' || char === '\t';
}

function isWhiteOrEnd(char: string | undefined): boolean {
  return char === undefined || /\s/u.test(char);
}

/** The first character of a bare key (rule C1), or "{" of a braced key. */
function canStartKey(char: string | undefined): boolean {
  return char === '_' || char === '*' || char === '{' || isLetterOrDigit(char);
}

/** The characters of the local part of an email autolink (CommonMark). */
const EMAIL_LOCAL = /[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]/;

/** True if the text after "<" starts with the local part of an email autolink and "@". */
function startsEmailAutolink(following: string): boolean {
  let at = 0;
  while (at < following.length && EMAIL_LOCAL.test(following[at] ?? '')) at += 1;
  return at > 0 && following[at] === '@';
}

/** True if the text starts with a character reference: `#` and digits, `#x` and hex digits, or letters and digits, then `;`. */
export function startsWithCharacterReference(text: string): boolean {
  let at = 0;
  const isDigit = (char: string | undefined): boolean =>
    char !== undefined && char >= '0' && char <= '9';
  const isHex = (char: string | undefined): boolean =>
    char !== undefined && /^[0-9a-fA-F]$/.test(char);
  const isAlnum = (char: string | undefined): boolean =>
    char !== undefined && /^[0-9A-Za-z]$/.test(char);
  if (text[0] === '#') {
    at = 1;
    let test = isDigit;
    if (text[1] === 'x' || text[1] === 'X') {
      at = 2;
      test = isHex;
    }
    const start = at;
    while (test(text[at])) at += 1;
    return at > start && text[at] === ';';
  }
  while (isAlnum(text[at])) at += 1;
  return at > 0 && text[at] === ';';
}

const ROMAN = /^(?:M*(?:CM)?D?(?:CD)?C*(?:XC)?L?(?:XL)?X*(?:IX)?V?(?:IV)?I*)$/;

/**
 * True if `before` is a Pandoc ordered list marker without its delimiter (rule B8). The marker is
 * digits, "#", one letter, a Roman number, "@" or "@" and an example label. A "(" can come before.
 */
export function isListMarkerBody(before: string): boolean {
  let body = before;
  if (body.startsWith('(')) body = body.slice(1);
  if (body === '' || body.length > 32) return false;
  if (body === '#') return true;
  if (body.startsWith('@')) return isExampleLabel(body.slice(1), true);
  let digits = true;
  let letters = true;
  for (const char of body) {
    if (!(char >= '0' && char <= '9')) digits = false;
    if (!/^[A-Za-z]$/.test(char)) letters = false;
  }
  if (digits) return true;
  if (!letters) return false;
  if (body.length === 1) return true;
  return ROMAN.test(body) || ROMAN.test(body.toUpperCase());
}

/**
 * True for a Pandoc example label (Pandoc `exampleNum`): letters and digits, with "_" or "-" only
 * before a letter or a digit. Thus `__proto__` and `a-` are not labels.
 */
export function isExampleLabel(label: string, allowEmpty = false): boolean {
  if (label === '') return allowEmpty;
  const chars = [...label];
  return chars.every((char, index) => {
    if (isLetterOrDigit(char)) return true;
    return (char === '_' || char === '-') && isLetterOrDigit(chars[index + 1]);
  });
}

/** True if the line is a thematic break or a setext underline: one character of `-*_=`, spaces and tabs. */
export function isBreakOrUnderline(line: string): boolean {
  let mark: string | undefined;
  for (const char of line) {
    if (char === ' ' || char === '\t') continue;
    if (mark === undefined) {
      if (!'-*_='.includes(char)) return false;
      mark = char;
    } else if (char !== mark) {
      return false;
    }
  }
  return mark !== undefined;
}

function atLineStart(view: EscapeView): boolean {
  return view.content === 'paragraph' && view.lineBefore === '';
}

function atParagraphLineStart(view: EscapeView): boolean {
  return atLineStart(view) && view.paragraphLine;
}

/** The escape table of Section 10.3, in the order of the design. */
export const ESCAPE_RULES: readonly EscapeRule[] = [
  { name: 'backslash', chars: ['\\'], context: 'everywhere', applies: () => true },
  { name: 'backtick', chars: ['`'], context: 'everywhere', applies: () => true },
  { name: 'asterisk', chars: ['*'], context: 'everywhere', applies: () => true },
  {
    name: 'underscore',
    chars: ['_'],
    context: 'everywhere',
    applies: (view) => !(isLetterOrDigit(view.before) && isLetterOrDigit(view.after)),
  },
  { name: 'brackets', chars: ['[', ']'], context: 'everywhere', applies: () => true },
  { name: 'caret-tilde', chars: ['^', '~'], context: 'everywhere', applies: () => true },
  { name: 'brace', chars: ['{'], context: 'everywhere', applies: () => true },
  {
    name: 'dollar',
    chars: ['$'],
    context: 'everywhere',
    applies: (view) => !isWhiteOrEnd(view.after),
  },
  {
    name: 'at',
    chars: ['@'],
    context: 'everywhere',
    // The next character of the text decides, not its output: `@\{x}` is also escaped.
    applies: (view) =>
      canStartKey(charAt(view.lineRest, 1)) &&
      !(isLetterOrDigit(view.before) || view.before === '.'),
  },
  {
    name: 'before-textual-group',
    chars: ['-', '.'],
    context: 'everywhere',
    // `.-@a` is also text in Pandoc (rule C3), thus "." is escaped before "-@" too.
    applies: (view) =>
      view.nextIsTextualGroup && (view.after === '@' || (view.char === '.' && view.after === '-')),
  },
  { name: 'image', chars: ['!'], context: 'everywhere', applies: (view) => view.after === '[' },
  {
    name: 'html',
    chars: ['<'],
    context: 'everywhere',
    applies: (view) =>
      view.after !== undefined &&
      (isLetter(view.after) || '/!?'.includes(view.after) || startsEmailAutolink(view.following)),
  },
  {
    name: 'character-reference',
    chars: ['&'],
    context: 'everywhere',
    applies: (view) => startsWithCharacterReference(view.following),
  },
  {
    name: 'parenthesis-after-link',
    chars: ['('],
    context: 'after-link-or-group',
    applies: (view) => view.afterLinkOrGroup,
  },
  {
    name: 'pipe-in-cell',
    chars: ['|'],
    context: 'table-cell',
    applies: (view) => view.content === 'cell',
  },
  {
    name: 'line-block',
    chars: ['|'],
    context: 'line-start',
    applies: (view) => atLineStart(view) && isSpaceTabOrEnd(view.lineRest[1]),
  },
  {
    name: 'atx-heading',
    chars: ['#'],
    context: 'line-start',
    applies: (view) => {
      if (!atLineStart(view)) return false;
      let at = 0;
      while (view.lineRest[at] === '#') at += 1;
      return isSpaceTabOrEnd(view.lineRest[at]);
    },
  },
  {
    name: 'heading-closing-sequence',
    chars: ['#'],
    context: 'heading-end',
    applies: (view) => view.content === 'heading' && view.last,
  },
  { name: 'block-quote', chars: ['>'], context: 'line-start', applies: atLineStart },
  {
    name: 'bullet-marker',
    chars: ['-', '+', '*'],
    context: 'line-start',
    applies: (view) => atLineStart(view) && isSpaceTabOrEnd(view.lineRest[1]),
  },
  {
    name: 'thematic-break',
    chars: ['-', '*', '_', '='],
    context: 'line-start',
    applies: (view) => atLineStart(view) && isBreakOrUnderline(view.lineRest),
  },
  {
    name: 'definition-or-caption',
    chars: [':', '~'],
    context: 'line-start',
    applies: (view) => atLineStart(view) && isSpaceTabOrEnd(view.lineRest[1]),
  },
  {
    // Rule E1 (docs/M2B-DESIGN.md): three or more ":" at the line start can open or close a div.
    name: 'fenced-div',
    chars: [':'],
    context: 'line-start',
    applies: (view) => atLineStart(view) && view.lineRest.startsWith(':::'),
  },
  {
    // Pandoc `tableCaption`: "Table:", or ":" before a character that is not punctuation. Pandoc
    // reads ":x" as a caption only next to a table.
    name: 'table-caption',
    chars: [':'],
    context: 'paragraph-start',
    applies: (view) =>
      view.content === 'paragraph' &&
      view.paragraphLine &&
      (view.lineBefore === 'Table' ||
        view.lineBefore === 'table' ||
        (view.nearTable &&
          view.lineBefore === '' &&
          view.after !== undefined &&
          !/^\p{P}$/u.test(view.after))),
  },
  {
    name: 'title-block',
    chars: ['%'],
    context: 'body-start',
    applies: (view) =>
      view.bodyStart && view.paragraphLine && view.lineBefore === '' && view.before === undefined,
  },
  {
    name: 'ordered-marker',
    chars: ['.', ')'],
    context: 'paragraph-start',
    applies: (view) => {
      if (view.content !== 'paragraph' || !view.paragraphLine || view.lineBefore === null)
        return false;
      if (!isSpaceTabOrEnd(view.lineRest[1])) return false;
      if (!isListMarkerBody(view.lineBefore)) return false;
      const before = view.lineBefore;
      // One uppercase letter, ".", one space and a character: Pandoc reads a paragraph ("A. Smith").
      if (view.char === '.' && /^[A-Z]$/.test(before) && view.lineRest[1] === ' ') {
        const next = view.lineRest[2];
        if (next !== undefined && next !== ' ' && next !== '\t') return false;
      }
      // "p. 5": Pandoc reads a paragraph.
      if (
        view.char === '.' &&
        before === 'p' &&
        view.lineRest[1] === ' ' &&
        /^[0-9]$/.test(view.lineRest[2] ?? '')
      ) {
        return false;
      }
      return true;
    },
  },
  {
    name: 'example-marker',
    chars: ['('],
    context: 'paragraph-start',
    applies: (view) => {
      if (!atParagraphLineStart(view) || view.lineRest[1] !== '@') return false;
      const close = view.lineRest.indexOf(')', 2);
      return close > 0 && isExampleLabel(view.lineRest.slice(2, close), true);
    },
  },
];

/** The rules of each character. */
const RULES_BY_CHAR = new Map<string, EscapeRule[]>();
for (const rule of ESCAPE_RULES) {
  for (const char of rule.chars) {
    const list = RULES_BY_CHAR.get(char);
    if (list) list.push(rule);
    else RULES_BY_CHAR.set(char, [rule]);
  }
}

/** True if a rule of the table applies to the character. */
export function needsEscape(view: EscapeView): boolean {
  const rules = RULES_BY_CHAR.get(view.char);
  if (rules === undefined) return false;
  return rules.some((rule) => rule.applies(view));
}

/** The characters that have one or more rules. */
export function hasEscapeRule(char: string): boolean {
  return RULES_BY_CHAR.has(char);
}
