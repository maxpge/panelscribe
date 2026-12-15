// Local attribute declarations of the editor extensions (docs/M3-DESIGN.md Section 6.2).
//
// The core spec (`proseMirrorSchemaSpec`) gives the default value and the validate function of each
// attribute. Tiptap takes them through the option `schemaSpec`. The local declaration gives only the
// DOM behaviour: `rendered: false` (the render rules write the DOM attributes themselves, rule S5) and
// a `parseHTML` function that gives a valid value or null (null gives the default, review R5).

import type { Attribute } from '@tiptap/core';
import type { MdAttributes, MdCitationItem } from '@panelscribe/core';

/** A function that reads an attribute value from a pasted element. Null gives the default value. */
export type AttributeParser = (element: HTMLElement) => unknown;

/**
 * Make the local declarations of the attributes of one node type or mark type. Each attribute has
 * `rendered: false`. An attribute with no parser in `parsers` gets a parser that always gives null.
 */
export function localAttributes(
  names: readonly string[],
  parsers: Readonly<Record<string, AttributeParser>> = {},
  noSplit: readonly string[] = [],
): Record<string, Partial<Attribute>> {
  const result: Record<string, Partial<Attribute>> = {};
  for (const name of names) {
    const parser = parsers[name];
    result[name] = {
      rendered: false,
      keepOnSplit: !noSplit.includes(name),
      parseHTML: (element: HTMLElement) => {
        if (parser === undefined) return null;
        try {
          const value = parser(element);
          return value === undefined ? null : value;
        } catch {
          return null;
        }
      },
    };
  }
  return result;
}

// ---------------------------------------------------------------------------------------
// Value checks. They agree with the validate functions of the core spec.
// ---------------------------------------------------------------------------------------

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** True for a valid Pandoc attribute block. */
export function isMdAttributes(value: unknown): value is MdAttributes {
  if (!isRecord(value)) return false;
  if (value.id !== null && typeof value.id !== 'string') return false;
  if (!Array.isArray(value.classes) || !value.classes.every((c) => typeof c === 'string'))
    return false;
  if (!Array.isArray(value.keyValues)) return false;
  return value.keyValues.every(
    (pair) =>
      Array.isArray(pair) &&
      pair.length === 2 &&
      typeof pair[0] === 'string' &&
      typeof pair[1] === 'string',
  );
}

/** True for a valid citation item. */
export function isCitationItem(value: unknown): value is MdCitationItem {
  return (
    isRecord(value) &&
    typeof value.key === 'string' &&
    (value.kind === 'citation' || value.kind === 'reference') &&
    typeof value.suppressAuthor === 'boolean' &&
    typeof value.prefix === 'string' &&
    typeof value.suffix === 'string'
  );
}

/** The class names that a span or a div of a file can show as `md-<class>` (rule S5). */
const SAFE_CLASS = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

/** Give the DOM class list of a span or a div of a file: `md-<class>` for each safe class. */
export function safeClassList(attributes: MdAttributes | null | undefined): string[] {
  if (!attributes) return [];
  return attributes.classes.filter((name) => SAFE_CLASS.test(name)).map((name) => `md-${name}`);
}

/** Give a short label for an attribute block, for example `#box:terms .note`. Only for text. */
export function attributesLabel(attributes: MdAttributes | null | undefined): string {
  if (!attributes) return '';
  const parts: string[] = [];
  if (attributes.id !== null && attributes.id !== '') parts.push(`#${attributes.id}`);
  for (const name of attributes.classes) parts.push(`.${name}`);
  for (const [key, value] of attributes.keyValues) parts.push(`${key}="${value}"`);
  return parts.join(' ');
}

/** The language names that a code block can show as the class `language-<name>`. */
const SAFE_LANGUAGE = /^[A-Za-z0-9_+#.-]{1,40}$/;

/** Read the language of a pasted `pre` element from the class `language-*` of its `code` child. */
export function parseCodeLanguage(element: HTMLElement): string | null {
  const code = element.firstElementChild ?? element;
  for (const name of Array.from(code.classList)) {
    if (name.startsWith('language-')) {
      const language = name.slice('language-'.length);
      return SAFE_LANGUAGE.test(language) ? language : null;
    }
  }
  return null;
}

/** True if the language can be a DOM class. */
export function isSafeLanguage(language: unknown): language is string {
  return typeof language === 'string' && SAFE_LANGUAGE.test(language);
}

/** Read an integer attribute of 0 or more (`start` of `ol`). Else null. */
export function parseStart(element: HTMLElement): number | null {
  const text = element.getAttribute('start');
  if (text === null || !/^\d{1,9}$/.test(text.trim())) return null;
  return Number.parseInt(text.trim(), 10);
}

/** Read `colspan` or `rowspan`: an integer of 1 or more. Else null. */
export function parseSpan(element: HTMLElement, name: 'colspan' | 'rowspan'): number | null {
  const text = element.getAttribute(name);
  if (text === null || !/^\d{1,4}$/.test(text.trim())) return null;
  const value = Number.parseInt(text.trim(), 10);
  return value >= 1 ? value : null;
}

/** Read the alignment of a table cell from `align` or `text-align`. */
export function parseAlign(element: HTMLElement): 'left' | 'right' | 'center' | null {
  const value = (element.getAttribute('align') ?? element.style.textAlign ?? '').toLowerCase();
  return value === 'left' || value === 'right' || value === 'center' ? value : null;
}

/** The URL schemes that a pasted link can have (rule S3). */
const LINK_SCHEMES = new Set(['http:', 'https:', 'mailto:']);

/** Give the URL of a pasted link if its scheme is http, https or mailto. Else null. */
export function safeLinkHref(href: string | null): string | null {
  if (href === null) return null;
  const trimmed = href.trim();
  if (trimmed === '' || trimmed.length > 2048) return null;
  try {
    const url = new URL(trimmed);
    return LINK_SCHEMES.has(url.protocol) ? trimmed : null;
  } catch {
    return null;
  }
}
