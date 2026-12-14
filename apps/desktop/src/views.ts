// The screens of the work area and the items of the navigator.

import type { TextKey } from './text';

/** A screen that the navigator can open. */
export type SectionView =
  | 'overview'
  | 'board'
  | 'abstract'
  | 'introduction'
  | 'results'
  | 'discussion'
  | 'methods'
  | 'extended'
  | 'supplementary'
  | 'tables'
  | 'references'
  | 'export';

/** The screen in the work area. */
export type View =
  { kind: 'section'; id: SectionView } | { kind: 'result'; id: string } | { kind: 'about' };

/** A counter that the navigator shows next to an item. */
export type NavCount = 'extended' | 'supplementary' | 'tables' | 'references';

export interface NavItem {
  id: SectionView;
  label: TextKey;
  count?: NavCount;
}

/** The navigator items in their order (PLAN Section 3). The Result titles come after "results". */
export const NAV_ITEMS: readonly NavItem[] = [
  { id: 'overview', label: 'nav.overview' },
  { id: 'board', label: 'nav.board' },
  { id: 'abstract', label: 'nav.abstract' },
  { id: 'introduction', label: 'nav.introduction' },
  { id: 'results', label: 'nav.results' },
  { id: 'discussion', label: 'nav.discussion' },
  { id: 'methods', label: 'nav.methods' },
  { id: 'extended', label: 'nav.extended_data', count: 'extended' },
  { id: 'supplementary', label: 'nav.supplementary', count: 'supplementary' },
  { id: 'tables', label: 'nav.tables', count: 'tables' },
  { id: 'references', label: 'nav.references', count: 'references' },
  { id: 'export', label: 'nav.export' },
];

/** Give the text key of a section screen. */
export function sectionLabel(id: SectionView): TextKey {
  return NAV_ITEMS.find((item) => item.id === id)?.label ?? 'nav.overview';
}

export const OVERVIEW: View = { kind: 'section', id: 'overview' };
export const ABOUT: View = { kind: 'about' };

/** Return true if the two screens are the same. */
export function sameView(a: View, b: View): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'about' || b.kind === 'about') return true;
  return a.id === b.id;
}
