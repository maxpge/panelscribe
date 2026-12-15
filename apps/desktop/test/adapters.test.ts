import type { AdapterError, ProjectEvent } from '@panelscribe/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hasTauriInternals, selectAdapter } from '../src/platform/select-adapter';
import { TAURI_COMMANDS, createTauriAdapter } from '../src/platform/tauri-adapter';
import { emptyEditorState, type AppEvent } from '../src/platform/types';

// Vitest moves vi.hoisted() and vi.mock() above the imports.
const tauri = vi.hoisted(() => {
  /** A replacement for the Tauri channel. The test calls deliver() as the Rust side sends a message. */
  class FakeChannel<T> {
    static made: FakeChannel<unknown>[] = [];
    onmessage: (message: T) => void;
    constructor(onmessage?: (message: T) => void) {
      this.onmessage = onmessage ?? (() => undefined);
      FakeChannel.made.push(this as FakeChannel<unknown>);
    }
    deliver(message: T): void {
      this.onmessage(message);
    }
  }
  return { invoke: vi.fn(), FakeChannel };
});
vi.mock('@tauri-apps/api/core', () => ({ invoke: tauri.invoke, Channel: tauri.FakeChannel }));

const invoke = tauri.invoke;

/** The commands of docs/IPC.md in the order of the document. */
const IPC_COMMANDS = [
  'get_app_info',
  'select_project_folder',
  'read_project_file',
  'list_project_dir',
  'open_project',
  'close_project',
  'list_recent_projects',
  'forget_recent_project',
  'assign_new_project_id',
  'read_project_text',
  'write_project_file',
  'record_edit',
  'create_project_folder',
  'delete_to_trash',
  'list_trash',
  'restore_from_trash',
  'take_snapshot',
  'save_milestone',
  'list_snapshots',
  'restore_snapshot',
  'get_history_size',
  'set_history_location',
  'get_recovery_state',
  'keep_recovered_edits',
  'discard_recovered_edits',
  'dismiss_interrupted_change',
  'begin_bulk_change',
  'end_bulk_change',
  'subscribe_project_events',
  'unsubscribe_project_events',
  'take_snapshot_with_text',
  'check_spelling',
  'suggest_spelling',
  'read_editor_state',
  'write_editor_state',
  'open_external_link',
  'subscribe_app_events',
  'unsubscribe_app_events',
  'confirm_close',
];

describe('createTauriAdapter', () => {
  beforeEach(() => {
    invoke.mockReset();
    tauri.FakeChannel.made = [];
  });

  it('has a name for each command of docs/IPC.md, in the order of the document', () => {
    expect(Object.values(TAURI_COMMANDS)).toEqual(IPC_COMMANDS);
  });

  it('calls the three commands of M0 with camelCase arguments', async () => {
    const adapter = createTauriAdapter();
    expect(adapter.kind).toBe('tauri');
    invoke.mockResolvedValueOnce({ name: 'Panelscribe' });
    await adapter.getAppInfo();
    invoke.mockResolvedValueOnce('/home/a/paper');
    expect(await adapter.selectProjectFolder()).toBe('/home/a/paper');
    invoke.mockResolvedValueOnce('format_version: 1\n');
    await adapter.readProjectFile('/home/a/paper', 'panelscribe.yaml');
    expect(invoke.mock.calls).toEqual([
      ['get_app_info'],
      ['select_project_folder'],
      ['read_project_file', { projectRoot: '/home/a/paper', relativePath: 'panelscribe.yaml' }],
    ]);
  });

  it('calls each M1 command with the camelCase arguments of docs/IPC.md', async () => {
    const adapter = createTauriAdapter();
    const s = 'session-1';
    const condition = { kind: 'hash', hash: 'a'.repeat(64) } as const;
    const calls: [() => Promise<unknown>, string, Record<string, unknown> | undefined][] = [
      [
        () => adapter.listProjectDir!('/p', 'figures'),
        'list_project_dir',
        { projectRoot: '/p', relativePath: 'figures' },
      ],
      [() => adapter.openProject('/p'), 'open_project', { projectRoot: '/p' }],
      [() => adapter.closeProject(s), 'close_project', { sessionId: s }],
      [() => adapter.listRecentProjects(), 'list_recent_projects', undefined],
      [() => adapter.forgetRecentProject('/p'), 'forget_recent_project', { projectRoot: '/p' }],
      [() => adapter.assignNewProjectId(s), 'assign_new_project_id', { sessionId: s }],
      [
        () => adapter.readProjectText(s, 'a.md'),
        'read_project_text',
        { sessionId: s, relativePath: 'a.md' },
      ],
      [
        () => adapter.writeProjectFile(s, 'a.md', 'text', condition),
        'write_project_file',
        { sessionId: s, relativePath: 'a.md', text: 'text', condition },
      ],
      [
        () => adapter.recordEdit(s, 'a.md', 'text', null),
        'record_edit',
        { sessionId: s, relativePath: 'a.md', text: 'text', baseHash: null },
      ],
      [
        () => adapter.createProjectFolder(s, 'figures/new'),
        'create_project_folder',
        { sessionId: s, relativePath: 'figures/new' },
      ],
      [
        () => adapter.deleteToTrash(s, 'a.md'),
        'delete_to_trash',
        { sessionId: s, relativePath: 'a.md' },
      ],
      [() => adapter.listTrash(s), 'list_trash', { sessionId: s }],
      [
        () => adapter.restoreFromTrash(s, 'e1'),
        'restore_from_trash',
        { sessionId: s, entryId: 'e1' },
      ],
      [() => adapter.takeSnapshot(s, 'auto'), 'take_snapshot', { sessionId: s, kind: 'auto' }],
      [
        () => adapter.saveMilestone(s, 'Sent to PI'),
        'save_milestone',
        { sessionId: s, name: 'Sent to PI' },
      ],
      [() => adapter.listSnapshots(s), 'list_snapshots', { sessionId: s }],
      [
        () => adapter.restoreSnapshot(s, 'x1'),
        'restore_snapshot',
        { sessionId: s, snapshotId: 'x1' },
      ],
      [() => adapter.getHistorySize(s), 'get_history_size', { sessionId: s }],
      [
        () => adapter.setHistoryLocation(s, 'app_data'),
        'set_history_location',
        { sessionId: s, location: 'app_data' },
      ],
      [() => adapter.getRecoveryState(s), 'get_recovery_state', { sessionId: s }],
      [
        () => adapter.keepRecoveredEdits(s, ['e']),
        'keep_recovered_edits',
        { sessionId: s, editIds: ['e'] },
      ],
      [
        () => adapter.discardRecoveredEdits(s, ['e']),
        'discard_recovered_edits',
        { sessionId: s, editIds: ['e'] },
      ],
      [() => adapter.dismissInterruptedChange(s), 'dismiss_interrupted_change', { sessionId: s }],
      [
        () => adapter.beginBulkChange(s, 'migration'),
        'begin_bulk_change',
        { sessionId: s, kind: 'migration' },
      ],
      [() => adapter.endBulkChange(s), 'end_bulk_change', { sessionId: s }],
    ];
    for (const [call, command, args] of calls) {
      invoke.mockReset();
      invoke.mockResolvedValueOnce(null);
      await call();
      expect(invoke.mock.calls, command).toEqual([
        args === undefined ? [command] : [command, args],
      ]);
    }
  });

  it('gives undefined for the commands that give null', async () => {
    const adapter = createTauriAdapter();
    invoke.mockResolvedValue(null);
    await expect(adapter.closeProject('s')).resolves.toBeUndefined();
    await expect(adapter.recordEdit('s', 'a.md', 'x', null)).resolves.toBeUndefined();
    await expect(adapter.discardRecoveredEdits('s', [])).resolves.toBeUndefined();
  });

  it('sends a channel to subscribe_project_events and gives each event to the callback (T3)', async () => {
    const adapter = createTauriAdapter();
    const received: ProjectEvent[] = [];
    invoke.mockResolvedValueOnce({ subscriptionId: 'sub-7' });
    const unsubscribe = await adapter.subscribeProjectEvents!('session-1', (event) =>
      received.push(event),
    );
    expect(tauri.FakeChannel.made).toHaveLength(1);
    const channel = tauri.FakeChannel.made[0]!;
    expect(invoke.mock.calls).toEqual([
      ['subscribe_project_events', { sessionId: 'session-1', onEvent: channel }],
    ]);

    const first: ProjectEvent = {
      type: 'filesChanged',
      sessionId: 'session-1',
      changes: [
        {
          path: 'results/growth.md',
          change: 'modified',
          kind: 'file',
          contentHash: 'b'.repeat(64),
        },
      ],
    };
    const second: ProjectEvent = { type: 'rescan', sessionId: 'session-1' };
    channel.deliver(first);
    channel.deliver(second);
    expect(received).toEqual([first, second]);

    invoke.mockReset();
    invoke.mockResolvedValueOnce(null);
    await unsubscribe();
    expect(invoke.mock.calls).toEqual([
      ['unsubscribe_project_events', { sessionId: 'session-1', subscriptionId: 'sub-7' }],
    ]);
  });

  it('calls each editor command of M3 with the camelCase arguments of docs/IPC.md', async () => {
    const adapter = createTauriAdapter();
    const state = emptyEditorState();
    const calls: [() => Promise<unknown>, unknown, string, Record<string, unknown>, unknown][] = [
      [
        () => adapter.takeSnapshotWithText('s', 'sections/a.md', 'Text.\n', 'before-load'),
        { created: true },
        'take_snapshot_with_text',
        { sessionId: 's', relativePath: 'sections/a.md', text: 'Text.\n', kind: 'before-load' },
        { created: true },
      ],
      [
        () => adapter.checkSpelling('en-GB', ['teh', 'cell']),
        { unknown: [0] },
        'check_spelling',
        { language: 'en-GB', words: ['teh', 'cell'] },
        [0],
      ],
      [
        () => adapter.suggestSpelling('en-US', 'teh'),
        { suggestions: ['the', 'tech'] },
        'suggest_spelling',
        { language: 'en-US', word: 'teh' },
        ['the', 'tech'],
      ],
      [() => adapter.readEditorState('s'), state, 'read_editor_state', { sessionId: 's' }, state],
      [
        () => adapter.writeEditorState('s', state),
        null,
        'write_editor_state',
        { sessionId: 's', state },
        undefined,
      ],
      [
        () => adapter.openExternalLink('https://example.org'),
        null,
        'open_external_link',
        { url: 'https://example.org' },
        undefined,
      ],
      [() => adapter.confirmClose(false), null, 'confirm_close', { close: false }, undefined],
    ];
    for (const [call, response, command, args, result] of calls) {
      invoke.mockReset();
      invoke.mockResolvedValueOnce(response);
      expect(await call(), command).toEqual(result);
      expect(invoke.mock.calls, command).toEqual([[command, args]]);
    }
  });

  it('sends a channel to subscribe_app_events and ends the subscription', async () => {
    const adapter = createTauriAdapter();
    const received: AppEvent[] = [];
    invoke.mockResolvedValueOnce({ subscriptionId: 'app-1' });
    const unsubscribe = await adapter.subscribeAppEvents((event) => received.push(event));
    const channel = tauri.FakeChannel.made[0]!;
    expect(invoke.mock.calls).toEqual([['subscribe_app_events', { onEvent: channel }]]);
    channel.deliver({ type: 'closeRequested' });
    expect(received).toEqual([{ type: 'closeRequested' }]);
    invoke.mockReset();
    invoke.mockResolvedValueOnce(null);
    await unsubscribe();
    expect(invoke.mock.calls).toEqual([['unsubscribe_app_events', { subscriptionId: 'app-1' }]]);
  });

  it('passes an AdapterError from Rust to the caller with no change', async () => {
    const error: AdapterError = {
      code: 'path.not_found',
      messageKey: 'error.path_not_found',
      params: { path: 'a.md' },
    };
    invoke.mockRejectedValueOnce(error);
    await expect(createTauriAdapter().readProjectFile('/p', 'a.md')).rejects.toBe(error);
    invoke.mockRejectedValueOnce(error);
    await expect(createTauriAdapter().restoreSnapshot('s', 'x')).rejects.toBe(error);
  });
});

describe('selectAdapter', () => {
  it('finds the Tauri internals only if the global object has them', () => {
    expect(hasTauriInternals({ __TAURI_INTERNALS__: {} })).toBe(true);
    expect(hasTauriInternals({})).toBe(false);
    expect(hasTauriInternals({ __TAURI_INTERNALS__: null })).toBe(false);
  });

  it('gives the Tauri adapter in the Tauri WebView and the mock adapter in a browser', async () => {
    expect((await selectAdapter({ __TAURI_INTERNALS__: {} })).kind).toBe('tauri');
    expect((await selectAdapter({})).kind).toBe('mock');
    expect((await selectAdapter()).kind).toBe('mock');
  });

  it('adds the mock controls to the window only for the mock adapter', async () => {
    // A function, so that TypeScript does not keep the type of the value after "delete".
    const controls = () => window.__panelscribeMock;
    delete window.__panelscribeMock;
    await selectAdapter({ __TAURI_INTERNALS__: {} });
    expect(controls()).toBeUndefined();
    await selectAdapter({});
    expect(typeof controls()?.externalWrite).toBe('function');
  });
});
