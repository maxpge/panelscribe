// The start screen: open a project folder, or open a recent project (docs/M1-DESIGN.md, Section 13.1, item 1).

import type { RecentProject } from '@panelscribe/core';
import { useId } from 'react';
import { folderName, formatDateTime } from '../format';
import { t } from '../text';

/** The maximum number of recent projects on the start screen. */
export const RECENT_MAX = 10;

export interface StartScreenProps {
  opening: boolean;
  /** The text of the last error, or null. */
  error: string | null;
  /** True for the browser build with the mock adapter. */
  isMock: boolean;
  /** The text of the palette shortcut, for example "Ctrl+K". */
  shortcut: string;
  /** The recent projects, newest first, or null while the application reads the list. */
  recent: RecentProject[] | null;
  onOpen: () => void;
  onOpenRecent: (root: string) => void;
  onForgetRecent: (root: string) => void;
}

export function StartScreen({
  opening,
  error,
  isMock,
  shortcut,
  recent,
  onOpen,
  onOpenRecent,
  onForgetRecent,
}: StartScreenProps) {
  const titleId = useId();
  const recentId = useId();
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
      {recent !== null && (
        <section className="recent" aria-labelledby={recentId}>
          <h2 id={recentId} className="recent-heading">
            {t('recent.title')}
          </h2>
          {recent.length === 0 ? (
            <p className="note">{t('recent.empty')}</p>
          ) : (
            <ul className="recent-list" aria-labelledby={recentId}>
              {recent.slice(0, RECENT_MAX).map((item) => (
                <RecentItem
                  key={item.root}
                  item={item}
                  opening={opening}
                  onOpen={() => onOpenRecent(item.root)}
                  onForget={() => onForgetRecent(item.root)}
                />
              ))}
            </ul>
          )}
        </section>
      )}
      {isMock && <p className="note">{t('start.mock_note')}</p>}
      <p className="hint">{t('start.palette_hint', { shortcut })}</p>
    </section>
  );
}

function RecentItem({
  item,
  opening,
  onOpen,
  onForget,
}: {
  item: RecentProject;
  opening: boolean;
  onOpen: () => void;
  onForget: () => void;
}) {
  const nameId = useId();
  return (
    <li
      className={item.exists ? 'recent-item' : 'recent-item recent-item-missing'}
      data-testid="recent-project"
    >
      <div className="recent-main">
        <span id={nameId} className="recent-name">
          {item.title ?? folderName(item.root)}
        </span>
        <code className="recent-path">{item.root}</code>
        <span className={item.exists ? 'muted' : 'warning-text'}>
          {item.exists
            ? t('recent.last_opened', { time: formatDateTime(item.lastOpenedAt) })
            : t('recent.missing')}
        </span>
      </div>
      <div className="actions">
        <button
          type="button"
          className="button button-small"
          aria-describedby={nameId}
          disabled={opening || !item.exists}
          onClick={onOpen}
        >
          {t('recent.open')}
        </button>
        <button
          type="button"
          className="button button-small button-quiet"
          aria-describedby={nameId}
          title={t('recent.forget_title')}
          onClick={onForget}
        >
          {t('recent.forget')}
        </button>
      </div>
    </li>
  );
}
