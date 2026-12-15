// The dialog of the command "Open the link" (docs/M3-DESIGN.md rule S3). A link never opens with no
// question. The dialog shows the full address as `new URL(href).href` gives it. Thus a host with
// Unicode characters shows in its "xn--" form. Only the button "Open" opens the address.

import { useEffect, useId, useRef } from 'react';
import { Modal } from '../components/Modal';
import { linkAddress } from '../format';
import { t } from '../text';

export interface LinkDialogProps {
  /** The href of the link mark. */
  href: string;
  /** Open the address in the browser of the system. */
  onOpen(address: string): void;
  onCancel(): void;
}

export function LinkDialog({ href, onOpen, onCancel }: LinkDialogProps) {
  const titleId = useId();
  const textId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const address = linkAddress(href);
  // The command palette gives the focus back to the editor after it closes. Thus the dialog moves the
  // focus to "Cancel" after that.
  useEffect(() => {
    const timer = window.setTimeout(() => cancelRef.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <Modal
      labelledBy={titleId}
      describedBy={textId}
      role="alertdialog"
      onCancel={onCancel}
      testId="open-link-dialog"
    >
      <h2 id={titleId}>{t('editor.open_link.title')}</h2>
      <p id={textId}>
        {t(address === null ? 'editor.open_link.not_permitted' : 'editor.open_link.text')}
      </p>
      <p className="ps-link-address">
        <code data-testid="open-link-address">{address ?? href}</code>
      </p>
      <div className="modal-actions">
        <button type="button" className="button" ref={cancelRef} data-autofocus onClick={onCancel}>
          {t(address === null ? 'editor.open_link.close' : 'editor.open_link.cancel')}
        </button>
        {address === null ? null : (
          <button type="button" className="button button-primary" onClick={() => onOpen(address)}>
            {t('editor.open_link.open')}
          </button>
        )}
      </div>
    </Modal>
  );
}
