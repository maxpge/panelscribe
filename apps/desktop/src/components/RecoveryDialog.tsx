// The dialog after the open of a project that has recovered edits or an interrupted change.
// The interrupted change comes first. Then the dialog shows the recovered edits.

import type { BulkChangeKind, RecoveredEdit } from '@panelscribe/core';
import { useId, useState } from 'react';
import { formatDateTime } from '../format';
import { errorText, type RecoveryPrompt } from '../project/use-project';
import { t, type TextKey } from '../text';
import { CloseIcon } from './Icon';
import { Modal } from './Modal';
import { snapshotIdTime } from './snapshot-label';

const CHANGE_KIND_KEYS: Record<BulkChangeKind | 'restore', TextKey> = {
  migration: 'interrupted.kind.migration',
  'bulk-rewrite': 'interrupted.kind.bulk_rewrite',
  import: 'interrupted.kind.import',
  restore: 'interrupted.kind.restore',
};

export interface RecoveryDialogProps {
  prompt: RecoveryPrompt;
  /**
   * False in a read-only session. Then the dialog cannot keep edits. Discard stays possible, because
   * it does not change the project files.
   */
  canWrite: boolean;
  /**
   * True if the session can restore a snapshot: a read-write session, or a session that needs a
   * format change (IPC.md, Section 7).
   */
  canRestore: boolean;
  onRestoreSnapshot: (snapshotId: string) => Promise<void>;
  onDismissInterrupted: () => Promise<void>;
  onKeep: (editIds: string[]) => Promise<void>;
  onDiscard: (editIds: string[]) => Promise<void>;
  onClose: () => void;
}

export function RecoveryDialog({
  prompt,
  canWrite,
  canRestore,
  onRestoreSnapshot,
  onDismissInterrupted,
  onKeep,
  onDiscard,
  onClose,
}: RecoveryDialogProps) {
  const titleId = useId();
  const textId = useId();
  const readOnlyId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  const change = prompt.interruptedChange;
  const errorAlert = error !== null && (
    <p role="alert" className="alert">
      {error}
    </p>
  );

  if (change !== null) {
    const snapshotId = change.snapshotId;
    const kind = t(CHANGE_KIND_KEYS[change.kind]);
    return (
      <Modal
        labelledBy={titleId}
        describedBy={textId}
        role="alertdialog"
        testId="interrupted-dialog"
      >
        <h2 id={titleId}>{t('interrupted.title')}</h2>
        <p id={textId}>
          {snapshotId === null
            ? t('interrupted.no_snapshot', { kind })
            : t('interrupted.text', {
                kind,
                time: formatDateTime(snapshotIdTime(snapshotId) ?? change.startedAt),
              })}
        </p>
        {snapshotId !== null && !canRestore && (
          <p id={readOnlyId} className="note">
            {t('interrupted.read_only')}
          </p>
        )}
        {errorAlert}
        <div className="modal-actions">
          <button
            type="button"
            className="button"
            disabled={busy}
            onClick={() => act(onDismissInterrupted)}
          >
            {t('interrupted.keep')}
          </button>
          {snapshotId !== null && (
            <button
              type="button"
              className="button button-primary"
              disabled={busy || !canRestore}
              aria-describedby={canRestore ? undefined : readOnlyId}
              data-autofocus
              onClick={() => act(() => onRestoreSnapshot(snapshotId))}
            >
              {t('interrupted.restore')}
            </button>
          )}
        </div>
      </Modal>
    );
  }

  const allIds = prompt.edits.map((edit) => edit.editId);
  return (
    <Modal
      labelledBy={titleId}
      describedBy={textId}
      onCancel={busy ? undefined : onClose}
      className="modal-wide"
      testId="recovery-dialog"
    >
      <div className="modal-head">
        <h2 id={titleId}>{t('recovery.title')}</h2>
        <button
          type="button"
          className="icon-button"
          aria-label={t('dialog.close')}
          title={t('dialog.close')}
          disabled={busy}
          onClick={onClose}
        >
          <CloseIcon />
        </button>
      </div>
      <p id={textId}>{t('recovery.intro')}</p>
      {!canWrite && (
        <p id={readOnlyId} className="note">
          {t('recovery.read_only')}
        </p>
      )}
      <ul className="recovery-list" aria-labelledby={titleId}>
        {prompt.edits.map((edit) => (
          <RecoveredEditItem
            key={edit.editId}
            edit={edit}
            busy={busy}
            canWrite={canWrite}
            readOnlyId={canWrite ? undefined : readOnlyId}
            onKeep={() => act(() => onKeep([edit.editId]))}
            onDiscard={() => act(() => onDiscard([edit.editId]))}
          />
        ))}
      </ul>
      {errorAlert}
      <div className="modal-actions">
        <button
          type="button"
          className="button"
          disabled={busy}
          onClick={() => act(() => onDiscard(allIds))}
        >
          {t('recovery.discard_all')}
        </button>
        <button
          type="button"
          className="button button-primary"
          disabled={busy || !canWrite}
          aria-describedby={canWrite ? undefined : readOnlyId}
          onClick={() => act(() => onKeep(allIds))}
        >
          {t('recovery.keep_all')}
        </button>
      </div>
    </Modal>
  );
}

/** True if the preview has only the start of the edit. The size is in UTF-8 bytes. */
function previewIsPart(edit: RecoveredEdit): boolean {
  return new TextEncoder().encode(edit.preview).length < edit.size;
}

function RecoveredEditItem({
  edit,
  busy,
  canWrite,
  readOnlyId,
  onKeep,
  onDiscard,
}: {
  edit: RecoveredEdit;
  busy: boolean;
  canWrite: boolean;
  /** The ID of the read-only message, if the dialog shows it. */
  readOnlyId: string | undefined;
  onKeep: () => void;
  onDiscard: () => void;
}) {
  const pathId = useId();
  const changed = edit.diskHash !== edit.baseHash;
  return (
    <li className="recovery-item" data-testid="recovered-edit" data-path={edit.path}>
      <div className="recovery-item-head">
        <code id={pathId} className="recovery-path">
          {edit.path}
        </code>
        <span className="muted">
          {t('recovery.recorded_at', { time: formatDateTime(edit.recordedAt) })}
        </span>
      </div>
      {/* A scroll area needs tabIndex: else WebKit gives it no keyboard focus. */}
      <pre className="recovery-preview" tabIndex={0} role="region" aria-labelledby={pathId}>
        {edit.preview}
      </pre>
      {previewIsPart(edit) && <p className="muted">{t('recovery.preview_note')}</p>}
      {changed && <p className="warning-text">{t('recovery.disk_changed')}</p>}
      <div className="actions">
        <button
          type="button"
          className="button"
          aria-describedby={pathId}
          disabled={busy}
          onClick={onDiscard}
        >
          {t('recovery.discard')}
        </button>
        <button
          type="button"
          className="button button-primary"
          aria-describedby={readOnlyId === undefined ? pathId : `${pathId} ${readOnlyId}`}
          disabled={busy || !canWrite}
          onClick={onKeep}
        >
          {t('recovery.keep')}
        </button>
      </div>
    </li>
  );
}
