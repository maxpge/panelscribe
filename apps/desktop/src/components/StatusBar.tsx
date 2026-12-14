// The status bar: save state, last milestone, quiet messages, problem count and the About button.

import type { SnapshotInfo } from '@panelscribe/core';
import { formatDate } from '../format';
import { t } from '../text';

export interface StatusBarProps {
  /** The number of problems, or null if no project is open. */
  problemCount: number | null;
  /** The newest milestone of the open project, or null. */
  lastMilestone: SnapshotInfo | null;
  /** A quiet message, for example after a change from a different program, or null. */
  notice: string | null;
  aboutOpen: boolean;
  onShowProblems: () => void;
  onShowAbout: () => void;
}

export function StatusBar({
  problemCount,
  lastMilestone,
  notice,
  aboutOpen,
  onShowProblems,
  onShowAbout,
}: StatusBarProps) {
  return (
    <footer className="statusbar" aria-label={t('statusbar.label')}>
      <span className="status-item" title={t('statusbar.save_title')}>
        {t('statusbar.save_placeholder')}
      </span>
      {lastMilestone !== null && (
        <span className="status-item" data-testid="last-milestone">
          {t('statusbar.last_milestone', {
            name: lastMilestone.name ?? '',
            time: formatDate(lastMilestone.createdAt),
          })}
        </span>
      )}
      {problemCount !== null && (
        <button
          type="button"
          className="status-button"
          data-testid="problem-count"
          title={t('statusbar.problems_title')}
          onClick={onShowProblems}
        >
          {t('statusbar.problems', { count: problemCount })}
        </button>
      )}
      <span className="status-spacer" />
      <span className="status-notice" role="status" data-testid="status-notice">
        {notice}
      </span>
      <button
        type="button"
        className="status-button"
        aria-pressed={aboutOpen}
        onClick={onShowAbout}
      >
        {t('statusbar.about')}
      </button>
    </footer>
  );
}
