import { isAdapterError, validateProjectFolder } from '@panelscribe/core';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  MOCK_PROJECT_ROOT,
  createMockAdapter,
  normalizeProjectPath,
} from '../src/platform/mock-adapter';
import { MOCK_PROJECT_FILES } from '../src/platform/mock-project';
import { createAdapterReader } from '../src/platform/project-reader';
import { MINIMAL_FIXTURE, REPO_ROOT, listFiles, readJson, readText } from './helpers';

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('The promise did not reject.');
}

describe('the example project of the mock adapter', () => {
  it('contains each file of fixtures/projects/minimal', () => {
    expect([...MOCK_PROJECT_FILES.keys()].sort()).toEqual(listFiles(MINIMAL_FIXTURE).sort());
  });

  it('keeps the text files with no change', () => {
    for (const [path, file] of MOCK_PROJECT_FILES) {
      if (file.kind === 'text') expect(file.text, path).toBe(readText(join(MINIMAL_FIXTURE, path)));
    }
  });

  it('keeps the PNG files as binary files', () => {
    const images = [...MOCK_PROJECT_FILES].filter(([path]) => path.endsWith('.png'));
    expect(images.length).toBe(3);
    for (const [, file] of images) expect(file.kind).toBe('binary');
  });
});

describe('createMockAdapter', () => {
  const adapter = createMockAdapter();

  it('gives the platform "browser" and no sidecar versions', async () => {
    const sidecars = readJson<{ pandoc: { version: string }; typst: { version: string } }>(
      join(REPO_ROOT, 'sidecars.json'),
    );
    const info = await adapter.getAppInfo();
    expect(adapter.kind).toBe('mock');
    expect(info.name).toBe('Panelscribe');
    expect(info.platform).toBe('browser');
    expect(info.version).toBe(
      readJson<{ version: string }>(join(REPO_ROOT, 'apps/desktop/package.json')).version,
    );
    expect(info.sidecars).toEqual([
      { name: 'pandoc', pinnedVersion: sidecars.pandoc.version, foundVersion: null },
      { name: 'typst', pinnedVersion: sidecars.typst.version, foundVersion: null },
    ]);
  });

  it('gives the mock project folder from the folder dialog', async () => {
    expect(await adapter.selectProjectFolder()).toBe('/mock/x-growth-paper');
    expect(await createMockAdapter({ selectResult: null }).selectProjectFolder()).toBeNull();
  });

  it('reads a text file of the project', async () => {
    const text = await adapter.readProjectFile(MOCK_PROJECT_ROOT, 'panelscribe.yaml');
    expect(text).toBe(readText(join(MINIMAL_FIXTURE, 'panelscribe.yaml')));
    expect(await adapter.readProjectFile(MOCK_PROJECT_ROOT, './results\\growth.md')).toContain(
      'id: growth',
    );
  });

  it('gives the error path.not_found for a file that does not exist', async () => {
    const error = await rejection(adapter.readProjectFile(MOCK_PROJECT_ROOT, 'results/none.md'));
    expect(error).toEqual({
      code: 'path.not_found',
      messageKey: 'error.path_not_found',
      params: { path: 'results/none.md' },
    });
  });

  it('gives the error path.not_utf8 for a PNG file', async () => {
    const error = await rejection(
      adapter.readProjectFile(MOCK_PROJECT_ROOT, 'figures/growth/growth.png'),
    );
    expect(isAdapterError(error) && error.code).toBe('path.not_utf8');
  });

  it('refuses paths outside the project and other project roots', async () => {
    for (const path of ['../secret.txt', '/etc/passwd', '\\temp\\x', 'C:\\x', 'results/../../x']) {
      const error = await rejection(adapter.readProjectFile(MOCK_PROJECT_ROOT, path));
      expect(error, path).toEqual({
        code: 'path.outside_project',
        messageKey: 'error.path_outside_project',
        params: { path },
      });
    }
    const error = await rejection(adapter.readProjectFile('/other', 'panelscribe.yaml'));
    expect(isAdapterError(error) && error.code).toBe('path.outside_project');
  });

  it('lists folders like the core memory reader', async () => {
    const list = adapter.listProjectDir?.bind(adapter);
    expect(list).toBeDefined();
    if (!list) return;
    // The list of the root shows the folder .panelscribe of the history store (docs/IPC.md, Section 1.1).
    expect(await list(MOCK_PROJECT_ROOT, '')).toEqual([
      '.panelscribe',
      'dictionary.txt',
      'figures',
      'panelscribe.yaml',
      'references',
      'results',
      'sections',
      'tables',
    ]);
    expect(await list(MOCK_PROJECT_ROOT, 'figures')).toEqual(['growth', 'growth-model2', 'x-up']);
    expect(await list(MOCK_PROJECT_ROOT, 'profiles')).toBeNull();
  });

  it('gives a project that validateProjectFolder() accepts with no problems', async () => {
    const reader = createAdapterReader(adapter, MOCK_PROJECT_ROOT);
    expect(reader).not.toBeNull();
    if (!reader) return;
    const report = await validateProjectFolder(reader);
    expect(report.issues).toEqual([]);
    expect(report.ok).toBe(true);
    expect(report.index.project?.title).toBe('X drives tumour growth in mice');
    expect(report.index.figures.map((item) => item.id)).toEqual([
      'growth',
      'growth-model2',
      'x-up',
    ]);
  });
});

describe('normalizeProjectPath', () => {
  it('removes "." parts and applies ".." parts, as the Rust backend does', () => {
    expect(normalizeProjectPath('a/./b/../c.md')).toBe('a/c.md');
    expect(normalizeProjectPath('a\\b.md')).toBe('a/b.md');
    expect(normalizeProjectPath('')).toBe('');
    expect(normalizeProjectPath('..')).toBeNull();
    expect(normalizeProjectPath('/a')).toBeNull();
    expect(normalizeProjectPath('c:a')).toBeNull();
  });
});
