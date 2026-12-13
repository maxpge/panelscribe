#!/usr/bin/env node
// The entry point of the "panelscribe" command.

import { runCli } from './cli.js';
import { EXIT_USAGE, type CliIo } from './io.js';
import { t } from './text.js';

const io: CliIo = {
  stdout: (line) => process.stdout.write(`${line}\n`),
  stderr: (line) => process.stderr.write(`${line}\n`),
  cwd: process.cwd(),
};

try {
  process.exitCode = await runCli(process.argv.slice(2), io);
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  io.stderr(t('cli.error.unexpected', { message }));
  process.exitCode = EXIT_USAGE;
}
