// Path rules of the mock adapter. They follow the rules of the Rust backend (docs/IPC.md, Section 1.1, and
// docs/M1-DESIGN.md, Section 7.5). The mock adapter has no file system, so it has no links and no canonical paths.

import type { AdapterError } from '@panelscribe/core';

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

function pathError(messageKey: string, path: string): AdapterError {
  return { code: 'path.reserved', messageKey, params: { path } };
}

/**
 * Apply the rules for reserved and hidden paths to the parts of a frontend path.
 * Return the error "path.reserved", or null if the rules permit the path.
 */
export function reservedPathError(relativePath: string): AdapterError | null {
  const parts = relativePath
    .split(/[/\\]/)
    .filter((part) => part !== '' && part !== '.' && part !== '..');
  for (const [index, raw] of parts.entries()) {
    // Windows ignores dots and spaces at the end of a name: ".git." is ".git".
    const part = raw.replace(/[. ]+$/, '').toLowerCase();
    if (part === '.git' || /^git~\d+$/.test(part))
      return pathError('error.path_reserved', relativePath);
    if (index === 0 && (part === '.panelscribe' || /^panels~\d+$/.test(part))) {
      return pathError('error.path_reserved', relativePath);
    }
    if (raw.startsWith('.')) return pathError('error.path_hidden', relativePath);
  }
  return null;
}

/** Give the parent folder of a relative path. The parent of a name at the root is "". */
export function parentPath(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash === -1 ? '' : path.slice(0, slash);
}

/** Give the last part of a path. */
export function baseName(path: string): string {
  const parts = path.split(/[/\\]/);
  return parts[parts.length - 1] ?? path;
}

/** Give all folders above a relative path, from the top: "a/b/c.md" gives ["a", "a/b"]. */
export function ancestorFolders(path: string): string[] {
  const parts = path.split('/');
  const folders: string[] = [];
  for (let index = 1; index < parts.length; index += 1)
    folders.push(parts.slice(0, index).join('/'));
  return folders;
}

/** Join a relative path to an absolute POSIX folder and remove "." and ".." parts. */
export function joinAbsolute(folder: string, relativePath: string): string {
  const parts: string[] = [];
  for (const part of `${folder}/${relativePath}`.split(/[/\\]/)) {
    if (part === '' || part === '.') continue;
    if (part === '..') parts.pop();
    else parts.push(part);
  }
  return `/${parts.join('/')}`;
}
