// The start screen: open a project folder.

import { useId } from 'react';
import { t } from '../text';

export interface StartScreenProps {
  opening: boolean;
  /** The text of the last error, or null. */
  error: string | null;
  /** True for the browser build with the mock adapter. */
  isMock: boolean;
  /** The text of the palette shortcut, for example "Ctrl+K". */
  shortcut: string;
  onOpen: () => void;
}

export function StartScreen({ opening, error, isMock, shortcut, onOpen }: StartScreenProps) {
  const titleId = useId();
  return (
    <section className="start" aria-labelledby={titleId}>
      <h1 id={titleId} className="start-title">
        {t('app.name')}
      </h1>
      <p className="start-intro">{t('start.intro')}</p>
      <p>{t('start.instruction')}</p>
      <div className="start-actions">
        <button type="button" className="button button-primary" disabled={opening} onClick={onOpen}>
          {t('start.open')}
        </button>
      </div>
      {opening && (
        <p role="status" className="note">
          {t('start.opening')}
        </p>
      )}
      {error !== null && (
        <div role="alert" className="alert">
          <p>{t('start.open_failed')}</p>
          <p>{error}</p>
        </div>
      )}
      {isMock && <p className="note">{t('start.mock_note')}</p>}
      <p className="hint">{t('start.palette_hint', { shortcut })}</p>
    </section>
  );
}
