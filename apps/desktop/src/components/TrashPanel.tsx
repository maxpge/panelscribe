// The Trash tab of the Inspector: the deleted items of the project and "Restore" (docs/M1-DESIGN.md, Section 13.1, item 12).

import type { TrashEntry } from '@panelscribe/core';
import { useEffect, useId, useState } from 'react';
import { formatDateTime } from '../format';
import { errorText } from '../project/use-project';
import { t } from '../text';

export interface TrashPanelProps {
  /** A number that changes when the trash changes. The panel then reads the list again. */
  trashVersion: number;
  /** The ID of the session. The panel reads the list again for a new session. */
  sessionId: string;
  canWrite: boolean;
  onList: () => Promise<TrashEntry[]>;
  onRestore: (entryId: string) => Promise<void>;
}

type ListState =
  | { status: 'loading' }
  | { status: 'ready'; entries: TrashEntry[] }
  | { status: 'failed'; error: string };

export function TrashPanel({
  trashVersion,
  sessionId,
  canWrite,
  onList,
  onRestore,
}: TrashPanelProps) {
  const idPrefix = useId();
  const [list, setList] = useState<ListState>({ status: 'loading' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    onList().then(
      (entries) => {
        if (active) setList({ status: 'ready', entries });
      },
      (reason: unknown) => {
        if (active) setList({ status: 'failed', error: errorText(reason) });
      },
    );
    return () => {
      active = false;
    };
  }, [onList, sessionId, trashVersion]);

  const restore = (entryId: string): void => {
    setBusy(true);
    setError(null);
    onRestore(entryId).then(
      () => setBusy(false),
      (reason: unknown) => {
        setBusy(false);
        setError(errorText(reason));
      },
    );
  };

  if (list.status === 'loading') return null;
  if (list.status === 'failed') {
    return (
      <p role="alert" className="alert">
        {list.error}
      </p>
    );
  }

  return (
    <div className="trash-panel" data-testid="trash-panel">
      {error !== null && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      {list.entries.length === 0 ? (
        <p className="note">{t('trash.empty')}</p>
      ) : (
        <ul className="snapshot-list" aria-label={t('inspector.trash')}>
          {list.entries.map((entry) => {
            const pathId = `${idPrefix}-${entry.entryId}`;
            return (
              <li key={entry.entryId} className="snapshot-item" data-testid="trash-entry">
                <div className="snapshot-main">
                  <code id={pathId} className="snapshot-name">
                    {entry.originalPath}
                  </code>
                  <span className="snapshot-meta">
                    <time dateTime={entry.deletedAt}>
                      {t('trash.deleted_at', { time: formatDateTime(entry.deletedAt) })}
                    </time>
                    <span>{t('history.file_count', { count: entry.fileCount })}</span>
                  </span>
                  <span className="muted">
                    {t(entry.reason === 'delete' ? 'trash.reason.delete' : 'trash.reason.restore')}
                  </span>
                </div>
                <button
                  type="button"
                  className="button button-small"
                  aria-describedby={pathId}
                  disabled={!canWrite || busy}
                  onClick={() => restore(entry.entryId)}
                >
                  {t('trash.restore')}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
