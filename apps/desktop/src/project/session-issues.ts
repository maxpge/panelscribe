// Problems that come from the session, not from the project files: conflict copies of sync programs and a
// project ID that a different folder also uses. The problem list shows them with the problems of the check.

import {
  PROJECT_FILE,
  makeIssue,
  type CloudProvider,
  type SessionInfo,
  type ValidationIssue,
  type ValidationReport,
} from '@panelscribe/core';
import { t, type TextKey } from '../text';

/** The problem code of a conflict copy. */
export const CONFLICT_COPY_CODE = 'sync.conflict_copy';
/** The problem code of a project ID that a different folder also uses. The problem list shows a button for it. */
export const PROJECT_ID_SHARED_CODE = 'project.id_shared';

const PROVIDER_KEYS: Record<CloudProvider, TextKey> = {
  dropbox: 'provider.dropbox',
  onedrive: 'provider.onedrive',
  google_drive: 'provider.google_drive',
  icloud_drive: 'provider.icloud_drive',
  box: 'provider.box',
  nextcloud: 'provider.nextcloud',
  syncthing: 'provider.syncthing',
  other: 'provider.other',
};

/** Give the name of a sync program, for example "Dropbox". */
export function providerName(provider: CloudProvider): string {
  return t(PROVIDER_KEYS[provider]);
}

/** Give the problems of the session. */
export function sessionIssues(session: SessionInfo): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  for (const copy of session.conflictCopies) {
    const provider = providerName(copy.provider);
    issues.push(
      copy.originalPath === null
        ? makeIssue(CONFLICT_COPY_CODE, 'warning', copy.path, 'problem.conflict_copy_no_original', {
            path: copy.path,
            provider,
          })
        : makeIssue(CONFLICT_COPY_CODE, 'warning', copy.path, 'problem.conflict_copy', {
            path: copy.path,
            original: copy.originalPath,
            provider,
          }),
    );
  }
  if (session.projectIdSharedWith !== null) {
    issues.push(
      makeIssue(PROJECT_ID_SHARED_CODE, 'warning', PROJECT_FILE, 'problem.project_id_shared', {
        path: session.projectIdSharedWith,
      }),
    );
  }
  return issues;
}

/** Add the problems of the session to a report. The order is by path, as in validateProjectFolder(). */
export function withSessionIssues(
  report: ValidationReport,
  session: SessionInfo,
): ValidationReport {
  return withIssues(report, sessionIssues(session));
}

/** Add problems to a report, for example the problems of the editor. The issues stay sorted by path. */
export function withIssues(
  report: ValidationReport,
  extra: readonly ValidationIssue[],
): ValidationReport {
  if (extra.length === 0) return report;
  const issues = [...report.issues, ...extra]
    .map((item, position) => ({ item, position }))
    .sort((a, b) =>
      a.item.path < b.item.path ? -1 : a.item.path > b.item.path ? 1 : a.position - b.position,
    )
    .map(({ item }) => item);
  const errors = extra.filter((item) => item.severity === 'error').length;
  return {
    ...report,
    ok: report.ok && errors === 0,
    errorCount: report.errorCount + errors,
    warningCount: report.warningCount + extra.length - errors,
    issues,
  };
}
