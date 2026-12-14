// Tests of the project hook: open, the reload after a change from a different program, recovery, restore and the
// format change. The hook uses the mock adapter with no event delay.

import { cleanup, renderHook, waitFor, act } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  MOCK_PROJECT_ROOT,
  createMockAdapter,
  type MockAdapterOptions,
} from '../src/platform/mock-adapter';
import type { DesktopAdapter } from '../src/platform/types';
import { storyEntries } from '../src/project/load-project';
import { useProject, type ProjectController } from '../src/project/use-project';
import { t } from '../src/text';

afterEach(cleanup);

function setup(options: MockAdapterOptions = {}) {
  const adapter = createMockAdapter({ eventDelayMs: 0, ...options });
  const hook = renderHook(({ value }: { value: DesktopAdapter }) => useProject(value), {
    initialProps: { value: adapter },
  });
  return { adapter, hook };
}

function openData(controller: ProjectController) {
  if (controller.state.status !== 'open') throw new Error('No project is open.');
  return controller.state.data;
}

function titles(controller: ProjectController): (string | undefined)[] {
  return storyEntries(openData(controller).project.report).map(
    (entry) => entry.result?.frontMatter.title,
  );
}

describe('useProject', () => {
  it('opens a project with its snapshots and closes the old session at the next open', async () => {
    const { adapter, hook } = setup();
    let opened = false;
    await act(async () => {
      opened = await hook.result.current.openRoot(MOCK_PROJECT_ROOT);
    });
    expect(opened).toBe(true);
    const first = openData(hook.result.current);
    expect(first.snapshots?.map((item) => item.kind)).toEqual(['auto', 'milestone']);
    expect(hook.result.current.recovery).toBeNull();

    await act(async () => {
      await hook.result.current.openRoot(MOCK_PROJECT_ROOT);
    });
    const second = openData(hook.result.current);
    expect(second.session.sessionId).not.toBe(first.session.sessionId);
    await expect(adapter.listTrash(first.session.sessionId)).rejects.toMatchObject({
      code: 'session.not_found',
    });
  });

  it('keeps the error of the snapshot list and does not give an empty history', async () => {
    const { adapter, hook } = setup();
    const busy = {
      code: 'history.busy',
      messageKey: 'error.history_busy',
    };
    adapter.listSnapshots = () => Promise.reject(busy);
    await act(async () => {
      await hook.result.current.openRoot(MOCK_PROJECT_ROOT);
    });
    const data = openData(hook.result.current);
    expect(data.snapshots).toEqual([]);
    expect(data.snapshotsError).toBe(t('error.history_busy'));
  });

  it('gives the error text if the open fails', async () => {
    const { hook } = setup();
    await act(async () => {
      await hook.result.current.openRoot('/other');
    });
    expect(hook.result.current.state).toEqual({
      status: 'failed',
      error: t('error.root_not_selected', { path: '/other' }),
    });
  });

  it('loads a change from a different program and shows the quiet message (T2)', async () => {
    const { adapter, hook } = setup();
    await act(async () => {
      await hook.result.current.openRoot(MOCK_PROJECT_ROOT);
    });
    const growth = adapter.controls.readFile('results/growth.md') ?? '';
    act(() => {
      adapter.controls.externalWrite(
        'results/growth.md',
        growth.replace('title: Tumour growth needs X', 'title: Growth needs X'),
      );
    });
    await waitFor(() =>
      expect(titles(hook.result.current)).toEqual(['X is up in tumours', 'Growth needs X']),
    );
    expect(hook.result.current.notice?.key).toBe('change.reloaded');
  });

  it('shows a new conflict copy in the session', async () => {
    const { adapter, hook } = setup();
    await act(async () => {
      await hook.result.current.openRoot(MOCK_PROJECT_ROOT);
    });
    act(() => {
      adapter.controls.addConflictCopy(
        'results/growth (1).md',
        'results/growth.md',
        'icloud_drive',
      );
    });
    await waitFor(() =>
      expect(openData(hook.result.current).session.conflictCopies.map((copy) => copy.path)).toEqual(
        ['results/growth (1).md'],
      ),
    );
  });

  it('opens a read-only project again after a correction of panelscribe.yaml (T6)', async () => {
    const { adapter, hook } = setup({ scenario: 'too-new' });
    await act(async () => {
      await hook.result.current.openRoot(MOCK_PROJECT_ROOT);
    });
    const before = openData(hook.result.current).session;
    expect(before.readOnlyReason).toBe('format_too_new');
    const text = adapter.controls.readFile('panelscribe.yaml') ?? '';
    act(() => {
      adapter.controls.externalWrite(
        'panelscribe.yaml',
        text.replace('format_version: 2', 'format_version: 1'),
      );
    });
    await waitFor(() => expect(openData(hook.result.current).session.access).toBe('read_write'));
    expect(openData(hook.result.current).session.sessionId).not.toBe(before.sessionId);
    expect(titles(hook.result.current)).toEqual(['X is up in tumours', 'Tumour growth needs X']);
  });

  it('saves a milestone, restores the old state and shows the result', async () => {
    const { adapter, hook } = setup();
    await act(async () => {
      await hook.result.current.openRoot(MOCK_PROJECT_ROOT);
    });
    await act(async () => {
      await hook.result.current.saveMilestone('Sent to PI');
    });
    const milestone = openData(hook.result.current).snapshots?.find(
      (item) => item.name === 'Sent to PI',
    );
    expect(milestone).toBeDefined();
    expect(hook.result.current.lastSave?.snapshot.name).toBe('Sent to PI');

    const growth = adapter.controls.readFile('results/growth.md') ?? '';
    act(() => {
      adapter.controls.externalWrite('results/growth.md', growth.replace('Tumour growth', 'Size'));
    });
    await waitFor(() => expect(titles(hook.result.current)[1]).toBe('Size needs X'));

    await act(async () => {
      await hook.result.current.restoreSnapshot(milestone!.snapshotId);
    });
    expect(titles(hook.result.current)[1]).toBe('Tumour growth needs X');
    expect(hook.result.current.lastRestore?.writtenFileCount).toBe(1);
    expect(hook.result.current.notice?.key).toBe('history.restored');
    expect(openData(hook.result.current).snapshots?.[0]?.kind).toBe('before-restore');
  });

  it('moves a file to the trash and restores it', async () => {
    const { adapter, hook } = setup();
    await act(async () => {
      await hook.result.current.openRoot(MOCK_PROJECT_ROOT);
    });
    await act(async () => {
      await hook.result.current.deleteToTrash('results/x-up.md');
    });
    expect(titles(hook.result.current)).toEqual([undefined, 'Tumour growth needs X']);
    const [entry] = await adapter.listTrash(openData(hook.result.current).session.sessionId);
    await act(async () => {
      await hook.result.current.restoreFromTrash(entry!.entryId);
    });
    expect(titles(hook.result.current)).toEqual(['X is up in tumours', 'Tumour growth needs X']);
    expect(hook.result.current.trashVersion).toBe(2);
  });

  it('gives the recovered edits and closes the prompt after the last answer', async () => {
    const { hook } = setup({ scenario: 'recovery' });
    await act(async () => {
      await hook.result.current.openRoot(MOCK_PROJECT_ROOT);
    });
    const edits = hook.result.current.recovery?.edits ?? [];
    expect(edits.map((edit) => edit.path)).toEqual([
      'results/growth.md',
      'sections/introduction.md',
    ]);
    await act(async () => {
      await hook.result.current.keepEdits([edits[0]!.editId]);
    });
    expect(hook.result.current.recovery?.edits.map((edit) => edit.path)).toEqual([
      'sections/introduction.md',
    ]);
    await act(async () => {
      await hook.result.current.discardEdits([edits[1]!.editId]);
    });
    expect(hook.result.current.recovery).toBeNull();
  });

  it('closes the prompt of an interrupted change after the restore of its snapshot', async () => {
    const { hook } = setup({ scenario: 'interrupted' });
    await act(async () => {
      await hook.result.current.openRoot(MOCK_PROJECT_ROOT);
    });
    const change = hook.result.current.recovery?.interruptedChange;
    expect(change?.kind).toBe('bulk-rewrite');
    await act(async () => {
      await hook.result.current.restoreSnapshot(change!.snapshotId!);
    });
    expect(hook.result.current.recovery).toBeNull();
    expect(titles(hook.result.current)[0]).toBe('X is up in tumours');
  });

  it('changes the format of an old project and gives write access', async () => {
    const { hook } = setup({ scenario: 'needs-migration' });
    await act(async () => {
      await hook.result.current.openRoot(MOCK_PROJECT_ROOT);
    });
    expect(openData(hook.result.current).session.readOnlyReason).toBe('format_needs_migration');
    await act(async () => {
      await hook.result.current.startMigration();
    });
    expect(openData(hook.result.current).session).toMatchObject({
      access: 'read_write',
      formatVersion: 2,
    });
    expect(hook.result.current.migration).toEqual({ status: 'idle' });
    expect(hook.result.current.notice?.key).toBe('migration.done');
  });

  it('gives a new project ID to a copy of a project folder', async () => {
    const { hook } = setup({ scenario: 'shared-id' });
    await act(async () => {
      await hook.result.current.openRoot(MOCK_PROJECT_ROOT);
    });
    expect(openData(hook.result.current).session.projectIdSharedWith).not.toBeNull();
    await act(async () => {
      await hook.result.current.assignNewProjectId();
    });
    expect(openData(hook.result.current).session.projectIdSharedWith).toBeNull();
  });
});
