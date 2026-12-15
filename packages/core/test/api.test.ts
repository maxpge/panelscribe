// Tests of the M3 exports of the package index (docs/M3-DESIGN.md Section 15.5). M3 adds functions. It
// does not change or remove a type, a field or a function of M2.

import { describe, expect, it } from 'vitest';
import * as core from '../src/index.js';

/** The functions that M3 adds to the package index. */
const M3_FUNCTIONS = [
  'nodeFromJson',
  'checkNode',
  'countManuscriptWords',
  'countTextWords',
  'inlineWordText',
  'inlinePlainText',
  'buildOutline',
  'partAtPosition',
  'findExportChanges',
  'exportChangeIssue',
  'writeMarkdownFileUnchecked',
  'parseProjectDictionary',
  'addToProjectDictionary',
  'normalizeDictionaryWord',
  'makeWordForms',
  'hasWordForm',
  'projectDictionaryIssues',
  'isScienceWord',
] as const;

/** The values that M3 adds to the package index. */
const M3_VALUES = [
  'EXPORT_CHANGE_RULES',
  'OUTLINE_MAX_LEVEL',
  'PROJECT_DICTIONARY_FILE',
  'MAX_DICTIONARY_WORDS',
  'MAX_DICTIONARY_BYTES',
  'MAX_DICTIONARY_WORD_LENGTH',
  'SCIENCE_WORDS',
  'ProjectDictionaryError',
] as const;

/** Functions of M2 that M3 must keep (docs/M2-DESIGN.md Section 6.2). */
const M2_FUNCTIONS = [
  'parseMarkdown',
  'writeMarkdown',
  'readMarkdownFile',
  'writeMarkdownFile',
  'isCanonicalMarkdown',
  'listCitations',
  'listLabels',
  'mdastToProseMirror',
  'proseMirrorToMdast',
  'createProseMirrorSchema',
  'validateProjectFolder',
] as const;

describe('the M3 exports of @panelscribe/core', () => {
  it('exports each new function', () => {
    const exports = core as Record<string, unknown>;
    for (const name of M3_FUNCTIONS) expect(typeof exports[name], name).toBe('function');
  });

  it('exports each new value', () => {
    const exports = core as Record<string, unknown>;
    for (const name of M3_VALUES) expect(exports[name], name).toBeDefined();
  });

  it('keeps the functions of M2', () => {
    const exports = core as Record<string, unknown>;
    for (const name of M2_FUNCTIONS) expect(typeof exports[name], name).toBe('function');
  });

  it('has the snapshot kinds of the editor', () => {
    const kinds: core.SnapshotKind[] = ['before-save', 'before-load'];
    expect(kinds).toHaveLength(2);
  });

  it('writes a tree with no check, as writeMarkdownFile does for a valid tree', () => {
    const file = core.readMarkdownFile('---\nid: a\n---\n\nText  here.\n');
    expect(core.writeMarkdownFileUnchecked(file)).toBe(core.writeMarkdownFile(file));
    expect(core.writeMarkdownFileUnchecked({ frontMatter: null, tree: file.tree })).toBe(
      core.writeMarkdown(file.tree),
    );
  });

  it('loads ProseMirror JSON with the core loader', () => {
    const schema = core.createProseMirrorSchema();
    const json = core.mdastToProseMirror(core.parseMarkdown('A *b* c.\n'));
    const node = core.nodeFromJson(schema, json);
    expect(() => core.checkNode(node)).not.toThrow();
    expect(node.textContent).toBe('A b c.');
  });
});
