// The navigator: the sections of the manuscript and the Results in story order.

import { t } from '../text';
import { NAV_ITEMS, sameView, type NavCount, type View } from '../views';
import type { StoryEntry } from '../project/load-project';
import { StatusDot } from './StatusDot';

export interface NavigatorProps {
  /** True if a project is open. If no project is open, the navigator disables the items. */
  hasProject: boolean;
  story: StoryEntry[];
  /** Give the count of a group, or null if the application does not know the count. */
  count: (group: NavCount) => number | null;
  view: View;
  onSelect: (view: View) => void;
}

export function Navigator({ hasProject, story, count, view, onSelect }: NavigatorProps) {
  return (
    <nav className="navigator" aria-label={t('nav.label')}>
      <ul className="nav-list">
        {NAV_ITEMS.map((item) => {
          const target: View = { kind: 'section', id: item.id };
          const value = item.count === undefined ? null : count(item.count);
          return (
            <li key={item.id}>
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
        })}
      </ul>
    </nav>
  );
}
