// The data of the "@" picker that comes from the project model (docs/M3-DESIGN.md Section 5.8).
// The editor (part A) gets this object as the prop pickerSource. The labels of the Markdown files
// (groups "Sections" and "Other labels") come from the label index of the editor, not from here.

import type {
  CslItem,
  FigureFile,
  ItemKind,
  ProjectIndex,
  ReferencesLock,
  TableFile,
} from '@panelscribe/core';
import type { PickerItem, PickerSource } from '../editor/types';
import { t, type TextKey } from '../text';

const FIGURE_KIND_KEYS: Readonly<Record<ItemKind, TextKey>> = {
  main: 'picker_source.figure',
  extended: 'picker_source.extended_figure',
  supplementary: 'picker_source.supplementary_figure',
};

const TABLE_KIND_KEYS: Readonly<Record<ItemKind, TextKey>> = {
  main: 'picker_source.table',
  extended: 'picker_source.extended_table',
  supplementary: 'picker_source.supplementary_table',
};

const KIND_ORDER: Readonly<Record<ItemKind, number>> = { main: 0, extended: 1, supplementary: 2 };

/** The maximum length of the title part of a detail line. */
export const DETAIL_TITLE_LENGTH = 80;

/** The letter of the panel at an index: a to z, then aa, ab and so on. */
export function panelLetter(index: number): string {
  let value = index;
  let letters = '';
  do {
    letters = String.fromCharCode(97 + (value % 26)) + letters;
    value = Math.floor(value / 26) - 1;
  } while (value >= 0);
  return letters;
}

function shorten(text: string, length = DETAIL_TITLE_LENGTH): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  const characters = [...clean];
  return characters.length <= length ? clean : `${characters.slice(0, length - 1).join('')}…`;
}

/**
 * The position of each main item in the story: the order of the Results in panelscribe.yaml, then the
 * order of the figure IDs in each Result. Items that no Result shows come after them.
 */
function storyPositions(index: ProjectIndex): {
  position: Map<string, number>;
  title: Map<string, string>;
} {
  const position = new Map<string, number>();
  const title = new Map<string, string>();
  const results = new Map(index.results.map((item) => [item.id, item.data]));
  for (const id of index.project?.story ?? []) {
    const result = results.get(id);
    if (result === undefined || result === null) continue;
    for (const figure of result.frontMatter.figures) {
      if (position.has(figure)) continue;
      position.set(figure, position.size);
      title.set(figure, result.frontMatter.title);
    }
  }
  return { position, title };
}

interface Ordered<T> {
  id: string;
  data: T;
}

/** Sort items: main items in story order, then Extended Data, then Supplementary. */
function storyOrder<T extends { kind: ItemKind; parent?: string | null }>(
  items: readonly Ordered<T>[],
  position: ReadonlyMap<string, number>,
): Ordered<T>[] {
  const rank = (item: Ordered<T>): number => {
    const own = position.get(item.id);
    if (item.data.kind === 'main') return own ?? Number.MAX_SAFE_INTEGER;
    const parent = item.data.parent ?? null;
    return parent === null
      ? Number.MAX_SAFE_INTEGER
      : (position.get(parent) ?? Number.MAX_SAFE_INTEGER);
  };
  return [...items].sort(
    (a, b) =>
      KIND_ORDER[a.data.kind] - KIND_ORDER[b.data.kind] ||
      rank(a) - rank(b) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

function withData<T>(items: readonly { id: string; data: T | null }[]): Ordered<T>[] {
  const result: Ordered<T>[] = [];
  for (const item of items) if (item.data !== null) result.push({ id: item.id, data: item.data });
  return result;
}

/** The items of the group "Figures and panels": each figure, then its panels. */
export function figureItems(index: ProjectIndex): PickerItem[] {
  const { position, title } = storyPositions(index);
  const items: PickerItem[] = [];
  for (const figure of storyOrder<FigureFile>(withData(index.figures), position)) {
    const key = `fig:${figure.id}`;
    const kind = t(FIGURE_KIND_KEYS[figure.data.kind]);
    const figureTitle = title.get(figure.id);
    items.push({
      key,
      label: key,
      detail: figureTitle === undefined ? kind : `${kind}. ${shorten(figureTitle)}`,
    });
    figure.data.panels.forEach((panel, panelIndex) => {
      items.push({
        key: `${key}.${panel.id}`,
        label: `${key}.${panel.id}`,
        detail: t('picker_source.panel', { letter: panelLetter(panelIndex), figure: key }),
      });
    });
  }
  return items;
}

/** The items of the group "Tables". */
export function tableItems(index: ProjectIndex): PickerItem[] {
  const { position } = storyPositions(index);
  return storyOrder<TableFile>(withData(index.tables), position).map((table) => ({
    key: `tab:${table.id}`,
    label: `tab:${table.id}`,
    detail: t(TABLE_KIND_KEYS[table.data.kind]),
  }));
}

/** One literature item with the fields of the filter. */
export interface LiteratureEntry {
  key: string;
  /** The family name of the first author, or the literal name. Empty if the item has no author. */
  author: string;
  /** The year of the item, or an empty text. */
  year: string;
  title: string;
}

function firstAuthor(csl: CslItem): string {
  const authors = csl['author'];
  if (!Array.isArray(authors) || authors.length === 0) return '';
  const first: unknown = authors[0];
  if (typeof first !== 'object' || first === null) return '';
  const record = first as Record<string, unknown>;
  for (const field of ['family', 'literal', 'given']) {
    const value = record[field];
    if (typeof value === 'string' && value.trim() !== '') return value.trim();
  }
  return '';
}

function issuedYear(csl: CslItem): string {
  const issued = csl['issued'];
  if (typeof issued !== 'object' || issued === null) return '';
  const record = issued as Record<string, unknown>;
  const parts = record['date-parts'];
  if (Array.isArray(parts) && Array.isArray(parts[0])) {
    const year: unknown = parts[0][0];
    if (typeof year === 'number' || typeof year === 'string') return String(year);
  }
  const literal = record['literal'] ?? record['raw'];
  if (typeof literal === 'string') return /\d{4}/.exec(literal)?.[0] ?? '';
  return '';
}

/** The literature items of the lock file, sorted by citation key. */
export function literatureEntries(lock: ReferencesLock | null): LiteratureEntry[] {
  if (lock === null) return [];
  return Object.entries(lock.items)
    .map(([key, item]) => {
      const title = item.csl['title'];
      return {
        key,
        author: firstAuthor(item.csl),
        year: issuedYear(item.csl),
        title: typeof title === 'string' ? title : '',
      };
    })
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/** The second line of a literature item: "Smith 2020. Title". */
export function literatureDetail(entry: LiteratureEntry): string | null {
  const who = [entry.author, entry.year].filter((part) => part !== '').join(' ');
  const parts = [who, shorten(entry.title)].filter((part) => part !== '');
  return parts.length === 0 ? null : parts.join('. ');
}

/**
 * Filter the literature (Section 5.8): the filter ignores case. An item matches if its key, its title, its
 * first author or its year contains the filter. Items whose key starts with the filter come first. The
 * other items keep their order.
 */
export function filterLiterature(
  entries: readonly LiteratureEntry[],
  query: string,
): LiteratureEntry[] {
  const needle = query.toLocaleLowerCase();
  if (needle === '') return [...entries];
  const first: LiteratureEntry[] = [];
  const rest: LiteratureEntry[] = [];
  for (const entry of entries) {
    const key = entry.key.toLocaleLowerCase();
    if (key.startsWith(needle)) first.push(entry);
    else if (
      key.includes(needle) ||
      entry.title.toLocaleLowerCase().includes(needle) ||
      entry.author.toLocaleLowerCase().includes(needle) ||
      entry.year.includes(needle)
    )
      rest.push(entry);
  }
  return [...first, ...rest];
}

/** Make the picker data of a project. The result reads the index at each call. */
export function createPickerSource(getIndex: () => ProjectIndex | null): PickerSource {
  let cachedLock: ReferencesLock | null | undefined;
  let cachedEntries: LiteratureEntry[] = [];
  const entries = (): LiteratureEntry[] => {
    const lock = getIndex()?.references ?? null;
    if (lock !== cachedLock) {
      cachedLock = lock;
      cachedEntries = literatureEntries(lock);
    }
    return cachedEntries;
  };
  return {
    figures: () => {
      const index = getIndex();
      return index === null ? [] : figureItems(index);
    },
    tables: () => {
      const index = getIndex();
      return index === null ? [] : tableItems(index);
    },
    literature: (query: string) =>
      filterLiterature(entries(), query).map((entry) => ({
        key: entry.key,
        label: entry.key,
        detail: literatureDetail(entry),
      })),
  };
}
