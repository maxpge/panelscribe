// The navigator: the fixed items, the sections of panelscribe.yaml and the Results in story order
// (docs/M3-DESIGN.md Section 5.11).

import { formatCount } from '../format';
import { t } from '../text';
import {
  NAV_ITEMS_AFTER,
  NAV_ITEMS_BEFORE,
  RESULTS_ITEM,
  RESULTS_SECTION,
  sameView,
  sectionLabelKey,
  type NavCount,
  type NavItem,
  type View,
} from '../views';
import type { StoryEntry } from '../project/load-project';
import { StatusDot } from './StatusDot';

/** A section of the list `sections` of panelscribe.yaml. */
export interface NavSection {
  id: string;
  /** True if the file sections/<id>.md is not on the disk. */
  missing: boolean;
  /** The words of the text, or null if the count is not known. */
  words: number | null;
}

export interface NavigatorProps {
  /** True if a project is open. If no project is open, the navigator disables the items. */
  hasProject: boolean;
  story: StoryEntry[];
  /** The sections in the order of panelscribe.yaml. The entry "results" is the place of the Results. */
  sections: readonly NavSection[];
  /** Give the count of a group, or null if the application does not know the count. */
  count: (group: NavCount) => number | null;
  view: View;
  onSelect: (view: View) => void;
}

/** The label of a section: the navigator label of a known ID, else the ID. */
export function sectionName(id: string): string {
  const key = sectionLabelKey(id);
  return key === null ? id : t(key);
}

export function Navigator({ hasProject, story, sections, count, view, onSelect }: NavigatorProps) {
  const fixedItem = (item: NavItem) => {
    const target: View = { kind: 'screen', id: item.id };
    const value = item.count === undefined ? null : count(item.count);
    return (
      <li key={`screen:${item.id}`}>
        <button
          type="button"
          className="nav-item"
          disabled={!hasProject}
          aria-current={hasProject && sameView(view, target) ? 'page' : undefined}
          onClick={() => onSelect(target)}
        >
          <span className="nav-label">{t(item.label)}</span>
          {value !== null && (
            <span className="nav-count" title={t('nav.count_title', { count: value })}>
              {value}
            </span>
          )}
        </button>
        {item.id === 'results' && story.length > 0 && (
          <ol className="nav-results" aria-label={t('nav.results_label')}>
            {story.map((entry, position) => {
              const resultView: View = { kind: 'result', id: entry.id };
              const status = entry.result?.frontMatter.status;
              const title = entry.result?.frontMatter.title ?? entry.id;
              return (
                <li key={entry.id}>
                  <button
                    type="button"
                    className="nav-item nav-result"
                    aria-current={sameView(view, resultView) ? 'page' : undefined}
                    onClick={() => onSelect(resultView)}
                  >
                    <span className="nav-number">{position + 1}</span>
                    {/* The label can end with an ellipsis. The tooltip shows the full title. */}
                    <span className="nav-label" title={title}>
                      {title}
                    </span>
                    {status !== undefined && <StatusDot status={status} />}
                  </button>
                </li>
              );
            })}
          </ol>
        )}
      </li>
    );
  };

  const sectionItem = (section: NavSection) => {
    const target: View = { kind: 'section', id: section.id };
    const name = sectionName(section.id);
    return (
      <li key={`section:${section.id}`}>
        <button
          type="button"
          className="nav-item"
          disabled={!hasProject}
          aria-current={hasProject && sameView(view, target) ? 'page' : undefined}
          onClick={() => onSelect(target)}
        >
          <span className="nav-label" title={name}>
            {name}
          </span>
          {section.missing && (
            <span
              className="status-dot status-missing"
              title={t('nav.file_missing')}
              data-testid="nav-file-missing"
            >
              <span className="visually-hidden">{t('nav.file_missing')}</span>
            </span>
          )}
          {section.words !== null && (
            <span className="nav-words" title={t('nav.words_title', { count: section.words })}>
              {formatCount(section.words)}
            </span>
          )}
        </button>
      </li>
    );
  };

  const hasResults = sections.some((section) => section.id === RESULTS_SECTION);
  return (
    <nav className="navigator" aria-label={t('nav.label')} data-region="navigator">
      <ul className="nav-list">
        {NAV_ITEMS_BEFORE.map(fixedItem)}
        {sections.map((section) =>
          section.id === RESULTS_SECTION ? fixedItem(RESULTS_ITEM) : sectionItem(section),
        )}
        {/* With no entry "results" in the list, the Results come after the sections if the story has items. */}
        {!hasResults && story.length > 0 && fixedItem(RESULTS_ITEM)}
        {NAV_ITEMS_AFTER.map(fixedItem)}
      </ul>
    </nav>
  );
}
