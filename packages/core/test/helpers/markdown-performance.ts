// Helpers of the speed tests of the Markdown mapper (docs/M2-DESIGN.md Section 12.5 and
// docs/M2B-DESIGN.md Section 12.4).
//
// The four files markdown-performance*.test.ts use them. Each file has one half of the parse tests
// or of the write tests of the pathological inputs, so that the files run in parallel. Set
// PANELSCRIBE_PERF_LOG=1 to show the measured times.

import { describe, expect, it } from 'vitest';
import { parseMarkdown, writeMarkdown } from '../../src/markdown/index.js';

/** The time of one call, in milliseconds. */
export function timeOf(run: () => void): number {
  const start = performance.now();
  run();
  return performance.now() - start;
}

/** The minimum time of a number of calls, in milliseconds. */
export function minimumTimeOf(run: () => void, runs: number): number {
  let best = Number.POSITIVE_INFINITY;
  for (let index = 0; index < runs; index += 1) best = Math.min(best, timeOf(run));
  return best;
}

// ---------------------------------------------------------------------------------------
// Pathological input
// ---------------------------------------------------------------------------------------

export const INPUT_LENGTH = 20_000;
export const PATHOLOGICAL_LIMIT_MS = 1000;
/** The maximum factor between the time for 20,000 characters and the time for 10,000 characters. */
export const GROWTH_LIMIT = 3;
/**
 * The growth check applies only if the time for 20,000 characters is this value or more. A shorter
 * time is too small for a stable factor, and it is not slow.
 */
export const GROWTH_MINIMUM_MS = 50;
/** The number of runs for the minimum time. */
export const RUNS = 2;

export interface PathologicalInput {
  /** The name in the test name. */
  name: string;
  /** The text that the input repeats. Not used if `make` is set. */
  unit: string;
  /** The text at the end of the input, after the repeated text. */
  end?: string;
  /** Make the input of a given length. Use it for an input that is not one repeated text. */
  make?: (length: number) => string;
  /**
   * True if the parse of the input is quadratic in micromark 4.0.3 itself (docs/M2-DESIGN.md Section 16,
   * O13). The parse test then has no growth check. The time limit for 20,000 characters still applies.
   */
  parseQuadraticInMicromark?: boolean;
  /**
   * True if the write of the input is quadratic in micromark 4.0.3 itself (O13). The write includes
   * a check, and the check parses the written text again. The write test then uses 10,000 characters
   * and has no growth check. The time limit of 1000 ms applies to the 10,000 characters.
   */
  writeQuadraticInMicromark?: boolean;
}

/** Section 12.5: each input repeats one of these texts. */
export const PATHOLOGICAL_INPUTS: readonly PathologicalInput[] = [
  { name: '"["', unit: '[' },
  { name: '"]"', unit: ']' },
  { name: '"[@a "', unit: '[@a ' },
  { name: '"@a ["', unit: '@a [' },
  { name: '"{"', unit: '{' },
  { name: '"^["', unit: '^[' },
  { name: '"[^1]"', unit: '[^1]' },
  { name: '"$"', unit: '$' },
  { name: '"$a{"', unit: '$a{' },
  { name: '"$\\frac{"', unit: '$\\frac{' },
  { name: '"$$"', unit: '$$ a ' },
  { name: '"*"', unit: '*' },
  { name: '"_"', unit: '_' },
  { name: 'backticks', unit: '`' },
  { name: '"<"', unit: '<' },
  { name: '"<a "', unit: '<a ' },
  { name: '"|"', unit: '|' },
  { name: '"|" in a table', unit: '|', end: '\n' },
  { name: 'backslashes', unit: '\\' },
  { name: '"@"', unit: '@' },
  { name: '"(@"', unit: '(@' },
  { name: '"[@a]{"', unit: '[@a]{' },
  // micromark 4.0.3 merges adjacent data events with one `events.splice` for each run
  // (`resolveAllText` in micromark/lib/initialize/text.js). For this input at 20,000 characters,
  // plain micromark does 5,007 splices that move 100,040,004 array elements. At 8,000 characters,
  // it does 2,002 splices that move 16,016,004 elements. The parser of Panelscribe does the same splices.
  // The time grows quadratically, and the factor for 10,000 to 20,000 characters was 2.2 to 4.3.
  { name: '"[x]("', unit: '[x](', parseQuadraticInMicromark: true },
  { name: '"!["', unit: '![' },
  { name: '"~~"', unit: '~~' },
  { name: 'TeX commands with an open group', unit: '\\x{' },
  { name: '"\\begin{x}" and a blank line', unit: '\\begin{x}\n\n' },
  { name: '":::" and a blank line', unit: ':::\n\n' },
  { name: '"---", "a" and a blank line', unit: '---\na\n\n' },
  { name: 'unclosed backtick fences', unit: '```\nx\n' },
  { name: 'unclosed tilde fences', unit: '~~~\nx\n' },
  { name: 'one long line of words', unit: 'word ' },
  { name: 'many short lines', unit: 'a\n' },
  { name: 'deep block quotes ("> ")', unit: '> ', end: 'x' },
  { name: 'deep bullet lists ("- ")', unit: '- ', end: 'x' },
  { name: 'deep bullet lists ("+ ")', unit: '+ ', end: 'x' },
  { name: 'deep ordered lists ("1. ")', unit: '1. ', end: 'x' },
  { name: 'deep lists in block quotes ("> - ")', unit: '> - ', end: 'x' },
  // M2b (docs/M2B-DESIGN.md Section 12.4): divs, spans, attribute blocks, labels and comments.
  { name: 'deep unclosed divs ("::: a")', unit: '::: a\n' },
  { name: 'closing fences with no div (":::")', unit: ':::\n' },
  { name: 'empty divs ("::: a" and ":::")', unit: '::: a\n:::\n' },
  { name: 'divs in block quotes ("::: a" and "> ")', unit: '::: a\n> ' },
  { name: 'divs in list items ("- ::: a")', unit: '- ::: a\n' },
  // The line ":::" at column 0 ends the list or the block quote. Thus the input is a sequence of
  // containers and paragraphs. micromark 4.0.3 is quadratic for such a sequence: plain micromark takes
  // 1,249 ms for 20,000 characters of "- a", a blank line, "b" and a blank line. Most of the time is in
  // `consume` of micromark-util-edit-map and in `writeToChild` of micromark/lib/initialize/document.js.
  // The written text is up to 1.75 times as long as the input. For "> ::: a" and ":::", the measured
  // times for 10,000 and 20,000 characters were: parse 87 and 302 ms, write 231 and 943 ms.
  {
    name: 'divs in list items with a closing fence ("- ::: a" and ":::")',
    unit: '- ::: a\n:::\n',
    parseQuadraticInMicromark: true,
    writeQuadraticInMicromark: true,
  },
  {
    name: 'divs in block quotes with a closing fence ("> ::: a" and ":::")',
    unit: '> ::: a\n:::\n',
    parseQuadraticInMicromark: true,
    writeQuadraticInMicromark: true,
  },
  {
    name: 'divs in list items with a blank line and a closing fence',
    unit: '- ::: a\n\n:::\n',
    parseQuadraticInMicromark: true,
    writeQuadraticInMicromark: true,
  },
  // The same micromark splices as for "[x](": plain micromark 4.0.3 does 5,009 splices in
  // `resolveAllText` that move 99,980,000 array elements for 20,000 characters, and 2,509 splices that
  // move 24,990,000 elements for 10,000 characters (counted with a wrapper of Array.prototype.splice).
  // The parser of Panelscribe M2a (before M2b) did the same splices: 17 ms for 10,000 characters and
  // 283 ms for 20,000 characters.
  { name: '"[a]{"', unit: '[a]{', parseQuadraticInMicromark: true },
  { name: '"[]{.c}"', unit: '[]{.c}' },
  { name: '"]{.c}"', unit: ']{.c}' },
  // The same micromark splices as for "[x](": plain micromark 4.0.3 does 1,484 splices that move
  // 8,179,631 array elements for 10,000 characters, and 2,918 splices that move 32,684,121 elements for
  // 20,000 characters. With a garbage collection before each run, the factor for 10,000 to 20,000
  // characters was 4.8 to 6.0. Without it, the factor was 2.2 to 6.8, thus the check failed at random.
  { name: 'spans with an open value', unit: '[a]{k="', parseQuadraticInMicromark: true },
  { name: 'attribute blocks with an open value', unit: '{k="' },
  { name: '"{#a "', unit: '{#a ' },
  { name: '"{.a "', unit: '{.a ' },
  { name: 'attribute blocks with an open single-quoted value', unit: "{k='a " },
  { name: 'deep spans ("[" and "]{.c}")', unit: '[', make: deepSpans },
  { name: '"$$x$$ {#eq:"', unit: '$$x$$ {#eq:' },
  { name: '"$$x$$ {#eq:a}"', unit: '$$x$$ {#eq:a}' },
  { name: '"# a {#b" lines', unit: '# a {#b\n' },
  { name: '"# a {#b}" lines', unit: '# a {#b}\n' },
  { name: 'one attribute block with classes', unit: '.a ', make: longClasses },
  { name: 'one attribute block with a long value', unit: 'a', make: longValue },
  { name: 'comment starts', unit: '[c]{.comment-start comment-id="0"}' },
  { name: 'comment ends', unit: '[]{.comment-end comment-id="0"}' },
];

/** `[` n times, `a`, then `]{.c}` n times (deep spans), with `a` at the end to fill the length. */
function deepSpans(length: number): string {
  const levels = Math.floor((length - 1) / 6);
  return `${'['.repeat(levels)}a${']{.c}'.repeat(levels)}${'a'.repeat(length - 1 - levels * 6)}`;
}

/** One span with an attribute block of `length` characters: `[x]{.a .a ... .a}`. */
function longClasses(length: number): string {
  const size = length - '[x]{}'.length;
  return `[x]{${'.a '
    .repeat(Math.ceil(size / 3))
    .slice(0, size)
    .trimEnd()
    .padEnd(size, 'a')}}`;
}

/** One span with a value of `length` characters: `[x]{k="aaa...a"}`. */
function longValue(length: number): string {
  return `[x]{k="${'a'.repeat(length - '[x]{k=""}'.length)}"}`;
}

/** The text of a table header, used for the input '"|" in a table'. */
const TABLE_START = '| a | b |\n| --- | --- |\n';

/** Show the measured times if PANELSCRIBE_PERF_LOG is set. */
function log(name: string, halfTime: number, fullTime: number, unit: string, length: number): void {
  if ((process.env.PANELSCRIBE_PERF_LOG ?? '') === '') return;
  console.log(
    `${name}: ${halfTime.toFixed(1)} ms for ${length / 2} ${unit}, ` +
      `${fullTime.toFixed(1)} ms for ${length} ${unit}`,
  );
}

/** Make an input with a given length: the unit, repeated, then the end text. */
export function makeInput(input: PathologicalInput, length: number): string {
  if (input.make !== undefined) return input.make(length);
  const start = input.name === '"|" in a table' ? TABLE_START : '';
  const end = input.end ?? '';
  const size = length - start.length - end.length;
  return start + input.unit.repeat(Math.ceil(size / input.unit.length)).slice(0, size) + end;
}

/** The number of measurements of the growth before the test fails. */
const GROWTH_ATTEMPTS = 3;

/**
 * Check that an operation is fast and grows linearly. `make(size)` makes the value for the operation,
 * for example the input text of a given length, or the tree of this text for the writer. The time of
 * `make` does not count. `name` and `unit` give the text of the failure messages.
 *
 * The function first runs the operation on the sizes 2,500 and 5,000. If a run takes more than its
 * part of the limit (for example 250 ms for 5,000), it runs the operation one more time. A different
 * process can make one run slow. If the faster run also takes more than this part, the size 20,000
 * takes more than the limit, because the time grows linearly or faster. Then the test fails at once.
 * Thus a slow algorithm does not stop the test run for a long time.
 *
 * Then it measures the sizes 10,000 and 20,000. A different process can make one measurement slow.
 * Thus the growth check measures again, up to 3 times, before the test fails. With `checkGrowth` set to
 * false, only the time limit applies.
 *
 * `length` (default 20,000) changes the size of the limit and of the last measurement. The first
 * measurement then uses one half of `length`.
 */
export function expectFastAndLinear<T>(
  make: (size: number) => T,
  operation: (value: T) => void,
  name: string,
  unit = 'characters',
  checkGrowth = true,
  length = INPUT_LENGTH,
): void {
  const timeFor = (value: T): number => timeOf(() => operation(value));
  timeFor(make(1000));
  for (const size of [2500, 5000]) {
    const value = make(size);
    const budget = (PATHOLOGICAL_LIMIT_MS * size) / length;
    let time = timeFor(value);
    if (time > budget) time = Math.min(time, timeFor(value));
    if (time > budget) {
      expect.fail(
        `The operation took ${time.toFixed(0)} ms for ${size} ${unit} (limit ${budget} ms). ` +
          `Thus it takes more than ${PATHOLOGICAL_LIMIT_MS} ms for ${length} ${unit}.`,
      );
    }
  }
  const half = make(length / 2);
  const full = make(length);
  const measure = (): [number, number] => {
    let halfTime = Number.POSITIVE_INFINITY;
    let fullTime = Number.POSITIVE_INFINITY;
    // Alternate the two sizes, so that a slow period of the computer affects both.
    for (let run = 0; run < RUNS; run += 1) {
      halfTime = Math.min(halfTime, timeFor(half));
      fullTime = Math.min(fullTime, timeFor(full));
      // The operation is too slow. More runs do not change the result.
      if (fullTime >= PATHOLOGICAL_LIMIT_MS) break;
    }
    log(name, halfTime, fullTime, unit, length);
    return [halfTime, fullTime];
  };
  let [halfTime, fullTime] = measure();
  expect(fullTime, `the time for ${length} ${unit}, in ms`).toBeLessThan(PATHOLOGICAL_LIMIT_MS);
  if (!checkGrowth) return;
  for (let attempt = 1; attempt < GROWTH_ATTEMPTS; attempt += 1) {
    if (fullTime < GROWTH_MINIMUM_MS || fullTime < GROWTH_LIMIT * halfTime) return;
    [halfTime, fullTime] = measure();
  }
  if (fullTime < GROWTH_MINIMUM_MS) return;
  expect(
    fullTime / halfTime,
    `the time for ${length} ${unit} (${fullTime.toFixed(0)} ms) divided by the time for ` +
      `${length / 2} ${unit} (${halfTime.toFixed(0)} ms)`,
  ).toBeLessThan(GROWTH_LIMIT);
}

/** The time limit of one test. A slow parser can take much longer than the limit of the check. */
export const TEST_TIMEOUT_MS = 60_000;

/**
 * One half of the pathological inputs: the inputs with an even index (0) or an odd index (1). Two
 * files of 30 tests run in parallel and take less time than one file of 60 tests.
 */
export function inputHalf(half: 0 | 1): PathologicalInput[] {
  return PATHOLOGICAL_INPUTS.filter((_, index) => index % 2 === half);
}

/** The parse tests of pathological inputs: the time limit and the linear growth. */
export function describePathologicalParse(inputs: readonly PathologicalInput[]): void {
  describe('the parse of pathological input', () => {
    for (const input of inputs) {
      const checkGrowth = input.parseQuadraticInMicromark !== true;
      const growth = checkGrowth
        ? 'with linear growth'
        : 'with no growth check, because micromark is quadratic for this input (O13)';
      it(
        `parses ${INPUT_LENGTH} characters of ${input.name} in less than ${PATHOLOGICAL_LIMIT_MS} ms, ${growth}`,
        { timeout: TEST_TIMEOUT_MS },
        () => {
          expectFastAndLinear(
            (length) => makeInput(input, length),
            (text) => {
              parseMarkdown(text);
            },
            input.name,
            'characters',
            checkGrowth,
          );
        },
      );
    }
  });
}

/**
 * The write tests of pathological inputs: the time limit and the linear growth. Each write includes
 * checkMarkdownTree: a write, a parse and a compare.
 */
export function describePathologicalWrite(inputs: readonly PathologicalInput[]): void {
  describe('the write of pathological input', () => {
    for (const input of inputs) {
      const quadratic = input.writeQuadraticInMicromark === true;
      const size = quadratic ? INPUT_LENGTH / 2 : INPUT_LENGTH;
      const growth = quadratic
        ? 'with no growth check, because micromark is quadratic for the written text (O13)'
        : 'with linear growth';
      it(
        `writes the tree of ${size} characters of ${input.name} in less than ${PATHOLOGICAL_LIMIT_MS} ms, ${growth}`,
        { timeout: TEST_TIMEOUT_MS },
        () => {
          expectFastAndLinear(
            (length) => parseMarkdown(makeInput(input, length)),
            (tree) => {
              writeMarkdown(tree);
            },
            input.name,
            'characters',
            !quadratic,
            size,
          );
        },
      );
    }
  });
}
