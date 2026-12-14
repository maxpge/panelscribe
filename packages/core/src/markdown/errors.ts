// The errors of the Markdown mapper.
// The design step owns this file. Part A and part B import from it, but do not change it.

import type { MarkdownTreeProblem } from './types.js';

/** `writeMarkdown` gives this error if `checkMarkdownTree` finds problems. */
export class MarkdownTreeError extends Error {
  readonly problems: MarkdownTreeProblem[];

  constructor(problems: MarkdownTreeProblem[]) {
    super(`The writer cannot write the Markdown tree. Number of problems: ${problems.length}.`);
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
