#!/usr/bin/env node
// The entry point of the "panelscribe" command.

import { runCliAndReport } from './cli.js';
import type { CliIo } from './io.js';

const io: CliIo = {
  stdout: (line) => process.stdout.write(`${line}\n`),
  stderr: (line) => process.stderr.write(`${line}\n`),
  cwd: process.cwd(),
};

process.exitCode = await runCliAndReport(process.argv.slice(2), io);
