// The Pandoc 3.14 math grammar on strings (docs/M2-DESIGN.md Section 7.5, rules X1 to X10).
//
// Source: pandoc 3.14 `Text/Pandoc/Parsing/Math.hs`, function `mathWith`. The micromark
// constructs in `math.ts` use the same rules on a stream. The citation grammar uses this
// function to find math in an affix.

/** The result of a math scan. */
export interface MathScan {
  /** The index after the closing delimiter. */
  end: number;
  display: boolean;
  /** The text between the delimiters, with no white space at the start or the end (X7). */
  value: string;
}

/** The greatest depth of brace groups in math (rule M7). */
export const MAX_MATH_GROUP_DEPTH = 64;

function isSpaceOrTab(char: string | undefined): boolean {
  return char === ' ' || char === '\t';
}

function isAsciiDigit(char: string | undefined): boolean {
  return char !== undefined && char >= '0' && char <= '9';
}

/** True if a blank line starts at `index` (spaces and tabs, then LF or the end of the text). */
function blankLineAt(text: string, index: number, limit: number): boolean {
  let at = index;
  while (at < limit && isSpaceOrTab(text[at])) at += 1;
  return at >= limit || text[at] === '\n';
}

/**
 * Memo for the scans of one text with one limit (rule M6). Without it, a text with many "{" or
 * "%" characters could take quadratic time.
 */
export interface MathMemo {
  /** The index after the "}" that closes the group at an index, or -1. */
  groupEnd: Map<number, number>;
  /** The depth of the deepest group in the group at an index. */
  groupDepth: Map<number, number>;
  /** The last search for a LF: the search start and the result. */
  lineFeedFrom: number;
  lineFeedAt: number;
}

export function createMathMemo(): MathMemo {
  return { groupEnd: new Map(), groupDepth: new Map(), lineFeedFrom: -1, lineFeedAt: -1 };
}

/** The index of the next LF at or after `index`, or -1. */
function nextLineFeed(text: string, index: number, memo: MathMemo): number {
  if (memo.lineFeedFrom >= 0 && index >= memo.lineFeedFrom) {
    if (memo.lineFeedAt < 0 || index <= memo.lineFeedAt) return memo.lineFeedAt;
  }
  const found = text.indexOf('\n', index);
  memo.lineFeedFrom = index;
  memo.lineFeedAt = found;
  return found;
}

/** Scan a TeX comment at text[index] ("%"). Returns the index after its LF, or -1. */
function scanComment(text: string, index: number, limit: number, memo: MathMemo): number {
  const lineEnd = nextLineFeed(text, index, memo);
  if (lineEnd < 0 || lineEnd >= limit) return -1;
  if (blankLineAt(text, lineEnd + 1, limit)) return -1;
  return lineEnd + 1;
}

/** Scan a brace group at text[index] ("{"). Returns the index after "}", or -1 (rule X5). */
function scanGroup(text: string, index: number, limit: number, memo: MathMemo): number {
  const known = memo.groupEnd.get(index);
  if (known !== undefined) return known;
  // The open groups, with the depth of the deepest group in each.
  const open: number[] = [];
  const deepest: number[] = [];
  const fail = (): number => {
    for (const start of open) memo.groupEnd.set(start, -1);
    return -1;
  };
  let at = index;
  while (at < limit) {
    const char = text[at];
    if (char === '%') {
      const end = scanComment(text, at, limit, memo);
      if (end < 0) return fail();
      at = end;
      continue;
    }
    if (char === '\n') {
      if (blankLineAt(text, at + 1, limit)) return fail();
      at += 1;
      continue;
    }
    if (char === '\\') {
      if (at + 1 >= limit) return fail();
      if (text[at + 1] === '\n' && blankLineAt(text, at + 2, limit)) return fail();
      at += 2;
      continue;
    }
    if (char === '{') {
      const inner = open.length > 0 ? memo.groupEnd.get(at) : undefined;
      if (inner !== undefined) {
        if (inner < 0) return fail();
        const depth = open.length + (memo.groupDepth.get(at) ?? 1);
        if (depth > MAX_MATH_GROUP_DEPTH) {
          memo.groupEnd.set(index, -1);
          return -1;
        }
        for (let level = 0; level < deepest.length; level += 1) {
          deepest[level] = Math.max(deepest[level] ?? 0, depth - level);
        }
        at = inner;
        continue;
      }
      open.push(at);
      deepest.push(1);
      if (open.length > MAX_MATH_GROUP_DEPTH) {
        // Only the outer group is too deep. An inner group can be valid alone.
        memo.groupEnd.set(index, -1);
        return -1;
      }
      for (let level = 0; level < deepest.length; level += 1) {
        deepest[level] = Math.max(deepest[level] ?? 0, open.length - level);
      }
    } else if (char === '}') {
      const start = open.pop();
      const depth = deepest.pop() ?? 1;
      if (start !== undefined) {
        memo.groupEnd.set(start, at + 1);
        memo.groupDepth.set(start, depth);
      }
      if (open.length === 0) return at + 1;
    }
    at += 1;
  }
  return fail();
}

function scanWith(
  text: string,
  index: number,
  limit: number,
  display: boolean,
  memo: MathMemo,
): MathScan | null {
  const open = display ? '$$' : '$';
  if (!text.startsWith(open, index)) return null;
  const contentStart = index + open.length;
  if (!display) {
    const next = text[contentStart];
    if (next === undefined || /\s/u.test(next)) return null;
  }
  // The content does not start with the closing delimiter (Pandoc `many1Till`).
  if (text.startsWith(open, contentStart)) return null;
  let at = contentStart;
  let units = 0;
  while (at < limit) {
    if (units > 0 && text.startsWith(open, at) && at + open.length <= limit) {
      const end = at + open.length;
      if (!display && isAsciiDigit(text[end])) return null;
      const value = trimMath(text.slice(contentStart, at));
      return { end, display, value };
    }
    units += 1;
    const char = text[at];
    if (char === '%') {
      const end = scanComment(text, at, limit, memo);
      if (end < 0) return null;
      at = end;
      continue;
    }
    if (char === '{') {
      const end = scanGroup(text, at, limit, memo);
      if (end < 0) return null;
      at = end;
      continue;
    }
    if (isSpaceOrTab(char)) {
      while (at < limit && isSpaceOrTab(text[at])) at += 1;
      if (!display && text[at] === '$') return null;
      continue;
    }
    if (char === '\n') {
      if (blankLineAt(text, at + 1, limit)) return null;
      if (!display && text[at + 1] === '$') return null;
      at += 1;
      continue;
    }
    if (char === '\\') {
      if (at + 1 >= limit) return null;
      at += 2;
      continue;
    }
    at += 1;
  }
  return null;
}

/** Scan math at text[index]: display math first, then inline math (rule X9). */
export function scanMath(
  text: string,
  index: number,
  limit = text.length,
  memo: MathMemo = createMathMemo(),
): MathScan | null {
  if (text[index] !== '$') return null;
  return scanWith(text, index, limit, true, memo) ?? scanWith(text, index, limit, false, memo);
}

/**
 * Remove spaces, tabs and line ends at the start and the end of TeX text (rule X7). As in Pandoc,
 * an escaped white space character at the end stays: `\ ` and a backslash before a line end.
 */
export function trimMath(text: string): string {
  const white = (char: string | undefined): boolean =>
    char === ' ' || char === '\t' || char === '\n';
  let start = 0;
  let end = text.length;
  while (start < end && white(text[start])) start += 1;
  while (end > start && white(text[end - 1])) {
    let slashes = 0;
    while (end - 2 - slashes >= start && text[end - 2 - slashes] === '\\') slashes += 1;
    if (slashes % 2 === 1) break;
    end -= 1;
  }
  return text.slice(start, end);
}
