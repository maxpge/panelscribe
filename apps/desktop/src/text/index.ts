// The text of the user interface. All visible text comes from the ui-text catalog.
// The main chunk has en/common.json and en/app.json. The editor chunks add en/editor.json when they load
// (./editor.ts), so the main chunk stays small (docs/M3-DESIGN.md Section 14.1, P10). The desktop build
// does not need en/cli.json.

import {
  createTranslator,
  mergeCatalogs,
  type Catalog,
  type MessageParams,
} from '@panelscribe/core';
import app from '@panelscribe/core/ui-text/en/app.json';
import common from '@panelscribe/core/ui-text/en/common.json';
import type editor from '@panelscribe/core/ui-text/en/editor.json';

/** A key in en/common.json, en/app.json or en/editor.json. TypeScript refuses other keys. */
export type TextKey = keyof typeof app | keyof typeof common | keyof typeof editor;

let current: Catalog = mergeCatalogs({ common, app });
let translate = createTranslator(current);
let editorAdded = false;

/** The merged catalog of the desktop user interface: en/common.json, en/app.json and, after the editor chunks load, en/editor.json. */
export function textCatalog(): Catalog {
  return current;
}

/**
 * Add en/editor.json to the catalog. The editor chunks call this function when they load
 * (apps/desktop/src/text/editor.ts). A second call does nothing.
 */
export function addEditorCatalog(content: unknown): void {
  if (editorAdded) return;
  editorAdded = true;
  current = mergeCatalogs({ common, app, editor: content });
  translate = createTranslator(current);
}

/** Give the text for a key in the catalog. */
export function t(key: TextKey, params?: MessageParams): string {
  return translate(key, params);
}

/**
 * Give the text for a key that comes from data, for example from a ValidationIssue or an AdapterError.
 * An unknown key gives "[[key]]".
 */
export function messageText(key: string, params?: MessageParams): string {
  return translate(key, params);
}
