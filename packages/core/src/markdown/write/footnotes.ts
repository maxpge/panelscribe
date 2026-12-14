// Footnote definitions (docs/M2-DESIGN.md Section 10.6).
//
// After step N8 of the normal form, the definitions are at the end of the root with the labels
// 1, 2 and so on. The block writer writes them with these prefixes.

/** The number of spaces of indentation of the lines after the first line of a definition. */
export const FOOTNOTE_INDENT = 4;

/** The prefix of the first line and of the other lines of a footnote definition. */
export function footnotePrefix(label: string): { first: string; rest: string } {
  return { first: `[^${label}]: `, rest: ' '.repeat(FOOTNOTE_INDENT) };
}
