// Types for the files of a Panelscribe project. See docs/FORMAT.md.
// The keys use snake_case, as in the files.

/** The version of the project format that this code reads and writes. */
export const FORMAT_VERSION = 1;

/** The kinds of figures and tables. */
export const ITEM_KINDS = ['main', 'extended', 'supplementary'] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];

/** The work status of a result, a figure or a table. */
export const WORK_STATUSES = ['idea', 'draft', 'final'] as const;
export type WorkStatus = (typeof WORK_STATUSES)[number];

/** The names of the counters that are not label streams. */
export const COUNTER_NAMES = ['eq', 'box', 'note', 'vid'] as const;
export type CounterName = (typeof COUNTER_NAMES)[number];

/** The section ID that marks the place of the Results in the section order. */
export const RESULTS_SECTION_ID = 'results';

/** One to-do item. */
export interface TodoItem {
  text: string;
  done?: boolean;
}

/** One author in panelscribe.yaml. */
export interface Author {
  name: string;
  affiliations?: string[];
  /** The ORCID iD, for example "0000-0002-1825-0097". */
  orcid?: string;
  email?: string;
  corresponding?: boolean;
}

/** The file panelscribe.yaml. */
export interface ProjectFile {
  format_version: typeof FORMAT_VERSION;
  /** A random UUID in lowercase. */
  project_id: string;
  title: string;
  authors: Author[];
  /** The ID of the journal profile. */
  profile: string;
  /** The section order. The entry "results" is the place of the Results. */
  sections: string[];
  /** The order of the Results cards. Each entry is a result ID. */
  story: string[];
}

/** The front matter of a file results/<id>.md. */
export interface ResultFrontMatter {
  id: string;
  title: string;
  /** The IDs of the main figures of this result. The list can be empty. */
  figures: string[];
  status: WorkStatus;
  key_message: string;
  /** True if the export must not write a Results heading for this result. */
  no_results_heading?: boolean;
  todo?: TodoItem[];
}

/** A parsed file results/<id>.md. */
export interface ResultDocument {
  frontMatter: ResultFrontMatter;
  /** The Markdown text after the front matter. */
  body: string;
}

/** The position of a panel in a figure: x, y, width, height. Each value is from 0 to 1. */
export type PanelBox = [number, number, number, number];

/** One panel of a figure. The order of the panels gives the letters. */
export interface Panel {
  id: string;
  box?: PanelBox;
}

/** The source of a figure. */
export interface FigureSource {
  /** The script that makes the figure file. Relative to the figure folder. */
  script?: string;
}

/** The file figures/<id>/figure.yaml. */
export interface FigureFile {
  id: string;
  kind: ItemKind;
  /** The ID of a main figure. Only for the kinds extended and supplementary. */
  parent?: string | null;
  /** The figure file, relative to the figure folder, or null. */
  file?: string | null;
  source?: FigureSource | null;
  /** Source data files, relative to the figure folder. */
  source_data?: string[];
  status: WorkStatus;
  todo?: TodoItem[];
  panels: Panel[];
}

/** The file tables/<id>/table.yaml. */
export interface TableFile {
  id: string;
  kind: ItemKind;
  /** The ID of a main figure. Only for the kinds extended and supplementary. */
  parent?: string | null;
  /** The table data file (CSV or Markdown), relative to the table folder, or null. */
  file?: string | null;
  status: WorkStatus;
  todo?: TodoItem[];
}

/** A CSL-JSON item. Only "type" is necessary. */
export interface CslItem {
  type: string;
  id?: string | number;
  [field: string]: unknown;
}

/** One item in the reference lock file. */
export interface LockItem {
  /** The Zotero item URI, or null if the item does not come from Zotero. */
  uri: string | null;
  csl: CslItem;
}

/** The file references/references.lock.json. */
export interface ReferencesLock {
  format_version: typeof FORMAT_VERSION;
  /** The cited items. Each key is a citation key. */
  items: Record<string, LockItem>;
}

/** Label streams: stream name to the list of kinds in the stream. */
export type StreamMap = Record<string, ItemKind[]>;

/** The label text of one stream or counter. */
export interface ProfileLabel {
  singular: string;
  plural?: string;
  sentence_start?: string;
  number_prefix?: string;
}

/** The numbering rules of a profile. */
export interface ProfileCounters {
  main_numbering?: 'story' | 'first_citation';
  supporting_numbering?: 'flat' | 'grouped';
  panel_case?: 'lower' | 'upper';
}

/** The limits of a journal. Each value is a maximum. */
export interface ProfileLimits {
  main_text_words?: number;
  abstract_words?: number;
  title_characters?: number;
  display_items?: number;
  extended_data_items?: number;
  references?: number;
  methods_words?: number;
  legend_words?: number;
}

/** The file profiles/<id>/profile.yaml (M0 subset). */
export interface ProfileFile {
  id: string;
  name: string;
  extends?: string;
  streams?: {
    figures?: StreamMap;
    tables?: StreamMap;
  };
  labels?: Record<string, ProfileLabel>;
  counters?: ProfileCounters;
  limits?: ProfileLimits;
}
