// A short text form of a Markdown tree for the unit tests of the mapper (docs/M2-DESIGN.md Section 16, part A).
//
// Blocks: `p(...)`, `h1(...)`, `hr`, `code(lang)"value"`, `raw:reason"value"`, `quote(...)`,
// `ul(...)`, `ol1.(...)`, `ol1)(...)` (a star after the kind: a loose list), `li(...)`,
// `table[align;widths](row(cell(...)))` and `fn[label](...)`.
// Inlines: `"text"`, `em(...)`, `strong(...)`, `code"value"`, `br`, `link<"url" "title">(...)`,
// `$"value"`, `$$"value"`, `cite.t(...)` and `cite.b(...)` (items: `"prefix" -@#key "suffix"`),
// `fnref[label]` and `raw:reason"value"`.
// M2b: `div{...}(...)`, `span{...}(...)`, `cstart{...}(...)` and `cend{...}`. The attributes are
// JSON (`{"id":...,"classes":[...],"keyValues":[...]}`). Display math and headings with
// attributes have the JSON after the kind.

import type { MdBlock, MdInline, MdRoot } from '../../src/markdown/types.js';

const quote = (value: string): string => JSON.stringify(value);

/** Give the short text form of the blocks of a tree. */
export function treeText(tree: MdRoot): string {
  return blocksText(tree.children);
}

/** Give the short text form of inline content. */
export function inlinesText(children: readonly MdInline[]): string {
  return children.map(inlineText).join(' ');
}

function blocksText(children: readonly MdBlock[]): string {
  return children.map(blockText).join(' ');
}

function blockText(block: MdBlock): string {
  switch (block.type) {
    case 'paragraph':
      return `p(${inlinesText(block.children)})`;
    case 'heading': {
      const attributes = block.attributes === undefined ? '' : JSON.stringify(block.attributes);
      return `h${block.depth}${attributes}(${inlinesText(block.children)})`;
    }
    case 'thematicBreak':
      return 'hr';
    case 'code':
      return `code(${block.lang ?? ''})${quote(block.value)}`;
    case 'rawBlock':
      return `raw:${block.reason}${quote(block.value)}`;
    case 'blockquote':
      return `quote(${blocksText(block.children)})`;
    case 'list': {
      const delimiter = block.delimiter === 'paren' ? ')' : '.';
      const kind = block.ordered ? `ol${block.start ?? ''}${delimiter}` : 'ul';
      const items = block.children.map((item) => `li(${blocksText(item.children)})`);
      return `${kind}${block.spread ? '*' : ''}(${items.join(' ')})`;
    }
    case 'table': {
      const align = block.align.map((value) => (value === null ? '-' : value[0])).join('');
      const widths =
        block.columnWidths === null
          ? ''
          : `;${block.columnWidths.map((width) => width.toFixed(3)).join(',')}`;
      const rows = block.children.map(
        (row) =>
          `row(${row.children.map((cell) => `cell(${inlinesText(cell.children)})`).join(' ')})`,
      );
      return `table[${align}${widths}](${rows.join(' ')})`;
    }
    case 'footnoteDefinition':
      return `fn[${block.label}](${blocksText(block.children)})`;
    case 'div':
      return `div${JSON.stringify(block.attributes)}(${blocksText(block.children)})`;
  }
}

function inlineText(node: MdInline): string {
  switch (node.type) {
    case 'text':
      return quote(node.value);
    case 'emphasis':
      return `em(${inlinesText(node.children)})`;
    case 'strong':
      return `strong(${inlinesText(node.children)})`;
    case 'inlineCode':
      return `code${quote(node.value)}`;
    case 'break':
      return 'br';
    case 'link': {
      const title = node.title === null ? '' : ` ${quote(node.title)}`;
      return `link<${quote(node.url)}${title}>(${inlinesText(node.children)})`;
    }
    case 'inlineMath':
      return `$${quote(node.value)}`;
    case 'displayMath': {
      const attributes = node.attributes === undefined ? '' : JSON.stringify(node.attributes);
      return `$$${attributes}${quote(node.value)}`;
    }
    case 'citationGroup': {
      const items = node.items.map((item) => {
        const prefix = item.prefix === '' ? '' : `${quote(item.prefix)} `;
        const suffix = item.suffix === '' ? '' : ` ${quote(item.suffix)}`;
        const kind = item.kind === 'reference' ? '#' : '';
        return `${prefix}${item.suppressAuthor ? '-' : ''}@${kind}${item.key}${suffix}`;
      });
      return `cite.${node.mode === 'textual' ? 't' : 'b'}(${items.join('; ')})`;
    }
    case 'footnoteReference':
      return `fnref[${node.label}]`;
    case 'rawInline':
      return `raw:${node.reason}${quote(node.value)}`;
    case 'span':
      return `span${JSON.stringify(node.attributes)}(${inlinesText(node.children)})`;
    case 'commentStart':
      return `cstart${JSON.stringify(node.attributes)}(${inlinesText(node.children)})`;
    case 'commentEnd':
      return `cend${JSON.stringify(node.attributes)}`;
  }
}
