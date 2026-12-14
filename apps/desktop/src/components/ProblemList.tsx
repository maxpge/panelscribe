// The validation report: the problems that @panelscribe/core found in the project,
// and the problems of the session (conflict copies and a shared project ID).

import type { Severity, ValidationIssue, ValidationReport } from '@panelscribe/core';
import { useState } from 'react';
import { PROJECT_ID_SHARED_CODE } from '../project/session-issues';
import { errorText } from '../project/use-project';
import { messageText, t, type TextKey } from '../text';

const SEVERITY_KEYS: Record<Severity, TextKey> = {
  error: 'problems.severity_error',
  warning: 'problems.severity_warning',
};

export interface ProblemListProps {
  report: ValidationReport;
  /** Give a new project ID to the folder. With no function, the problem has no button. */
  onAssignNewId?: (() => Promise<void>) | undefined;
}

export function ProblemList({ report, onAssignNewId }: ProblemListProps) {
  if (report.issues.length === 0) {
    return <p className="problems-none">{t('problems.none')}</p>;
  }
  return (
    <div className="problems">
      <p className="problems-summary">
        {t('problems.summary', { errors: report.errorCount, warnings: report.warningCount })}
      </p>
      <ul className="problem-list" aria-label={t('problems.list_label')}>
        {report.issues.map((issue, position) => (
          <li
            key={`${issue.path}:${issue.code}:${position}`}
            className={`problem problem-${issue.severity}`}
            data-code={issue.code}
          >
            <span className="problem-severity">{t(SEVERITY_KEYS[issue.severity])}</span>
            <code className="problem-path">{issue.path}</code>
            <span className="problem-message">{messageText(issue.messageKey, issue.params)}</span>
            {issue.code === PROJECT_ID_SHARED_CODE && onAssignNewId !== undefined && (
              <AssignNewId issue={issue} onAssign={onAssignNewId} />
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function AssignNewId({
  issue,
  onAssign,
}: {
  issue: ValidationIssue;
  onAssign: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const assign = (): void => {
    setBusy(true);
    setError(null);
    onAssign().then(
      () => setBusy(false),
      (reason: unknown) => {
        setBusy(false);
        setError(errorText(reason));
      },
    );
  };
  return (
    <span className="problem-action" data-path={issue.path}>
      <button type="button" className="button button-small" disabled={busy} onClick={assign}>
        {t('problem.assign_new_id')}
      </button>
      {error !== null && (
        <span role="alert" className="alert">
          {error}
        </span>
      )}
    </span>
  );
}
