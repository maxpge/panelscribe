// The groups and the filter of the "@" picker (docs/M3-DESIGN.md Section 5.8).

import type { LabelOccurrence } from '@panelscribe/core';
import type { TextKey } from '../../text';
import type { PickerItem } from '../types';

export type PickerGroupId = 'figures' | 'tables' | 'sections' | 'labels' | 'literature';

/** The groups that a picker shows: all groups, or one group for a shortcut. */
export type PickerScope = 'all' | 'figures' | 'literature';

export const GROUP_LIMIT = 50;
export const QUERY_LIMIT = 64;

export const GROUP_KEYS: Record<PickerGroupId, TextKey> = {
  figures: 'picker.group.figures',
  tables: 'picker.group.tables',
  sections: 'picker.group.sections',
  labels: 'picker.group.labels',
  literature: 'picker.group.literature',
};

export interface PickerGroup {
  id: PickerGroupId;
  items: PickerItem[];
  /** True if the group has more than GROUP_LIMIT matches. */
  more: boolean;
}

const OTHER_PREFIXES = ['eq:', 'box:', 'note:', 'vid:'];

/** The picker items of the labels of the label index: sections and other labels. */
export function labelItems(labels: readonly LabelOccurrence[]): {
  sections: PickerItem[];
  labels: PickerItem[];
} {
  const sections: PickerItem[] = [];
  const others: PickerItem[] = [];
  const seen = new Set<string>();
  for (const label of labels) {
    if (label.inUnusedFootnote || label.prefix === null || seen.has(label.label)) continue;
    seen.add(label.label);
    const item: PickerItem = { key: label.label, label: label.label, detail: null };
    if (label.prefix === 'sec:') sections.push(item);
    else if (OTHER_PREFIXES.includes(label.prefix)) others.push(item);
  }
  return { sections, labels: others };
}

/** The order of the groups (Section 5.8, "Order rule"). */
export function groupOrder(
  order: 'figuresFirst' | 'literatureFirst',
  scope: PickerScope,
): PickerGroupId[] {
  if (scope === 'figures') return ['figures'];
  if (scope === 'literature') return ['literature'];
  const rest: PickerGroupId[] = ['figures', 'tables', 'sections', 'labels'];
  return order === 'literatureFirst' ? ['literature', ...rest] : [...rest, 'literature'];
}

function matches(item: PickerItem, query: string): boolean {
  if (query === '') return true;
  return (
    item.key.toLowerCase().includes(query) ||
    item.label.toLowerCase().includes(query) ||
    (item.detail?.toLowerCase().includes(query) ?? false)
  );
}

/**
 * Filter the items of a group. The filter ignores case. Items whose key starts with the filter come
 * first. In each part, the items keep their order. A group shows a maximum of 50 items.
 */
export function filterItems(
  items: readonly PickerItem[],
  query: string,
): { items: PickerItem[]; more: boolean } {
  const lower = query.toLowerCase();
  const first: PickerItem[] = [];
  const second: PickerItem[] = [];
  for (const item of items) {
    if (!matches(item, lower)) continue;
    if (item.key.toLowerCase().startsWith(lower)) first.push(item);
    else second.push(item);
  }
  const all = [...first, ...second];
  return { items: all.slice(0, GROUP_LIMIT), more: all.length > GROUP_LIMIT };
}

export interface GroupSources {
  figures: readonly PickerItem[];
  tables: readonly PickerItem[];
  sections: readonly PickerItem[];
  labels: readonly PickerItem[];
  literature: readonly PickerItem[];
}

export function buildGroups(
  sources: GroupSources,
  ids: readonly PickerGroupId[],
  query: string,
): PickerGroup[] {
  const groups: PickerGroup[] = [];
  for (const id of ids) {
    const { items, more } = filterItems(sources[id], query);
    if (items.length > 0) groups.push({ id, items, more });
  }
  return groups;
}

/** The items of all groups in display order, for the keyboard model. */
export function flatItems(
  groups: readonly PickerGroup[],
): { group: PickerGroupId; item: PickerItem }[] {
  return groups.flatMap((group) => group.items.map((item) => ({ group: group.id, item })));
}

/** The index after a key press (Up, Down, Home, End, Page Up, Page Down). */
export function moveIndex(index: number, count: number, key: string): number {
  if (count === 0) return -1;
  switch (key) {
    case 'ArrowDown':
      return index < 0 ? 0 : Math.min(count - 1, index + 1);
    case 'ArrowUp':
      return index <= 0 ? 0 : index - 1;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    case 'PageDown':
      return Math.min(count - 1, Math.max(0, index) + 10);
    case 'PageUp':
      return Math.max(0, index - 10);
    default:
      return index;
  }
}
