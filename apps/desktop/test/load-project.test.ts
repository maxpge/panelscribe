import type { FileChange, ProjectEvent } from '@panelscribe/core';
import { describe, expect, it } from 'vitest';
import { MOCK_PROJECT_ROOT, createMockAdapter } from '../src/platform/mock-adapter';
import { MOCK_PROJECT_FILES, type MockFile } from '../src/platform/mock-project';
import type { DesktopAdapter } from '../src/platform/types';
import { navCount } from '../src/project/counts';
import { loadProject, storyEntries } from '../src/project/load-project';
import { ProjectCache } from '../src/project/project-cache';

/** A mock adapter with no folder list, like the Tauri adapter in M0. */
function withoutList(adapter: DesktopAdapter): DesktopAdapter {
  const copy: DesktopAdapter = { ...adapter };
  delete copy.listProjectDir;
  return copy;
}

function filesWith(changes: Record<string, string | null>): Map<string, MockFile> {
  const files = new Map(MOCK_PROJECT_FILES);
  for (const [path, text] of Object.entries(changes)) {
    if (text === null) files.delete(path);
    else files.set(path, { kind: 'text', text });
  }
  return files;
}

describe('loadProject', () => {
  it('checks all files if the adapter can list folders', async () => {
    const project = await loadProject(createMockAdapter(), MOCK_PROJECT_ROOT);
    expect(project.check).toBe('full');
    expect(project.report.ok).toBe(true);
    expect(storyEntries(project.report).map((entry) => entry.result?.frontMatter.title)).toEqual([
      'X is up in tumours',
      'Tumour growth needs X',
    ]);
    expect(navCount(project.report, 'extended')).toBe(1);
    expect(navCount(project.report, 'supplementary')).toBe(0);
    expect(navCount(project.report, 'tables')).toBe(1);
    expect(navCount(project.report, 'references')).toBe(2);
  });

  it('checks panelscribe.yaml and the story Results if the adapter cannot list folders', async () => {
    const project = await loadProject(withoutList(createMockAdapter()), MOCK_PROJECT_ROOT);
    expect(project.check).toBe('partial');
    expect(project.report.issues).toEqual([]);
    expect(project.report.index.project?.title).toBe('X drives tumour growth in mice');
    expect(storyEntries(project.report).map((entry) => entry.id)).toEqual(['x-up', 'growth']);
  });

  it('reports a missing Result file of the story in the partial check', async () => {
    const adapter = createMockAdapter({ files: filesWith({ 'results/growth.md': null }) });
    const project = await loadProject(withoutList(adapter), MOCK_PROJECT_ROOT);
    expect(project.report.errorCount).toBe(1);
    expect(project.report.issues[0]).toMatchObject({
      code: 'story.unknown_result',
      messageKey: 'validate.story_unknown_result',
      params: { id: 'growth', file: 'results/growth.md' },
    });
    expect(storyEntries(project.report).map((entry) => entry.result === null)).toEqual([
      false,
      true,
    ]);
  });

  it('reports a folder with no panelscribe.yaml', async () => {
    const adapter = createMockAdapter({ files: filesWith({ 'panelscribe.yaml': null }) });
    for (const candidate of [adapter, withoutList(adapter)]) {
      const project = await loadProject(candidate, MOCK_PROJECT_ROOT);
      expect(project.report.issues.map((issue) => issue.code)).toEqual(['project.file_missing']);
      expect(storyEntries(project.report)).toEqual([]);
    }
  });

  it('gives a read error as a problem, not as an exception', async () => {
    const files = new Map(MOCK_PROJECT_FILES);
    files.set('results/x-up.md', { kind: 'binary', url: 'data:,' });
    const adapter = createMockAdapter({ files });
    const project = await loadProject(withoutList(adapter), MOCK_PROJECT_ROOT);
    expect(project.report.issues).toEqual([
      {
        code: 'path.not_utf8',
        severity: 'error',
        path: 'results/x-up.md',
        messageKey: 'error.path_not_utf8',
        params: { path: 'results/x-up.md' },
      },
    ]);
  });
});

/** Count the reads and the folder lists of an adapter. */
function countCalls(adapter: DesktopAdapter) {
  const reads: string[] = [];
  const lists: string[] = [];
  const list = adapter.listProjectDir?.bind(adapter);
  const counted: DesktopAdapter = {
    ...adapter,
    readProjectFile(root, path) {
      reads.push(path);
      return adapter.readProjectFile(root, path);
    },
  };
  if (list !== undefined) {
    counted.listProjectDir = (root, path) => {
      lists.push(path);
      return list(root, path);
    };
  }
  return { adapter: counted, reads, lists };
}

describe('loadProject with a cache', () => {
  it('reads only the changed file and the list of its folder after one filesChanged event (T5)', async () => {
    const mock = createMockAdapter({ eventDelayMs: 0 });
    const { adapter, reads, lists } = countCalls(mock);
    const cache = new ProjectCache();
    const session = await mock.openProject(MOCK_PROJECT_ROOT);
    const first = await loadProject(adapter, MOCK_PROJECT_ROOT, cache);
    expect(first.check).toBe('full');
    expect(reads.length).toBeGreaterThan(5);

    const events: ProjectEvent[] = [];
    await mock.subscribeProjectEvents!(session.sessionId, (event) => events.push(event));
    const growth = mock.controls.readFile('results/growth.md') ?? '';
    mock.controls.externalWrite(
      'results/growth.md',
      growth.replace('title: Tumour growth needs X', 'title: Growth needs X'),
    );
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(events).toHaveLength(1);
    const event = events[0];
    if (event?.type !== 'filesChanged') throw new Error('The event is not filesChanged.');

    reads.length = 0;
    lists.length = 0;
    cache.invalidate(event.changes);
    const second = await loadProject(adapter, MOCK_PROJECT_ROOT, cache);
    expect(reads).toEqual(['results/growth.md']);
    expect(lists).toEqual(['results']);
    expect(storyEntries(second.report).map((entry) => entry.result?.frontMatter.title)).toEqual([
      'X is up in tumours',
      'Growth needs X',
    ]);
  });

  it('gives the same report from the cache as from a full load', async () => {
    const mock = createMockAdapter();
    const cache = new ProjectCache();
    await loadProject(mock, MOCK_PROJECT_ROOT, cache);
    const cached = await loadProject(mock, MOCK_PROJECT_ROOT, cache);
    const full = await loadProject(mock, MOCK_PROJECT_ROOT);
    expect(cached.report).toEqual(full.report);
  });
});

describe('ProjectCache', () => {
  const change = (
    path: string,
    kind: 'file' | 'folder',
    what: 'created' | 'modified' | 'removed',
  ): FileChange => ({ path, kind, change: what, contentHash: null });

  function filled(): ProjectCache {
    const cache = new ProjectCache();
    cache.setList('', ['figures', 'results']);
    cache.setList('figures', ['growth']);
    cache.setList('figures/growth', ['figure.yaml']);
    cache.setText('figures/growth/figure.yaml', 'id: growth');
    cache.setList('results', ['growth.md']);
    cache.setText('results/growth.md', 'text');
    return cache;
  }

  it('removes a changed file and the list of its folder', () => {
    const cache = filled();
    cache.invalidate([change('results/growth.md', 'file', 'modified')]);
    expect(cache.hasText('results/growth.md')).toBe(false);
    expect(cache.hasList('results')).toBe(false);
    expect(cache.hasList('')).toBe(true);
    expect(cache.hasText('figures/growth/figure.yaml')).toBe(true);
  });

  it('removes all paths in a removed folder', () => {
    const cache = filled();
    cache.invalidate([change('figures/growth', 'folder', 'removed')]);
    expect(cache.hasList('figures')).toBe(false);
    expect(cache.hasList('figures/growth')).toBe(false);
    expect(cache.hasText('figures/growth/figure.yaml')).toBe(false);
    expect(cache.hasText('results/growth.md')).toBe(true);
  });

  it('gives a copy of a list, so that a change of the result does not change the cache', () => {
    const cache = filled();
    cache.getList('results')?.push('other.md');
    expect(cache.getList('results')).toEqual(['growth.md']);
    cache.clear();
    expect(cache.hasList('results')).toBe(false);
  });
});
