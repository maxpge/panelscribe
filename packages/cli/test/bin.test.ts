// Run the built program "dist/main.js" in a separate process.
// This test needs a build: run "npm run build" first. CI runs the build before the tests.

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT } from './helpers.js';

const MAIN = join(REPO_ROOT, 'packages/cli/dist/main.js');

function runBin(args: string[]): { status: number | null; stdout: string; stderr: string } {
  if (!existsSync(MAIN)) {
    throw new Error(`${MAIN} does not exist. Run "npm run build" before the tests.`);
  }
  const result = spawnSync(process.execPath, [MAIN, ...args], { cwd: REPO_ROOT, encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

describe('the built panelscribe program', () => {
  it('gives exit code 0 for the minimal project', () => {
    const result = runBin(['validate', 'fixtures/projects/minimal']);
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Errors: 0. Warnings: 0.');
  });

  it('gives exit code 1 for a project with an error', () => {
    const result = runBin(['validate', 'fixtures/projects/invalid-yaml-syntax']);
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('(yaml.syntax)');
  });

  it('gives exit code 2 and writes to the error output for a wrong command', () => {
    const result = runBin(['no-such-command']);
    expect(result.status).toBe(2);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('no-such-command');
  });

  it('finds no errors in the text catalog', () => {
    const result = runBin(['check-text']);
    expect(result.status).toBe(0);
  });

  it('shows the pinned sidecar versions', () => {
    const result = runBin(['version']);
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/pandoc 3\.14\n/);
    expect(result.stdout).toMatch(/typst 0\.15\.1\n/);
  });
});
