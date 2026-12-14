// Open a project: read the files through the adapter and check them with @panelscribe/core.

import {
  PROJECT_FILE,
  isAdapterError,
  makeIssue,
  parseProjectYaml,
  parseResultMarkdown,
  resultPath,
  validateProjectFolder,
  type IndexedItem,
  type ProjectIndex,
  type ResultDocument,
  type ValidationIssue,
  type ValidationReport,
} from '@panelscribe/core';
import { createAdapterReader, readTextOrNull } from '../platform/project-reader';
import type { DesktopAdapter } from '../platform/types';
import { createCachedReader, type ProjectCache } from './project-cache';

/** An open project. */
export interface OpenProject {
  /** The absolute path of the project folder. */
  root: string;
  /**
   * "full": validateProjectFolder() checked all files.
   * "partial": the adapter cannot list folders. The application checked only panelscribe.yaml and the Result files of the story.
   * Both M1 adapters can list folders. The partial check is for an adapter with no listProjectDir().
   */
  check: 'full' | 'partial';
  report: ValidationReport;
}

/** One Result in story order, for the navigator and the overview. */
export interface StoryEntry {
  id: string;
  /** The data of the Result file, or null if the file does not exist or has errors. */
  result: ResultDocument | null;
}

/** Give the Results in the story order of panelscribe.yaml. */
export function storyEntries(report: ValidationReport): StoryEntry[] {
  const project = report.index.project;
  if (project === null) return [];
  const results = new Map(report.index.results.map((item) => [item.id, item.data]));
  return project.story.map((id) => ({ id, result: results.get(id) ?? null }));
}

/** Count the issues and sort them by path, as validateProjectFolder() does. */
function makeReport(issues: ValidationIssue[], index: ProjectIndex): ValidationReport {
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

/** Make an issue for a file that the adapter cannot read. */
function readIssue(path: string, error: unknown): ValidationIssue {
  if (isAdapterError(error)) {
    return makeIssue(error.code, 'error', path, error.messageKey, { ...error.params, path });
  }
  return makeIssue('file.read_failed', 'error', path, 'validate.read_failed', { path });
}

/** Read a file. Add an issue if the read fails. Return undefined if the read fails. */
async function readFile(
  adapter: DesktopAdapter,
  root: string,
  path: string,
  issues: ValidationIssue[],
): Promise<string | null | undefined> {
  try {
    return await readTextOrNull(adapter, root, path);
  } catch (error) {
    issues.push(readIssue(path, error));
    return undefined;
  }
}

/** Check panelscribe.yaml and the Result files of the story. Use this only if the adapter cannot list folders. */
async function partialCheck(adapter: DesktopAdapter, root: string): Promise<ValidationReport> {
  const issues: ValidationIssue[] = [];
  const index: ProjectIndex = {
    project: null,
    results: [],
    figures: [],
    tables: [],
    references: null,
    profiles: [],
  };
  const projectText = await readFile(adapter, root, PROJECT_FILE, issues);
  if (projectText === null) {
    issues.push(
      makeIssue('project.file_missing', 'error', PROJECT_FILE, 'validate.project_file_missing'),
    );
  }
  if (typeof projectText !== 'string') return makeReport(issues, index);
  const parsed = parseProjectYaml(projectText, PROJECT_FILE);
  issues.push(...parsed.issues);
  if (!parsed.ok) return makeReport(issues, index);
  index.project = parsed.data;

  for (const id of new Set(parsed.data.story)) {
    const path = resultPath(id);
    const text = await readFile(adapter, root, path, issues);
    if (text === null) {
      issues.push(
        makeIssue('story.unknown_result', 'error', PROJECT_FILE, 'validate.story_unknown_result', {
          id,
          file: path,
        }),
      );
      continue;
    }
    let data: ResultDocument | null = null;
    if (typeof text === 'string') {
      const result = parseResultMarkdown(text, path);
      issues.push(...result.issues);
      data = result.ok ? result.data : null;
    }
    const item: IndexedItem<ResultDocument> = { id, path, data };
    index.results.push(item);
  }
  return makeReport(issues, index);
}

/**
 * Read and check the project in the folder root.
 * With a cache, the function reads only the files and folders that are not in the cache.
 */
export async function loadProject(
  adapter: DesktopAdapter,
  root: string,
  cache?: ProjectCache,
): Promise<OpenProject> {
  const reader =
    cache === undefined
      ? createAdapterReader(adapter, root)
      : createCachedReader(adapter, root, cache);
  if (reader === null) {
    return { root, check: 'partial', report: await partialCheck(adapter, root) };
  }
  return { root, check: 'full', report: await validateProjectFolder(reader) };
}
