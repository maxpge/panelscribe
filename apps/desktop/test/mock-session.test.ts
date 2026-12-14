// Tests of the M1 commands of the mock adapter: sessions, snapshots, restore, trash, recovery, scenarios and events.
// The browser build and the e2e tests use the mock adapter in place of the Rust backend, so it must act the same.

import {
  isAdapterError,
  planMigration,
  runMigration,
  type AdapterError,
  type ProjectEvent,
} from '@panelscribe/core';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  MOCK_COPY_ROOT,
  MOCK_LINKED_SCRIPT,
  MOCK_MISSING_ROOT,
  MOCK_PROJECT_ROOT,
  MOCK_SCENARIOS,
  TIME_ID_PATTERN,
  createMockAdapter,
  scenarioFromSearch,
  type MockAdapterOptions,
} from '../src/platform/mock-adapter';
import { sha256Text, utf8Length } from '../src/platform/sha256';

const START = Date.parse('2026-12-14T09:30:00.000Z');

/** A mock adapter with a fixed clock, fixed random numbers and events with no delay. */
function makeAdapter(options: MockAdapterOptions = {}) {
  let seed = 7;
  return createMockAdapter({
    now: () => START,
    random: () => {
      seed = (seed * 48271) % 2147483647;
      return seed / 2147483647;
    },
    eventDelayMs: 0,
    ...options,
  });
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

/** Wait until the events that the mock adapter sends with setTimeout(0) arrive. */
function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 5));
}

describe('mock sessions', () => {
  it('opens the example project with write access and a history store in the project folder', async () => {
    const adapter = makeAdapter();
    const session = await adapter.openProject(MOCK_PROJECT_ROOT);
    expect(session).toMatchObject({
      root: MOCK_PROJECT_ROOT,
      projectId: '3f8e2c1a-9b4d-4e6f-8a2b-7c5d1e0f9a3b',
      formatVersion: 1,
      supportedFormatVersion: 1,
      access: 'read_write',
      readOnlyReason: null,
      cloud: null,
      recoveredEditCount: 0,
      interruptedChange: null,
      conflictCopies: [],
      projectIdSharedWith: null,
    });
    expect(session.history).toMatchObject({
      location: 'project',
      locationDecided: true,
      damagedStoreMovedTo: null,
    });
    expect(session.sessionId).toMatch(/^[0-9a-f]{32}$/);
    expect(await adapter.listProjectDir!(MOCK_PROJECT_ROOT, '')).toContain('.panelscribe');
  });

  it('refuses an unknown session and a closed session with session.not_found', async () => {
    const adapter = makeAdapter();
    const session = await adapter.openProject(MOCK_PROJECT_ROOT);
    expect((await rejection(adapter.listSnapshots('none'))).code).toBe('session.not_found');
    await adapter.closeProject(session.sessionId);
    expect((await rejection(adapter.listTrash(session.sessionId))).code).toBe('session.not_found');
  });

  it('accepts only the selected root and the roots in the recent list', async () => {
    const adapter = makeAdapter();
    expect(await rejection(adapter.openProject('/other'))).toEqual({
      code: 'path.outside_project',
      messageKey: 'error.root_not_selected',
      params: { path: '/other' },
    });
    expect((await rejection(adapter.openProject(MOCK_MISSING_ROOT))).code).toBe('path.not_found');
  });

  it('keeps the recent projects, newest first, and forgets a project on request', async () => {
    const adapter = makeAdapter();
    const before = await adapter.listRecentProjects();
    expect(before.map((item) => [item.root, item.exists])).toEqual([
      [MOCK_PROJECT_ROOT, true],
      [MOCK_MISSING_ROOT, false],
    ]);
    await adapter.forgetRecentProject(MOCK_MISSING_ROOT);
    await adapter.openProject(MOCK_PROJECT_ROOT);
    const after = await adapter.listRecentProjects();
    expect(after.map((item) => item.root)).toEqual([MOCK_PROJECT_ROOT]);
    expect(after[0]?.title).toBe('X drives tumour growth in mice');
    expect(Date.parse(after[0]?.lastOpenedAt ?? '')).toBeGreaterThanOrEqual(START);
  });

  it('starts with an empty recent list and makes the first snapshot at open with no example data', async () => {
    const adapter = makeAdapter({ exampleHistory: false, exampleRecent: false });
    expect(await adapter.listRecentProjects()).toEqual([]);
    const session = await adapter.openProject(MOCK_PROJECT_ROOT);
    const snapshots = await adapter.listSnapshots(session.sessionId);
    expect(snapshots.map((item) => item.kind)).toEqual(['auto']);
    expect(snapshots[0]?.snapshotId).toMatch(TIME_ID_PATTERN);
  });
});

describe('mock path rules', () => {
  const cases: [string, string][] = [
    ['.git/config', 'error.path_reserved'],
    ['results/.GIT./x', 'error.path_reserved'],
    ['figures/GIT~1/a.png', 'error.path_reserved'],
    ['.panelscribe/history/HEAD', 'error.path_reserved'],
    ['PANELS~2/x', 'error.path_reserved'],
    ['.vscode/tasks.json', 'error.path_hidden'],
    ['results/.envrc', 'error.path_hidden'],
  ];

  it('refuses reserved and hidden paths with path.reserved in all file commands', async () => {
    const adapter = makeAdapter();
    const { sessionId } = await adapter.openProject(MOCK_PROJECT_ROOT);
    for (const [path, messageKey] of cases) {
      const expected = { code: 'path.reserved', messageKey, params: { path } };
      expect(await rejection(adapter.readProjectFile(MOCK_PROJECT_ROOT, path)), path).toEqual(
        expected,
      );
      expect(await rejection(adapter.readProjectText(sessionId, path)), path).toEqual(expected);
      expect(
        await rejection(adapter.writeProjectFile(sessionId, path, 'x', { kind: 'absent' })),
        path,
      ).toEqual(expected);
      expect(await rejection(adapter.deleteToTrash(sessionId, path)), path).toEqual(expected);
    }
  });

  it('refuses a new file with a name that Windows does not accept', async () => {
    const adapter = makeAdapter();
    const { sessionId } = await adapter.openProject(MOCK_PROJECT_ROOT);
    const error = await rejection(
      adapter.writeProjectFile(sessionId, 'results/aux.md', 'x', { kind: 'absent' }),
    );
    expect(error).toEqual({
      code: 'path.invalid_name',
      messageKey: 'error.name_windows_reserved',
      params: { path: 'results/aux.md', name: 'aux.md' },
    });
  });
});

describe('mock writes', () => {
  it('writes a file only if the condition agrees with the disk', async () => {
    const adapter = makeAdapter();
    const { sessionId } = await adapter.openProject(MOCK_PROJECT_ROOT);
    const file = await adapter.readProjectText(sessionId, 'results/growth.md');
    expect(file.contentHash).toBe(sha256Text(file.text));
    const changed = file.text.replace('draft', 'final');
    const result = await adapter.writeProjectFile(sessionId, 'results/growth.md', changed, {
      kind: 'hash',
      hash: file.contentHash,
    });
    expect(result.contentHash).toBe(sha256Text(changed));
    const stale = await rejection(
      adapter.writeProjectFile(sessionId, 'results/growth.md', 'x', {
        kind: 'hash',
        hash: file.contentHash,
      }),
    );
    expect(stale.code).toBe('file.conflict');
    const taken = await rejection(
      adapter.writeProjectFile(sessionId, 'results/growth.md', 'x', { kind: 'absent' }),
    );
    expect(taken.code).toBe('file.conflict');
    await adapter.writeProjectFile(sessionId, 'results/new.md', 'new', { kind: 'absent' });
    expect(adapter.controls.readFile('results/new.md')).toBe('new');
  });

  it('makes folders and refuses an ID that is not valid', async () => {
    const adapter = makeAdapter();
    const { sessionId } = await adapter.openProject(MOCK_PROJECT_ROOT);
    await adapter.createProjectFolder(sessionId, 'figures/new-figure');
    expect(await adapter.listProjectDir!(MOCK_PROJECT_ROOT, 'figures')).toContain('new-figure');
    expect(
      (await rejection(adapter.createProjectFolder(sessionId, 'figures/new-figure'))).code,
    ).toBe('path.exists');
    expect((await rejection(adapter.createProjectFolder(sessionId, 'figures/Bad_ID'))).code).toBe(
      'id.invalid',
    );
  });
});

describe('mock snapshots and milestones', () => {
  it('gives the example history newest first and makes no snapshot if nothing changed', async () => {
    const adapter = makeAdapter();
    const { sessionId } = await adapter.openProject(MOCK_PROJECT_ROOT);
    const snapshots = await adapter.listSnapshots(sessionId);
    expect(snapshots.map((item) => [item.kind, item.name])).toEqual([
      ['auto', null],
      ['milestone', 'First full draft'],
    ]);
    const same = await adapter.takeSnapshot(sessionId, 'auto');
    expect(same.created).toBe(false);
    expect(same.snapshot.snapshotId).toBe(snapshots[0]?.snapshotId);
  });

  it('saves a milestone with a trimmed name and refuses names that are not valid', async () => {
    const adapter = makeAdapter();
    const { sessionId } = await adapter.openProject(MOCK_PROJECT_ROOT);
    const result = await adapter.saveMilestone(sessionId, '  Sent to PI ');
    expect(result.created).toBe(true);
    expect(result.snapshot).toMatchObject({ kind: 'milestone', name: 'Sent to PI' });
    expect(result.snapshot.linkedFileCount).toBe(1);
    const invalid: [string, string][] = [
      ['   ', 'error.milestone_name_empty'],
      ['x'.repeat(101), 'error.milestone_name_too_long'],
      ['a\nb', 'error.milestone_name_invalid_character'],
    ];
    for (const [name, messageKey] of invalid) {
      const error = await rejection(adapter.saveMilestone(sessionId, name));
      expect(error.code, name).toBe('history.name_invalid');
      expect(error.messageKey, name).toBe(messageKey);
    }
  });

  it('reports a linked file that does not exist outside the project', async () => {
    const adapter = makeAdapter({ outsideFiles: new Map() });
    const { sessionId } = await adapter.openProject(MOCK_PROJECT_ROOT);
    const result = await adapter.saveMilestone(sessionId, 'No script');
    expect(result.linkedFilesNotStored).toEqual([
      {
        declaredIn: 'figures/growth/figure.yaml',
        field: 'source.script',
        link: '../../../analysis/fig2.R',
        reason: 'missing',
      },
    ]);
  });

  it('gives the size and the location of the history store', async () => {
    const adapter = makeAdapter();
    const { sessionId } = await adapter.openProject(MOCK_PROJECT_ROOT);
    const size = await adapter.getHistorySize(sessionId);
    expect(size).toMatchObject({ location: 'project', snapshotCount: 1, milestoneCount: 1 });
    expect(size.bytes).toBeGreaterThan(0);
    expect(size.path).toBe(`${MOCK_PROJECT_ROOT}/.panelscribe/history`);
  });
});

describe('mock restore', () => {
  it('restores a milestone, keeps the state before it and moves extra files to the trash', async () => {
    const adapter = makeAdapter();
    const { sessionId } = await adapter.openProject(MOCK_PROJECT_ROOT);
    await adapter.writeProjectFile(sessionId, 'results/extra.md', 'extra', { kind: 'absent' });
    const milestone = (await adapter.listSnapshots(sessionId)).find(
      (item) => item.kind === 'milestone',
    );
    expect(milestone).toBeDefined();
    if (milestone === undefined) return;

    const result = await adapter.restoreSnapshot(sessionId, milestone.snapshotId);
    expect(result.restoredSnapshotId).toBe(milestone.snapshotId);
    expect(result.writtenFileCount).toBe(1);
    expect(result.movedToTrash).toEqual(['results/extra.md']);
    expect(adapter.controls.readFile('results/x-up.md')).toContain(
      'title: X is up in tumour cells',
    );
    expect(adapter.controls.readFile('results/extra.md')).toBeNull();

    const before = (await adapter.listSnapshots(sessionId)).find(
      (item) => item.snapshotId === result.beforeRestoreSnapshotId,
    );
    expect(before?.kind).toBe('before-restore');

    const trash = await adapter.listTrash(sessionId);
    expect(trash.map((item) => [item.originalPath, item.reason])).toEqual([
      ['results/extra.md', 'restore'],
    ]);
    expect(await adapter.restoreFromTrash(sessionId, trash[0]!.entryId)).toEqual({
      restoredPath: 'results/extra.md',
    });
    expect(adapter.controls.readFile('results/extra.md')).toBe('extra');
  });

  it('writes the old linked files to the restore folder and does not change the original (T4)', async () => {
    const adapter = makeAdapter();
    const { sessionId } = await adapter.openProject(MOCK_PROJECT_ROOT);
    const old = adapter.controls.readLinkedFile(MOCK_LINKED_SCRIPT);
    const milestone = await adapter.saveMilestone(sessionId, 'With the old script');
    adapter.controls.writeLinkedFile(MOCK_LINKED_SCRIPT, '# A new script\n');
    const result = await adapter.restoreSnapshot(sessionId, milestone.snapshot.snapshotId);
    expect(result.linkedFiles).toHaveLength(1);
    const linked = result.linkedFiles[0]!;
    expect(linked).toMatchObject({
      declaredIn: 'figures/growth/figure.yaml',
      field: 'source.script',
      link: '../../../analysis/fig2.R',
    });
    expect(linked.restoredPath).toMatch(
      /^\.panelscribe\/restored\/[0-9]{8}-[0-9]{6}-[0-9]{3}-[0-9a-f]{8}\/0-fig2\.R$/,
    );
    expect(linked.absolutePath).toBe(`${MOCK_PROJECT_ROOT}/${linked.restoredPath}`);
    expect(adapter.controls.readRestoredFile(linked.restoredPath!)).toBe(old);
    expect(adapter.controls.readLinkedFile(MOCK_LINKED_SCRIPT)).toBe('# A new script\n');
  });

  it('refuses a snapshot ID with a different form as history.not_found', async () => {
    const adapter = makeAdapter();
    const { sessionId } = await adapter.openProject(MOCK_PROJECT_ROOT);
    for (const snapshotId of ['../x', '20261214-093000-123-a1b2c3d4']) {
      const error = await rejection(adapter.restoreSnapshot(sessionId, snapshotId));
      expect(error.code, snapshotId).toBe('history.not_found');
    }
  });
});

describe('mock trash', () => {
  it('moves a file to the trash and restores it', async () => {
    const adapter = makeAdapter();
    const { sessionId } = await adapter.openProject(MOCK_PROJECT_ROOT);
    const text = adapter.controls.readFile('results/x-up.md');
    const entry = await adapter.deleteToTrash(sessionId, 'results/x-up.md');
    expect(entry).toMatchObject({
      originalPath: 'results/x-up.md',
      kind: 'file',
      reason: 'delete',
      fileCount: 1,
      size: utf8Length(text ?? ''),
    });
    expect(entry.entryId).toMatch(TIME_ID_PATTERN);
    expect(adapter.controls.readFile('results/x-up.md')).toBeNull();
    expect(await adapter.listProjectDir!(MOCK_PROJECT_ROOT, 'results')).toEqual(['growth.md']);

    await adapter.writeProjectFile(sessionId, 'results/x-up.md', 'other', { kind: 'absent' });
    expect((await rejection(adapter.restoreFromTrash(sessionId, entry.entryId))).code).toBe(
      'path.exists',
    );
    await adapter.deleteToTrash(sessionId, 'results/x-up.md');
    await adapter.restoreFromTrash(sessionId, entry.entryId);
    expect(adapter.controls.readFile('results/x-up.md')).toBe(text);
  });

  it('moves a folder with its files and keeps the parent folder', async () => {
    const adapter = makeAdapter();
    const { sessionId } = await adapter.openProject(MOCK_PROJECT_ROOT);
    const entry = await adapter.deleteToTrash(sessionId, 'figures/x-up');
    expect(entry.kind).toBe('folder');
    expect(entry.fileCount).toBeGreaterThan(1);
    expect(await adapter.listProjectDir!(MOCK_PROJECT_ROOT, 'figures')).toEqual([
      'growth',
      'growth-model2',
    ]);
  });

  it('refuses the project root, a path that does not exist and an unknown entry', async () => {
    const adapter = makeAdapter();
    const { sessionId } = await adapter.openProject(MOCK_PROJECT_ROOT);
    expect((await rejection(adapter.deleteToTrash(sessionId, ''))).code).toBe('path.reserved');
    expect((await rejection(adapter.deleteToTrash(sessionId, 'results/none.md'))).code).toBe(
      'path.not_found',
    );
    expect((await rejection(adapter.restoreFromTrash(sessionId, 'x'))).code).toBe(
      'trash.not_found',
    );
  });
});

describe('mock scenarios', () => {
  it('reads the scenario from the URL', () => {
    expect(scenarioFromSearch('?mockScenario=recovery')).toBe('recovery');
    expect(scenarioFromSearch('?mockScenario=unknown')).toBeNull();
    expect(scenarioFromSearch('')).toBeNull();
    for (const scenario of MOCK_SCENARIOS) {
      expect(scenarioFromSearch(`?a=1&mockScenario=${scenario}`)).toBe(scenario);
    }
  });

  it('"recovery": gives two edits, keeps one and discards one', async () => {
    const adapter = makeAdapter({ scenario: 'recovery' });
    const session = await adapter.openProject(MOCK_PROJECT_ROOT);
    expect(session.recoveredEditCount).toBe(2);
    const state = await adapter.getRecoveryState(session.sessionId);
    expect(state.interruptedChange).toBeNull();
    const [growth, introduction] = state.edits;
    expect(growth?.path).toBe('results/growth.md');
    expect(growth?.diskHash).toBe(growth?.baseHash);
    expect(introduction?.path).toBe('sections/introduction.md');
    expect(introduction?.diskHash).not.toBe(introduction?.baseHash);
    expect(growth?.preview).toContain('two mouse models');

    const kept = await adapter.keepRecoveredEdits(session.sessionId, [growth!.editId]);
    expect(kept.written).toEqual(['results/growth.md']);
    expect(kept.beforeSnapshotId).toMatch(TIME_ID_PATTERN);
    expect(adapter.controls.readFile('results/growth.md')).toContain('two mouse models');

    await adapter.discardRecoveredEdits(session.sessionId, [introduction!.editId]);
    expect(adapter.controls.readFile('sections/introduction.md')).not.toContain('did not save');
    expect((await adapter.getRecoveryState(session.sessionId)).edits).toEqual([]);
    const error = await rejection(adapter.keepRecoveredEdits(session.sessionId, [growth!.editId]));
    expect(error.code).toBe('recovery.not_found');
  });

  it('"interrupted": gives the change and its snapshot; the restore undoes the change', async () => {
    const adapter = makeAdapter({ scenario: 'interrupted' });
    const session = await adapter.openProject(MOCK_PROJECT_ROOT);
    const change = session.interruptedChange;
    expect(change?.kind).toBe('bulk-rewrite');
    expect(adapter.controls.readFile('results/x-up.md')).toContain('X IS UP IN TUMOURS');
    await adapter.restoreSnapshot(session.sessionId, change!.snapshotId!);
    expect(adapter.controls.readFile('results/x-up.md')).toContain('title: X is up in tumours');
    expect((await adapter.getRecoveryState(session.sessionId)).interruptedChange).toBeNull();
  });

  it('"interrupted": dismiss keeps the files and removes the change', async () => {
    const adapter = makeAdapter({ scenario: 'interrupted' });
    const session = await adapter.openProject(MOCK_PROJECT_ROOT);
    await adapter.dismissInterruptedChange(session.sessionId);
    expect((await adapter.getRecoveryState(session.sessionId)).interruptedChange).toBeNull();
    expect(adapter.controls.readFile('results/x-up.md')).toContain('X IS UP IN TUMOURS');
  });

  it('"cloud": keeps the history outside the project until the user decides', async () => {
    const adapter = makeAdapter({ scenario: 'cloud' });
    const session = await adapter.openProject(MOCK_PROJECT_ROOT);
    expect(session.cloud).toEqual({ provider: 'dropbox', syncRoot: '/mock' });
    expect(session.history).toMatchObject({ location: 'app_data', locationDecided: false });
    const history = await adapter.setHistoryLocation(session.sessionId, 'project');
    expect(history).toMatchObject({ location: 'project', locationDecided: true });
  });

  it('"cloud": a restore writes the old linked files outside the project folder', async () => {
    const adapter = makeAdapter({ scenario: 'cloud' });
    const { sessionId, projectId } = await adapter.openProject(MOCK_PROJECT_ROOT);
    const old = adapter.controls.readLinkedFile(MOCK_LINKED_SCRIPT);
    const milestone = await adapter.saveMilestone(sessionId, 'With the old script');
    adapter.controls.writeLinkedFile(MOCK_LINKED_SCRIPT, '# A new script\n');
    const result = await adapter.restoreSnapshot(sessionId, milestone.snapshot.snapshotId);
    const linked = result.linkedFiles[0]!;
    expect(linked.restoredPath).toBeNull();
    expect(linked.absolutePath).toMatch(
      new RegExp(
        `^/mock/app-data/projects/${projectId}/restored/[0-9]{8}-[0-9]{6}-[0-9]{3}-[0-9a-f]{8}/0-fig2\\.R$`,
      ),
    );
    expect(linked.absolutePath.startsWith(`${MOCK_PROJECT_ROOT}/`)).toBe(false);
    expect(adapter.controls.readRestoredFile(linked.absolutePath)).toBe(old);
  });

  it('"cloud": a history store in the project folder gets no linked file from outside', async () => {
    const adapter = makeAdapter({ scenario: 'cloud' });
    const { sessionId } = await adapter.openProject(MOCK_PROJECT_ROOT);
    await adapter.setHistoryLocation(sessionId, 'project');
    const result = await adapter.saveMilestone(sessionId, 'Shared store');
    expect(result.snapshot.linkedFileCount).toBe(0);
    expect(result.linkedFilesNotStored).toEqual([
      {
        declaredIn: 'figures/growth/figure.yaml',
        field: 'source.script',
        link: '../../../analysis/fig2.R',
        reason: 'outside_sync_root',
      },
    ]);
  });

  it('"too-new": opens read-only and refuses writes with the reason', async () => {
    const adapter = makeAdapter({ scenario: 'too-new' });
    const session = await adapter.openProject(MOCK_PROJECT_ROOT);
    expect(session).toMatchObject({
      access: 'read_only',
      readOnlyReason: 'format_too_new',
      formatVersion: 2,
    });
    expect(
      await rejection(
        adapter.writeProjectFile(session.sessionId, 'notes.md', 'x', { kind: 'absent' }),
      ),
    ).toEqual({
      code: 'project.read_only',
      messageKey: 'error.project_read_only_format_too_new',
      params: { found: 2, supported: 1 },
    });
  });

  it('"too-new": a correction of panelscribe.yaml gives write access after a new open', async () => {
    const adapter = makeAdapter({ scenario: 'too-new' });
    const session = await adapter.openProject(MOCK_PROJECT_ROOT);
    const text = adapter.controls.readFile('panelscribe.yaml') ?? '';
    adapter.controls.externalWrite(
      'panelscribe.yaml',
      text.replace('format_version: 2', 'format_version: 1'),
    );
    await adapter.closeProject(session.sessionId);
    const next = await adapter.openProject(MOCK_PROJECT_ROOT);
    expect(next.access).toBe('read_write');
    expect(next.sessionId).not.toBe(session.sessionId);
  });

  it('"needs-migration": runMigration changes the format with a snapshot before the change', async () => {
    const adapter = makeAdapter({ scenario: 'needs-migration' });
    const session = await adapter.openProject(MOCK_PROJECT_ROOT);
    expect(session).toMatchObject({
      access: 'read_only',
      readOnlyReason: 'format_needs_migration',
      formatVersion: 1,
      supportedFormatVersion: 2,
    });
    const steps = planMigration(1, 2, adapter.migrationSteps);
    expect(steps).not.toBeNull();
    const next = await runMigration(adapter, session, steps!);
    expect(next).toMatchObject({ access: 'read_write', formatVersion: 2, readOnlyReason: null });
    expect(adapter.controls.readFile('panelscribe.yaml')).toContain('format_version: 2');
    const kinds = (await adapter.listSnapshots(session.sessionId)).map((item) => item.kind);
    expect(kinds).toContain('before-migration');
  });

  it('"needs-migration": the history commands work, the file commands do not (IPC.md, Section 7)', async () => {
    const adapter = makeAdapter({ scenario: 'needs-migration' });
    const { sessionId } = await adapter.openProject(MOCK_PROJECT_ROOT);
    const write = await rejection(
      adapter.writeProjectFile(sessionId, 'notes.md', 'x', { kind: 'absent' }),
    );
    expect(write.messageKey).toBe('error.project_read_only_needs_migration');
    const snapshot = await adapter.takeSnapshot(sessionId, 'auto');
    const milestone = await adapter.saveMilestone(sessionId, 'Before the change');
    expect(snapshot.snapshot.kind).toBe('auto');
    const result = await adapter.restoreSnapshot(sessionId, milestone.snapshot.snapshotId);
    expect(result.restoredSnapshotId).toBe(milestone.snapshot.snapshotId);
  });

  it('"shared-id": gives the other folder and a new ID ends the sharing', async () => {
    const adapter = makeAdapter({ scenario: 'shared-id' });
    const session = await adapter.openProject(MOCK_PROJECT_ROOT);
    expect(session.projectIdSharedWith).toBe(MOCK_COPY_ROOT);
    const next = await adapter.assignNewProjectId(session.sessionId);
    expect(next.projectIdSharedWith).toBeNull();
    expect(next.projectId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(next.projectId).not.toBe(session.projectId);
    expect(next.sessionId).not.toBe(session.sessionId);
    expect(adapter.controls.readFile('panelscribe.yaml')).toContain(
      `project_id: ${next.projectId}`,
    );
    const error = await rejection(adapter.assignNewProjectId(next.sessionId));
    expect(error.code).toBe('project.id_not_editable');
  });

  it('"read-only-locked": opens read-only with no history store', async () => {
    const adapter = makeAdapter({ scenario: 'read-only-locked' });
    const session = await adapter.openProject(MOCK_PROJECT_ROOT);
    expect(session).toMatchObject({
      access: 'read_only',
      readOnlyReason: 'locked_by_other_process',
      history: null,
    });
    expect((await rejection(adapter.listSnapshots(session.sessionId))).messageKey).toBe(
      'error.project_read_only_locked',
    );
  });

  it('"conflict-copy": gives the conflict copy in the session', async () => {
    const adapter = makeAdapter({ scenario: 'conflict-copy' });
    const session = await adapter.openProject(MOCK_PROJECT_ROOT);
    expect(session.conflictCopies).toEqual([
      {
        path: "sections/introduction (Ada's conflicted copy 2026-12-14).md",
        originalPath: 'sections/introduction.md',
        pattern: 'dropbox_conflicted_copy',
        provider: 'dropbox',
      },
    ]);
  });
});

describe('mock bulk changes', () => {
  it('permits one bulk change at a time', async () => {
    const adapter = makeAdapter();
    const { sessionId } = await adapter.openProject(MOCK_PROJECT_ROOT);
    expect((await rejection(adapter.endBulkChange(sessionId))).code).toBe('bulk.not_active');
    const bulk = await adapter.beginBulkChange(sessionId, 'bulk-rewrite');
    expect(bulk.snapshot.kind).toBe('before-bulk-rewrite');
    expect((await rejection(adapter.beginBulkChange(sessionId, 'import'))).code).toBe(
      'bulk.active',
    );
    const session = await adapter.endBulkChange(sessionId);
    expect(session.sessionId).toBe(sessionId);
  });
});

describe('mock events', () => {
  it('sends filesChanged after an external write and an external delete', async () => {
    const adapter = makeAdapter();
    const { sessionId } = await adapter.openProject(MOCK_PROJECT_ROOT);
    const events: ProjectEvent[] = [];
    const unsubscribe = await adapter.subscribeProjectEvents!(sessionId, (event) =>
      events.push(event),
    );
    adapter.controls.externalWrite('results/growth.md', 'new text');
    adapter.controls.externalWrite('figures/new/figure.yaml', 'id: new\n');
    await settle();
    expect(events).toEqual([
      {
        type: 'filesChanged',
        sessionId,
        changes: [
          {
            path: 'results/growth.md',
            change: 'modified',
            kind: 'file',
            contentHash: sha256Text('new text'),
          },
        ],
      },
      {
        type: 'filesChanged',
        sessionId,
        changes: [
          { path: 'figures/new', change: 'created', kind: 'folder', contentHash: null },
          {
            path: 'figures/new/figure.yaml',
            change: 'created',
            kind: 'file',
            contentHash: sha256Text('id: new\n'),
          },
        ],
      },
    ]);

    events.length = 0;
    adapter.controls.externalDelete('results/growth.md');
    await settle();
    expect(events).toEqual([
      {
        type: 'filesChanged',
        sessionId,
        changes: [
          { path: 'results/growth.md', change: 'removed', kind: 'file', contentHash: null },
        ],
      },
    ]);

    events.length = 0;
    await unsubscribe();
    adapter.controls.externalWrite('results/x-up.md', 'x');
    await settle();
    expect(events).toEqual([]);
  });

  it('sends filesChanged and conflictCopies for a new conflict copy', async () => {
    const adapter = makeAdapter();
    const { sessionId } = await adapter.openProject(MOCK_PROJECT_ROOT);
    const events: ProjectEvent[] = [];
    await adapter.subscribeProjectEvents!(sessionId, (event) => events.push(event));
    adapter.controls.addConflictCopy(
      'results/growth (conflict).md',
      'results/growth.md',
      'google_drive',
    );
    await settle();
    expect(events.map((event) => event.type)).toEqual(['filesChanged', 'conflictCopies']);
    expect(events[1]).toEqual({
      type: 'conflictCopies',
      sessionId,
      copies: [
        {
          path: 'results/growth (conflict).md',
          originalPath: 'results/growth.md',
          pattern: 'google_drive_conflict',
          provider: 'google_drive',
        },
      ],
    });
  });

  it('sends historyChanged after a snapshot and no event to a closed session', async () => {
    const adapter = makeAdapter();
    const { sessionId } = await adapter.openProject(MOCK_PROJECT_ROOT);
    const events: ProjectEvent[] = [];
    await adapter.subscribeProjectEvents!(sessionId, (event) => events.push(event));
    await adapter.saveMilestone(sessionId, 'One');
    await settle();
    expect(events).toEqual([{ type: 'historyChanged', sessionId, reason: 'snapshot' }]);
    events.length = 0;
    adapter.controls.externalWrite('results/growth.md', 'x');
    await adapter.closeProject(sessionId);
    await settle();
    expect(events).toEqual([]);
  });
});

describe('sha256', () => {
  it('gives the hashes of the standard test vectors', () => {
    expect(sha256Text('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Text('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect(sha256Text('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    );
    expect(sha256Text('a'.repeat(1000))).toBe(
      '41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3',
    );
  });

  it('gives the same hash as node:crypto at the block limits and for text that is not ASCII', () => {
    for (const text of [
      'x'.repeat(55),
      'x'.repeat(56),
      'x'.repeat(63),
      'x'.repeat(64),
      'x'.repeat(65),
      'Tumour – Größe 😀',
    ]) {
      expect(sha256Text(text), text).toBe(createHash('sha256').update(text, 'utf8').digest('hex'));
    }
  });

  it('counts UTF-8 bytes', () => {
    expect(utf8Length('abc')).toBe(3);
    expect(utf8Length('ö')).toBe(2);
    expect(utf8Length('€')).toBe(3);
    expect(utf8Length('😀')).toBe(4);
  });
});
