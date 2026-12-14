// The status bar: save state, problem count and the About button.

import { t } from '../text';

export interface StatusBarProps {
  /** The number of problems, or null if no project is open. */
  problemCount: number | null;
  aboutOpen: boolean;
  onShowProblems: () => void;
  onShowAbout: () => void;
}

export function StatusBar({
  problemCount,
  aboutOpen,
  onShowProblems,
  onShowAbout,
}: StatusBarProps) {
  return (
    <footer className="statusbar" aria-label={t('statusbar.label')}>
      <span className="status-item" title={t('statusbar.save_title')}>
        {t('statusbar.save_placeholder')}
      </span>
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
