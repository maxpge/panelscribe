// A ProjectReader (from @panelscribe/core) that reads through the platform adapter.

import { isAdapterError, type ProjectReader } from '@panelscribe/core';
import type { DesktopAdapter } from './types';

/** Return true if the error is the AdapterError "path.not_found". */
export function isNotFound(error: unknown): boolean {
  return isAdapterError(error) && error.code === 'path.not_found';
}

/** Read a text file. Return null if the file does not exist. Other errors go to the caller. */
export async function readTextOrNull(
  adapter: DesktopAdapter,
  projectRoot: string,
  relativePath: string,
): Promise<string | null> {
  try {
    return await adapter.readProjectFile(projectRoot, relativePath);
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
}

/**
 * Make a reader for validateProjectFolder() with no cache.
 * Return null if the adapter cannot list folders. Both M1 adapters can list folders (list_project_dir).
 */
export function createAdapterReader(
  adapter: DesktopAdapter,
  projectRoot: string,
): ProjectReader | null {
  const listProjectDir = adapter.listProjectDir?.bind(adapter);
  if (listProjectDir === undefined) return null;
  return {
    readText: (relPath) => readTextOrNull(adapter, projectRoot, relPath),
    listDir: async (relDir) => {
      try {
        return await listProjectDir(projectRoot, relDir);
      } catch (error) {
        if (isNotFound(error)) return null;
        throw error;
      }
    },
  };
}
