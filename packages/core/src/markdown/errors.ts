// The errors of the Markdown mapper, and the stub helper of the design step.
// The design step owns this file. Part A and part B import from it, but do not change it.

import type { MarkdownTreeProblem } from './types.js';

/** The text of the error that a function gives until its part builds it. */
export const NOT_BUILT = 'not built yet';

/** The body of a function that its part did not build yet. Not part of the public API. */
export function notBuilt(..._args: unknown[]): never {
  throw new Error(NOT_BUILT);
}

/** `writeMarkdown` gives this error if `checkMarkdownTree` finds problems. */
export class MarkdownTreeError extends Error {
  readonly problems: MarkdownTreeProblem[];

  constructor(problems: MarkdownTreeProblem[]) {
    super(`The Markdown tree has ${problems.length} problems.`);
    this.name = 'MarkdownTreeError';
    this.problems = problems;
  }
}

/** `proseMirrorToMdast` gives this error if the JSON does not agree with the ProseMirror schema. */
export class ProseMirrorMapError extends Error {
  /** The path of content indexes from the doc node to the incorrect node. */
  readonly path: number[];

  constructor(message: string, path: number[]) {
    super(message);
    this.name = 'ProseMirrorMapError';
    this.path = path;
  }
}
