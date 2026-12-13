// A small mark for the work status of a Result: idea, draft or final.

import type { WorkStatus } from '@panelscribe/core';
import { t, type TextKey } from '../text';

export const STATUS_KEYS: Record<WorkStatus, TextKey> = {
  idea: 'result_status.idea',
  draft: 'result_status.draft',
  final: 'result_status.final',
};

/** A coloured dot with a text for screen readers. */
export function StatusDot({ status }: { status: WorkStatus }) {
  const label = t(STATUS_KEYS[status]);
  return (
    <span className={`status-dot status-${status}`} title={label}>
      <span className="visually-hidden">{label}</span>
    </span>
  );
}

/** A small badge with the status text. */
export function StatusBadge({ status }: { status: WorkStatus }) {
  return <span className={`badge status-badge status-${status}`}>{t(STATUS_KEYS[status])}</span>;
}
