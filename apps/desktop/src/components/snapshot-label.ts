// The labels of snapshots and their kinds.

import type { SnapshotInfo, SnapshotKind } from '@panelscribe/core';
import { t, type TextKey } from '../text';

/** The text keys of the snapshot kinds. A catalog key cannot contain "-", so "before-export" is "before_export". */
export const SNAPSHOT_KIND_KEYS: Record<SnapshotKind, TextKey> = {
  auto: 'history.kind.auto',
  milestone: 'history.kind.milestone',
  'before-export': 'history.kind.before_export',
  'before-import': 'history.kind.before_import',
  'before-migration': 'history.kind.before_migration',
  'before-bulk-rewrite': 'history.kind.before_bulk_rewrite',
  'before-restore': 'history.kind.before_restore',
  'before-save': 'history.kind.before_save',
  'before-load': 'history.kind.before_load',
};

/** Give the name of a milestone, or the text of the kind for a different snapshot. */
export function snapshotLabel(snapshot: SnapshotInfo): string {
  if (snapshot.kind === 'milestone' && snapshot.name !== null) return snapshot.name;
  return t(SNAPSHOT_KIND_KEYS[snapshot.kind]);
}

/** Give the newest milestone of a list, or null. */
export function lastMilestone(snapshots: readonly SnapshotInfo[] | null): SnapshotInfo | null {
  let newest: SnapshotInfo | null = null;
  for (const snapshot of snapshots ?? []) {
    if (snapshot.kind !== 'milestone') continue;
    if (newest === null || snapshot.createdAt > newest.createdAt) newest = snapshot;
  }
  return newest;
}

const SNAPSHOT_ID_TIME = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})-(\d{3})-[0-9a-f]{8}$/;

/** Give the UTC time of a snapshot ID as an ISO 8601 text. Give null for an ID with a different form. */
export function snapshotIdTime(snapshotId: string): string | null {
  const match = SNAPSHOT_ID_TIME.exec(snapshotId);
  if (match === null) return null;
  const [, year, month, day, hour, minute, second, milli] = match;
  return `${year}-${month}-${day}T${hour}:${minute}:${second}.${milli}Z`;
}
