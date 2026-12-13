// Read access to a project folder. The CLI (Node), the desktop application (Tauri)
// and the mock adapter each give their own implementation.

/** Read access to the files of one project. All paths are relative to the project root and use forward slashes. */
export interface ProjectReader {
  /** Read a UTF-8 text file. Return null if the file does not exist. */
  readText(relPath: string): Promise<string | null>;
  /**
   * List the names of the files and folders in a folder. The names do not contain the folder path.
   * Use "" for the project root. Return null if the folder does not exist or is not a folder.
   */
  listDir(relDir: string): Promise<string[] | null>;
}

function normalize(path: string): string {
  return path
    .replace(/\\/g, '/')
    .split('/')
    .filter((part) => part !== '' && part !== '.')
    .join('/');
}

/**
 * Make a reader for files in memory. Each key is a relative path, each value is the file text.
 * A folder exists if one or more files are in it. Use this reader for tests and for the mock adapter.
 */
export function createMemoryReader(files: Readonly<Record<string, string>>): ProjectReader {
  const map = new Map<string, string>();
  for (const [path, text] of Object.entries(files)) map.set(normalize(path), text);
  return {
    readText(relPath: string): Promise<string | null> {
      return Promise.resolve(map.get(normalize(relPath)) ?? null);
    },
    listDir(relDir: string): Promise<string[] | null> {
      const dir = normalize(relDir);
      const prefix = dir === '' ? '' : `${dir}/`;
      const names = new Set<string>();
      for (const path of map.keys()) {
        if (!path.startsWith(prefix)) continue;
        const rest = path.slice(prefix.length);
        const name = rest.split('/')[0];
        if (name) names.add(name);
      }
      if (names.size === 0 && dir !== '') return Promise.resolve(null);
      return Promise.resolve([...names].sort());
    },
  };
}
