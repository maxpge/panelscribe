// Unit tests of the M1 components: dialogs, bars, the History and Trash tabs, the Inspector tabs and the start screen.

import type {
  AdapterError,
  HistorySize,
  RecoveredEdit,
  RestoreResult,
  SessionInfo,
  SnapshotInfo,
  SnapshotResult,
  TrashEntry,
  ValidationReport,
} from '@panelscribe/core';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfirmDialog } from '../src/components/ConfirmDialog';
import { HistoryPanel, type HistoryPanelProps } from '../src/components/HistoryPanel';
import { Inspector, type InspectorTab } from '../src/components/Inspector';
import { MilestoneDialog } from '../src/components/MilestoneDialog';
import { Modal } from '../src/components/Modal';
import { ProblemList } from '../src/components/ProblemList';
import { RecoveryDialog } from '../src/components/RecoveryDialog';
import { RestoreDialog } from '../src/components/RestoreDialog';
import { SessionBars } from '../src/components/SessionBars';
import { StartScreen } from '../src/components/StartScreen';
import { StatusBar } from '../src/components/StatusBar';
import { TrashPanel } from '../src/components/TrashPanel';
import { lastMilestone, snapshotIdTime, snapshotLabel } from '../src/components/snapshot-label';
import { formatBytes, formatDate, formatDateTime } from '../src/format';
import { isMilestoneShortcut } from '../src/platform/shortcut';
import {
  CONFLICT_COPY_CODE,
  PROJECT_ID_SHARED_CODE,
  sessionIssues,
  withSessionIssues,
} from '../src/project/session-issues';
import { t } from '../src/text';

afterEach(cleanup);

const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);

function session(changes: Partial<SessionInfo> = {}): SessionInfo {
  return {
    sessionId: 's1',
    root: '/home/ada/paper',
    projectId: '3f8e2c1a-9b4d-4e6f-8a2b-7c5d1e0f9a3b',
    formatVersion: 1,
    supportedFormatVersion: 1,
    access: 'read_write',
    readOnlyReason: null,
    cloud: null,
    history: {
      location: 'project',
      locationDecided: true,
      path: '/home/ada/paper/.panelscribe/history',
      damagedStoreMovedTo: null,
    },
    caseSensitive: true,
    recoveredEditCount: 0,
    interruptedChange: null,
    conflictCopies: [],
    projectIdSharedWith: null,
    ...changes,
  };
}

function snapshot(changes: Partial<SnapshotInfo> = {}): SnapshotInfo {
  return {
    snapshotId: '20261214-093000-123-a1b2c3d4',
    kind: 'auto',
    name: null,
    createdAt: '2026-12-14T09:30:00.123Z',
    fileCount: 21,
    linkedFileCount: 0,
    ...changes,
  };
}

function report(issues: ValidationReport['issues'] = []): ValidationReport {
  const errorCount = issues.filter((issue) => issue.severity === 'error').length;
  return {
    ok: errorCount === 0,
    errorCount,
    warningCount: issues.length - errorCount,
    issues,
    index: { project: null, results: [], figures: [], tables: [], references: null, profiles: [] },
  };
}

const NAME_ERROR: AdapterError = {
  code: 'history.name_invalid',
  messageKey: 'error.milestone_name_empty',
};

describe('Modal', () => {
  function Harness({ onCancel }: { onCancel: () => void }) {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>
          open
        </button>
        {open && (
          <Modal
            labelledBy="title"
            onCancel={() => {
              onCancel();
              setOpen(false);
            }}
          >
            <h2 id="title">title</h2>
            <button type="button">first</button>
            <button type="button" data-autofocus>
              second
            </button>
            <button type="button">last</button>
          </Modal>
        )}
      </>
    );
  }

  it('moves the focus in, keeps the Tab key inside, closes with Esc and gives the focus back', () => {
    const onCancel = vi.fn();
    render(<Harness onCancel={onCancel} />);
    const opener = screen.getByRole('button', { name: 'open' });
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole('dialog', { name: 'title' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'second' }));

    screen.getByRole('button', { name: 'last' }).focus();
    fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'first' }));
    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'last' }));

    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
});

describe('MilestoneDialog', () => {
  it('saves the name and closes', async () => {
    const onSave = vi.fn(() => Promise.resolve());
    const onClose = vi.fn();
    render(<MilestoneDialog onSave={onSave} onClose={onClose} />);
    const dialog = screen.getByRole('dialog', { name: t('history.milestone_dialog_title') });
    const input = within(dialog).getByRole('textbox', { name: t('history.milestone_name_label') });
    expect(document.activeElement).toBe(input);
    const save = within(dialog).getByRole('button', { name: t('history.milestone_save') });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(input, { target: { value: 'Sent to PI' } });
    fireEvent.click(save);
    expect(onSave).toHaveBeenCalledWith('Sent to PI');
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('shows the error of the backend and stays open', async () => {
    const onClose = vi.fn();
    render(<MilestoneDialog onSave={() => Promise.reject(NAME_ERROR)} onClose={onClose} />);
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'x' } });
    fireEvent.submit(input.closest('form')!);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(t('error.milestone_name_empty'));
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });
});

describe('RestoreDialog', () => {
  it('asks for a confirmation with the focus on Cancel, then restores', async () => {
    const onRestore = vi.fn(() => Promise.resolve());
    const onClose = vi.fn();
    const chosen = snapshot({ kind: 'milestone', name: 'Sent to PI' });
    render(<RestoreDialog snapshot={chosen} onRestore={onRestore} onClose={onClose} />);
    const dialog = screen.getByRole('alertdialog', {
      name: t('history.restore_title', { time: formatDateTime(chosen.createdAt) }),
    });
    expect(within(dialog).getByText('Sent to PI')).toBeTruthy();
    expect(within(dialog).getByText(t('history.restore_confirm'))).toBeTruthy();
    expect(document.activeElement?.textContent).toBe(t('history.cancel'));
    fireEvent.click(within(dialog).getByRole('button', { name: t('history.restore_button') }));
    expect(onRestore).toHaveBeenCalledWith(chosen.snapshotId);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
});

describe('ConfirmDialog', () => {
  it('asks with the focus on Cancel, makes the change and closes', async () => {
    const onConfirm = vi.fn(() => Promise.resolve());
    const onClose = vi.fn();
    render(
      <ConfirmDialog
        title={t('result.move_to_trash')}
        text={t('result.move_to_trash_confirm', { id: 'growth' })}
        confirmLabel={t('result.move_to_trash')}
        onConfirm={onConfirm}
        onClose={onClose}
      />,
    );
    const dialog = screen.getByRole('alertdialog', { name: t('result.move_to_trash') });
    expect(dialog.getAttribute('aria-describedby')).toBe(
      within(dialog).getByText(t('result.move_to_trash_confirm', { id: 'growth' })).id,
    );
    expect(document.activeElement?.textContent).toBe(t('dialog.cancel'));
    fireEvent.click(within(dialog).getByRole('button', { name: t('result.move_to_trash') }));
    expect(onConfirm).toHaveBeenCalled();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('stays open with the error of the backend, and Cancel closes it', async () => {
    const error: AdapterError = {
      code: 'project.read_only',
      messageKey: 'error.project_read_only_locked',
    };
    const onClose = vi.fn();
    render(
      <ConfirmDialog
        title={t('problem.assign_new_id')}
        text={t('problem.assign_new_id_confirm')}
        confirmLabel={t('problem.assign_new_id')}
        onConfirm={() => Promise.reject(error)}
        onClose={onClose}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: t('problem.assign_new_id') }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      t('error.project_read_only_locked'),
    );
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: t('dialog.cancel') }));
    expect(onClose).toHaveBeenCalled();
  });
});

describe('RecoveryDialog', () => {
  const edits: RecoveredEdit[] = [
    {
      editId: 'a1b2c3d4e5f60718',
      path: 'results/growth.md',
      recordedAt: '2026-12-14T09:25:00.000Z',
      baseHash: HASH_A,
      diskHash: HASH_A,
      size: 10,
      preview: 'key_message: new',
    },
    {
      editId: '0f1e2d3c4b5a6978',
      path: 'sections/introduction.md',
      recordedAt: '2026-12-14T09:26:00.000Z',
      baseHash: HASH_A,
      diskHash: HASH_B,
      size: 12,
      preview: 'A new paragraph',
    },
  ];
  const actions = () => ({
    onRestoreSnapshot: vi.fn(() => Promise.resolve()),
    onDismissInterrupted: vi.fn(() => Promise.resolve()),
    onKeep: vi.fn(() => Promise.resolve()),
    onDiscard: vi.fn(() => Promise.resolve()),
    onClose: vi.fn(),
  });

  it('shows each edit with Keep and Discard and the warning only for a changed file', () => {
    const handlers = actions();
    render(
      <RecoveryDialog
        prompt={{ edits, interruptedChange: null }}
        canWrite
        canRestore
        {...handlers}
      />,
    );
    const dialog = screen.getByRole('dialog', { name: t('recovery.title') });
    const items = within(dialog).getAllByTestId('recovered-edit');
    expect(items.map((item) => item.dataset.path)).toEqual([
      'results/growth.md',
      'sections/introduction.md',
    ]);
    expect(within(items[0]!).queryByText(t('recovery.disk_changed'))).toBeNull();
    expect(within(items[1]!).getByText(t('recovery.disk_changed'))).toBeTruthy();
    expect(within(items[0]!).getByText('key_message: new')).toBeTruthy();
    expect(screen.queryByText(t('recovery.read_only'))).toBeNull();
    // The preview is a region that the keyboard can reach, with the path as its name.
    const preview = within(items[0]!).getByRole('region', { name: 'results/growth.md' });
    expect(preview.tabIndex).toBe(0);
    expect(screen.queryByText(t('recovery.preview_note'))).toBeNull();

    const keep = within(items[0]!).getByRole('button', { name: t('recovery.keep') });
    expect(keep.getAttribute('aria-describedby')).toBe(
      within(items[0]!).getByText('results/growth.md').id,
    );
    fireEvent.click(keep);
    expect(handlers.onKeep).toHaveBeenCalledWith(['a1b2c3d4e5f60718']);
  });

  it('discards one edit, keeps all edits and closes with Esc', async () => {
    const handlers = actions();
    render(
      <RecoveryDialog
        prompt={{ edits, interruptedChange: null }}
        canWrite
        canRestore
        {...handlers}
      />,
    );
    const items = screen.getAllByTestId('recovered-edit');
    fireEvent.click(within(items[1]!).getByRole('button', { name: t('recovery.discard') }));
    expect(handlers.onDiscard).toHaveBeenCalledWith(['0f1e2d3c4b5a6978']);
    await waitFor(() =>
      expect(
        (screen.getByRole('button', { name: t('recovery.keep_all') }) as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );
    fireEvent.click(screen.getByRole('button', { name: t('recovery.keep_all') }));
    expect(handlers.onKeep).toHaveBeenCalledWith(['a1b2c3d4e5f60718', '0f1e2d3c4b5a6978']);
    await waitFor(() =>
      expect(
        (screen.getByRole('button', { name: t('dialog.close') }) as HTMLButtonElement).disabled,
      ).toBe(false),
    );
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(handlers.onClose).toHaveBeenCalled();
  });

  it('disables Keep in a read-only session, tells the reason and permits Discard', () => {
    const handlers = actions();
    render(
      <RecoveryDialog
        prompt={{ edits, interruptedChange: null }}
        canWrite={false}
        canRestore={false}
        {...handlers}
      />,
    );
    const note = screen.getByText(t('recovery.read_only'));
    for (const name of [t('recovery.keep'), t('recovery.keep_all')]) {
      for (const button of screen.getAllByRole('button', { name })) {
        expect((button as HTMLButtonElement).disabled).toBe(true);
        expect(button.getAttribute('aria-describedby')).toContain(note.id);
      }
    }
    const discard = screen.getAllByRole('button', { name: t('recovery.discard') });
    expect(discard.every((button) => !(button as HTMLButtonElement).disabled)).toBe(true);
    const discardAll = screen.getByRole('button', { name: t('recovery.discard_all') });
    expect((discardAll as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(discardAll);
    expect(handlers.onDiscard).toHaveBeenCalledWith(['a1b2c3d4e5f60718', '0f1e2d3c4b5a6978']);
  });

  it('tells the user when the preview has only the start of the edit', () => {
    const preview = 'x'.repeat(300);
    render(
      <RecoveryDialog
        prompt={{
          edits: [{ ...edits[0]!, preview, size: 4000 }],
          interruptedChange: null,
        }}
        canWrite
        canRestore
        {...actions()}
      />,
    );
    expect(screen.getByText(t('recovery.preview_note'))).toBeTruthy();
  });

  it('shows an interrupted change first and restores its snapshot', () => {
    const handlers = actions();
    const snapshotId = '20261214-091000-000-0a0b0c0d';
    render(
      <RecoveryDialog
        prompt={{
          edits,
          interruptedChange: {
            kind: 'bulk-rewrite',
            startedAt: '2026-12-14T09:10:00.000Z',
            snapshotId,
          },
        }}
        canWrite
        canRestore
        {...handlers}
      />,
    );
    const dialog = screen.getByRole('alertdialog', { name: t('interrupted.title') });
    expect(dialog.textContent).toContain(
      t('interrupted.text', {
        kind: t('interrupted.kind.bulk_rewrite'),
        time: formatDateTime('2026-12-14T09:10:00.000Z'),
      }),
    );
    expect(screen.queryByTestId('recovered-edit')).toBeNull();
    const restore = within(dialog).getByRole('button', { name: t('interrupted.restore') });
    expect(document.activeElement).toBe(restore);
    expect(screen.queryByText(t('interrupted.read_only'))).toBeNull();
    fireEvent.click(restore);
    expect(handlers.onRestoreSnapshot).toHaveBeenCalledWith(snapshotId);
  });

  it('restores the snapshot of an interrupted format change in a session that needs it', () => {
    const handlers = actions();
    const snapshotId = '20261214-091000-000-0a0b0c0d';
    const prompt = {
      edits: [],
      interruptedChange: {
        kind: 'migration' as const,
        startedAt: '2026-12-14T09:10:00.000Z',
        snapshotId,
      },
    };
    const { rerender } = render(
      <RecoveryDialog prompt={prompt} canWrite={false} canRestore {...handlers} />,
    );
    const restore = screen.getByRole('button', { name: t('interrupted.restore') });
    expect((restore as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(restore);
    expect(handlers.onRestoreSnapshot).toHaveBeenCalledWith(snapshotId);

    // A different read-only session cannot restore. The dialog tells the reason.
    rerender(<RecoveryDialog prompt={prompt} canWrite={false} canRestore={false} {...handlers} />);
    const note = screen.getByText(t('interrupted.read_only'));
    const disabled = screen.getByRole('button', { name: t('interrupted.restore') });
    expect((disabled as HTMLButtonElement).disabled).toBe(true);
    expect(disabled.getAttribute('aria-describedby')).toBe(note.id);
  });

  it('keeps the files of an interrupted change with no snapshot', () => {
    const handlers = actions();
    render(
      <RecoveryDialog
        prompt={{
          edits: [],
          interruptedChange: {
            kind: 'import',
            startedAt: '2026-12-14T09:10:00.000Z',
            snapshotId: null,
          },
        }}
        canWrite
        canRestore
        {...handlers}
      />,
    );
    expect(
      screen.getByText(t('interrupted.no_snapshot', { kind: t('interrupted.kind.import') })),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: t('interrupted.restore') })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: t('interrupted.keep') }));
    expect(handlers.onDismissInterrupted).toHaveBeenCalled();
  });
});

describe('SessionBars', () => {
  const handlers = () => ({
    onStartMigration: vi.fn(() => Promise.resolve()),
    onRestoreSnapshot: vi.fn(() => Promise.resolve()),
    onSetHistoryLocation: vi.fn(() => Promise.resolve()),
  });

  it('shows nothing for a normal session', () => {
    const { container } = render(
      <SessionBars
        session={session()}
        migration={{ status: 'idle' }}
        watcherError={null}
        {...handlers()}
      />,
    );
    expect(container.querySelector('.session-bars')?.childElementCount).toBe(0);
  });

  it('shows the reason of read-only access with the versions', () => {
    render(
      <SessionBars
        session={session({
          access: 'read_only',
          readOnlyReason: 'format_too_new',
          formatVersion: 3,
        })}
        migration={{ status: 'idle' }}
        watcherError={null}
        {...handlers()}
      />,
    );
    const bar = screen.getByTestId('read-only-bar');
    expect(bar.textContent).toContain(t('session.read_only'));
    expect(bar.textContent).toContain(
      t('error.project_read_only_format_too_new', { found: 3, supported: 1 }),
    );
  });

  it('offers the format change and then the restore after a failure', async () => {
    const actions = handlers();
    const needs = session({
      access: 'read_only',
      readOnlyReason: 'format_needs_migration',
      formatVersion: 1,
      supportedFormatVersion: 2,
    });
    const { rerender } = render(
      <SessionBars
        session={needs}
        migration={{ status: 'idle' }}
        watcherError={null}
        {...actions}
      />,
    );
    const bar = screen.getByRole('region', { name: t('migration.title') });
    expect(bar.textContent).toContain(t('migration.text', { found: 1, supported: 2 }));
    fireEvent.click(within(bar).getByRole('button', { name: t('migration.start') }));
    expect(actions.onStartMigration).toHaveBeenCalled();

    rerender(
      <SessionBars
        session={needs}
        migration={{ status: 'failed', snapshotId: '20261214-093000-123-a1b2c3d4' }}
        watcherError={null}
        {...actions}
      />,
    );
    expect(screen.getByText(t('migration.failed'))).toBeTruthy();
    const restore = screen.getByRole('button', { name: t('history.restore_button') });
    await waitFor(() => expect((restore as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(restore);
    expect(actions.onRestoreSnapshot).toHaveBeenCalledWith('20261214-093000-123-a1b2c3d4');

    rerender(
      <SessionBars
        session={needs}
        migration={{ status: 'not_available' }}
        watcherError={null}
        {...actions}
      />,
    );
    expect(screen.getByText(t('migration.not_available', { found: 1 }))).toBeTruthy();
  });

  it('offers the history location for a cloud folder and is not a modal dialog', () => {
    const actions = handlers();
    render(
      <SessionBars
        session={session({
          cloud: { provider: 'onedrive', syncRoot: '/home/ada/OneDrive' },
          history: {
            location: 'app_data',
            locationDecided: false,
            path: '/data/history',
            damagedStoreMovedTo: null,
          },
        })}
        migration={{ status: 'idle' }}
        watcherError={null}
        {...actions}
      />,
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    const offer = screen.getByRole('region', {
      name: t('cloud.offer_title', { provider: t('provider.onedrive') }),
    });
    fireEvent.click(within(offer).getByRole('button', { name: t('cloud.offer_app_data') }));
    expect(actions.onSetHistoryLocation).toHaveBeenCalledWith('app_data');
  });

  it('shows a watcher failure and a damaged store that the user can close', () => {
    render(
      <SessionBars
        session={session({
          history: {
            location: 'project',
            locationDecided: true,
            path: '/p/.panelscribe/history',
            damagedStoreMovedTo: '/p/.panelscribe/history-damaged-20261214',
          },
        })}
        migration={{ status: 'idle' }}
        watcherError={{ code: 'watcher.failed', messageKey: 'error.watcher_failed' }}
        {...handlers()}
      />,
    );
    expect(screen.getByRole('alert').textContent).toBe(t('error.watcher_failed'));
    const damaged = screen.getByTestId('damaged-bar');
    expect(damaged.textContent).toContain(
      t('history.damaged_moved', { path: '/p/.panelscribe/history-damaged-20261214' }),
    );
    fireEvent.click(within(damaged).getByRole('button', { name: t('dialog.close') }));
    expect(screen.queryByTestId('damaged-bar')).toBeNull();
  });
});

describe('HistoryPanel', () => {
  const size: HistorySize = {
    bytes: 18 * 1024 * 1024,
    objectCount: 100,
    snapshotCount: 2,
    milestoneCount: 1,
    location: 'project',
    path: '/p/.panelscribe/history',
  };
  const snapshots = [
    snapshot({ snapshotId: '20261214-093000-123-a1b2c3d4', createdAt: '2026-12-14T09:30:00.123Z' }),
    snapshot({
      snapshotId: '20261213-093000-123-a1b2c3d5',
      kind: 'milestone',
      name: 'Sent to PI',
      createdAt: '2026-12-13T09:30:00.123Z',
    }),
    snapshot({
      snapshotId: '20261212-093000-123-a1b2c3d6',
      kind: 'before-restore',
      createdAt: '2026-12-12T09:30:00.123Z',
    }),
  ];

  function props(changes: Partial<HistoryPanelProps> = {}): HistoryPanelProps {
    return {
      session: session(),
      snapshots,
      historyVersion: 0,
      lastSave: null,
      lastRestore: null,
      milestoneShortcut: t('shortcut.milestone_other'),
      onSaveMilestone: vi.fn(),
      onTakeSnapshot: vi.fn(() => Promise.resolve()),
      onRestore: vi.fn(),
      onSetLocation: vi.fn(() => Promise.resolve()),
      onLoadSize: vi.fn(() => Promise.resolve(size)),
      ...changes,
    };
  }

  it('lists the milestones, then the other snapshots, with a Restore button for each', async () => {
    const values = props();
    render(<HistoryPanel {...values} />);
    const milestones = screen.getByRole('list', { name: t('history.milestones') });
    expect(
      within(milestones)
        .getAllByRole('listitem')
        .map((item) => item.dataset.kind),
    ).toEqual(['milestone']);
    const others = screen.getByRole('list', { name: t('history.snapshots') });
    expect(
      within(others)
        .getAllByRole('listitem')
        .map((item) => item.querySelector('.snapshot-name')?.textContent),
    ).toEqual([t('history.kind.auto'), t('history.kind.before_restore')]);
    // Each Restore button has the name "Restore" and a description with the name and the time of
    // its snapshot.
    const restore = within(milestones).getByRole('button', { name: t('history.restore') });
    expect(restore.getAttribute('aria-label')).toBeNull();
    const described = (restore.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent);
    expect(described).toEqual(['Sent to PI', formatDateTime('2026-12-13T09:30:00.123Z')]);
    expect(restore.title).toBe(
      t('history.restore_title', { time: formatDateTime('2026-12-13T09:30:00.123Z') }),
    );
    fireEvent.click(restore);
    expect(values.onRestore).toHaveBeenCalledWith(snapshots[1]);
    expect((await screen.findByTestId('history-size')).textContent).toBe(
      t('history.size', { size: '18 MiB' }),
    );
    expect(screen.getByText(t('history.location_project'))).toBeTruthy();
  });

  it('runs Save milestone, Save a snapshot now and the move of the history store', async () => {
    const values = props();
    render(<HistoryPanel {...values} />);
    const save = screen.getByRole('button', { name: new RegExp(t('history.save_milestone')) });
    expect(save.getAttribute('aria-keyshortcuts')).toBe('Control+Shift+S Meta+Shift+S');
    fireEvent.click(save);
    expect(values.onSaveMilestone).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: t('history.take_snapshot') }));
    expect(values.onTakeSnapshot).toHaveBeenCalled();
    await waitFor(() =>
      expect(
        (screen.getByRole('button', { name: t('history.move_to_app_data') }) as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );
    fireEvent.click(screen.getByRole('button', { name: t('history.move_to_app_data') }));
    expect(values.onSetLocation).toHaveBeenCalledWith('app_data');
  });

  it('shows the messages of the last snapshot', () => {
    const lastSave: SnapshotResult = {
      snapshot: snapshots[0]!,
      created: true,
      largeFiles: [{ path: 'figures/growth/raw.tif', size: 60 * 1024 * 1024, stored: true }],
      linkedFilesNotStored: [
        {
          declaredIn: 'figures/growth/figure.yaml',
          field: 'source.script',
          link: '../../../analysis/fig2.R',
          reason: 'outside_sync_root',
        },
      ],
      skippedFiles: [
        { path: 'a.csv', reason: 'not_downloaded' },
        { path: 'b.csv', reason: 'not_downloaded' },
        { path: 'c', reason: 'symbolic_link' },
      ],
    };
    render(<HistoryPanel {...props({ lastSave })} />);
    const messages = within(screen.getByTestId('save-result'))
      .getAllByRole('listitem')
      .map((item) => item.textContent);
    expect(messages).toEqual([
      t('history.large_file', { path: 'figures/growth/raw.tif' }),
      t('problem.linked_file_not_kept', {
        link: '../../../analysis/fig2.R',
        path: 'figures/growth/figure.yaml',
        reason: t('linked_reason.outside_sync_root'),
      }),
      t('history.not_downloaded', { count: 2 }),
    ]);
  });

  it('shows the result of the last restore with the folder of the linked files (T4)', () => {
    const lastRestore: RestoreResult = {
      restoredSnapshotId: snapshots[1]!.snapshotId,
      beforeRestoreSnapshotId: snapshots[0]!.snapshotId,
      writtenFileCount: 3,
      movedToTrash: ['results/extra.md'],
      linkedFiles: [
        {
          declaredIn: 'figures/growth/figure.yaml',
          field: 'source.script',
          link: '../../../analysis/fig2.R',
          restoredPath: '.panelscribe/restored/20261214-093501-000-77aa88bb/0-fig2.R',
          absolutePath:
            'C:\\Users\\ada\\paper\\.panelscribe\\restored\\20261214-093501-000-77aa88bb\\0-fig2.R',
        },
      ],
      notRestored: [{ path: 'figures/big.tif', reason: 'hash_only' }],
    };
    render(<HistoryPanel {...props({ lastRestore })} />);
    const result = screen.getByTestId('restore-result');
    expect(result.textContent).toContain(t('history.restored', { count: 3 }));
    expect(result.textContent).toContain(t('history.moved_to_trash', { count: 1 }));
    expect(result.textContent).toContain(t('history.not_restored.hash_only'));
    const linked = screen.getByTestId('restore-linked');
    expect(linked.querySelector('p')?.textContent).toBe(t('history.restore_linked'));
    expect(linked.querySelector('code')?.textContent).toBe(
      'C:\\Users\\ada\\paper\\.panelscribe\\restored\\20261214-093501-000-77aa88bb',
    );
  });

  it('shows the folder outside the project for a project in a sync folder', () => {
    const lastRestore: RestoreResult = {
      restoredSnapshotId: snapshots[1]!.snapshotId,
      beforeRestoreSnapshotId: snapshots[0]!.snapshotId,
      writtenFileCount: 1,
      movedToTrash: [],
      linkedFiles: [
        {
          declaredIn: 'figures/growth/figure.yaml',
          field: 'source.script',
          link: '../../../analysis/fig2.R',
          restoredPath: null,
          absolutePath:
            '/data/panelscribe/projects/p1/restored/20261214-093501-000-77aa88bb/0-fig2.R',
        },
      ],
      notRestored: [],
    };
    render(<HistoryPanel {...props({ lastRestore })} />);
    expect(screen.getByTestId('restore-linked').querySelector('code')?.textContent).toBe(
      '/data/panelscribe/projects/p1/restored/20261214-093501-000-77aa88bb',
    );
  });

  it('shows the error of the snapshot list, not the text for an empty list', () => {
    render(<HistoryPanel {...props({ snapshots: [], snapshotsError: t('error.history_busy') })} />);
    expect(screen.getByTestId('history-list-error').textContent).toBe(t('error.history_busy'));
    expect(screen.queryByText(t('history.empty'))).toBeNull();
  });

  it('permits snapshots and restores in a session that needs a format change', () => {
    render(
      <HistoryPanel
        {...props({
          session: session({ access: 'read_only', readOnlyReason: 'format_needs_migration' }),
        })}
      />,
    );
    for (const name of [t('history.take_snapshot'), t('history.restore')]) {
      for (const button of screen.getAllByRole('button', { name })) {
        expect((button as HTMLButtonElement).disabled).toBe(false);
      }
    }
    expect(
      (
        screen.getByRole('button', {
          name: new RegExp(t('history.save_milestone')),
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
    expect(
      (screen.getByRole('button', { name: t('history.move_to_app_data') }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it('disables the changes in a read-only session and gives a message with no history store', () => {
    const { rerender } = render(
      <HistoryPanel
        {...props({ session: session({ access: 'read_only', readOnlyReason: 'format_too_new' }) })}
      />,
    );
    for (const button of screen.getAllByRole('button')) {
      expect((button as HTMLButtonElement).disabled, button.textContent ?? '').toBe(true);
    }
    rerender(<HistoryPanel {...props({ session: session({ history: null }), snapshots: null })} />);
    expect(screen.getByText(t('history.not_available'))).toBeTruthy();
  });
});

describe('TrashPanel', () => {
  const entries: TrashEntry[] = [
    {
      entryId: '20261214-093000-123-a1b2c3d4',
      originalPath: 'results/x-up.md',
      kind: 'file',
      deletedAt: '2026-12-14T09:30:00.123Z',
      reason: 'delete',
      fileCount: 1,
      size: 100,
    },
    {
      entryId: '20261214-092000-123-a1b2c3d4',
      originalPath: 'figures/old',
      kind: 'folder',
      deletedAt: '2026-12-14T09:20:00.123Z',
      reason: 'restore',
      fileCount: 3,
      size: 300,
    },
  ];

  it('lists the entries with the reason and restores an entry', async () => {
    const onRestore = vi.fn(() => Promise.resolve());
    render(
      <TrashPanel
        sessionId="s1"
        trashVersion={0}
        canWrite
        onList={() => Promise.resolve(entries)}
        onRestore={onRestore}
      />,
    );
    const items = await screen.findAllByTestId('trash-entry');
    expect(items.map((item) => item.querySelector('code')?.textContent)).toEqual([
      'results/x-up.md',
      'figures/old',
    ]);
    expect(items[0]!.textContent).toContain(t('trash.reason.delete'));
    expect(items[1]!.textContent).toContain(t('trash.reason.restore'));
    expect(items[1]!.textContent).toContain(t('history.file_count', { count: 3 }));
    fireEvent.click(within(items[1]!).getByRole('button', { name: t('trash.restore') }));
    expect(onRestore).toHaveBeenCalledWith('20261214-092000-123-a1b2c3d4');
  });

  it('shows an empty trash and reads the list again for a new version', async () => {
    const onList = vi.fn(() => Promise.resolve<TrashEntry[]>([]));
    const { rerender } = render(
      <TrashPanel sessionId="s1" trashVersion={0} canWrite onList={onList} onRestore={vi.fn()} />,
    );
    expect(await screen.findByText(t('trash.empty'))).toBeTruthy();
    onList.mockResolvedValueOnce(entries);
    rerender(
      <TrashPanel sessionId="s1" trashVersion={1} canWrite onList={onList} onRestore={vi.fn()} />,
    );
    expect(await screen.findAllByTestId('trash-entry')).toHaveLength(2);
    expect(onList).toHaveBeenCalledTimes(2);
  });

  it('shows the error of a failed restore', async () => {
    const error: AdapterError = {
      code: 'path.exists',
      messageKey: 'error.path_exists',
      params: { path: 'results/x-up.md' },
    };
    render(
      <TrashPanel
        sessionId="s1"
        trashVersion={0}
        canWrite
        onList={() => Promise.resolve(entries.slice(0, 1))}
        onRestore={() => Promise.reject(error)}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: t('trash.restore') }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      t('error.path_exists', { path: 'results/x-up.md' }),
    );
  });
});

describe('Inspector', () => {
  function Harness() {
    const [tab, setTab] = useState<InspectorTab>('problems');
    return (
      <Inspector
        id="inspector"
        open
        tab={tab}
        onSelectTab={setTab}
        report={report()}
        history={<p>history content</p>}
        trash={null}
        onClose={vi.fn()}
      />
    );
  }

  it('has tabs that the arrow keys, Home and End select', () => {
    render(<Harness />);
    const tablist = screen.getByRole('tablist', { name: t('inspector.tabs_label') });
    const tabs = within(tablist).getAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      t('problems.title'),
      t('inspector.citations'),
      t('inspector.history'),
      t('inspector.trash'),
    ]);
    expect(tabs.map((tab) => tab.tabIndex)).toEqual([0, -1, -1, -1]);
    const panel = screen.getByRole('tabpanel', { name: t('problems.title') });
    expect(panel.textContent).toBe(t('problems.none'));

    tabs[0]!.focus();
    fireEvent.keyDown(tabs[0]!, { key: 'ArrowLeft' });
    const trashTab = screen.getByRole('tab', { name: t('inspector.trash') });
    expect(trashTab.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(trashTab);
    expect(screen.getByRole('tabpanel').textContent).toBe(t('inspector.no_project_data'));

    fireEvent.keyDown(trashTab, { key: 'ArrowLeft' });
    expect(screen.getByRole('tabpanel', { name: t('inspector.history') }).textContent).toBe(
      'history content',
    );
    fireEvent.keyDown(document.activeElement!, { key: 'Home' });
    expect(screen.getByRole('tab', { selected: true }).textContent).toBe(t('problems.title'));
    fireEvent.keyDown(document.activeElement!, { key: 'End' });
    expect(screen.getByRole('tab', { selected: true }).textContent).toBe(t('inspector.trash'));
    fireEvent.click(screen.getByRole('tab', { name: t('inspector.citations') }));
    expect(screen.getByRole('tabpanel').textContent).toBe(t('inspector.not_available'));
  });
});

describe('ProblemList with session problems', () => {
  it('shows the button for a shared project ID, which asks for the confirmation', () => {
    const onAssign = vi.fn();
    const issues = sessionIssues(session({ projectIdSharedWith: '/home/ada/paper-copy' }));
    render(<ProblemList report={report(issues)} onAssignNewId={onAssign} />);
    const item = screen.getByRole('listitem');
    expect(item.dataset.code).toBe(PROJECT_ID_SHARED_CODE);
    expect(item.textContent).toContain(
      t('problem.project_id_shared', { path: '/home/ada/paper-copy' }),
    );
    fireEvent.click(within(item).getByRole('button', { name: t('problem.assign_new_id') }));
    expect(onAssign).toHaveBeenCalled();
  });

  it('shows no button with no function', () => {
    const issues = sessionIssues(session({ projectIdSharedWith: '/x' }));
    render(<ProblemList report={report(issues)} />);
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('sessionIssues', () => {
  it('gives a warning for each conflict copy and sorts the problems by path', () => {
    const base = report([
      {
        code: 'field.unknown',
        severity: 'warning',
        path: 'results/growth.md',
        messageKey: 'validate.field_unknown',
        params: { field: 'x' },
      },
    ]);
    const merged = withSessionIssues(
      base,
      session({
        conflictCopies: [
          {
            path: 'sections/intro (conflict).md',
            originalPath: 'sections/intro.md',
            pattern: 'dropbox_conflicted_copy',
            provider: 'dropbox',
          },
          {
            path: 'a (1).md',
            originalPath: null,
            pattern: 'icloud_numbered',
            provider: 'icloud_drive',
          },
        ],
      }),
    );
    expect(merged.warningCount).toBe(3);
    expect(merged.issues.map((issue) => [issue.path, issue.code, issue.messageKey])).toEqual([
      ['a (1).md', CONFLICT_COPY_CODE, 'problem.conflict_copy_no_original'],
      ['results/growth.md', 'field.unknown', 'validate.field_unknown'],
      ['sections/intro (conflict).md', CONFLICT_COPY_CODE, 'problem.conflict_copy'],
    ]);
    expect(merged.issues[2]?.params).toEqual({
      path: 'sections/intro (conflict).md',
      original: 'sections/intro.md',
      provider: t('provider.dropbox'),
    });
    expect(withSessionIssues(base, session())).toBe(base);
  });
});

describe('StartScreen', () => {
  it('lists the recent projects with Open and Remove from the list', () => {
    const onOpenRecent = vi.fn();
    const onForgetRecent = vi.fn();
    render(
      <StartScreen
        opening={false}
        error={null}
        isMock={false}
        shortcut="Ctrl+K"
        recent={[
          {
            root: '/home/ada/paper',
            projectId: null,
            title: 'X drives tumour growth',
            lastOpenedAt: '2026-12-14T09:30:00.000Z',
            exists: true,
          },
          {
            root: 'C:\\old\\paper2',
            projectId: null,
            title: null,
            lastOpenedAt: '2026-11-01T09:30:00.000Z',
            exists: false,
          },
        ]}
        onOpen={vi.fn()}
        onOpenRecent={onOpenRecent}
        onForgetRecent={onForgetRecent}
      />,
    );
    const list = screen.getByRole('list', { name: t('recent.title') });
    const items = within(list).getAllByRole('listitem');
    expect(items[0]!.textContent).toContain(
      t('recent.last_opened', { time: formatDateTime('2026-12-14T09:30:00.000Z') }),
    );
    expect(items[1]!.textContent).toContain('paper2');
    expect(items[1]!.textContent).toContain(t('recent.missing'));
    const openMissing = within(items[1]!).getByRole('button', { name: t('recent.open') });
    expect((openMissing as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(items[0]!).getByRole('button', { name: t('recent.open') }));
    expect(onOpenRecent).toHaveBeenCalledWith('/home/ada/paper');
    fireEvent.click(within(items[1]!).getByRole('button', { name: t('recent.forget') }));
    expect(onForgetRecent).toHaveBeenCalledWith('C:\\old\\paper2');
  });

  it('shows a message for an empty list', () => {
    render(
      <StartScreen
        opening={false}
        error={null}
        isMock={false}
        shortcut="Ctrl+K"
        recent={[]}
        onOpen={vi.fn()}
        onOpenRecent={vi.fn()}
        onForgetRecent={vi.fn()}
      />,
    );
    expect(screen.getByText(t('recent.empty'))).toBeTruthy();
  });
});

describe('StatusBar', () => {
  it('shows the last milestone and a quiet message in a live region', () => {
    render(
      <StatusBar
        problemCount={0}
        lastMilestone={snapshot({ kind: 'milestone', name: 'Sent to PI' })}
        notice={t('change.reloaded')}
        aboutOpen={false}
        onShowProblems={vi.fn()}
        onShowAbout={vi.fn()}
      />,
    );
    expect(screen.getByTestId('last-milestone').textContent).toBe(
      t('statusbar.last_milestone', {
        name: 'Sent to PI',
        time: formatDate('2026-12-14T09:30:00.123Z'),
      }),
    );
    expect(screen.getByRole('status').textContent).toBe(t('change.reloaded'));
  });
});

describe('helpers of the M1 components', () => {
  it('gives the labels, the last milestone and the time in a snapshot ID', () => {
    const milestone = snapshot({
      kind: 'milestone',
      name: 'Old',
      createdAt: '2026-12-01T00:00:00.000Z',
    });
    const newer = snapshot({
      kind: 'milestone',
      name: 'New',
      createdAt: '2026-12-10T00:00:00.000Z',
    });
    expect(snapshotLabel(milestone)).toBe('Old');
    expect(snapshotLabel(snapshot({ kind: 'before-export' }))).toBe(
      t('history.kind.before_export'),
    );
    expect(lastMilestone([snapshot(), milestone, newer])).toBe(newer);
    expect(lastMilestone(null)).toBeNull();
    expect(snapshotIdTime('20261214-093000-123-a1b2c3d4')).toBe('2026-12-14T09:30:00.123Z');
    expect(snapshotIdTime('not-an-id')).toBeNull();
  });

  it('gives sizes with binary units', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1023)).toBe('1,023 B');
    expect(formatBytes(1536)).toBe('1.5 KiB');
    expect(formatBytes(18 * 1024 * 1024)).toBe('18 MiB');
    expect(formatBytes(3 * 1024 ** 4)).toBe('3 TiB');
  });

  it('finds the milestone shortcut with Ctrl or Cmd and Shift', () => {
    const key = (init: KeyboardEventInit) => new KeyboardEvent('keydown', init);
    expect(isMilestoneShortcut(key({ key: 'S', ctrlKey: true, shiftKey: true }))).toBe(true);
    expect(isMilestoneShortcut(key({ key: 's', metaKey: true, shiftKey: true }))).toBe(true);
    expect(isMilestoneShortcut(key({ key: 's', ctrlKey: true }))).toBe(false);
    expect(
      isMilestoneShortcut(key({ key: 's', ctrlKey: true, shiftKey: true, altKey: true })),
    ).toBe(false);
  });
});
