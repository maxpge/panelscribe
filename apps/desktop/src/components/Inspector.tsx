// The inspector on the right side: problems, citations and history. The application starts with the inspector closed.

import type { ValidationReport } from '@panelscribe/core';
import { useId } from 'react';
import { t } from '../text';
import { CloseIcon } from './Icon';
import { ProblemList } from './ProblemList';

export interface InspectorProps {
  id: string;
  open: boolean;
  /** The report of the open project, or null if no project is open. */
  report: ValidationReport | null;
  onClose: () => void;
}

export function Inspector({ id, open, report, onClose }: InspectorProps) {
  const titleId = useId();
  return (
    <aside id={id} className="inspector" aria-labelledby={titleId} hidden={!open}>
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
      <section className="inspector-section">
        <h3>{t('problems.title')}</h3>
        {report === null ? (
          <p className="note">{t('inspector.no_project')}</p>
        ) : (
          <ProblemList report={report} />
        )}
      </section>
      <section className="inspector-section">
        <h3>{t('inspector.citations')}</h3>
        <p className="note">{t('inspector.not_available')}</p>
      </section>
      <section className="inspector-section">
        <h3>{t('inspector.history')}</h3>
        <p className="note">{t('inspector.not_available')}</p>
      </section>
    </aside>
  );
}
