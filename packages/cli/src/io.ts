// Output and exit codes of the CLI.

/** The connection of a command to the terminal. Tests give their own implementation. */
export interface CliIo {
  /** Write one line to the standard output. */
  stdout(line: string): void;
  /** Write one line to the standard error output. */
  stderr(line: string): void;
  /** The working folder. Relative paths start from this folder. */
  cwd: string;
}

/** The command completed and found no errors. */
export const EXIT_OK = 0;
/** The command completed and found one or more errors. */
export const EXIT_ERRORS = 1;
/** The command line is not correct, or the input does not exist. */
export const EXIT_USAGE = 2;
/** The tool stopped because of an unexpected error, for example an error in the tool itself. */
export const EXIT_UNEXPECTED = 3;

/** Make rows of two columns. The first column has the width of its longest text. */
export function columns(rows: readonly (readonly [string, string])[], indent = '  '): string[] {
  const width = Math.max(0, ...rows.map(([left]) => left.length));
  return rows.map(([left, right]) => `${indent}${left.padEnd(width)}   ${right}`.trimEnd());
}
