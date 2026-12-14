// A modal dialog. The application shell is inert while a dialog is open (see App.tsx).
// The dialog moves the focus into itself, keeps the Tab key in the dialog and gives the focus back when it closes.

import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';

export interface ModalProps {
  /** The ID of the heading of the dialog. */
  labelledBy: string;
  /** The ID of the main text of the dialog, if it has one. */
  describedBy?: string | undefined;
  /** "alertdialog" for a confirmation of an important change. */
  role?: 'dialog' | 'alertdialog';
  /** Called for the Escape key and for a click outside the dialog. With no function, the dialog stays open. */
  onCancel?: (() => void) | undefined;
  className?: string | undefined;
  testId?: string | undefined;
  children: ReactNode;
}

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function focusableIn(element: HTMLElement): HTMLElement[] {
  return [...element.querySelectorAll<HTMLElement>(FOCUSABLE)];
}

export function Modal({
  labelledBy,
  describedBy,
  role = 'dialog',
  onCancel,
  className,
  testId,
  children,
}: ModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);

  // Move the focus into the dialog. An element with data-autofocus gets the focus first.
  // Give the focus back to the element that had it before the dialog opened.
  useEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = dialogRef.current;
    if (dialog !== null) {
      const first =
        dialog.querySelector<HTMLElement>('[data-autofocus]') ?? focusableIn(dialog)[0] ?? dialog;
      first.focus();
    }
    return () => {
      if (before?.isConnected) before.focus();
    };
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape' && onCancel !== undefined) {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
      return;
    }
    if (event.key !== 'Tab') return;
    const dialog = dialogRef.current;
    if (dialog === null) return;
    const items = focusableIn(dialog);
    const first = items[0];
    const last = items[items.length - 1];
    if (first === undefined || last === undefined) {
      event.preventDefault();
      return;
    }
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel?.();
      }}
    >
      <div
        ref={dialogRef}
        className={className === undefined ? 'modal' : `modal ${className}`}
        role={role}
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        tabIndex={-1}
        data-testid={testId}
        onKeyDown={onKeyDown}
      >
        {children}
      </div>
    </div>
  );
}
