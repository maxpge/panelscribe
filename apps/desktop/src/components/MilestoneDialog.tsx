// The dialog "Save a milestone": a named snapshot that the retention never removes.

import { useId, useState, type FormEvent } from 'react';
import { errorText } from '../project/use-project';
import { t } from '../text';
import { Modal } from './Modal';

/** The maximum length of a milestone name (docs/IPC.md, Section 6). */
export const MILESTONE_NAME_MAX = 100;

export interface MilestoneDialogProps {
  /** Save the milestone. The promise rejects with the AdapterError of the backend. */
  onSave: (name: string) => Promise<void>;
  onClose: () => void;
}

export function MilestoneDialog({ onSave, onClose }: MilestoneDialogProps) {
  const titleId = useId();
  const inputId = useId();
  const errorId = useId();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (busy || name.trim() === '') return;
    setBusy(true);
    setError(null);
    onSave(name).then(onClose, (reason: unknown) => {
      setBusy(false);
      setError(errorText(reason));
    });
  };

  return (
    <Modal labelledBy={titleId} onCancel={busy ? undefined : onClose} testId="milestone-dialog">
      <form className="modal-form" onSubmit={submit}>
        <h2 id={titleId}>{t('history.milestone_dialog_title')}</h2>
        <div className="field">
          <label htmlFor={inputId}>{t('history.milestone_name_label')}</label>
          <input
            id={inputId}
            className="text-input"
            type="text"
            data-autofocus
            autoComplete="off"
            maxLength={MILESTONE_NAME_MAX * 2}
            placeholder={t('history.milestone_name_placeholder')}
            value={name}
            aria-invalid={error !== null}
            aria-describedby={error === null ? undefined : errorId}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        {error !== null && (
          <p id={errorId} role="alert" className="alert">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button type="button" className="button" disabled={busy} onClick={onClose}>
            {t('history.cancel')}
          </button>
          <button
            type="submit"
            className="button button-primary"
            disabled={busy || name.trim() === ''}
          >
            {t('history.milestone_save')}
          </button>
        </div>
      </form>
    </Modal>
  );
}
