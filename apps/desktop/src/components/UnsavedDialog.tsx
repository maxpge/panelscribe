// The dialog before a close with unsaved changes (docs/M3-DESIGN.md Section 7.7). A file with a conflict
// or a file that cannot save keeps its changes in the recovery log.

import { useId } from 'react';
import { t } from '../text';
import { Modal } from './Modal';

export interface UnsavedDialogProps {
  /** The paths of the files with unsaved changes. */
  paths: readonly string[];
  /** 'project': close of the project. 'window': quit of the application. */
  reason: 'project' | 'window';
  /** Show the first file. The close stops. */
  onGoToFile: () => void;
  /** Close the project or the window. */
  onClose: () => void;
}

export function UnsavedDialog({ paths, reason, onGoToFile, onClose }: UnsavedDialogProps) {
  const titleId = useId();
  const textId = useId();
  return (
    <Modal
      labelledBy={titleId}
      describedBy={textId}
      role="alertdialog"
      onCancel={onGoToFile}
      testId="unsaved-dialog"
    >
      <h2 id={titleId}>{t('unsaved.title')}</h2>
      <p id={textId}>{t('unsaved.text')}</p>
      <ul className="unsaved-list">
        {paths.map((path) => (
          <li key={path}>
            <code>{path}</code>
          </li>
        ))}
      </ul>
      <div className="modal-actions">
        <button type="button" className="button" data-autofocus onClick={onGoToFile}>
          {t('unsaved.go_to_file')}
        </button>
        <button type="button" className="button button-primary" onClick={onClose}>
          {t(reason === 'window' ? 'unsaved.close_window' : 'unsaved.close_project')}
        </button>
      </div>
    </Modal>
  );
}
