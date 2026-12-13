// Helpers for the CLI tests.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCli, type CliIo } from '../src/index.js';

/** The root folder of the repository. */
export const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
/** The folder that contains the fixture projects. */
export const FIXTURES_DIR = fileURLToPath(new URL('../../../fixtures/projects/', import.meta.url));

export interface ExpectedIssue {
  code: string;
  path: string;
  params?: Record<string, string | number>;
}

export interface ExpectedProject {
  description: string;
  errors: number;
  warnings: number;
  issue?: ExpectedIssue;
}

/** The expected results of the fixture projects. */
export const EXPECTED: Record<string, ExpectedProject> = JSON.parse(
  readFileSync(join(FIXTURES_DIR, 'expected.json'), 'utf8'),
) as Record<string, ExpectedProject>;

export interface RunResult {
  code: number;
  stdout: string[];
  stderr: string[];
}

/** Run the CLI in this process and keep the output lines. */
export async function run(args: readonly string[], cwd = REPO_ROOT): Promise<RunResult> {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const io: CliIo = {
    stdout: (line) => stdout.push(line),
    stderr: (line) => stderr.push(line),
    cwd,
  };
  const code = await runCli(args, io);
  return { code, stdout, stderr };
}

/** Return all output text of a run. */
export function allText(result: RunResult): string {
  return [...result.stdout, ...result.stderr].join('\n');
}
