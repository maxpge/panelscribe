// The mock adapter for the browser build and for tests.
// It serves an in-memory copy of fixtures/projects/minimal. It obeys the path rules of the Rust backend.

import type { AdapterError, AppInfo, SidecarStatus } from '@panelscribe/core';
import sidecars from '../../../../sidecars.json';
import { MOCK_PROJECT_FILES, type MockFile } from './mock-project';
import type { DesktopAdapter } from './types';

/** The project root that the mock folder dialog gives. */
export const MOCK_PROJECT_ROOT = '/mock/x-growth-paper';

export interface MockAdapterOptions {
  /** The project files. The default is the copy of fixtures/projects/minimal. */
  files?: ReadonlyMap<string, MockFile>;
  /** The result of selectProjectFolder(). The default is MOCK_PROJECT_ROOT. */
  selectResult?: string | null;
}

function adapterError(code: string, messageKey: string, path: string): AdapterError {
  return { code, messageKey, params: { path } };
}

const outsideProject = (path: string): AdapterError =>
  adapterError('path.outside_project', 'error.path_outside_project', path);
const notFound = (path: string): AdapterError =>
  adapterError('path.not_found', 'error.path_not_found', path);
const notUtf8 = (path: string): AdapterError =>
  adapterError('path.not_utf8', 'error.path_not_utf8', path);

/**
 * Split a relative path into its parts, as the Rust backend does.
 * Both "/" and "\" are separators. Return null if the path goes outside the project root.
 */
export function normalizeProjectPath(relativePath: string): string | null {
  if (/^[/\\]/.test(relativePath) || /^[A-Za-z]:/.test(relativePath)) return null;
  const parts: string[] = [];
  for (const part of relativePath.split(/[/\\]/)) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (parts.pop() === undefined) return null;
    } else {
      parts.push(part);
    }
  }
  return parts.join('/');
}

/** The status of the pinned sidecars. The browser build has no sidecars. */
export function mockSidecars(): SidecarStatus[] {
  return [
    { name: 'pandoc', pinnedVersion: sidecars.pandoc.version, foundVersion: null },
    { name: 'typst', pinnedVersion: sidecars.typst.version, foundVersion: null },
  ];
}

/** Make the mock adapter. */
export function createMockAdapter(options: MockAdapterOptions = {}): DesktopAdapter {
  const files = options.files ?? MOCK_PROJECT_FILES;
  const selectResult = options.selectResult === undefined ? MOCK_PROJECT_ROOT : options.selectResult;

  /** Resolve a path in the mock project. Throw an AdapterError if the root or the path is outside. */
  const resolve = (projectRoot: string, relativePath: string): string => {
    if (projectRoot !== MOCK_PROJECT_ROOT) throw outsideProject(projectRoot);
    const path = normalizeProjectPath(relativePath);
    if (path === null) throw outsideProject(relativePath);
    return path;
  };

  return {
    kind: 'mock',

    getAppInfo(): Promise<AppInfo> {
      return Promise.resolve({
        name: 'Panelscribe',
        version: __APP_VERSION__,
        platform: 'browser',
        sidecars: mockSidecars(),
      });
    },

    selectProjectFolder(): Promise<string | null> {
      return Promise.resolve(selectResult);
    },

    readProjectFile(projectRoot: string, relativePath: string): Promise<string> {
      try {
        const file = files.get(resolve(projectRoot, relativePath));
        if (file === undefined) return Promise.reject(notFound(relativePath));
        if (file.kind !== 'text') return Promise.reject(notUtf8(relativePath));
        return Promise.resolve(file.text);
      } catch (error) {
        return Promise.reject(error as AdapterError);
      }
    },

    listProjectDir(projectRoot: string, relativePath: string): Promise<string[] | null> {
      try {
        const dir = resolve(projectRoot, relativePath);
        const prefix = dir === '' ? '' : `${dir}/`;
        const names = new Set<string>();
        for (const path of files.keys()) {
          if (!path.startsWith(prefix)) continue;
          const name = path.slice(prefix.length).split('/')[0];
          if (name) names.add(name);
        }
        if (names.size === 0 && dir !== '') return Promise.resolve(null);
        return Promise.resolve([...names].sort());
      } catch (error) {
        return Promise.reject(error as AdapterError);
      }
    },
  };
}
