// The programming interface of the CLI package. The tests use it.

export { runCli, runCliAndReport } from './cli.js';
export { EXIT_ERRORS, EXIT_OK, EXIT_UNEXPECTED, EXIT_USAGE } from './io.js';
export type { CliIo } from './io.js';
export { createNodeReader } from './node-reader.js';
