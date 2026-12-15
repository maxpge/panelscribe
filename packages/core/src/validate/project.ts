// Check a full project folder: each file, and the links between files.

import { isAdapterError } from '../platform/adapter.js';
import {
  FIGURE_FILE,
  FIGURES_DIR,
  PROFILE_FILE,
  PROFILES_DIR,
  PROJECT_FILE,
  REFERENCES_LOCK_FILE,
  RESULTS_DIR,
  TABLE_FILE,
  TABLES_DIR,
  resolveProjectPath,
  resultPath,
  sectionPath,
} from '../model/paths.js';
import {
  RESULTS_SECTION_ID,
  type FigureFile,
  type ProfileFile,
  type ProjectFile,
  type ReferencesLock,
  type ResultDocument,
  type TableFile,
} from '../model/types.js';
import {
  parseFigureYaml,
  parseProfileYaml,
  parseProjectYaml,
  parseReferencesLock,
  parseResultMarkdown,
  parseTableYaml,
  type ParseResult,
} from '../parse/files.js';
import {
  PROJECT_DICTIONARY_FILE,
  projectDictionaryIssues,
} from '../spelling/project-dictionary.js';
import { makeIssue, type ValidationIssue } from './issues.js';
import type { ProjectReader } from './reader.js';
import {
  MAX_NAME_UTF16,
  MAX_RELATIVE_PATH_UTF16,
  checkWindowsName,
  displayCharacter,
  isSystemFileName,
} from './windows-names.js';

/** One file of the project and its parsed data. "data" is null if the file has errors. */
export interface IndexedItem<T> {
  /** The ID from the file name or the folder name. */
  id: string;
  /** The path of the file, relative to the project root. */
  path: string;
  data: T | null;
}

/** The parsed files of a project. */
export interface ProjectIndex {
  project: ProjectFile | null;
  results: IndexedItem<ResultDocument>[];
  figures: IndexedItem<FigureFile>[];
  tables: IndexedItem<TableFile>[];
  /** The reference lock file, or null if the file does not exist or has errors. */
  references: ReferencesLock | null;
  profiles: IndexedItem<ProfileFile>[];
}

/** The result of validateProjectFolder(). */
export interface ValidationReport {
  /** True if there are no errors. Warnings are possible. */
  ok: boolean;
  errorCount: number;
  warningCount: number;
  /** All issues, sorted by path. */
  issues: ValidationIssue[];
  index: ProjectIndex;
}

class Checker {
  readonly issues: ValidationIssue[] = [];
  private readonly listings = new Map<string, string[] | null>();

  constructor(private readonly reader: ProjectReader) {}

  add(item: ValidationIssue): void {
    this.issues.push(item);
  }

  private readFailed(path: string, error: unknown): void {
    if (isAdapterError(error)) {
      this.add(makeIssue(error.code, 'error', path, error.messageKey, { ...error.params, path }));
    } else {
      this.add(makeIssue('file.read_failed', 'error', path, 'validate.read_failed', { path }));
    }
  }

  /** Read a file. Return null if the file does not exist, or undefined if the read failed. */
  async read(path: string): Promise<string | null | undefined> {
    try {
      return await this.reader.readText(path);
    } catch (error) {
      this.readFailed(path, error);
      return undefined;
    }
  }

  /** List a folder. The result does not contain hidden names (with a leading dot). The function sorts the result. */
  async list(dir: string): Promise<string[] | null> {
    if (this.listings.has(dir)) return this.listings.get(dir) ?? null;
    let names: string[] | null;
    try {
      names = await this.reader.listDir(dir);
    } catch (error) {
      this.readFailed(dir, error);
      names = null;
    }
    const visible = names ? names.filter((name) => !name.startsWith('.')).sort() : null;
    this.listings.set(dir, visible);
    return visible;
  }

  /** Give each folder that the check listed, and the visible names in it. */
  listedFolders(): [string, string[]][] {
    const folders: [string, string[]][] = [];
    for (const [dir, names] of this.listings) if (names !== null) folders.push([dir, names]);
    return folders;
  }

  async exists(path: string): Promise<boolean> {
    const slash = path.lastIndexOf('/');
    const dir = slash === -1 ? '' : path.slice(0, slash);
    const names = await this.list(dir);
    return names?.includes(path.slice(slash + 1)) ?? false;
  }

  /** Parse a file and keep its issues. Return the data, or null if the file has errors. */
  keep<T>(result: ParseResult<T>): T | null {
    this.issues.push(...result.issues);
    return result.ok ? result.data : null;
  }
}

/** Check that a linked file exists, if the path is inside the project. The function does not check paths outside the project. */
async function checkLinkedFile(
  checker: Checker,
  baseDir: string,
  value: string | null | undefined,
  field: string,
  path: string,
): Promise<void> {
  if (typeof value !== 'string') return;
  const target = resolveProjectPath(baseDir, value);
  if (target === null) return;
  if (!(await checker.exists(target))) {
    checker.add(
      makeIssue('file.missing', 'warning', path, 'validate.linked_file_missing', {
        field,
        file: value,
      }),
    );
  }
}

/** Read each item folder (figures/<id>/ or tables/<id>/) and parse its YAML file. */
async function readItemFolders<T extends { id: string }>(
  checker: Checker,
  dir: string,
  yamlName: string,
  missingKey: string,
  parse: (text: string, path: string) => ParseResult<T>,
): Promise<IndexedItem<T>[]> {
  const items: IndexedItem<T>[] = [];
  for (const name of (await checker.list(dir)) ?? []) {
    const folder = `${dir}/${name}`;
    const content = await checker.list(folder);
    if (content === null) continue; // A file, not a folder.
    const path = `${folder}/${yamlName}`;
    // If the folder has no YAML file, the item stays in the index with no data.
    // Thus the checks between files do not report the same item again.
    const text = content.includes(yamlName) ? await checker.read(path) : null;
    if (text === null) {
      checker.add(makeIssue('item.yaml_missing', 'error', folder, missingKey, { folder }));
    }
    const data = typeof text === 'string' ? checker.keep(parse(text, path)) : null;
    if (data !== null && data.id !== name) {
      checker.add(
        makeIssue('id.folder_mismatch', 'error', path, 'validate.id_folder_mismatch', {
          id: data.id,
          folder: name,
        }),
      );
    }
    items.push({ id: name, path, data });
  }
  return items;
}

/**
 * Check a project folder. The function reads files only through the reader.
 * It reports all problems that it finds. It does not stop at the first error.
 */
export async function validateProjectFolder(reader: ProjectReader): Promise<ValidationReport> {
  const checker = new Checker(reader);
  const index: ProjectIndex = {
    project: null,
    results: [],
    figures: [],
    tables: [],
    references: null,
    profiles: [],
  };

  // 1. The project file.
  const projectText = await checker.read(PROJECT_FILE);
  if (projectText === null) {
    checker.add(
      makeIssue('project.file_missing', 'error', PROJECT_FILE, 'validate.project_file_missing'),
    );
  }
  if (projectText === null || projectText === undefined) return makeReport(checker.issues, index);
  const project = checker.keep(parseProjectYaml(projectText, PROJECT_FILE));
  index.project = project;

  // 2. Sections.
  if (project) {
    for (const id of new Set(project.sections)) {
      if (id === RESULTS_SECTION_ID) continue;
      if (!(await checker.exists(sectionPath(id)))) {
        checker.add(
          makeIssue(
            'section.file_missing',
            'warning',
            PROJECT_FILE,
            'validate.section_file_missing',
            {
              id,
              file: sectionPath(id),
            },
          ),
        );
      }
    }
    if (project.story.length > 0 && !project.sections.includes(RESULTS_SECTION_ID)) {
      checker.add(
        makeIssue(
          'sections.results_missing',
          'warning',
          PROJECT_FILE,
          'validate.sections_results_missing',
        ),
      );
    }
  }

  // 3. Results.
  for (const name of (await checker.list(RESULTS_DIR)) ?? []) {
    if (!name.endsWith('.md')) continue;
    const id = name.slice(0, -3);
    const path = `${RESULTS_DIR}/${name}`;
    const text = await checker.read(path);
    if (text === null) continue; // A folder with a name that ends in ".md".
    const data = text === undefined ? null : checker.keep(parseResultMarkdown(text, path));
    if (data !== null && data.frontMatter.id !== id) {
      checker.add(
        makeIssue('id.file_mismatch', 'error', path, 'validate.id_file_mismatch', {
          id: data.frontMatter.id,
          file: name,
        }),
      );
    }
    index.results.push({ id, path, data });
  }

  // 4. Figures and tables.
  index.figures = await readItemFolders(
    checker,
    FIGURES_DIR,
    FIGURE_FILE,
    'validate.figure_yaml_missing',
    parseFigureYaml,
  );
  index.tables = await readItemFolders(
    checker,
    TABLES_DIR,
    TABLE_FILE,
    'validate.table_yaml_missing',
    parseTableYaml,
  );
  for (const item of index.figures) {
    if (!item.data) continue;
    const dir = `${FIGURES_DIR}/${item.id}`;
    await checkLinkedFile(checker, dir, item.data.file, 'file', item.path);
    await checkLinkedFile(checker, dir, item.data.source?.script, 'source.script', item.path);
    for (const [position, file] of (item.data.source_data ?? []).entries()) {
      await checkLinkedFile(checker, dir, file, `source_data[${position + 1}]`, item.path);
    }
  }
  for (const item of index.tables) {
    if (item.data)
      await checkLinkedFile(checker, `${TABLES_DIR}/${item.id}`, item.data.file, 'file', item.path);
  }

  // 5. The reference lock file (optional).
  const lockText = await checker.read(REFERENCES_LOCK_FILE);
  if (typeof lockText === 'string') {
    index.references = checker.keep(parseReferencesLock(lockText, REFERENCES_LOCK_FILE));
  }

  // 6. Profiles in the project (optional).
  index.profiles = await readItemFolders(
    checker,
    PROFILES_DIR,
    PROFILE_FILE,
    'validate.profile_yaml_missing',
    parseProfileYaml,
  );

  // 7. The project dictionary (optional, M3; FORMAT.md Section 4.8).
  if (await checker.exists(PROJECT_DICTIONARY_FILE)) {
    const dictionaryText = await checker.read(PROJECT_DICTIONARY_FILE);
    if (typeof dictionaryText === 'string')
      checker.issues.push(...projectDictionaryIssues(dictionaryText));
  }

  // 8. Checks between files.
  checkLinks(checker, index);

  // 9. Names that Windows does not accept, in each folder that the check listed.
  checkWindowsNames(checker);

  return makeReport(checker.issues, index);
}

function checkLinks(checker: Checker, index: ProjectIndex): void {
  const figures = new Map(index.figures.map((item) => [item.id, item]));
  const tables = new Map(index.tables.map((item) => [item.id, item]));
  const results = new Map(index.results.map((item) => [item.id, item]));

  // No ID is both a figure and a table.
  for (const table of index.tables) {
    if (figures.has(table.id)) {
      checker.add(
        makeIssue('id.duplicate', 'error', table.path, 'validate.id_duplicate', { id: table.id }),
      );
    }
  }

  // Story entries and results.
  const project = index.project;
  if (project) {
    for (const id of new Set(project.story)) {
      if (!results.has(id)) {
        checker.add(
          makeIssue(
            'story.unknown_result',
            'error',
            PROJECT_FILE,
            'validate.story_unknown_result',
            {
              id,
              file: resultPath(id),
            },
          ),
        );
      }
    }
    const story = new Set(project.story);
    for (const result of index.results) {
      if (!story.has(result.id)) {
        checker.add(
          makeIssue('result.not_in_story', 'warning', result.path, 'validate.result_not_in_story', {
            id: result.id,
          }),
        );
      }
    }
  }

  // The figures of each result.
  const resultsOfFigure = new Map<string, string[]>();
  for (const result of index.results) {
    if (!result.data) continue;
    for (const figureId of new Set(result.data.frontMatter.figures)) {
      const figure = figures.get(figureId);
      if (!figure) {
        checker.add(
          makeIssue(
            'result.unknown_figure',
            'error',
            result.path,
            'validate.result_unknown_figure',
            {
              id: result.id,
              figure: figureId,
            },
          ),
        );
        continue;
      }
      if (!figure.data) continue; // The figure file has errors, so the check does not know its kind.
      if (figure.data.kind !== 'main') {
        checker.add(
          makeIssue(
            'result.figure_not_main',
            'error',
            result.path,
            'validate.result_figure_not_main',
            {
              id: result.id,
              figure: figureId,
              kind: figure.data.kind,
            },
          ),
        );
        continue;
      }
      resultsOfFigure.set(figureId, [...(resultsOfFigure.get(figureId) ?? []), result.id]);
    }
  }

  // Each main figure is in exactly one result.
  // If a result file has errors, the check does not know its figures. Then the check for "no result" does not run.
  const allResultsKnown = index.results.every((result) => result.data !== null);
  for (const figure of index.figures) {
    if (figure.data?.kind !== 'main') continue;
    const owners = resultsOfFigure.get(figure.id) ?? [];
    if (owners.length === 0 && allResultsKnown) {
      checker.add(
        makeIssue('figure.no_result', 'error', figure.path, 'validate.figure_no_result', {
          id: figure.id,
        }),
      );
    } else if (owners.length > 1) {
      checker.add(
        makeIssue(
          'figure.multiple_results',
          'error',
          figure.path,
          'validate.figure_multiple_results',
          {
            id: figure.id,
            results: owners.join(', '),
          },
        ),
      );
    }
  }

  // The parent of each supporting figure or table is a main figure.
  for (const item of [...index.figures, ...index.tables]) {
    const data = item.data;
    if (!data || data.kind === 'main' || data.parent === undefined || data.parent === null)
      continue;
    const parent = figures.get(data.parent);
    if (parent?.data === null) continue; // The parent file has errors, so the check does not know its kind.
    if (!parent && !tables.has(data.parent)) {
      checker.add(
        makeIssue('parent.unknown', 'error', item.path, 'validate.parent_unknown', {
          id: data.id,
          parent: data.parent,
        }),
      );
    } else if (!parent || parent.data?.kind !== 'main') {
      checker.add(
        makeIssue('parent.not_main', 'error', item.path, 'validate.parent_not_main', {
          id: data.id,
          parent: data.parent,
        }),
      );
    }
  }
}

/** The message keys of the Windows name problems. docs/IPC.md, Section 9.2, gives the same keys. */
const WINDOWS_NAME_KEYS = {
  windows_reserved: 'error.name_windows_reserved',
  invalid_character: 'error.name_invalid_character',
  trailing_dot_or_space: 'error.name_trailing_dot_or_space',
  name_too_long: 'error.name_too_long',
} as const;

/**
 * Give a warning "name.windows" for each listed file or folder with a name that Windows does not accept.
 * The check examines only the folders that the other checks listed. It does not read the full folder tree.
 */
function checkWindowsNames(checker: Checker): void {
  for (const [dir, names] of checker.listedFolders()) {
    for (const name of names) {
      if (isSystemFileName(name)) continue;
      const path = dir === '' ? name : `${dir}/${name}`;
      const check = checkWindowsName(name);
      if (check !== null) {
        const params: Record<string, string | number> = { path, name };
        if (check.character !== undefined) params.character = displayCharacter(check.character);
        if (check.problem === 'name_too_long') params.limit = MAX_NAME_UTF16;
        checker.add(
          makeIssue('name.windows', 'warning', path, WINDOWS_NAME_KEYS[check.problem], params),
        );
      } else if (path.length > MAX_RELATIVE_PATH_UTF16) {
        checker.add(
          makeIssue('name.windows', 'warning', path, 'error.path_too_long', {
            path,
            limit: MAX_RELATIVE_PATH_UTF16,
          }),
        );
      }
    }
  }
}

function makeReport(issues: ValidationIssue[], index: ProjectIndex): ValidationReport {
  // A stable sort keeps the order of the checks for issues in the same file.
  const sorted = issues
    .map((item, position) => ({ item, position }))
    .sort((a, b) =>
      a.item.path < b.item.path ? -1 : a.item.path > b.item.path ? 1 : a.position - b.position,
    )
    .map(({ item }) => item);
  const errorCount = sorted.filter((item) => item.severity === 'error').length;
  return {
    ok: errorCount === 0,
    errorCount,
    warningCount: sorted.length - errorCount,
    issues: sorted,
    index,
  };
}
