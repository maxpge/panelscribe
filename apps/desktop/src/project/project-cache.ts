// A cache of the file texts and the folder lists that the last load of the project read.
// After a change from a different program, the reload reads only the changed files and their folders
// (docs/M1-DESIGN.md, Section 13.1, item 8). Thus a change of one file shows in less than 1 s.

import type { FileChange, ProjectReader } from '@panelscribe/core';
import { isNotFound, readTextOrNull } from '../platform/project-reader';
import type { DesktopAdapter } from '../platform/types';

/** Give the parent folder of a relative path. The parent of a name at the root is "". */
function parentOf(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash === -1 ? '' : path.slice(0, slash);
}

export class ProjectCache {
  private readonly texts = new Map<string, string | null>();
  private readonly lists = new Map<string, string[] | null>();

  hasText(path: string): boolean {
    return this.texts.has(path);
  }

  getText(path: string): string | null | undefined {
    return this.texts.get(path);
  }

  setText(path: string, text: string | null): void {
    this.texts.set(path, text);
  }

  hasList(dir: string): boolean {
    return this.lists.has(dir);
  }

  getList(dir: string): string[] | null | undefined {
    const names = this.lists.get(dir);
    return names === null || names === undefined ? names : [...names];
  }

  setList(dir: string, names: string[] | null): void {
    this.lists.set(dir, names === null ? null : [...names]);
  }

  /** Remove each changed path and the list of its parent folder. A folder change also removes all paths in it. */
  invalidate(changes: readonly FileChange[]): void {
    for (const change of changes) {
      const path = change.path;
      this.texts.delete(path);
      this.lists.delete(path);
      this.lists.delete(parentOf(path));
      if (change.kind === 'folder' || change.change === 'removed') {
        const prefix = `${path}/`;
        for (const key of [...this.texts.keys()])
          if (key.startsWith(prefix)) this.texts.delete(key);
        for (const key of [...this.lists.keys()])
          if (key.startsWith(prefix)) this.lists.delete(key);
      }
    }
  }

  /** Remove all entries, for example after a rescan event or a restore. */
  clear(): void {
    this.texts.clear();
    this.lists.clear();
  }
}

/**
 * Make a reader for validateProjectFolder() that uses the cache first.
 * The reader keeps each result in the cache. It does not keep errors.
 * Return null if the adapter cannot list folders.
 */
export function createCachedReader(
  adapter: DesktopAdapter,
  projectRoot: string,
  cache: ProjectCache,
): ProjectReader | null {
  const listProjectDir = adapter.listProjectDir?.bind(adapter);
  if (listProjectDir === undefined) return null;
  return {
    async readText(relPath) {
      if (cache.hasText(relPath)) return cache.getText(relPath) ?? null;
      const text = await readTextOrNull(adapter, projectRoot, relPath);
      cache.setText(relPath, text);
      return text;
    },
    async listDir(relDir) {
      if (cache.hasList(relDir)) return cache.getList(relDir) ?? null;
      let names: string[] | null;
      try {
        names = await listProjectDir(projectRoot, relDir);
      } catch (error) {
        if (!isNotFound(error)) throw error;
        names = null;
      }
      cache.setList(relDir, names);
      return names;
    },
  };
}
