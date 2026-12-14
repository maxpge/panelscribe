// A ProjectReader for a folder on the disk. Only for tests.
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ProjectReader } from '../../src/index.js';

/** The folder that contains the fixture projects. */
export const FIXTURES_DIR = fileURLToPath(
  new URL('../../../../fixtures/projects', import.meta.url),
);

function errorCode(error: unknown): string | undefined {
  return error && typeof error === 'object' && 'code' in error ? String(error.code) : undefined;
}

export function createNodeReader(root: string): ProjectReader {
  return {
    async readText(relPath) {
      try {
        return await readFile(join(root, relPath), 'utf8');
      } catch (error) {
        if (['ENOENT', 'EISDIR', 'ENOTDIR'].includes(errorCode(error) ?? '')) return null;
        throw error;
      }
    },
    async listDir(relDir) {
      try {
        return (await readdir(join(root, relDir))).sort();
      } catch (error) {
        if (['ENOENT', 'ENOTDIR'].includes(errorCode(error) ?? '')) return null;
        throw error;
      }
    },
  };
}
