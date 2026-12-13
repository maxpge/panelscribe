// Fixed file and folder names in a project folder. All paths use forward slashes.

export const PROJECT_FILE = 'panelscribe.yaml';
export const SECTIONS_DIR = 'sections';
export const RESULTS_DIR = 'results';
export const FIGURES_DIR = 'figures';
export const TABLES_DIR = 'tables';
export const PROFILES_DIR = 'profiles';
export const REFERENCES_LOCK_FILE = 'references/references.lock.json';
export const FIGURE_FILE = 'figure.yaml';
export const TABLE_FILE = 'table.yaml';
export const PROFILE_FILE = 'profile.yaml';
export const LEGEND_FILE = 'legend.md';

export const sectionPath = (id: string): string => `${SECTIONS_DIR}/${id}.md`;
export const resultPath = (id: string): string => `${RESULTS_DIR}/${id}.md`;
export const figureDir = (id: string): string => `${FIGURES_DIR}/${id}`;
export const figureYamlPath = (id: string): string => `${FIGURES_DIR}/${id}/${FIGURE_FILE}`;
export const tableDir = (id: string): string => `${TABLES_DIR}/${id}`;
export const tableYamlPath = (id: string): string => `${TABLES_DIR}/${id}/${TABLE_FILE}`;
export const profileYamlPath = (id: string): string => `${PROFILES_DIR}/${id}/${PROFILE_FILE}`;

/** Return true if the path is absolute on any operating system, or starts with "~". */
export function isAbsolutePath(path: string): boolean {
  return /^(?:[/\\~]|[A-Za-z]:[/\\])/.test(path);
}

/**
 * Join a relative path to a folder in the project and remove "." and ".." parts.
 * Return null if the result is outside the project folder or if the path is absolute.
 */
export function resolveProjectPath(baseDir: string, relativePath: string): string | null {
  if (isAbsolutePath(relativePath)) return null;
  const parts: string[] = [];
  for (const part of `${baseDir}/${relativePath}`.split(/[/\\]+/)) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (parts.length === 0) return null;
      parts.pop();
    } else {
      parts.push(part);
    }
  }
  return parts.join('/');
}
