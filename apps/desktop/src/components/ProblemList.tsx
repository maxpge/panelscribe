// The validation report: the problems that @panelscribe/core found in the project.

import type { Severity, ValidationReport } from '@panelscribe/core';
import { messageText, t, type TextKey } from '../text';

const SEVERITY_KEYS: Record<Severity, TextKey> = {
  error: 'problems.severity_error',
  warning: 'problems.severity_warning',
};

export function ProblemList({ report }: { report: ValidationReport }) {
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
          >
            <span className="problem-severity">{t(SEVERITY_KEYS[issue.severity])}</span>
            <code className="problem-path">{issue.path}</code>
            <span className="problem-message">{messageText(issue.messageKey, issue.params)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
