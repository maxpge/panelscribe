// The screens of the work area and the items of the navigator.

import type { TextKey } from './text';

/** A fixed screen of the navigator. "results" shows the story. */
export type SectionView =
  | 'overview'
  | 'board'
  | 'results'
  | 'extended'
  | 'supplementary'
  | 'tables'
  | 'references'
  | 'export';

/**
 * The screen in the work area. A `section` is an entry of the list `sections` of panelscribe.yaml
 * with the file `sections/<id>.md` (docs/M3-DESIGN.md Section 5.11).
 */
export type View =
  | { kind: 'screen'; id: SectionView }
  | { kind: 'section'; id: string }
  | { kind: 'result'; id: string }
  | { kind: 'about' };

/** A counter that the navigator shows next to an item. */
export type NavCount = 'extended' | 'supplementary' | 'tables' | 'references';

export interface NavItem {
  id: SectionView;
  label: TextKey;
  count?: NavCount;
}

/** The fixed items before the sections of the project. */
export const NAV_ITEMS_BEFORE: readonly NavItem[] = [
  { id: 'overview', label: 'nav.overview' },
  { id: 'board', label: 'nav.board' },
];

/** The fixed items after the sections of the project. */
export const NAV_ITEMS_AFTER: readonly NavItem[] = [
  { id: 'extended', label: 'nav.extended_data', count: 'extended' },
  { id: 'supplementary', label: 'nav.supplementary', count: 'supplementary' },
  { id: 'tables', label: 'nav.tables', count: 'tables' },
  { id: 'references', label: 'nav.references', count: 'references' },
  { id: 'export', label: 'nav.export' },
];

/** The item of the Results. Its place is the entry `results` of the list `sections`. */
export const RESULTS_ITEM: NavItem = { id: 'results', label: 'nav.results' };

/** All fixed items in the order of M1 (PLAN Section 3). */
export const NAV_ITEMS: readonly NavItem[] = [
  ...NAV_ITEMS_BEFORE,
  RESULTS_ITEM,
  ...NAV_ITEMS_AFTER,
];

/** The entry of the list `sections` that gives the place of the Results. */
export const RESULTS_SECTION = 'results';

/** The sections that the navigator shows if no project is open (the order of M1). */
export const DEFAULT_SECTIONS: readonly string[] = [
  'abstract',
  'introduction',
  RESULTS_SECTION,
  'discussion',
  'methods',
];

/** The navigator labels of the known section IDs. */
const SECTION_LABELS: Readonly<Record<string, TextKey>> = {
  abstract: 'nav.abstract',
  introduction: 'nav.introduction',
  discussion: 'nav.discussion',
  methods: 'nav.methods',
};

/** Give the text key of a fixed screen. */
export function sectionLabel(id: SectionView): TextKey {
  return NAV_ITEMS.find((item) => item.id === id)?.label ?? 'nav.overview';
}

/** Give the text key of a known section ID, or null for an unknown ID. The navigator then shows the ID. */
export function sectionLabelKey(id: string): TextKey | null {
  return Object.hasOwn(SECTION_LABELS, id) ? (SECTION_LABELS[id] ?? null) : null;
}

/** Give the path of the file of a section, relative to the project root. */
export function sectionFilePath(id: string): string {
  return `sections/${id}.md`;
}

/**
 * The order of the groups of the "@" picker (docs/M3-DESIGN.md Section 5.8). In the Introduction and
 * the Discussion, the literature comes first.
 */
export function pickerOrderFor(sectionId: string | null): 'figuresFirst' | 'literatureFirst' {
  return sectionId === 'introduction' || sectionId === 'discussion'
    ? 'literatureFirst'
    : 'figuresFirst';
}

export const OVERVIEW: View = { kind: 'screen', id: 'overview' };
export const ABOUT: View = { kind: 'about' };

/** Return true if the two screens are the same. */
export function sameView(a: View, b: View): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'about' || b.kind === 'about') return true;
  return a.id === b.id;
}
