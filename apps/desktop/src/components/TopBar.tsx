// The top bar: project name, journal profile, Zotero status, word count and the command palette button.

import { formatCount } from '../format';
import { t } from '../text';

export interface TopBarProps {
  /** The name of the open project, or null if no project is open. */
  projectName: string | null;
  /** The journal profile ID of the open project, or null. */
  profile: string | null;
  /** True if the open project is read-only. */
  readOnly: boolean;
  inspectorOpen: boolean;
  /** The element ID of the inspector. */
  inspectorId: string;
  /** The text of the palette shortcut, for example "Ctrl+K". */
  shortcut: string;
  /** The word count of the open file, or null if no file is open or the count is not known. */
  words?: number | null;
  onToggleInspector: () => void;
  onOpenPalette: () => void;
}

export function TopBar({
  projectName,
  profile,
  readOnly,
  inspectorOpen,
  inspectorId,
  shortcut,
  words = null,
  onToggleInspector,
  onOpenPalette,
}: TopBarProps) {
  return (
    <header className="topbar" aria-label={t('topbar.label')}>
      <div className="topbar-title">
        <span className="topbar-app">{t('app.name')}</span>
        <span className="topbar-project" data-testid="project-name">
          {projectName ?? t('topbar.no_project')}
        </span>
      </div>
      <div className="topbar-items">
        {readOnly && (
          <span className="tag tag-strong" data-testid="read-only-tag">
            {t('session.read_only')}
          </span>
        )}
        {profile !== null && (
          <span className="tag" title={t('topbar.profile_title')}>
            {t('topbar.profile', { profile })}
          </span>
        )}
        <span className="tag" title={t('topbar.zotero_title')}>
          {t('topbar.zotero_not_connected')}
        </span>
        <span className="tag" title={t('topbar.words_title')} data-testid="topbar-words">
          {words === null
            ? t('topbar.words_placeholder')
            : t('topbar.words', { count: formatCount(words) })}
        </span>
        <button
          type="button"
          className="button button-quiet"
          aria-pressed={inspectorOpen}
          aria-controls={inspectorId}
          title={t('topbar.inspector_title')}
          onClick={onToggleInspector}
        >
          {t('topbar.inspector')}
        </button>
        <button
          type="button"
          className="button palette-button"
          title={t('topbar.commands_title', { shortcut })}
          aria-keyshortcuts="Control+K Meta+K"
          onClick={onOpenPalette}
        >
          <span>{t('topbar.commands')}</span>
          <kbd>{shortcut}</kbd>
        </button>
      </div>
    </header>
  );
}
