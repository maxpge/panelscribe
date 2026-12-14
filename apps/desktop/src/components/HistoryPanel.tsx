// The History tab of the Inspector: milestones, snapshots, restore and the history store
// (docs/M1-DESIGN.md, Section 13.1, items 10 and 11).

import type {
  HistoryLocation,
  HistorySize,
  LinkedFileNotStored,
  RestoreResult,
  SessionInfo,
  SnapshotInfo,
  SnapshotResult,
  FileNotRestored,
} from '@panelscribe/core';
import { useEffect, useId, useState } from 'react';
import { formatBytes, formatDateTime } from '../format';
import { errorText } from '../project/use-project';
import { t, type TextKey } from '../text';
import { snapshotLabel } from './snapshot-label';

const LINKED_REASON_KEYS: Record<LinkedFileNotStored['reason'], TextKey> = {
  missing: 'linked_reason.missing',
  not_a_file: 'linked_reason.not_a_file',
  not_permitted: 'linked_reason.not_permitted',
  too_large: 'linked_reason.too_large',
  read_failed: 'linked_reason.read_failed',
  outside_sync_root: 'linked_reason.outside_sync_root',
};

const NOT_RESTORED_KEYS: Record<FileNotRestored['reason'], TextKey> = {
  hash_only: 'history.not_restored.hash_only',
  case_collision: 'history.not_restored.case_collision',
  name_not_permitted: 'history.not_restored.name_not_permitted',
};

export interface HistoryPanelProps {
  session: SessionInfo;
  /** The snapshots, newest first, or null if the session has no history store. */
  snapshots: SnapshotInfo[] | null;
  /** The message if the application cannot read the list of snapshots. */
  snapshotsError?: string | null | undefined;
  /** A number that changes when the history store changes. The panel then reads the size again. */
  historyVersion: number;
  lastSave: SnapshotResult | null;
  lastRestore: RestoreResult | null;
  /** The text of the milestone shortcut, for example "Ctrl+Shift+S". */
  milestoneShortcut: string;
  onSaveMilestone: () => void;
  onTakeSnapshot: () => Promise<void>;
  /** Show the confirmation for a restore. */
  onRestore: (snapshot: SnapshotInfo) => void;
  onSetLocation: (location: HistoryLocation) => Promise<void>;
  onLoadSize: () => Promise<HistorySize>;
}

/** Give the folder that contains a file. The path can have "/" or "\" separators. */
function folderOf(absolutePath: string): string {
  const end = Math.max(absolutePath.lastIndexOf('/'), absolutePath.lastIndexOf('\\'));
  return end <= 0 ? absolutePath : absolutePath.slice(0, end);
}

export function HistoryPanel({
  session,
  snapshots,
  snapshotsError = null,
  historyVersion,
  lastSave,
  lastRestore,
  milestoneShortcut,
  onSaveMilestone,
  onTakeSnapshot,
  onRestore,
  onSetLocation,
  onLoadSize,
}: HistoryPanelProps) {
  const milestonesId = useId();
  const snapshotsId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [size, setSize] = useState<HistorySize | null>(null);

  const history = session.history;
  const canWrite = session.access === 'read_write' && history !== null;
  // Snapshots, milestones and restores also work in a session that needs a format change. Thus the
  // user can go back to the state before the format change (IPC.md, Section 7).
  const canUseHistory =
    (session.access === 'read_write' || session.readOnlyReason === 'format_needs_migration') &&
    history !== null;
  const sizeKey = `${session.sessionId}:${historyVersion}:${snapshots?.length ?? 0}:${history?.location ?? ''}`;

  // Read the size of the history store again when the store changes.
  // The panel keeps the last size on the screen while the application reads the new size.
  useEffect(() => {
    if (history === null) return;
    let active = true;
    onLoadSize().then(
      (value) => {
        if (active) setSize(value);
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [history, onLoadSize, sizeKey]);

  if (history === null || snapshots === null) {
    return <p className="note">{t('history.not_available')}</p>;
  }

  const act = (work: () => Promise<void>): void => {
    setBusy(true);
    setError(null);
    work().then(
      () => setBusy(false),
      (reason: unknown) => {
        setBusy(false);
        setError(errorText(reason));
      },
    );
  };

  const milestones = snapshots.filter((snapshot) => snapshot.kind === 'milestone');
  const others = snapshots.filter((snapshot) => snapshot.kind !== 'milestone');
  const otherLocation: HistoryLocation = history.location === 'project' ? 'app_data' : 'project';

  const renderList = (items: SnapshotInfo[], labelId: string) => (
    <ul className="snapshot-list" aria-labelledby={labelId}>
      {items.map((snapshot) => (
        <SnapshotItem
          key={snapshot.snapshotId}
          snapshot={snapshot}
          canRestore={canUseHistory && !busy}
          onRestore={() => onRestore(snapshot)}
        />
      ))}
    </ul>
  );

  return (
    <div className="history-panel" data-testid="history-panel">
      <div className="panel-actions">
        <button
          type="button"
          className="button button-primary"
          disabled={!canUseHistory || busy}
          aria-keyshortcuts="Control+Shift+S Meta+Shift+S"
          onClick={onSaveMilestone}
        >
          <span>{t('history.save_milestone')}</span>
          <kbd>{milestoneShortcut}</kbd>
        </button>
        <button
          type="button"
          className="button"
          disabled={!canUseHistory || busy}
          onClick={() => act(onTakeSnapshot)}
        >
          {t('history.take_snapshot')}
        </button>
      </div>
      {error !== null && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      {lastSave !== null && <SaveResult result={lastSave} />}
      {lastRestore !== null && <RestoreSummary result={lastRestore} />}

      {milestones.length > 0 && (
        <section className="panel-section">
          <h4 id={milestonesId}>{t('history.milestones')}</h4>
          {renderList(milestones, milestonesId)}
        </section>
      )}
      {others.length > 0 && (
        <section className="panel-section">
          <h4 id={snapshotsId}>{t('history.snapshots')}</h4>
          {renderList(others, snapshotsId)}
        </section>
      )}
      {snapshotsError !== null ? (
        <p role="alert" className="alert" data-testid="history-list-error">
          {snapshotsError}
        </p>
      ) : (
        snapshots.length === 0 && <p className="note">{t('history.empty')}</p>
      )}

      <section className="panel-section history-store" data-testid="history-store">
        {size !== null && (
          <p data-testid="history-size">{t('history.size', { size: formatBytes(size.bytes) })}</p>
        )}
        <p className="muted">
          {t(
            history.location === 'project'
              ? 'history.location_project'
              : 'history.location_app_data',
          )}
        </p>
        <button
          type="button"
          className="button"
          disabled={!canWrite || busy}
          onClick={() => act(() => onSetLocation(otherLocation))}
        >
          {t(otherLocation === 'app_data' ? 'history.move_to_app_data' : 'history.move_to_project')}
        </button>
      </section>
    </div>
  );
}

function SnapshotItem({
  snapshot,
  canRestore,
  onRestore,
}: {
  snapshot: SnapshotInfo;
  canRestore: boolean;
  onRestore: () => void;
}) {
  const nameId = useId();
  const timeId = useId();
  const time = formatDateTime(snapshot.createdAt);
  // The accessible name stays "Restore". The description gives the name and the exact time of the
  // snapshot, so that two snapshots in the same minute have different descriptions.
  return (
    <li className="snapshot-item" data-testid="snapshot" data-kind={snapshot.kind}>
      <div className="snapshot-main">
        <span id={nameId} className="snapshot-name">
          {snapshotLabel(snapshot)}
        </span>
        <span className="snapshot-meta">
          <time id={timeId} dateTime={snapshot.createdAt}>
            {time}
          </time>
          <span>{t('history.file_count', { count: snapshot.fileCount })}</span>
        </span>
      </div>
      <button
        type="button"
        className="button button-small"
        aria-describedby={`${nameId} ${timeId}`}
        title={t('history.restore_title', { time })}
        disabled={!canRestore}
        onClick={onRestore}
      >
        {t('history.restore')}
      </button>
    </li>
  );
}

/** The messages after a snapshot: large files, linked files that the snapshot does not contain, cloud-only files. */
function SaveResult({ result }: { result: SnapshotResult }) {
  const notDownloaded = result.skippedFiles.filter(
    (file) => file.reason === 'not_downloaded',
  ).length;
  const messages: { id: string; text: string }[] = [
    ...result.largeFiles.map((file) => ({
      id: `large:${file.path}`,
      text: t('history.large_file', { path: file.path }),
    })),
    ...result.linkedFilesNotStored.map((linked) => ({
      id: `linked:${linked.declaredIn}:${linked.field}:${linked.link}`,
      text: t('problem.linked_file_not_kept', {
        link: linked.link,
        path: linked.declaredIn,
        reason: t(LINKED_REASON_KEYS[linked.reason]),
      }),
    })),
  ];
  if (notDownloaded > 0) {
    messages.push({
      id: 'not-downloaded',
      text: t('history.not_downloaded', { count: notDownloaded }),
    });
  }
  if (messages.length === 0) return null;
  return (
    <ul className="result-messages" data-testid="save-result">
      {messages.map((message) => (
        <li key={message.id} className="warning-text">
          {message.text}
        </li>
      ))}
    </ul>
  );
}

/** The result of the last restore. */
function RestoreSummary({ result }: { result: RestoreResult }) {
  const linkedFolder =
    result.linkedFiles[0] === undefined ? null : folderOf(result.linkedFiles[0].absolutePath);
  return (
    <div className="result-messages" data-testid="restore-result">
      <p>{t('history.restored', { count: result.writtenFileCount })}</p>
      {result.movedToTrash.length > 0 && (
        <p>{t('history.moved_to_trash', { count: result.movedToTrash.length })}</p>
      )}
      {result.notRestored.length > 0 && (
        <>
          <p className="warning-text">{t('history.not_restored')}</p>
          <ul>
            {result.notRestored.map((file) => (
              <li key={file.path}>
                <code>{file.path}</code>
                <span className="muted">{t(NOT_RESTORED_KEYS[file.reason])}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {linkedFolder !== null && (
        <div data-testid="restore-linked">
          <p>{t('history.restore_linked')}</p>
          <code className="restore-linked-path">{linkedFolder}</code>
        </div>
      )}
    </div>
  );
}
