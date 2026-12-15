// Tests of the M3 commands and scenarios of the mock adapter (docs/M3-DESIGN.md Sections 15 and 16.3).
// The browser build and the e2e tests use the mock adapter in place of the Rust backend, so it must act the same.

import {
  findExportChanges,
  isAdapterError,
  isCanonicalMarkdown,
  readMarkdownFile,
  splitFrontMatter,
  validateProjectFolder,
  writeMarkdownFile,
  type AdapterError,
  type MdBlock,
  type MdInline,
  type MdRoot,
} from '@panelscribe/core';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeDocument } from '../../../packages/core/test/helpers/markdown-document';
import {
  MAX_EDITOR_STATE_FILES,
  MAX_LINK_LENGTH,
  MOCK_PROJECT_ROOT,
  MOCK_SCENARIOS,
  checkExternalUrl,
  createMockAdapter,
  normalizeEditorState,
  type MockAdapterOptions,
  type MockScenario,
} from '../src/platform/mock-adapter';
import { MOCK_PROJECT_FILES } from '../src/platform/mock-project';
import {
  LIMIT_RESULT,
  LIMIT_SECTIONS,
  RICH_INTRODUCTION,
  hostileFiles,
  scenarioFiles,
} from '../src/platform/mock-scenarios';
import { createAdapterReader } from '../src/platform/project-reader';
import { utf8Length } from '../src/platform/sha256';
import { emptyEditorState, type EditorPlace } from '../src/platform/types';
import { REPO_ROOT, listFiles } from './helpers';

const START = Date.parse('2026-12-15T09:30:00.000Z');

function makeAdapter(options: MockAdapterOptions = {}) {
  return createMockAdapter({ now: () => START, eventDelayMs: 0, storage: null, ...options });
}

async function rejection(promise: Promise<unknown>): Promise<AdapterError> {
  try {
    await promise;
  } catch (error) {
    if (isAdapterError(error)) return error;
    throw error;
  }
  throw new Error('The promise did not reject.');
}

function place(at: string, block = 1): EditorPlace {
  return { block, offset: 4, blockHash: '0123abcd', at };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('the mock spell check', () => {
  it('gives the indexes of the unknown words and knows the words of the project', async () => {
    const adapter = makeAdapter();
    expect(await adapter.checkSpelling('en-GB', ['tumour', 'teh', 'cohort', 'xqzv'])).toEqual([
      1, 3,
    ]);
    // en-US does not know the British form; en-GB does not know the American form.
    expect(await adapter.checkSpelling('en-US', ['tumour', 'tumor'])).toEqual([0]);
    expect(await adapter.checkSpelling('en-GB', ['tumour', 'tumor'])).toEqual([1]);
    expect(await adapter.suggestSpelling('en-GB', 'teh')).toEqual(['the', 'ten', 'tea']);
  });

  it('refuses an unknown language, too many words and a long word as the backend does', async () => {
    const adapter = makeAdapter();
    const invalid = (field: string) => ({
      code: 'input.invalid',
      messageKey: 'error.input_invalid',
      params: { field },
    });
    expect(await rejection(adapter.checkSpelling('de-DE' as 'en-US', ['a']))).toEqual(
      invalid('language'),
    );
    expect(
      await rejection(
        adapter.checkSpelling(
          'en-US',
          Array.from({ length: 10_001 }, () => 'a'),
        ),
      ),
    ).toEqual(invalid('words'));
    expect(await rejection(adapter.checkSpelling('en-US', ['a'.repeat(65)]))).toEqual(
      invalid('words'),
    );
    expect(await adapter.checkSpelling('en-US', ['a'.repeat(64)])).toEqual([0]);
  });

  it('can fail the next check for a test of the error path', async () => {
    const adapter = makeAdapter();
    adapter.controls.failNext('checkSpelling');
    expect((await rejection(adapter.checkSpelling('en-US', ['a']))).code).toBe('io.failed');
    expect(await adapter.checkSpelling('en-US', ['a'])).toEqual([]);
  });
});

describe('the mock editor state', () => {
  it('gives the empty state first, then the written state', async () => {
    const adapter = makeAdapter();
    const { sessionId } = await adapter.openProject(MOCK_PROJECT_ROOT);
    expect(await adapter.readEditorState(sessionId)).toEqual(emptyEditorState());
    const state = {
      formatVersion: 1 as const,
      spellingLanguage: 'en-GB' as const,
      files: { 'sections/introduction.md': place('2026-12-15T09:00:00.000Z') },
    };
    await adapter.writeEditorState(sessionId, state);
    expect(await adapter.readEditorState(sessionId)).toEqual(state);
  });

  it('keeps the state in the storage across a new adapter (a reload of the page)', async () => {
    const items = new Map<string, string>();
    const storage = {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
    };
    const first = makeAdapter({ storage });
    const one = await first.openProject(MOCK_PROJECT_ROOT);
    const state = {
      formatVersion: 1 as const,
      spellingLanguage: null,
      files: { 'sections/methods.md': place('2026-12-15T09:00:00.000Z', 3) },
    };
    await first.writeEditorState(one.sessionId, state);
    const second = makeAdapter({ storage });
    const two = await second.openProject(MOCK_PROJECT_ROOT);
    expect(await second.readEditorState(two.sessionId)).toEqual(state);
    // A damaged storage value gives the empty state.
    for (const key of items.keys()) items.set(key, '{"formatVersion": 2');
    const third = makeAdapter({ storage });
    const three = await third.openProject(MOCK_PROJECT_ROOT);
    expect(await third.readEditorState(three.sessionId)).toEqual(emptyEditorState());
  });

  it('refuses a state that is not valid', async () => {
    const adapter = makeAdapter();
    const { sessionId } = await adapter.openProject(MOCK_PROJECT_ROOT);
    const bad = [
      { formatVersion: 2, spellingLanguage: null, files: {} },
      { formatVersion: 1, spellingLanguage: 'de', files: {} },
      {
        formatVersion: 1,
        spellingLanguage: null,
        files: { '../x.md': place('2026-12-15T09:00:00Z') },
      },
      { formatVersion: 1, spellingLanguage: null, files: { 'a.md': { ...place('x'), block: -1 } } },
      {
        formatVersion: 1,
        spellingLanguage: null,
        files: { 'a.md': { ...place('2026-12-15T09:00:00Z'), blockHash: 'ABCD0123' } },
      },
    ];
    for (const state of bad) {
      expect(normalizeEditorState(state), JSON.stringify(state)).toBeNull();
      const error = await rejection(adapter.writeEditorState(sessionId, state as never));
      expect(error.code).toBe('input.invalid');
    }
  });

  it('keeps the 500 newest files', () => {
    const files: Record<string, EditorPlace> = {};
    for (let index = 0; index < MAX_EDITOR_STATE_FILES + 1; index += 1) {
      files[`sections/s${index}.md`] = place(new Date(START + index * 1000).toISOString());
    }
    const result = normalizeEditorState({ formatVersion: 1, spellingLanguage: null, files });
    expect(Object.keys(result?.files ?? {})).toHaveLength(MAX_EDITOR_STATE_FILES);
    // The oldest entry goes.
    expect(result?.files['sections/s0.md']).toBeUndefined();
    expect(result?.files[`sections/s${MAX_EDITOR_STATE_FILES}.md`]).toBeDefined();
  });
});

describe('the mock snapshot with a given text', () => {
  it('keeps the given text and does not change the disk', async () => {
    const adapter = makeAdapter();
    const { sessionId } = await adapter.openProject(MOCK_PROJECT_ROOT);
    const before = adapter.controls.readFile('sections/introduction.md');
    const result = await adapter.takeSnapshotWithText(
      sessionId,
      'sections/introduction.md',
      'The text of the user.\n',
      'before-load',
    );
    expect(result.created).toBe(true);
    expect(result.snapshot.kind).toBe('before-load');
    expect(
      adapter.controls.readSnapshotFile(result.snapshot.snapshotId, 'sections/introduction.md'),
    ).toBe('The text of the user.\n');
    expect(adapter.controls.readFile('sections/introduction.md')).toBe(before);
    // A path that is not on the disk is permitted.
    const absent = await adapter.takeSnapshotWithText(
      sessionId,
      'results/new.md',
      'New.\n',
      'before-save',
    );
    expect(absent.snapshot.kind).toBe('before-save');
  });

  it('refuses other paths and other kinds', async () => {
    const adapter = makeAdapter();
    const { sessionId } = await adapter.openProject(MOCK_PROJECT_ROOT);
    for (const path of ['panelscribe.yaml', 'sections/a/b.md', 'figures/growth/legend.md']) {
      const error = await rejection(
        adapter.takeSnapshotWithText(sessionId, path, 'x', 'before-save'),
      );
      expect(error.params).toEqual({ field: 'relativePath' });
    }
    const error = await rejection(
      adapter.takeSnapshotWithText(sessionId, 'sections/a.md', 'x', 'auto' as 'before-save'),
    );
    expect(error.params).toEqual({ field: 'kind' });
  });
});

describe('the mock links', () => {
  it('opens only http, https and mailto URLs, as the backend does (rule S3)', async () => {
    const adapter = makeAdapter();
    await adapter.openExternalLink('https://example.org/a b');
    await adapter.openExternalLink('mailto:ada@example.org');
    await adapter.openExternalLink('https://bücher.example/');
    expect(adapter.controls.openedLinks()).toEqual([
      'https://example.org/a%20b',
      'mailto:ada@example.org',
      'https://xn--bcher-kva.example/',
    ]);
    for (const url of [
      'javascript:alert(1)',
      'data:text/html,x',
      'file:///etc/passwd',
      'https://user:secret@example.org/',
      'https://example.org@other.example/',
      'http://',
      'no url',
      `https://example.org/${'a'.repeat(MAX_LINK_LENGTH)}`,
    ]) {
      expect((await rejection(adapter.openExternalLink(url))).code, url).toBe('link.invalid');
      expect(() => checkExternalUrl(url), url).toThrow();
    }
    expect(adapter.controls.openedLinks()).toHaveLength(3);
  });
});

describe('the mock close of the window', () => {
  it('closes at once with no subscriber', () => {
    const adapter = makeAdapter();
    adapter.controls.requestClose();
    expect(adapter.controls.windowState()).toEqual({ closeRequests: 1, answers: [], closed: true });
  });

  it('sends closeRequested and waits for the answer', async () => {
    const adapter = makeAdapter();
    const events: unknown[] = [];
    const unsubscribe = await adapter.subscribeAppEvents((event) => events.push(event));
    adapter.controls.requestClose();
    expect(events).toEqual([{ type: 'closeRequested' }]);
    expect(adapter.controls.windowState().closed).toBe(false);
    await adapter.confirmClose(false);
    expect(adapter.controls.windowState()).toEqual({
      closeRequests: 1,
      answers: [false],
      closed: false,
    });
    adapter.controls.requestClose();
    await adapter.confirmClose(true);
    expect(adapter.controls.windowState().closed).toBe(true);
    await unsubscribe();
  });

  it('closes after the time limit with no answer, and at once for a second request', async () => {
    vi.useFakeTimers();
    const adapter = makeAdapter({ closeTimeoutMs: 1000 });
    await adapter.subscribeAppEvents(() => undefined);
    adapter.controls.requestClose();
    vi.advanceTimersByTime(999);
    expect(adapter.controls.windowState().closed).toBe(false);
    vi.advanceTimersByTime(1);
    expect(adapter.controls.windowState().closed).toBe(true);

    const second = makeAdapter({ closeTimeoutMs: 1000 });
    await second.subscribeAppEvents(() => undefined);
    second.controls.requestClose();
    second.controls.requestClose();
    expect(second.controls.windowState()).toMatchObject({ closeRequests: 2, closed: true });
  });
});

// ---------------------------------------------------------------------------------------------
// Scenarios
// ---------------------------------------------------------------------------------------------

function textFile(
  files: ReadonlyMap<string, { kind: string; text?: string }>,
  path: string,
): string {
  const file = files.get(path);
  if (file?.kind !== 'text' || file.text === undefined) throw new Error(`No text file ${path}.`);
  return file.text;
}

/** The node types of a tree. */
function nodeTypes(tree: MdRoot): Set<string> {
  const types = new Set<string>();
  const stack: (MdBlock | MdInline | MdRoot)[] = [tree];
  while (stack.length > 0) {
    const node = stack.pop() as { type: string; children?: unknown };
    types.add(node.type);
    if (Array.isArray(node.children)) stack.push(...(node.children as MdBlock[]));
  }
  return types;
}

async function report(scenario: string) {
  const adapter = makeAdapter({ scenario: scenario as MockScenario });
  const reader = createAdapterReader(adapter, MOCK_PROJECT_ROOT);
  if (reader === null) throw new Error('No reader.');
  return { adapter, report: await validateProjectFolder(reader) };
}

describe('the M3 scenarios of the mock adapter', () => {
  it('are in the list of scenarios', () => {
    expect(MOCK_SCENARIOS).toEqual(expect.arrayContaining(['rich', 'large', 'limits', 'hostile']));
  });

  it('"rich": the introduction is canonical and has each kind of content', async () => {
    const files = scenarioFiles('rich');
    expect(textFile(files, 'sections/introduction.md')).toBe(RICH_INTRODUCTION);
    expect(isCanonicalMarkdown(RICH_INTRODUCTION)).toBe(true);
    const types = nodeTypes(readMarkdownFile(RICH_INTRODUCTION).tree);
    for (const type of [
      'heading',
      'citationGroup',
      'inlineMath',
      'displayMath',
      'footnoteReference',
      'footnoteDefinition',
      'div',
      'span',
      'rawInline',
      'rawBlock',
      'list',
    ]) {
      expect(types, type).toContain(type);
    }
    const { report: result } = await report('rich');
    expect(result.issues).toEqual([]);
  });

  it('"large": sections/discussion.md is the document test of M2-DESIGN.md Section 12.5', async () => {
    const text = textFile(scenarioFiles('large'), 'sections/discussion.md');
    expect(text).toBe(makeDocument());
    expect(text.length).toBe(117_243);
    const { report: result } = await report('large');
    expect(result.issues).toEqual([]);
  });

  it('"limits": has one file for each read-only reason that a file can cause', async () => {
    const files = scenarioFiles('limits');
    const yaml = textFile(files, 'panelscribe.yaml');
    for (const id of Object.keys(LIMIT_SECTIONS)) expect(yaml).toContain(`, ${id}`);
    expect(yaml).toMatch(new RegExp(`^story: \\[.*, ${LIMIT_RESULT}\\]$`, 'm'));

    const deep = textFile(files, 'sections/limit-too-deep.md');
    expect(deep.startsWith('> '.repeat(120))).toBe(true);
    expect(utf8Length(textFile(files, 'sections/limit-too-large.md'))).toBeGreaterThan(
      5 * 1024 * 1024,
    );
    const slow = utf8Length(textFile(files, 'sections/limit-time.md'));
    expect(slow).toBeGreaterThan(4 * 1024 * 1024);
    expect(slow).toBeLessThanOrEqual(5 * 1024 * 1024);
    const exportText = textFile(files, 'sections/limit-export-change.md');
    const file = readMarkdownFile(exportText);
    const canonical = writeMarkdownFile({ frontMatter: file.frontMatter, tree: file.tree });
    expect(findExportChanges(exportText, canonical).length).toBeGreaterThan(0);
    expect(files.has('sections/limit-missing.md')).toBe(false);
    expect(files.get('sections/limit-read-failed.md')?.kind).toBe('binary');
    expect(splitFrontMatter(textFile(files, `results/${LIMIT_RESULT}.md`)).kind).toBe('unclosed');

    const { adapter, report: result } = await report('limits');
    const codes = result.issues.map((issue) => `${issue.code} ${issue.path}`);
    expect(codes).toContain('section.file_missing panelscribe.yaml');
    expect(result.issues.some((issue) => issue.path === `results/${LIMIT_RESULT}.md`)).toBe(true);
    const { sessionId } = await adapter.openProject(MOCK_PROJECT_ROOT);
    const error = await rejection(
      adapter.readProjectText(sessionId, 'sections/limit-read-failed.md'),
    );
    expect(error.code).toBe('path.not_utf8');
  });

  it('"hostile": uses the files of fixtures/projects/hostile if the fixture exists', () => {
    const folder = join(REPO_ROOT, 'fixtures/projects/hostile');
    const files = hostileFiles();
    if (!existsSync(folder)) {
      expect(files).toBeNull();
      expect(scenarioFiles('hostile')).toBe(MOCK_PROJECT_FILES);
      return;
    }
    const expected = listFiles(folder).filter((path) =>
      /\.(yaml|yml|md|json|csv|svg|txt|R|py)$/.test(path),
    );
    expect([...(files?.keys() ?? [])].sort()).toEqual(expected.sort());
    expect(scenarioFiles('hostile')).toEqual(files);
  });

  it('do not change the other scenarios', () => {
    expect(scenarioFiles(null)).toBe(MOCK_PROJECT_FILES);
    expect(scenarioFiles('recovery')).toBe(MOCK_PROJECT_FILES);
  });
});
