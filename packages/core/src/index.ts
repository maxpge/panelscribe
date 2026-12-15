// The public API of @panelscribe/core.
// This package runs in the browser and in Node. It has no Node imports and no DOM access.

export * from './ids.js';
export * from './model/types.js';
export * from './model/paths.js';
export { SCHEMA_NAMES, SCHEMAS, getKeyOrder, runSchema } from './schemas/index.js';
export type { SchemaError, SchemaName } from './schemas/index.js';
export { splitFrontMatter } from './parse/front-matter.js';
export type { FrontMatterSplit } from './parse/front-matter.js';
export {
  parseFigureYaml,
  parseProfileYaml,
  parseProjectYaml,
  parseReferencesLock,
  parseResultMarkdown,
  parseTableYaml,
} from './parse/files.js';
export type { ParseResult } from './parse/files.js';
export { fieldName, schemaErrorsToIssues, typeNames } from './parse/schema-issues.js';
export { hasErrors, makeIssue } from './validate/issues.js';
export type { IssueParams, Severity, ValidationIssue } from './validate/issues.js';
export { createMemoryReader } from './validate/reader.js';
export type { ProjectReader } from './validate/reader.js';
export { validateProjectFolder } from './validate/project.js';
export type { IndexedItem, ProjectIndex, ValidationReport } from './validate/project.js';
export {
  MAX_NAME_UTF16,
  MAX_RELATIVE_PATH_UTF16,
  checkWindowsName,
  checkWindowsPath,
  displayCharacter,
  isSystemFileName,
} from './validate/windows-names.js';
export type {
  WindowsNameCheck,
  WindowsNameProblem,
  WindowsPathCheck,
  WindowsPathProblem,
} from './validate/windows-names.js';
export {
  CATALOG_FILES,
  CATALOG_KEY_PATTERN,
  createTranslator,
  interpolate,
  listPlaceholders,
  loadCatalog,
  mergeCatalogs,
} from './ui-text/catalog.js';
export type {
  Catalog,
  CatalogFileName,
  CatalogProblem,
  MessageParams,
  Translate,
} from './ui-text/catalog.js';
export {
  DESCRIPTIVE_MAX_WORDS,
  MAX_SENTENCES,
  PROCEDURAL_MAX_WORDS,
  checkText,
} from './ste/check.js';
export type { CheckTextOptions, TextEntry, TextIssue, TextRule } from './ste/check.js';
export { countWords, isProcedural, maskText, splitSentences } from './ste/sentences.js';
export type { Sentence } from './ste/sentences.js';
export * from './ste/word-lists.js';
export * from './platform/adapter.js';
export {
  MIGRATIONS,
  MigrationError,
  migrationFiles,
  planMigration,
  runMigration,
} from './migrate/index.js';
export type { MigrationFileChange, MigrationFiles, MigrationStep } from './migrate/index.js';
export * from './markdown/index.js';
// M3: the core loader of ProseMirror JSON (docs/M3-DESIGN.md Section 15.5). The editor loads each
// document and each slice with these functions, never with the recursive Node.fromJSON.
export { checkNode, nodeFromJson } from './markdown/prosemirror/load.js';
// M3: the manuscript functions of the editor (docs/M3-DESIGN.md Sections 5.6, 8 and 15.5).
export * from './manuscript/word-count.js';
export * from './manuscript/outline.js';
export * from './manuscript/export-changes.js';
export { writeMarkdownFileUnchecked } from './manuscript/write-unchecked.js';
// M3: the project dictionary (docs/FORMAT.md, dictionary.txt).
export * from './spelling/project-dictionary.js';
export * from './spelling/science-words.js';
