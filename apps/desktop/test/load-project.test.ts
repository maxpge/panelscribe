import { describe, expect, it } from 'vitest';
import { MOCK_PROJECT_ROOT, createMockAdapter } from '../src/platform/mock-adapter';
import { MOCK_PROJECT_FILES, type MockFile } from '../src/platform/mock-project';
import type { DesktopAdapter } from '../src/platform/types';
import { navCount } from '../src/project/counts';
import { loadProject, storyEntries } from '../src/project/load-project';

/** A mock adapter with no folder list, like the Tauri adapter in M0. */
function withoutList(adapter: DesktopAdapter): DesktopAdapter {
  return {
    kind: adapter.kind,
    getAppInfo: () => adapter.getAppInfo(),
    selectProjectFolder: () => adapter.selectProjectFolder(),
    readProjectFile: (root, path) => adapter.readProjectFile(root, path),
  };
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
