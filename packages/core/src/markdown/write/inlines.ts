// The inline writer (docs/M2-DESIGN.md Sections 10.2, 10.3 and 10.8, and docs/M2B-DESIGN.md
// Section 10.3 for spans, comment anchors and equation labels).
//
// The writer makes a list of pieces: one piece for each character of a text node, and one piece
// for each syntax item. Then it finds the escapes from the right to the left, because a rule can
// look at the next output character. Then it checks the flanking of the delimiter runs.

import { isLetter, isLetterOrDigit } from '../syntax/chars.js';
import { keyNeedsBraces } from '../syntax/citation-grammar.js';
import { hasPandocScheme } from '../syntax/raw.js';
import type { MdCitationGroup, MdCitationItem, MdInline, MdLink } from '../types.js';
import { writeAttributeBlock } from './attributes.js';
import { isExampleLabel, needsEscape, type EscapeView } from './escape.js';

/** The kind of inline content. */
export type InlineContent = 'paragraph' | 'heading' | 'cell';

export interface InlineOptions {
  content: InlineContent;
  /** True if the content is the first block of the body (the `%` rule). */
  bodyStart?: boolean;
  /** True if a table is directly before or after the paragraph (the caption rule). */
  nearTable?: boolean;
  /** True if the paragraph is the first block of a list item (the task list rule). */
  itemStart?: boolean;
}

type Role =
  | 'char'
  | 'open'
  | 'close'
  | 'linkOpen'
  | 'linkEnd'
  | 'autolink'
  | 'atom'
  | 'break'
  | 'textual'
  | 'bracketed'
  | 'spanOpen'
  | 'spanEnd';

interface Piece {
  role: Role;
  /** The source text without escapes. */
  raw: string;
  /** The output text. */
  out: string;
  /** For a textual group: the node. Its output depends on the text after it. */
  group?: MdCitationGroup;
  /** True for a raw TeX command that a group after white space would continue (Section 7.7). */
  texCommand?: boolean;
  /** The output of a character that must not change (rule W16). */
  fixed?: string;
}

const NBSP = ' ';
const NBSP_ENTITY = '&nbsp;';

function isAsciiPunctuation(char: string | undefined): boolean {
  return char !== undefined && /^[!-/:-@[-`{-~]$/.test(char);
}

function isUnicodeWhite(char: string | undefined): boolean {
  return char === undefined || /\s/u.test(char);
}

function isUnicodePunctuation(char: string | undefined): boolean {
  return char !== undefined && /^[\p{P}\p{S}]$/u.test(char);
}

function hasControl(text: string): boolean {
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

function balancedParentheses(text: string): boolean {
  let depth = 0;
  for (const char of text) {
    if (char === '(') depth += 1;
    else if (char === ')') {
      depth -= 1;
      if (depth < 0) return false;
    }
  }
  return depth === 0;
}

/** Escape "&" before a character reference, and "|" in a table cell. */
function escapeReferencesAndPipes(text: string, inCell: boolean): string {
  let result = '';
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at] ?? '';
    if (
      char === '&' &&
      /^&(?:#[0-9]+|#[xX][0-9a-fA-F]+|[0-9A-Za-z]+);/.test(text.slice(at, at + 40))
    ) {
      result += '\\&';
    } else if (char === '|' && inCell) {
      result += '\\|';
    } else {
      result += char;
    }
  }
  return result;
}

/**
 * Write a link destination (Section 10.2). With `inSpan` (rule W35 of docs/M2B-DESIGN.md: a link
 * in a span or in the text of a comment start), `[` and `]` get a `\` before them.
 */
export function writeDestination(url: string, inCell: boolean, inSpan = false): string {
  if (url === '') return '<>';
  const plain =
    !/\s/u.test(url) && !hasControl(url) && !/[<>]/.test(url) && balancedParentheses(url);
  if (plain) {
    // A "\" before ASCII punctuation or at the end is an escape in Markdown. Write it as "\\".
    let result = '';
    for (let at = 0; at < url.length; at += 1) {
      const char = url[at] ?? '';
      if (char === '\\' && (at + 1 === url.length || isAsciiPunctuation(url[at + 1])))
        result += '\\\\';
      else if (inSpan && (char === '[' || char === ']')) result += `\\${char}`;
      else result += char;
    }
    return escapeReferencesAndPipes(result, inCell);
  }
  let result = '';
  for (const char of url) result += isDestinationEscape(char, inSpan) ? `\\${char}` : char;
  return `<${escapeReferencesAndPipes(result, inCell)}>`;
}

function isDestinationEscape(char: string, inSpan: boolean): boolean {
  if (char === '<' || char === '>' || char === '\\') return true;
  return inSpan && (char === '[' || char === ']');
}

/**
 * Write a link title in double quotes (Section 10.2). With `inSpan` (rule W35), `[` and `]` get a
 * `\` before them.
 */
export function writeTitle(title: string, inCell: boolean, inSpan = false): string {
  let result = '';
  for (const char of title) {
    const escape = char === '"' || char === '\\' || (inSpan && (char === '[' || char === ']'));
    result += escape ? `\\${char}` : char;
  }
  return `"${escapeReferencesAndPipes(result, inCell)}"`;
}

function isAutolinkAddress(address: string): boolean {
  const at = address.indexOf('@');
  if (at <= 0 || at !== address.lastIndexOf('@') || at === address.length - 1) return false;
  return (
    /^[A-Za-z0-9._+-]+$/.test(address.slice(0, at)) &&
    /^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(address.slice(at + 1))
  );
}

/** The autolink form of a link, or null (Section 10.2). */
function autolinkOf(link: MdLink): string | null {
  if (link.title !== null || link.children.length !== 1) return null;
  const child = link.children[0];
  if (child?.type !== 'text') return null;
  const url = link.url;
  if (/[\s<>\\`*_[\]{}|"]/u.test(url) || hasControl(url)) return null;
  const lower = url.toLowerCase();
  if (lower.startsWith('mailto:')) {
    const address = url.slice('mailto:'.length);
    return child.value === address && isAutolinkAddress(address) ? `<${address}>` : null;
  }
  if (child.value !== url) return null;
  // Pandoc reads only known schemes in an autolink.
  if (!hasPandocScheme(url)) return null;
  if (url.length <= lower.indexOf(':') + 1) return null;
  return `<${url}>`;
}

/** Write inline code (Section 10.2). */
export function writeCode(value: string): string {
  const lengths = new Set<number>();
  let at = 0;
  while (at < value.length) {
    if (value[at] !== '`') {
      at += 1;
      continue;
    }
    let run = 0;
    while (value[at + run] === '`') run += 1;
    lengths.add(run);
    at += run;
  }
  let size = 1;
  while (lengths.has(size)) size += 1;
  const fence = '`'.repeat(size);
  const pad =
    value.startsWith('`') ||
    value.endsWith('`') ||
    (value.startsWith(' ') && value.endsWith(' ') && value.trim() !== '');
  const space = pad ? ' ' : '';
  return `${fence}${space}${value}${space}${fence}`;
}

/** True if the last line of TeX text has a comment: a "%" without a backslash escape. */
function endsInComment(value: string): boolean {
  let at = value.lastIndexOf('\n') + 1;
  while (at < value.length) {
    const char = value[at];
    if (char === '%') return true;
    at += char === '\\' ? 2 : 1;
  }
  return false;
}

/**
 * Write inline math or display math (Section 10.2). If the last line has a TeX comment, a line
 * end comes before the closing delimiter, because the comment continues to the line end.
 */
export function writeMath(value: string, display: boolean): string {
  const comment = endsInComment(value);
  if (!display) return comment ? `$${value}\n$` : `$${value}$`;
  if (value === '') return '$$ $$';
  // Rule W15: the first line stays after "$$" if it could change the line before it.
  const open = changesLineBefore(value.split('\n', 1)[0] ?? '') ? '$$ ' : '$$\n';
  // A value can end with a line end after a backslash (rule X7). That line end ends the last line.
  if (value.endsWith('\n')) return `${open}${value}$$`;
  if (value.includes('\n') || comment) return `${open}${value}\n$$`;
  return `$$ ${value} $$`;
}

/** Write a key with "@", in braces if the text after it would change the key (Section 10.8). */
function writeKey(key: string, following: string, forceBraces: boolean): string {
  if (forceBraces || keyNeedsBraces(key, following)) return `@{${key}}`;
  return `@${key}`;
}

function writeItem(item: MdCitationItem, closing: string): string {
  const prefix = item.prefix === '' ? '' : `${item.prefix} `;
  const dash = item.suppressAuthor ? '-' : '';
  const following = item.suffix === '' ? closing : item.suffix;
  return `${prefix}${dash}${writeKey(item.key, following.slice(0, 2), false)}${item.suffix}`;
}

/** Write the items of a bracket, separated by "; " (Section 10.8). */
function writeItems(items: readonly MdCitationItem[]): string {
  return items
    .map((item, index) => writeItem(item, index === items.length - 1 ? ']' : ';'))
    .join('; ');
}

/** Write a bracketed citation group. */
export function writeBracketedGroup(group: MdCitationGroup): string {
  return `[${writeItems(group.items)}]`;
}

/**
 * Write a textual citation group. `following` is the source text after the group.
 * `paragraphStart` is true if the group is at the start of a paragraph line (the example list rule).
 */
export function writeTextualGroup(
  group: MdCitationGroup,
  following: string,
  paragraphStart: boolean,
): string {
  const [first, ...rest] = group.items;
  if (first === undefined) return '';
  const bracket = first.suffix !== '' || rest.length > 0;
  const after = bracket ? ' [' : following;
  const markerEnd = /^[.)](?:[ \t]|$)/.test(after);
  const forceBraces =
    paragraphStart && !first.suppressAuthor && markerEnd && isExampleLabel(first.key);
  let text = `${first.suppressAuthor ? '-' : ''}${writeKey(first.key, after.slice(0, 2), forceBraces)}`;
  if (bracket) {
    const separator = first.suffix !== '' && rest.length > 0 ? '; ' : '';
    text += ` [${first.suffix}${separator}${writeItems(rest)}]`;
  }
  return text;
}

// ---------------------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------------------

/**
 * Rule W11: true if the content ends with a raw TeX command name. Pandoc reads a "*" after the name
 * as a part of the command. Then the writer uses "_" for the emphasis delimiters.
 */
function endsWithTexName(children: readonly MdInline[]): boolean {
  const last = children[children.length - 1];
  return (
    last?.type === 'rawInline' && last.reason === 'tex-inline' && isLetter(lastChar(last.value))
  );
}

function syntax(role: Role, text: string): Piece {
  return { role, raw: text, out: text };
}

/** Make the pieces of inline content. The walk uses an explicit stack. */
function makePieces(children: readonly MdInline[], inCell: boolean): Piece[] {
  const pieces: Piece[] = [];
  const stack: {
    nodes: readonly MdInline[];
    index: number;
    close: Piece | null;
    span?: boolean;
  }[] = [{ nodes: children, index: 0, close: null }];
  // The number of open spans and comment starts in the stack (rule W35).
  let spans = 0;
  while (stack.length > 0) {
    const frame = stack[stack.length - 1];
    if (frame === undefined) break;
    const node = frame.nodes[frame.index];
    if (node === undefined) {
      stack.pop();
      if (frame.span === true) spans -= 1;
      if (frame.close) pieces.push(frame.close);
      continue;
    }
    frame.index += 1;
    switch (node.type) {
      case 'text':
        for (const char of node.value) pieces.push({ role: 'char', raw: char, out: char });
        break;
      case 'emphasis':
      case 'strong': {
        const delimiter = (endsWithTexName(node.children) ? '_' : '*').repeat(
          node.type === 'strong' ? 2 : 1,
        );
        pieces.push(syntax('open', delimiter));
        stack.push({ nodes: node.children, index: 0, close: syntax('close', delimiter) });
        break;
      }
      case 'link': {
        // Rule W35: in a span, an autolink with a bracket gets the link form. An autolink has
        // no escapes.
        const inSpan = spans > 0;
        const autolink = autolinkOf(node);
        if (autolink !== null && !(inSpan && /[[\]]/.test(autolink))) {
          pieces.push(syntax('autolink', autolink));
          break;
        }
        const title = node.title === null ? '' : ` ${writeTitle(node.title, inCell, inSpan)}`;
        const destination = writeDestination(node.url, inCell, inSpan);
        pieces.push(syntax('linkOpen', '['));
        stack.push({
          nodes: node.children,
          index: 0,
          close: syntax('linkEnd', `](${destination}${title})`),
        });
        break;
      }
      case 'inlineCode':
        pieces.push(syntax('atom', writeCode(node.value)));
        break;
      case 'break':
        pieces.push(syntax('break', '\\\n'));
        break;
      case 'inlineMath':
        pieces.push(syntax('atom', writeMath(node.value, false)));
        break;
      case 'displayMath': {
        // Rule W32 (docs/M2B-DESIGN.md): the label follows the closing "$$" after one space.
        const label =
          node.attributes === undefined ? '' : ` ${writeAttributeBlock(node.attributes, inCell)}`;
        pieces.push(syntax('atom', `${writeMath(node.value, true)}${label}`));
        break;
      }
      case 'span':
      case 'commentStart': {
        // Rule W29: "[", the content (or the comment text), "]", then the attribute block.
        const end = `]${writeAttributeBlock(node.attributes, inCell)}`;
        if (node.children.length === 0) {
          pieces.push(syntax('atom', `[${end}`));
          break;
        }
        pieces.push(syntax('spanOpen', '['));
        stack.push({ nodes: node.children, index: 0, close: syntax('spanEnd', end), span: true });
        spans += 1;
        break;
      }
      case 'commentEnd':
        pieces.push(syntax('atom', `[]${writeAttributeBlock(node.attributes, inCell)}`));
        break;
      case 'citationGroup':
        if (node.mode === 'textual') {
          pieces.push({ role: 'textual', raw: '@', out: '@', group: node });
        } else {
          pieces.push(syntax('bracketed', writeBracketedGroup(node)));
        }
        break;
      case 'footnoteReference':
        pieces.push(syntax('atom', `[^${node.label}]`));
        break;
      case 'rawInline':
        pieces.push({
          ...syntax('atom', node.value),
          texCommand: node.reason === 'tex-inline' && !node.value.endsWith('}'),
        });
        break;
      default: {
        // A node type that this version does not know: write its children, if it has children.
        const unknown = node as { children?: MdInline[] };
        if (Array.isArray(unknown.children))
          stack.push({ nodes: unknown.children, index: 0, close: null });
      }
    }
  }
  breaksBeforeTildes(pieces);
  return pieces;
}

/**
 * Rule W14: a raw node that starts with "~~" can close a strikeout after "\" and a line end. After
 * two spaces and a line end, Pandoc does not read a closer. Thus a hard line break directly before
 * such a raw node gets this form, if an empty subscript "~~" comes before the break.
 */
function breaksBeforeTildes(pieces: Piece[]): void {
  // Only an empty subscript "~~" before the break can open a strikeout.
  let opener = false;
  pieces.forEach((piece, index) => {
    const next = pieces[index + 1];
    if (piece.role === 'atom' && piece.raw === '~~') opener = true;
    if (opener && piece.role === 'break' && next?.role === 'atom' && next.raw.startsWith('~~')) {
      piece.raw = '  \n';
      piece.out = '  \n';
    }
  });
}

/**
 * True if a line could change the line before it into a setext heading or a pipe table. Such a
 * line has only "-", "=", ":", "|", "+", spaces and tabs, with one or more "-" or "=".
 */
export function isUnderlineLike(line: string): boolean {
  let mark = false;
  for (const char of line) {
    if (char === '-' || char === '=') mark = true;
    else if (char !== ':' && char !== '|' && char !== '+' && char !== ' ' && char !== '\t')
      return false;
  }
  return mark;
}

/**
 * True if a line after a first paragraph line can change the first line. Such a line agrees with
 * `isUnderlineLike`, or it is a definition line: ":" or "~", then a space, a tab or the end.
 */
export function changesLineBefore(line: string): boolean {
  return isUnderlineLike(line) || /^ {0,3}[:~](?:[ \t]|$)/.test(line);
}

/** The second line of a text, or undefined if the text has one line. */
export function secondLine(text: string): string | undefined {
  const first = text.indexOf('\n');
  if (first < 0) return undefined;
  const second = text.indexOf('\n', first + 1);
  return second < 0 ? text.slice(first + 1) : text.slice(first + 1, second);
}

/**
 * Rule W16: an atom with a line end is math or a raw inline. Such an atom can change the first
 * line of a paragraph. The line can become the header of a setext heading or of a pipe table, or
 * the term of a definition list. Then the writer puts a line end in place of the last space before
 * the atom. Thus the atom starts on the second line of the paragraph.
 */
function moveAtomsToNewLine(pieces: Piece[]): void {
  let lastSpace = -1;
  for (let index = 0; index < pieces.length; index += 1) {
    const piece = pieces[index];
    if (piece === undefined) continue;
    if (piece.role === 'char' && piece.raw === ' ') lastSpace = index;
    if (!piece.raw.includes('\n')) continue;
    if (piece.role === 'atom' && lastSpace >= 0 && changesLineBefore(secondLine(piece.raw) ?? '')) {
      const space = pieces[lastSpace];
      if (space !== undefined) {
        space.raw = '\n';
        space.out = '\n';
        space.fixed = '\n';
      }
      // The parser removes white space at the end and at the start of a line. Other spaces and
      // tabs next to the new line end become character references.
      for (const step of [-1, 1]) {
        for (
          let at = lastSpace + step, near = pieces[at];
          isWhitePiece(near);
          at += step, near = pieces[at]
        ) {
          fixReference(near);
        }
      }
    }
    // Only the first line of a paragraph can be a header.
    return;
  }
}

/** True if the first three pieces are the text "[ ]", "[x]" or "[X]". */
function isTaskText(pieces: readonly Piece[]): boolean {
  const text = pieces
    .slice(0, 3)
    .map((piece) => (piece.role === 'char' ? piece.raw : '\u0000'))
    .join('');
  return text === '[ ]' || text === '[x]' || text === '[X]';
}

function isWhitePiece(piece: Piece | undefined): piece is Piece {
  return piece?.role === 'char' && (piece.raw === ' ' || piece.raw === '\t');
}

function fixReference(piece: Piece): void {
  piece.fixed = `&#${piece.raw.codePointAt(0) ?? 32};`;
}

/** The source text of the pieces from `index`, up to `count` characters. */
function rawFrom(pieces: readonly Piece[], index: number, count: number): string {
  let text = '';
  for (let at = index; at < pieces.length && text.length < count; at += 1)
    text += pieces[at]?.raw ?? '';
  return text.slice(0, count);
}

/** The output text of the pieces from `index`, up to `count` characters. */
function outFrom(pieces: readonly Piece[], index: number, count: number): string {
  let text = '';
  for (let at = index; at < pieces.length && text.length < count; at += 1)
    text += pieces[at]?.out ?? '';
  return text.slice(0, count);
}

/** Line information for each piece: the start of its output line in the source text. */
interface LineInfo {
  /** The offset of each piece in the source text. */
  offsets: number[];
  /** The offset of the start of the line of each piece. */
  lineStarts: number[];
  /** True if the line of the piece starts at the paragraph start or after a hard break. */
  paragraphLines: boolean[];
  /** The offset of the end of the line of each piece. */
  lineEnds: number[];
  source: string;
}

function lineInfo(pieces: readonly Piece[]): LineInfo {
  const offsets: number[] = [];
  const lineStarts: number[] = [];
  const paragraphLines: boolean[] = [];
  let offset = 0;
  let lineStart = 0;
  let paragraphLine = true;
  for (const piece of pieces) {
    offsets.push(offset);
    lineStarts.push(lineStart);
    paragraphLines.push(paragraphLine);
    offset += piece.raw.length;
    const lineEnd = piece.raw.lastIndexOf('\n');
    if (lineEnd >= 0) {
      lineStart = offset - piece.raw.length + lineEnd + 1;
      paragraphLine = piece.role === 'break';
    }
  }
  const source = pieces.map((piece) => piece.raw).join('');
  const lineEnds: number[] = new Array<number>(pieces.length);
  let end = source.length;
  for (let index = pieces.length - 1; index >= 0; index -= 1) {
    const piece = pieces[index];
    const start = offsets[index] ?? 0;
    const firstEnd = piece === undefined ? -1 : piece.raw.indexOf('\n');
    if (firstEnd >= 0) end = start + firstEnd;
    lineEnds[index] = end;
  }
  return { offsets, lineStarts, paragraphLines, lineEnds, source };
}

/** The longest source text before a character that the rules look at. */
const LINE_BEFORE_LIMIT = 40;

/**
 * Write each textual citation group from the output after it. Returns true if an output changed.
 * The first call uses the source text after the group, because there is no output yet.
 */
function setTextualOutputs(pieces: Piece[], info: LineInfo, fromOutput: boolean): boolean {
  let changed = false;
  pieces.forEach((piece, index) => {
    if (piece.role !== 'textual' || piece.group === undefined) return;
    const following = fromOutput ? outFrom(pieces, index + 1, 3) : rawFrom(pieces, index + 1, 3);
    const lineStart = (info.lineStarts[index] ?? 0) === (info.offsets[index] ?? 0);
    const paragraphStart = lineStart && (info.paragraphLines[index] ?? false);
    const out = writeTextualGroup(piece.group, following, paragraphStart);
    if (out !== piece.out) changed = true;
    piece.out = out;
    piece.raw = out;
  });
  return changed;
}

/** Find the escapes from the right to the left. `forced` gives the output of some characters. */
function escapePieces(
  pieces: Piece[],
  info: LineInfo,
  options: InlineOptions,
  forced: ReadonlyMap<number, string>,
): void {
  for (let index = pieces.length - 1; index >= 0; index -= 1) {
    const piece = pieces[index];
    if (piece === undefined || piece.role !== 'char') continue;
    const char = piece.raw;
    const next = pieces[index + 1];
    const forcedOut = piece.fixed ?? forced.get(index);
    if (forcedOut !== undefined) {
      piece.out = forcedOut;
      continue;
    }
    // Before a hard break, the output line ends with "\", not with the space (rule W2).
    const atLineEnd = next === undefined || next.out.startsWith('\n');
    if (char === NBSP) {
      const beforeClose = next?.role === 'close';
      piece.out = atLineEnd || beforeClose ? NBSP_ENTITY : '\\ ';
      continue;
    }
    // The adjacent citation groups rule: a textual group, white space, then a bracketed group.
    // The same for a raw TeX command, white space, then a group that is not text. Pandoc reads
    // "[...]" and "{...}" after the command as part of the command.
    const previousPiece = pieces[index - 1];
    if (
      (char === ' ' || char === '\t') &&
      (previousPiece?.role === 'textual' || previousPiece?.texCommand === true)
    ) {
      let at = index;
      while (pieces[at]?.role === 'char' && (pieces[at]?.raw === ' ' || pieces[at]?.raw === '\t'))
        at += 1;
      const after = pieces[at];
      const joins =
        previousPiece.role === 'textual'
          ? after?.role === 'bracketed'
          : after !== undefined && after.role !== 'char' && /^[[{]/.test(after.out);
      if (joins) {
        piece.out = `&#${char.codePointAt(0) ?? 32};`;
        continue;
      }
    }
    // The parser removes U+FEFF at the start of the text (a byte order mark).
    if (char === '\uFEFF' && index === 0 && options.bodyStart === true) {
      piece.out = characterReference(char);
      continue;
    }
    // Pandoc reads "[ ]", "[x]" or "[X]" and a space at the start of a list item as a task box,
    // also with escapes. A character reference for the space keeps the text.
    if (char === ' ' && index === 3 && options.itemStart === true && isTaskText(pieces)) {
      piece.out = characterReference(char);
      continue;
    }
    // Pandoc reads a citation after a letter or a digit as text (rule C3). A "$" before a digit
    // does not close inline math. A character reference keeps the citation and the math.
    if (
      (next?.role === 'textual' && isLetterOrDigit(char)) ||
      (previousPiece?.role === 'atom' &&
        /^\$[^$]/.test(previousPiece.out) &&
        previousPiece.out.endsWith('$') &&
        /^[0-9]$/.test(char))
    ) {
      piece.out = characterReference(char);
      continue;
    }
    if (char.length !== 1 || !/[\\`*_[\]^~{$@\-.!<&(|#>+=:%)]/.test(char)) {
      piece.out = char;
      continue;
    }
    const previous = pieces[index - 1];
    const offset = info.offsets[index] ?? 0;
    const lineStart = info.lineStarts[index] ?? 0;
    const lineEnd = info.lineEnds[index] ?? info.source.length;
    const view: EscapeView = {
      char,
      before: previous === undefined ? undefined : lastChar(previous.out),
      after: next === undefined ? undefined : firstChar(next.out),
      following: outFrom(pieces, index + 1, 40),
      nextIsTextualGroup: next?.role === 'textual',
      afterLinkOrGroup:
        previous?.role === 'linkEnd' ||
        previous?.role === 'bracketed' ||
        (previous?.role === 'textual' && previous.out.endsWith(']')),
      content: options.content,
      lineBefore:
        offset - lineStart <= LINE_BEFORE_LIMIT ? info.source.slice(lineStart, offset) : null,
      lineRest: info.source.slice(offset, Math.min(lineEnd, offset + 200)),
      paragraphLine: info.paragraphLines[index] ?? false,
      last: index === pieces.length - 1,
      bodyStart: options.bodyStart === true,
      nearTable: options.nearTable === true,
    };
    piece.out = needsEscape(view) ? `\\${char}` : char;
  }
}

function firstChar(text: string): string | undefined {
  if (text === '') return undefined;
  const point = text.codePointAt(0);
  return point === undefined ? undefined : String.fromCodePoint(point);
}

function lastChar(text: string): string | undefined {
  if (text === '') return undefined;
  const low = text.charCodeAt(text.length - 1);
  if (low >= 0xdc00 && low <= 0xdfff && text.length >= 2) return text.slice(-2);
  return text.slice(-1);
}

function isDelimiter(piece: Piece | undefined): boolean {
  return piece?.role === 'open' || piece?.role === 'close';
}

/** The numeric character reference of a character. */
function characterReference(char: string): string {
  return `&#${char.codePointAt(0) ?? 0};`;
}

/**
 * Check the flanking of each delimiter run (Section 10.2). If a run cannot open or close, the
 * function forces a numeric character reference for the character outside the run.
 * Returns true if it added a forced output.
 */
function fixFlanking(pieces: readonly Piece[], forced: Map<number, string>): boolean {
  let changed = false;
  let index = 0;
  while (index < pieces.length) {
    if (!isDelimiter(pieces[index])) {
      index += 1;
      continue;
    }
    const start = index;
    let opens = false;
    let closes = false;
    while (isDelimiter(pieces[index])) {
      if (pieces[index]?.role === 'open') opens = true;
      else closes = true;
      index += 1;
    }
    const beforePiece = pieces[start - 1];
    const afterPiece = pieces[index];
    const before = beforePiece === undefined ? undefined : lastChar(beforePiece.out);
    const after = afterPiece === undefined ? undefined : firstChar(afterPiece.out);
    const leftFlanking =
      !isUnicodeWhite(after) &&
      (!isUnicodePunctuation(after) || isUnicodeWhite(before) || isUnicodePunctuation(before));
    const rightFlanking =
      !isUnicodeWhite(before) &&
      (!isUnicodePunctuation(before) || isUnicodeWhite(after) || isUnicodePunctuation(after));
    if (opens && !leftFlanking && beforePiece?.role === 'char' && !forced.has(start - 1)) {
      forced.set(start - 1, characterReference(beforePiece.raw));
      changed = true;
    }
    if (closes && !rightFlanking && afterPiece?.role === 'char' && !forced.has(index)) {
      forced.set(index, characterReference(afterPiece.raw));
      changed = true;
    }
  }
  return changed;
}

/**
 * The greatest number of passes. A pass can force character references for the flanking rules,
 * and it can change the output of a textual citation group.
 */
const MAX_PASSES = 6;

/**
 * Write inline content. The result can contain LF: a hard break, and line ends in inline math,
 * display math and raw inlines. The caller adds the container prefix to each line.
 */
export function writeInlines(children: readonly MdInline[], options: InlineOptions): string {
  const pieces = makePieces(children, options.content === 'cell');
  if (options.content === 'paragraph') moveAtomsToNewLine(pieces);
  setTextualOutputs(pieces, lineInfo(pieces), false);
  const forced = new Map<number, string>();
  for (let pass = 0; pass < MAX_PASSES; pass += 1) {
    const info = lineInfo(pieces);
    escapePieces(pieces, info, options, forced);
    const flanking = fixFlanking(pieces, forced);
    const textual = setTextualOutputs(pieces, info, true);
    if (!flanking && !textual) break;
  }
  return pieces.map((piece) => piece.out).join('');
}
