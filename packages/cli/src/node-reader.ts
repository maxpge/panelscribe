// A ProjectReader for a project folder on the disk.
// The reader refuses each path that goes outside the project folder.
// This includes a symbolic link to a location outside the project folder.

import { readFile, readdir, realpath, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import { isAdapterError, type AdapterError, type ProjectReader } from '@panelscribe/core';

/** The maximum size of a text file that the reader reads, in MiB. The Rust backend has the same limit. */
export const MAX_TEXT_FILE_MIB = 64;
const MAX_TEXT_FILE_BYTES = MAX_TEXT_FILE_MIB * 1024 * 1024;

/** Make an error with the same codes as the Rust backend. See docs/IPC.md. */
function adapterError(
  code: string,
  messageKey: string,
  path: string,
  extra: Record<string, string | number> = {},
): AdapterError {
  return { code, messageKey, params: { path, ...extra } };
}

function errorCode(error: unknown): string {
  return error !== null && typeof error === 'object' && 'code' in error ? String(error.code) : '';
}

/** Return true if the error means that the file or the folder does not exist. */
function isMissing(error: unknown): boolean {
  return ['ENOENT', 'ENOTDIR'].includes(errorCode(error));
}

/** Return true if the path is the root or a path below the root. Both paths must be absolute. */
export function isInside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/**
 * Make a reader for the project folder "root".
 * - A missing file or folder gives null.
 * - A path outside the project folder gives the error "path.outside_project".
 * - A file that is not UTF-8 text gives the error "path.not_utf8".
 * - A FIFO or a different special file gives the error "io.failed". A read from a FIFO can block for ever.
 * - A file that is larger than MAX_TEXT_FILE_MIB gives the error "io.failed".
 * - A different read error gives the error "io.failed".
 */
export async function createNodeReader(root: string): Promise<ProjectReader> {
  const realRoot = await realpath(root);

  /** Find the real path of a project path. Return null if the path does not exist. */
  async function resolveInside(relPath: string): Promise<string | null> {
    const parts = relPath.split(/[\\/]/).filter((part) => part !== '' && part !== '.');
    if (isAbsolute(relPath) || /^[A-Za-z]:/.test(relPath) || parts.includes('..')) {
      throw adapterError('path.outside_project', 'error.path_outside_project', relPath);
    }
    const full = join(realRoot, ...parts);
    let real: string;
    try {
      real = await realpath(full);
    } catch (error) {
      if (isMissing(error)) return null;
      throw adapterError('io.failed', 'error.io_failed', relPath);
    }
    if (!isInside(realRoot, real)) {
      throw adapterError('path.outside_project', 'error.path_outside_project', relPath);
    }
    return real;
  }

  return {
    async readText(relPath) {
      const real = await resolveInside(relPath);
      if (real === null) return null;
      let bytes: Buffer;
      try {
        // Examine the file before the read. A read from a FIFO blocks until a writer opens it.
        const stats = await stat(real);
        if (stats.isDirectory()) return null;
        if (!stats.isFile()) {
          throw adapterError('io.failed', 'error.not_a_file', relPath);
        }
        if (stats.size > MAX_TEXT_FILE_BYTES) {
          throw adapterError('io.failed', 'error.file_too_large', relPath, {
            limit: MAX_TEXT_FILE_MIB,
          });
        }
        bytes = await readFile(real);
      } catch (error) {
        if (isAdapterError(error)) throw error;
        if (isMissing(error) || errorCode(error) === 'EISDIR') return null;
        throw adapterError('io.failed', 'error.io_failed', relPath);
      }
      try {
        // The text keeps a byte order mark, as in the Rust backend.
        return UTF8.decode(bytes);
      } catch {
        throw adapterError('path.not_utf8', 'error.path_not_utf8', relPath);
      }
    },

    async listDir(relDir) {
      const real = await resolveInside(relDir);
      if (real === null) return null;
      try {
        return (await readdir(real)).sort();
      } catch (error) {
        if (isMissing(error)) return null;
        throw adapterError('io.failed', 'error.io_failed', relDir);
      }
    },
  };
}
