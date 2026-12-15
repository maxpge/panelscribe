// The ui-text catalog: load, merge and translate. See README.md in this folder.

import app from './en/app.json' with { type: 'json' };
import cli from './en/cli.json' with { type: 'json' };
import common from './en/common.json' with { type: 'json' };
import editor from './en/editor.json' with { type: 'json' };

/** The catalog files. The order is the merge order. M3 adds "editor" (docs/M3-DESIGN.md Section 17.1). */
export const CATALOG_FILES = ['common', 'app', 'editor', 'cli'] as const;
export type CatalogFileName = (typeof CATALOG_FILES)[number];

/** A valid catalog key: two or more dotted parts of lowercase letters, digits and "_". */
export const CATALOG_KEY_PATTERN = /^[a-z0-9_]+(?:\.[a-z0-9_]+)+$/;

/** The placeholder syntax: {name}. A name starts with a letter. */
const PLACEHOLDER = /\{([A-Za-z][A-Za-z0-9_]*)\}/g;

export interface CatalogProblem {
  /**
   * The kind of problem:
   * - "duplicate_key": The key is in two or more files.
   * - "invalid_key": The key does not agree with CATALOG_KEY_PATTERN.
   * - "invalid_value": The value is not a string.
   * - "invalid_file": The file is not a JSON object.
   */
  kind: 'duplicate_key' | 'invalid_key' | 'invalid_value' | 'invalid_file';
  /** The key. For invalid_file, the key is empty. */
  key: string;
  /** The files that contain the problem. */
  files: CatalogFileName[];
}

/** A merged catalog. */
export interface Catalog {
  /** Key to text. */
  messages: Readonly<Record<string, string>>;
  /** Key to the file that contains the key. */
  sources: Readonly<Record<string, CatalogFileName>>;
  /** All problems. Duplicate keys are also in this list. */
  problems: CatalogProblem[];
  /** The keys that are in two or more files. */
  duplicates: CatalogProblem[];
}

export type MessageParams = Readonly<Record<string, string | number>>;

/** A function that gives the text for a key. */
export type Translate = (key: string, params?: MessageParams) => string;

/**
 * Merge catalog files. The first file that contains a key gives the text.
 * The function reports keys that are in two or more files.
 */
export function mergeCatalogs(files: Partial<Record<CatalogFileName, unknown>>): Catalog {
  const messages: Record<string, string> = {};
  const sources: Record<string, CatalogFileName> = {};
  const owners = new Map<string, CatalogFileName[]>();
  const problems: CatalogProblem[] = [];
  for (const file of CATALOG_FILES) {
    const content = files[file];
    if (content === undefined) continue;
    if (content === null || typeof content !== 'object' || Array.isArray(content)) {
      problems.push({ kind: 'invalid_file', key: '', files: [file] });
      continue;
    }
    for (const [key, value] of Object.entries(content as Record<string, unknown>)) {
      owners.set(key, [...(owners.get(key) ?? []), file]);
      if (!CATALOG_KEY_PATTERN.test(key))
        problems.push({ kind: 'invalid_key', key, files: [file] });
      if (typeof value !== 'string') {
        problems.push({ kind: 'invalid_value', key, files: [file] });
        continue;
      }
      if (!Object.hasOwn(messages, key)) {
        messages[key] = value;
        sources[key] = file;
      }
    }
  }
  const duplicates: CatalogProblem[] = [];
  for (const [key, keyFiles] of owners) {
    if (keyFiles.length > 1) duplicates.push({ kind: 'duplicate_key', key, files: keyFiles });
  }
  problems.push(...duplicates);
  return { messages, sources, problems, duplicates };
}

/** Load the English catalog: en/common.json, en/app.json, en/editor.json and en/cli.json. */
export function loadCatalog(): Catalog {
  return mergeCatalogs({ common, app, editor, cli });
}

/** Return the placeholder names in a text, in order, with no repeated names. */
export function listPlaceholders(text: string): string[] {
  const names: string[] = [];
  for (const match of text.matchAll(PLACEHOLDER)) {
    const name = match[1];
    if (name !== undefined && !names.includes(name)) names.push(name);
  }
  return names;
}

/** Put the parameter values into the placeholders. A placeholder with no value stays as it is. */
export function interpolate(text: string, params?: MessageParams): string {
  if (!params) return text;
  return text.replace(PLACEHOLDER, (whole, name: string) =>
    Object.hasOwn(params, name) ? String(params[name]) : whole,
  );
}

/**
 * Make a translate function. The function gives "[[key]]" for a key that is not in the catalog.
 */
export function createTranslator(catalog: Catalog | Readonly<Record<string, string>>): Translate {
  const messages: Readonly<Record<string, unknown>> =
    'messages' in catalog && typeof catalog.messages === 'object'
      ? (catalog as Catalog).messages
      : (catalog as Readonly<Record<string, string>>);
  return (key, params) => {
    const text = Object.hasOwn(messages, key) ? messages[key] : undefined;
    return typeof text === 'string' ? interpolate(text, params) : `[[${key}]]`;
  };
}
