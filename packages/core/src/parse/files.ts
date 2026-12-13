// Parse and validate each file type of a project.
// Each function checks the syntax, the JSON Schema and the rules that need only this file.
// validateProjectFolder() does the checks between files.

import { findReservedPrefix } from '../ids.js';
import {
  COUNTER_NAMES,
  ITEM_KINDS,
  type FigureFile,
  type ProfileFile,
  type ProjectFile,
  type ReferencesLock,
  type ResultDocument,
  type ResultFrontMatter,
  type TableFile,
} from '../model/types.js';
import { isAbsolutePath } from '../model/paths.js';
import { runSchema, type SchemaName } from '../schemas/index.js';
import { hasErrors, makeIssue, type ValidationIssue } from '../validate/issues.js';
import { splitFrontMatter } from './front-matter.js';
import { schemaErrorsToIssues } from './schema-issues.js';
import { parseJsonText, parseYamlText } from './yaml.js';

/** The result of a parse function. "ok" is true if there are no errors. Warnings are possible. */
export type ParseResult<T> =
  | { ok: true; data: T; issues: ValidationIssue[] }
  | { ok: false; data?: undefined; issues: ValidationIssue[] };

function finish<T>(value: unknown, issues: ValidationIssue[]): ParseResult<T> {
  if (hasErrors(issues)) return { ok: false, issues };
  return { ok: true, data: value as T, issues };
}

function validateValue(
  schema: SchemaName,
  value: unknown,
  path: string,
  issues: ValidationIssue[],
): boolean {
  const errors = runSchema(schema, value);
  issues.push(...schemaErrorsToIssues(errors, value, path));
  return errors.length === 0 || !hasErrors(issues);
}

function parseYamlFile<T>(
  schema: SchemaName,
  text: string,
  path: string,
  localChecks?: (data: T, issues: ValidationIssue[]) => void,
): ParseResult<T> {
  const parsed = parseYamlText(text, path);
  const issues = [...parsed.issues];
  if (hasErrors(issues)) return { ok: false, issues };
  if (validateValue(schema, parsed.value, path, issues) && localChecks) {
    localChecks(parsed.value as T, issues);
  }
  return finish<T>(parsed.value, issues);
}

/** Report each entry that occurs more than one time in a list. */
function checkDuplicates(
  list: readonly string[],
  code: string,
  messageKey: string,
  path: string,
  issues: ValidationIssue[],
): void {
  const seen = new Set<string>();
  const reported = new Set<string>();
  for (const id of list) {
    if (seen.has(id) && !reported.has(id)) {
      issues.push(makeIssue(code, 'error', path, messageKey, { id }));
      reported.add(id);
    }
    seen.add(id);
  }
}

/** Report absolute paths. A project must contain only relative paths. */
function checkRelativePath(
  value: string | null | undefined,
  field: string,
  path: string,
  issues: ValidationIssue[],
): void {
  if (typeof value === 'string' && isAbsolutePath(value)) {
    issues.push(
      makeIssue('path.absolute', 'warning', path, 'validate.path_absolute', { field, value }),
    );
  }
}

function checkParentOnMain(
  data: { id: string; kind: string; parent?: string | null | undefined },
  path: string,
  issues: ValidationIssue[],
): void {
  if (data.kind === 'main' && data.parent !== undefined && data.parent !== null) {
    issues.push(
      makeIssue('parent.on_main', 'error', path, 'validate.parent_on_main', {
        id: data.id,
        parent: data.parent,
      }),
    );
  }
}

/** Parse panelscribe.yaml. */
export function parseProjectYaml(
  text: string,
  path = 'panelscribe.yaml',
): ParseResult<ProjectFile> {
  return parseYamlFile<ProjectFile>('project', text, path, (data, issues) => {
    checkDuplicates(
      data.sections,
      'sections.duplicate',
      'validate.sections_duplicate',
      path,
      issues,
    );
    checkDuplicates(data.story, 'story.duplicate', 'validate.story_duplicate', path, issues);
  });
}

/** Parse figures/<id>/figure.yaml. */
export function parseFigureYaml(text: string, path = 'figure.yaml'): ParseResult<FigureFile> {
  return parseYamlFile<FigureFile>('figure', text, path, (data, issues) => {
    checkParentOnMain(data, path, issues);
    checkRelativePath(data.file, 'file', path, issues);
    checkRelativePath(data.source?.script, 'source.script', path, issues);
    data.source_data?.forEach((item, index) =>
      checkRelativePath(item, `source_data[${index + 1}]`, path, issues),
    );
    checkDuplicates(
      data.panels.map((panel) => panel.id),
      'panel.duplicate_id',
      'validate.panel_duplicate',
      path,
      issues,
    );
    for (const panel of data.panels) {
      if (!panel.box) continue;
      const [x, y, width, height] = panel.box;
      if (width === 0 || height === 0) {
        issues.push(
          makeIssue('panel.box_empty', 'error', path, 'validate.panel_box_empty', { id: panel.id }),
        );
      } else if (x + width > 1 || y + height > 1) {
        issues.push(
          makeIssue('panel.box_outside', 'error', path, 'validate.panel_box_outside', {
            id: panel.id,
          }),
        );
      }
    }
  });
}

/** Parse tables/<id>/table.yaml. */
export function parseTableYaml(text: string, path = 'table.yaml'): ParseResult<TableFile> {
  return parseYamlFile<TableFile>('table', text, path, (data, issues) => {
    checkParentOnMain(data, path, issues);
    checkRelativePath(data.file, 'file', path, issues);
  });
}

/** Parse results/<id>.md: the front matter and the body text. */
export function parseResultMarkdown(text: string, path = 'result.md'): ParseResult<ResultDocument> {
  const split = splitFrontMatter(text);
  if (split.kind === 'missing') {
    return {
      ok: false,
      issues: [makeIssue('front_matter.missing', 'error', path, 'validate.front_matter_missing')],
    };
  }
  if (split.kind === 'unclosed') {
    return {
      ok: false,
      issues: [makeIssue('front_matter.unclosed', 'error', path, 'validate.front_matter_unclosed')],
    };
  }
  const parsed = parseYamlText(split.yaml, path, split.yamlStartLine - 1);
  const issues = [...parsed.issues];
  if (hasErrors(issues)) return { ok: false, issues };
  if (validateValue('result', parsed.value, path, issues)) {
    const data = parsed.value as ResultFrontMatter;
    checkDuplicates(
      data.figures,
      'result.figure_duplicate',
      'validate.result_figure_duplicate',
      path,
      issues,
    );
  }
  return finish<ResultDocument>({ frontMatter: parsed.value, body: split.body }, issues);
}

/** Parse references/references.lock.json. */
export function parseReferencesLock(
  text: string,
  path = 'references/references.lock.json',
): ParseResult<ReferencesLock> {
  const parsed = parseJsonText(text, path);
  const issues = [...parsed.issues];
  if (hasErrors(issues)) return { ok: false, issues };
  if (validateValue('references-lock', parsed.value, path, issues)) {
    const data = parsed.value as ReferencesLock;
    for (const key of Object.keys(data.items)) {
      const prefix = findReservedPrefix(key);
      if (prefix !== null) {
        issues.push(
          makeIssue('lock.reserved_prefix', 'warning', path, 'validate.lock_reserved_prefix', {
            key,
            prefix,
          }),
        );
      }
    }
  }
  return finish<ReferencesLock>(parsed.value, issues);
}

function checkProfileStreams(data: ProfileFile, path: string, issues: ValidationIssue[]): void {
  const complete = data.extends === undefined;
  const streamNames: string[] = [];
  const groups = ['figures', 'tables'] as const;
  for (const group of groups) {
    const map = data.streams?.[group] ?? {};
    const kindToStream = new Map<string, string>();
    for (const [stream, kinds] of Object.entries(map)) {
      streamNames.push(stream);
      for (const kind of kinds) {
        if (kindToStream.has(kind)) {
          issues.push(
            makeIssue(
              'profile.kind_in_two_streams',
              'error',
              path,
              'validate.profile_kind_in_two_streams',
              {
                kind,
                group,
              },
            ),
          );
        }
        kindToStream.set(kind, stream);
      }
    }
    if (complete) {
      for (const kind of ITEM_KINDS) {
        if (!kindToStream.has(kind)) {
          issues.push(
            makeIssue(
              'profile.kind_without_stream',
              'error',
              path,
              'validate.profile_kind_without_stream',
              {
                kind,
                group,
              },
            ),
          );
        }
      }
    }
  }
  const figureStreams = new Set(Object.keys(data.streams?.figures ?? {}));
  for (const stream of Object.keys(data.streams?.tables ?? {})) {
    if (figureStreams.has(stream)) {
      issues.push(
        makeIssue(
          'profile.stream_name_duplicate',
          'error',
          path,
          'validate.profile_stream_name_duplicate',
          {
            stream,
          },
        ),
      );
    }
  }
  if (complete) {
    for (const name of [...new Set(streamNames), ...COUNTER_NAMES]) {
      if (!data.labels?.[name]) {
        issues.push(
          makeIssue('profile.label_missing', 'error', path, 'validate.profile_label_missing', {
            name,
          }),
        );
      }
    }
  }
}

/**
 * Parse profiles/<id>/profile.yaml.
 * A profile with no "extends" must be complete: each kind is in one stream, and each stream and counter has a label.
 */
export function parseProfileYaml(text: string, path = 'profile.yaml'): ParseResult<ProfileFile> {
  return parseYamlFile<ProfileFile>('profile', text, path, (data, issues) =>
    checkProfileStreams(data, path, issues),
  );
}
