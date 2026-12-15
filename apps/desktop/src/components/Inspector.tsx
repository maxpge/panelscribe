// The inspector on the right side, with the tabs Problems, Citations, History and Trash.
// The application starts with the inspector closed.
// The tabs use the WAI-ARIA tab pattern: the arrow keys, Home and End move between the tabs.

import type { ValidationReport } from '@panelscribe/core';
import { useId, type KeyboardEvent, type ReactNode } from 'react';
import { t, type TextKey } from '../text';
import { CloseIcon } from './Icon';
import { ProblemList } from './ProblemList';

export type InspectorTab = 'problems' | 'citations' | 'history' | 'trash';

const TABS: readonly { id: InspectorTab; label: TextKey }[] = [
  { id: 'problems', label: 'problems.title' },
  { id: 'citations', label: 'inspector.citations' },
  { id: 'history', label: 'inspector.history' },
  { id: 'trash', label: 'inspector.trash' },
];

export interface InspectorProps {
  id: string;
  open: boolean;
  tab: InspectorTab;
  onSelectTab: (tab: InspectorTab) => void;
  /** The report of the open project, or null if no project is open. */
  report: ValidationReport | null;
  /** Give a new project ID to the folder. Only for a project ID that a different folder also uses. */
  onAssignNewId?: (() => void) | undefined;
  /** The content of the History tab, or null if no project is open. */
  history: ReactNode;
  /** The content of the Trash tab, or null if no project is open. */
  trash: ReactNode;
  onClose: () => void;
}

export function Inspector({
  id,
  open,
  tab,
  onSelectTab,
  report,
  onAssignNewId,
  history,
  trash,
  onClose,
}: InspectorProps) {
  const titleId = useId();
  const prefix = useId();
  const tabId = (value: InspectorTab): string => `${prefix}-tab-${value}`;
  const panelId = (value: InspectorTab): string => `${prefix}-panel-${value}`;

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    const position = TABS.findIndex((item) => item.id === tab);
    let next: number;
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowDown':
        next = (position + 1) % TABS.length;
        break;
      case 'ArrowLeft':
      case 'ArrowUp':
        next = (position - 1 + TABS.length) % TABS.length;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = TABS.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    const target = TABS[next];
    if (target === undefined) return;
    onSelectTab(target.id);
    document.getElementById(tabId(target.id))?.focus();
  };

  let content: ReactNode;
  switch (tab) {
    case 'problems':
      content =
        report === null ? (
          <p className="note">{t('inspector.no_project')}</p>
        ) : (
          <ProblemList report={report} onAssignNewId={onAssignNewId} />
        );
      break;
    case 'citations':
      content = <p className="note">{t('inspector.not_available')}</p>;
      break;
    case 'history':
      content = history ?? <p className="note">{t('inspector.no_project_data')}</p>;
      break;
    case 'trash':
      content = trash ?? <p className="note">{t('inspector.no_project_data')}</p>;
      break;
  }

  return (
    <aside
      id={id}
      className="inspector"
      aria-labelledby={titleId}
      hidden={!open}
      data-region="inspector"
    >
      <div className="inspector-head">
        <h2 id={titleId}>{t('inspector.label')}</h2>
        <button
          type="button"
          className="icon-button"
          aria-label={t('inspector.close')}
          title={t('inspector.close')}
          onClick={onClose}
        >
          <CloseIcon />
        </button>
      </div>
      <div className="tabs" role="tablist" aria-label={t('inspector.tabs_label')}>
        {TABS.map((item) => (
          <button
            key={item.id}
            id={tabId(item.id)}
            type="button"
            role="tab"
            className="tab"
            aria-selected={item.id === tab}
            aria-controls={item.id === tab ? panelId(item.id) : undefined}
            tabIndex={item.id === tab ? 0 : -1}
            onClick={() => onSelectTab(item.id)}
            onKeyDown={onTabKeyDown}
          >
            {t(item.label)}
          </button>
        ))}
      </div>
      <section
        id={panelId(tab)}
        className="inspector-section"
        role="tabpanel"
        aria-labelledby={tabId(tab)}
        tabIndex={0}
      >
        {content}
      </section>
    </aside>
  );
}
