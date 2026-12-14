// The text of the user interface. All visible text comes from the ui-text catalog.
// The desktop build uses en/common.json and en/app.json. It does not need en/cli.json.

import { createTranslator, mergeCatalogs, type MessageParams } from '@panelscribe/core';
import app from '@panelscribe/core/ui-text/en/app.json';
import common from '@panelscribe/core/ui-text/en/common.json';

/** A key in en/common.json or en/app.json. TypeScript refuses other keys. */
export type TextKey = keyof typeof app | keyof typeof common;

/** The merged catalog of the desktop user interface. */
export const catalog = mergeCatalogs({ common, app });

const translate = createTranslator(catalog);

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
