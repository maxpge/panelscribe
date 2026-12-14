// The core package runs in the WebView under a strict Content Security Policy, and in Node.
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC_DIR = fileURLToPath(new URL('../src', import.meta.url));

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return files(path);
    return entry.name.endsWith('.ts') ? [path] : [];
  });
}

const NODE_BUILTINS = [
  'fs',
  'path',
  'url',
  'os',
  'child_process',
  'crypto',
  'util',
  'process',
  'buffer',
  'stream',
];

describe('browser safety of packages/core/src', () => {
  for (const path of files(SRC_DIR)) {
    const name = relative(SRC_DIR, path);
    it(`${name} has no Node imports, no Node globals and no eval`, () => {
      const text = readFileSync(path, 'utf8');
      expect(text).not.toMatch(/from\s+['"]node:/);
      expect(text).not.toMatch(new RegExp(`from\\s+['"](?:${NODE_BUILTINS.join('|')})['"]`));
      expect(text).not.toMatch(/\brequire\(/);
      expect(text).not.toMatch(/\b(?:process|Buffer|__dirname|__filename)\./);
      expect(text).not.toMatch(/new Function\(|\beval\(/);
    });
  }
});

// packages/core/package.json sets "sideEffects" to false. Thus a bundler removes each module of the
// core that the application does not use, for example the Markdown mapper in the M2a desktop build.
// An import for side effects only (`import './x.js';`) would then have no effect.
describe('tree shaking of packages/core', () => {
  it('package.json sets sideEffects to false', () => {
    const manifest = JSON.parse(
      readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8'),
    ) as { sideEffects?: unknown };
    expect(manifest.sideEffects).toBe(false);
  });

  for (const path of files(SRC_DIR)) {
    const name = relative(SRC_DIR, path);
    it(`${name} has no import for side effects only`, () => {
      const text = readFileSync(path, 'utf8');
      expect(text).not.toMatch(/^\s*import\s+['"][^'"]+['"]/m);
    });
  }
});
