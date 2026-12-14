// The lists of Pandoc block tags and TeX math environments (docs/M2-DESIGN.md Section 7.12).

/** HTML tag names that Pandoc 3.14 reads as a block in a paragraph. The match is not case-sensitive. */
export const PANDOC_BLOCK_TAGS: ReadonlySet<string> = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'body',
  'canvas',
  'caption',
  'center',
  'col',
  'colgroup',
  'dd',
  'details',
  'dir',
  'div',
  'dl',
  'dt',
  'fieldset',
  'figcaption',
  'figure',
  'footer',
  'form',
  'frameset',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'head',
  'header',
  'hgroup',
  'hr',
  'html',
  'isindex',
  'li',
  'main',
  'menu',
  'meta',
  'nav',
  'noframes',
  'ol',
  'output',
  'p',
  'pre',
  'script',
  'section',
  'summary',
  'table',
  'tbody',
  'td',
  'textarea',
  'tfoot',
  'th',
  'thead',
  'title',
  'tr',
  'ul',
]);

/** TeX environments that stay inline in a paragraph. Each name can also have "*" at the end. */
export const TEX_MATH_ENVIRONMENTS: ReadonlySet<string> = new Set([
  'equation',
  'align',
  'alignat',
  'gather',
  'multline',
  'eqnarray',
  'flalign',
  'displaymath',
  'math',
  'subequations',
  'dmath',
]);

/** True if a TeX environment name is a math environment (Section 7.12). */
export function isMathEnvironment(name: string): boolean {
  if (TEX_MATH_ENVIRONMENTS.has(name)) return true;
  return name.endsWith('*') && TEX_MATH_ENVIRONMENTS.has(name.slice(0, -1));
}

/**
 * The tag of an HTML start tag or end tag at the start of a text, or null.
 * `closing` is true for an end tag. The name is lowercase.
 */
export function htmlTagAt(text: string): { name: string; closing: boolean } | null {
  const match = /^<(\/?)([A-Za-z][A-Za-z0-9-]*)(?=[\s/>]|$)/.exec(text);
  if (!match) return null;
  return { name: (match[2] ?? '').toLowerCase(), closing: match[1] === '/' };
}

/** True if an HTML tag ends a paragraph in Pandoc: a block tag, but for `script` only the start tag. */
export function isPandocBlockTag(tag: { name: string; closing: boolean }): boolean {
  if (!PANDOC_BLOCK_TAGS.has(tag.name)) return false;
  return !(tag.name === 'script' && tag.closing);
}
