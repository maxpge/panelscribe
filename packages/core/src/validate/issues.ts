// The issue type for all project checks.

export type Severity = 'error' | 'warning';

/** Values for the placeholders in a message. */
export type IssueParams = Record<string, string | number>;

/** One problem in a project. The message key is in the ui-text catalog. */
export interface ValidationIssue {
  /** A stable code, for example "story.unknown_result". */
  code: string;
  severity: Severity;
  /** The file or folder, relative to the project root, with forward slashes. */
  path: string;
  /** A key in the ui-text catalog. */
  messageKey: string;
  /** Values for the placeholders in the message. */
  params: IssueParams;
}

/** Make an issue. */
export function makeIssue(
  code: string,
  severity: Severity,
  path: string,
  messageKey: string,
  params: IssueParams = {},
): ValidationIssue {
  return { code, severity, path, messageKey, params };
}

/** Return true if one or more issues have the severity "error". */
export function hasErrors(issues: readonly ValidationIssue[]): boolean {
  return issues.some((item) => item.severity === 'error');
}
