// A confirmation before a change that the user possibly does not expect (text standard, rule 10).
// The focus starts on Cancel. The dialog closes after the change. If the change fails, the dialog
// stays open and shows the error.

import { useId, useState } from 'react';
import { errorText } from '../project/use-project';
import { t } from '../text';
import { Modal } from './Modal';

export interface ConfirmDialogProps {
  /** The heading: the name of the change. */
  title: string;
  /** The question with the effect of the change. */
  text: string;
  /** The text of the button that makes the change. */
  confirmLabel: string;
  /** Make the change. The promise rejects with the AdapterError of the backend. */
  onConfirm: () => Promise<void>;
  onClose: () => void;
  testId?: string | undefined;
}

export function ConfirmDialog({
  title,
  text,
  confirmLabel,
  onConfirm,
  onClose,
  testId,
}: ConfirmDialogProps) {
  const titleId = useId();
  const textId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirm = (): void => {
    setBusy(true);
    setError(null);
    onConfirm().then(onClose, (reason: unknown) => {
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
      testId={testId}
    >
      <h2 id={titleId}>{title}</h2>
      <p id={textId}>{text}</p>
      {error !== null && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      <div className="modal-actions">
        <button type="button" className="button" disabled={busy} data-autofocus onClick={onClose}>
          {t('dialog.cancel')}
        </button>
        <button type="button" className="button button-primary" disabled={busy} onClick={confirm}>
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
