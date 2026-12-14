// Input text and display width (docs/M2-DESIGN.md Sections 7.2 and 10.7).

/** The result of `normalizeMarkdownText`. */
export interface NormalizedText {
  /** The text with no byte order mark. CRLF and CR are LF. */
  text: string;
  hadByteOrderMark: boolean;
  hadCarriageReturns: boolean;
}

/** Remove U+FEFF at offset 0. Change CRLF to LF, then each other CR to LF. */
export function normalizeText(text: string): NormalizedText {
  const hadByteOrderMark = text.charCodeAt(0) === 0xfeff;
  const withoutMark = hadByteOrderMark ? text.slice(1) : text;
  const hadCarriageReturns = withoutMark.includes('\r');
  const normalized = hadCarriageReturns
    ? withoutMark.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
    : withoutMark;
  return { text: normalized, hadByteOrderMark, hadCarriageReturns };
}

/** The ranges of wide characters (East Asian Width W and F). */
const WIDE_RANGES: [number, number][] = [
  [0x1100, 0x115f],
  [0x231a, 0x231b],
  [0x2329, 0x232a],
  [0x23e9, 0x23ec],
  [0x23f0, 0x23f0],
  [0x23f3, 0x23f3],
  [0x25fd, 0x25fe],
  [0x2614, 0x2615],
  [0x2648, 0x2653],
  [0x267f, 0x267f],
  [0x2693, 0x2693],
  [0x26a1, 0x26a1],
  [0x26aa, 0x26ab],
  [0x26bd, 0x26be],
  [0x26c4, 0x26c5],
  [0x26ce, 0x26ce],
  [0x26d4, 0x26d4],
  [0x26ea, 0x26ea],
  [0x26f2, 0x26f3],
  [0x26f5, 0x26f5],
  [0x26fa, 0x26fa],
  [0x26fd, 0x26fd],
  [0x2705, 0x2705],
  [0x270a, 0x270b],
  [0x2728, 0x2728],
  [0x274c, 0x274c],
  [0x274e, 0x274e],
  [0x2753, 0x2755],
  [0x2757, 0x2757],
  [0x2795, 0x2797],
  [0x27b0, 0x27b0],
  [0x27bf, 0x27bf],
  [0x2b1b, 0x2b1c],
  [0x2b50, 0x2b50],
  [0x2b55, 0x2b55],
  [0x2e80, 0x303e],
  [0x3041, 0x33ff],
  [0x3400, 0x4dbf],
  [0x4e00, 0x9fff],
  [0xa000, 0xa4cf],
  [0xa960, 0xa97f],
  [0xac00, 0xd7a3],
  [0xf900, 0xfaff],
  [0xfe10, 0xfe19],
  [0xfe30, 0xfe6f],
  [0xff00, 0xff60],
  [0xffe0, 0xffe6],
  [0x16fe0, 0x16fe4],
  [0x17000, 0x18cff],
  [0x1b000, 0x1b2ff],
  [0x1f004, 0x1f004],
  [0x1f0cf, 0x1f0cf],
  [0x1f18e, 0x1f18e],
  [0x1f191, 0x1f19a],
  [0x1f200, 0x1f251],
  [0x1f300, 0x1f64f],
  [0x1f680, 0x1f6ff],
  [0x1f7e0, 0x1f7eb],
  [0x1f90c, 0x1f9ff],
  [0x1fa70, 0x1faff],
  [0x20000, 0x2fffd],
  [0x30000, 0x3fffd],
];

function isWide(codePoint: number): boolean {
  let low = 0;
  let high = WIDE_RANGES.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const range = WIDE_RANGES[middle];
    if (!range) return false;
    if (codePoint < range[0]) high = middle - 1;
    else if (codePoint > range[1]) low = middle + 1;
    else return true;
  }
  return false;
}

/**
 * The display width of a text, as Pandoc calculates it for tables (`realLength`). A wide East
 * Asian character counts 2. A combining character, U+00AD and U+200B count 0. An emoji sequence
 * with a zero width joiner, a skin tone modifier or variation selector 16 counts 2.
 */
export function displayWidth(text: string): number {
  let width = 0;
  // The width of the last character that has a width.
  let last = 0;
  let joined = false;
  for (const char of text) {
    const codePoint = char.codePointAt(0) ?? 0;
    // Variation selector 16 gives the emoji form, with a width of 2.
    if (codePoint === 0xfe0f) {
      if (last === 1) width += 1;
      last = 2;
      continue;
    }
    if (/\p{M}/u.test(char) || codePoint === 0x200b || codePoint === 0xad) continue;
    // An emoji skin tone modifier has no width of its own.
    if (codePoint >= 0x1f3fb && codePoint <= 0x1f3ff) continue;
    // The character after a zero width joiner joins the emoji before it.
    if (codePoint === 0x200d) {
      joined = true;
      continue;
    }
    if (joined) {
      joined = false;
      continue;
    }
    last = isWide(codePoint) ? 2 : 1;
    width += last;
  }
  return width;
}
