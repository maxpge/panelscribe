// The confirmation before a restore of a snapshot.

import type { SnapshotInfo } from '@panelscribe/core';
import { useId, useState } from 'react';
import { formatDateTime } from '../format';
import { errorText } from '../project/use-project';
import { t } from '../text';
import { Modal } from './Modal';
import { snapshotLabel } from './snapshot-label';

export interface RestoreDialogProps {
  snapshot: SnapshotInfo;
  /** Restore the snapshot. The promise rejects with the AdapterError of the backend. */
  onRestore: (snapshotId: string) => Promise<void>;
  onClose: () => void;
}

export function RestoreDialog({ snapshot, onRestore, onClose }: RestoreDialogProps) {
  const titleId = useId();
  const textId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const restore = (): void => {
    setBusy(true);
    setError(null);
    onRestore(snapshot.snapshotId).then(onClose, (reason: unknown) => {
      setBusy(false);
      setError(errorText(reason));
    });
  };

  return (
    <Modal
      labelledBy={titleId}
      describedBy={textId}
      role="alertdialog"
      onCancel={busy ? undefined : onClose}
      testId="restore-dialog"
    >
      <h2 id={titleId}>
        {t('history.restore_title', { time: formatDateTime(snapshot.createdAt) })}
      </h2>
      <p className="modal-subtitle">{snapshotLabel(snapshot)}</p>
      <p id={textId}>{t('history.restore_confirm')}</p>
      {error !== null && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      <div className="modal-actions">
        <button type="button" className="button" disabled={busy} data-autofocus onClick={onClose}>
          {t('history.cancel')}
        </button>
        <button type="button" className="button button-primary" disabled={busy} onClick={restore}>
          {t('history.restore_button')}
        </button>
      </div>
    </Modal>
  );
}
