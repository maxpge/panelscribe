// Copy, cut, paste and drop (docs/M3-DESIGN.md Section 6.4, rules S1 and S17).

import { Extension, getTextSerializersFromSchema } from '@tiptap/core';
import {
  Fragment,
  Slice,
  type Node as PmNode,
  type ResolvedPos,
  type Schema,
} from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import * as pmView from '@tiptap/pm/view';
import type { EditorView } from '@tiptap/pm/view';
import { checkNode, nodeFromJson } from '@panelscribe/core';
import { keepCopy, keptSlice, keptSliceForText } from '../schema/clip';
import {
  coreAttrsValid,
  STYLE_COPY_ATTRIBUTE,
  styleBold,
  styleItalic,
  styleValue,
} from '../schema/extensions';
import { notice } from './notices';

/** The maximum size of pasted HTML, in characters. A larger paste gives plain text (Section 6.4). */
export const PASTE_HTML_LIMIT = 1_000_000;

const PROTECTED_TYPES = new Set([
  'rawBlock',
  'rawInline',
  'spanAnchor',
  'commentStart',
  'commentEnd',
]);
const TOKEN = /data-ps-clip="([0-9A-Za-z-]{16,64})"/;

type ParseFromClipboard = (
  view: EditorView,
  text: string,
  html: string | null,
  plainText: boolean,
  $context: ResolvedPos,
) => Slice | null;

const parseFromClipboard = (pmView as unknown as { __parseFromClipboard?: ParseFromClipboard })
  .__parseFromClipboard;

/** The elements of pasted HTML that never give content: they only load or apply styles and code. */
const DROPPED_ELEMENTS = 'style, link, script, meta, object, embed, iframe, template';

/** Put the children of an element in a new element and put the new element in place of the old one. */
function renameElement(element: Element, tag: string): Element {
  const next = element.ownerDocument.createElement(tag);
  while (element.firstChild !== null) next.appendChild(element.firstChild);
  element.replaceWith(next);
  return next;
}

/** Put the children of an element into a new child element. */
function wrapChildren(element: Element, tag: string): void {
  const wrapper = element.ownerDocument.createElement(tag);
  while (element.firstChild !== null) wrapper.appendChild(element.firstChild);
  element.appendChild(wrapper);
}

/** The next element after a node, with only white space or comments between them, or null. */
function nextElement(node: Node): Element | null {
  for (let next = node.nextSibling; next !== null; next = next.nextSibling) {
    if (next.nodeType === Node.ELEMENT_NODE) return next as Element;
    if (next.nodeType === Node.TEXT_NODE && (next.textContent ?? '').trim() !== '') return null;
  }
  return null;
}

/** The `mso-list` style of a list paragraph of Word (for example `l0 level2 lfo1`), or null. */
function wordListStyle(element: Element): string | null {
  if (!(element instanceof HTMLElement)) return null;
  const value = styleValue(element, 'mso-list');
  return value === null || value === 'ignore' ? null : value;
}

/** A list marker of Word that has a number or a letter: "1.", "a)", "iv.". */
const ORDERED_MARKER = /^\(?([0-9]{1,9}|[a-z]{1,4})[.)]$/i;

/**
 * O12 (Section 6.4): Word writes a list as paragraphs with the style `mso-list`. Each paragraph
 * starts with its marker as text in a span with the style `mso-list:Ignore`. The function removes
 * the markers and puts the paragraphs into `ul` and `ol` elements. The level of each paragraph gives
 * the nesting.
 */
function makeWordLists(doc: Document): void {
  const done = new Set<Element>();
  for (const first of Array.from(doc.body.querySelectorAll(`p[${STYLE_COPY_ATTRIBUTE}]`))) {
    if (done.has(first) || wordListStyle(first) === null) continue;
    const run: Element[] = [];
    for (let item: Element | null = first; item !== null; item = nextElement(item)) {
      if (item.tagName.toLowerCase() !== 'p' || wordListStyle(item) === null) break;
      run.push(item);
    }
    const stack: { level: number; list: Element }[] = [];
    let root: Element | null = null;
    for (const paragraph of run) {
      done.add(paragraph);
      const level = Number(/level(\d+)/.exec(wordListStyle(paragraph) ?? '')?.[1] ?? '1');
      let marker = '';
      for (const span of Array.from(paragraph.querySelectorAll(`[${STYLE_COPY_ATTRIBUTE}]`))) {
        if (span instanceof HTMLElement && styleValue(span, 'mso-list') === 'ignore') {
          marker ||= (span.textContent ?? '').replace(/\s+/g, ' ').trim().split(' ')[0] ?? '';
          span.remove();
        }
      }
      while (stack.length > 0 && (stack.at(-1)?.level ?? 0) > level) stack.pop();
      let top = stack.at(-1);
      if (top === undefined || top.level < level) {
        const ordered = ORDERED_MARKER.exec(marker);
        const list = doc.createElement(ordered === null ? 'ul' : 'ol');
        const start = Number(ordered?.[1]);
        if (Number.isInteger(start) && start !== 1) list.setAttribute('start', String(start));
        if (top === undefined) {
          root ??= list;
          paragraph.before(list);
        } else {
          let parent = top.list.lastElementChild;
          if (parent === null) {
            parent = doc.createElement('li');
            top.list.appendChild(parent);
          }
          parent.appendChild(list);
        }
        top = { level, list };
        stack.push(top);
      }
      const item = doc.createElement('li');
      top.list.appendChild(item);
      item.appendChild(paragraph);
    }
  }
}

/** True if pasted HTML has content that the editor does not keep: images, media, sub- and superscript. */
export function pasteDropsContent(html: string): boolean {
  return /<(img|svg|picture|video|audio|canvas|sub)\b|<sup\b(?![^>]*ps-footnote-ref)/i.test(html);
}

/**
 * Put the name STYLE_COPY_ATTRIBUTE in place of each `style` attribute name in the tags of the HTML
 * text. Thus no parse sees a style attribute, and the CSP gives no error. A tag with a quoted `>` in
 * an attribute value keeps its style attribute. Then the CSP gives an error, but it applies no style.
 */
export function hideStyleAttributes(html: string): string {
  return html.replace(/<[a-zA-Z][^<>]*>/g, (tag) =>
    tag.replace(/(\s)style(\s*=)/gi, `$1${STYLE_COPY_ATTRIBUTE}$2`),
  );
}

/**
 * O12 (Section 6.4): change the style attributes of pasted HTML to tags before the parse. Under the
 * production CSP, Chromium does not apply the style attributes of a parsed document, and each style
 * attribute gives a CSP error. A DOMParser document gives no CSP error. The function reads each
 * style attribute as text, puts `strong` and `em` in place of a bold or italic style, removes the
 * style attributes, and removes the elements that only load or apply styles and code. The result has
 * no style attribute.
 */
export function cleanPastedHtml(html: string): string {
  if (!/style|<link|<script|<object|<embed|<iframe/i.test(html)) return html;
  const doc = new DOMParser().parseFromString(hideStyleAttributes(html), 'text/html');
  for (const element of Array.from(doc.querySelectorAll(DROPPED_ELEMENTS))) element.remove();
  makeWordLists(doc);
  for (const element of Array.from(doc.body.querySelectorAll(`[${STYLE_COPY_ATTRIBUTE}]`))) {
    const bold = element instanceof HTMLElement ? styleBold(element) : null;
    const italic = element instanceof HTMLElement ? styleItalic(element) : null;
    element.removeAttribute(STYLE_COPY_ATTRIBUTE);
    const tag = element.tagName.toLowerCase();
    let target = element;
    if ((tag === 'b' || tag === 'strong') && bold === false) target = renameElement(target, 'span');
    if ((tag === 'i' || tag === 'em') && italic === false) target = renameElement(target, 'span');
    if (bold === true && tag !== 'b' && tag !== 'strong') wrapChildren(target, 'strong');
    if (italic === true && tag !== 'i' && tag !== 'em') wrapChildren(target, 'em');
  }
  return new XMLSerializer().serializeToString(doc.body);
}

/** The text/plain form of a slice: the text with the Markdown source of each atom. */
export function sliceText(slice: Slice, schema: Schema): string {
  const serializers = getTextSerializersFromSchema(schema);
  return slice.content.textBetween(0, slice.content.size, '\n\n', (node: PmNode) => {
    const serializer = serializers[node.type.name];
    if (serializer === undefined) return '';
    return serializer({
      node,
      pos: 0,
      parent: node,
      index: 0,
      range: { from: 0, to: 0 },
    } as unknown as Parameters<typeof serializer>[0]);
  });
}

/** Plain text as paragraphs: a blank line starts a new paragraph, one line end is a space. */
export function textToSlice(text: string, schema: Schema): Slice {
  const paragraph = schema.nodes.paragraph;
  if (paragraph === undefined) return Slice.empty;
  const blocks = text
    .replace(/\r\n?/g, '\n')
    .split(/\n[ \t]*\n+/)
    .map((block) => block.replace(/[ \t]*\n[ \t]*/g, ' ').trim());
  const nodes = blocks.map((block) =>
    paragraph.create(null, block === '' ? Fragment.empty : schema.text(block)),
  );
  if (nodes.length === 0) return Slice.empty;
  return new Slice(Fragment.from(nodes), 1, 1);
}

/** Load a kept slice with the core loader (OP8). Null if the JSON does not agree with the schema. */
export function loadKeptSlice(json: unknown, schema: Schema): Slice | null {
  if (typeof json !== 'object' || json === null) return null;
  const value = json as { content?: unknown; openStart?: unknown; openEnd?: unknown };
  const content = Array.isArray(value.content) ? value.content : [];
  const openStart = typeof value.openStart === 'number' ? value.openStart : 0;
  const openEnd = typeof value.openEnd === 'number' ? value.openEnd : 0;
  try {
    const nodes = content.map((item) => nodeFromJson(schema, item));
    // A node at the open start or end can have content that is not complete. Check the others.
    nodes.forEach((node, index) => {
      const open = (index === 0 && openStart > 0) || (index === nodes.length - 1 && openEnd > 0);
      if (!open) checkNode(node);
      else node.descendants((child) => coreAttrsValid('nodes', child.type.name, child.attrs));
    });
    return new Slice(Fragment.from(nodes), openStart, openEnd);
  } catch {
    return null;
  }
}

/** True if each node and mark of the fragment has valid attributes. */
function validFragment(fragment: Fragment, allowProtected: boolean): boolean {
  let valid = true;
  const visit = (node: PmNode): boolean => {
    if (!valid) return false;
    if (!allowProtected && PROTECTED_TYPES.has(node.type.name)) valid = false;
    if (!coreAttrsValid('nodes', node.type.name, node.attrs)) valid = false;
    for (const mark of node.marks) {
      if (!coreAttrsValid('marks', mark.type.name, mark.attrs)) valid = false;
    }
    return valid;
  };
  fragment.forEach((node) => {
    if (visit(node)) node.descendants(visit);
  });
  return valid;
}

/** G10: a table that is not rectangular, or has a merged cell, becomes paragraphs. */
function rectangularTables(fragment: Fragment): Fragment {
  const nodes: PmNode[] = [];
  let changed = false;
  fragment.forEach((node) => {
    if (node.type.name === 'table') {
      const widths = new Set<number>();
      let merged = false;
      node.forEach((row) => {
        widths.add(row.childCount);
        row.forEach((cell) => {
          if (cell.attrs.colspan !== 1 || cell.attrs.rowspan !== 1) merged = true;
        });
      });
      if (merged || widths.size > 1) {
        node.forEach((row) => row.forEach((cell) => cell.forEach((child) => nodes.push(child))));
        changed = true;
        return;
      }
    }
    if (node.childCount > 0 && !node.isTextblock) {
      const content = rectangularTables(node.content);
      if (content !== node.content) changed = true;
      nodes.push(content === node.content ? node : node.copy(content));
    } else {
      nodes.push(node);
    }
  });
  return changed ? Fragment.from(nodes) : fragment;
}

/**
 * The check of each pasted slice (`transformPasted`). The parse rules give only valid attributes.
 * The `data-pm-slice` context of the clipboard HTML can name node types with any attributes, thus the
 * check also includes the open start and the open end of the slice.
 */
export function checkPastedSlice(slice: Slice, schema: Schema, allowProtected: boolean): Slice {
  if (!validFragment(slice.content, allowProtected)) {
    return textToSlice(sliceText(slice, schema), schema);
  }
  const content = rectangularTables(slice.content);
  if (content === slice.content) return slice;
  try {
    return new Slice(content, slice.openStart, slice.openEnd);
  } catch {
    return textToSlice(sliceText(slice, schema), schema);
  }
}

const CELL_TYPES = new Set(['tableCell', 'tableHeader']);

/** True if a position is in a table cell. */
export function inTableCell($pos: ResolvedPos): boolean {
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    if (CELL_TYPES.has($pos.node(depth).type.name)) return true;
  }
  return false;
}

/**
 * Section 6.4: a cell holds one paragraph. A paste or a drop into a cell gives only inline content:
 * the inline content of each text block, with a space between the blocks and in place of each line
 * break. Thus a paste never changes the rows and the columns of the table.
 */
export function inlineSlice(slice: Slice, schema: Schema): Slice {
  const blocks: PmNode[][] = [];
  const add = (nodes: PmNode[], node: PmNode): void => {
    if (node.type.name === 'hardBreak') nodes.push(schema.text(' '));
    else nodes.push(node);
  };
  if (slice.content.firstChild?.isInline === true) {
    const nodes: PmNode[] = [];
    slice.content.forEach((node) => add(nodes, node));
    blocks.push(nodes);
  } else {
    slice.content.descendants((node) => {
      if (!node.isTextblock) return true;
      const nodes: PmNode[] = [];
      node.content.forEach((child) => add(nodes, child));
      if (nodes.length > 0) blocks.push(nodes);
      return false;
    });
  }
  const content: PmNode[] = [];
  blocks.forEach((nodes, index) => {
    if (index > 0) content.push(schema.text(' '));
    content.push(...nodes);
  });
  return content.length === 0 ? Slice.empty : new Slice(Fragment.from(content), 0, 0);
}

/** The slice for a paste: the kept slice of the last copy, the parsed HTML, or the text. */
export function pasteSlice(
  view: EditorView,
  text: string,
  html: string,
  plain: boolean,
): { slice: Slice; kept: boolean } {
  const schema = view.state.schema;
  const token = TOKEN.exec(html)?.[1] ?? null;
  const keptJson = keptSlice(token) ?? (html !== '' ? keptSliceForText(text) : null);
  if (keptJson !== null) {
    const loaded = loadKeptSlice(keptJson, schema);
    if (loaded !== null) return { slice: loaded, kept: true };
  }
  if (html.length > PASTE_HTML_LIMIT) {
    notice('editor.paste.too_large');
    return { slice: textToSlice(text, schema), kept: false };
  }
  if (pasteDropsContent(html)) notice('editor.paste.dropped');
  if (parseFromClipboard === undefined) return { slice: textToSlice(text, schema), kept: false };
  try {
    const parsed = parseFromClipboard(
      view,
      text,
      html === '' ? null : html,
      plain,
      view.state.selection.$from,
    );
    return { slice: parsed ?? Slice.empty, kept: false };
  } catch {
    // R5: a parse rule can stop the parse with an error. Paste the text/plain form.
    return { slice: textToSlice(text, schema), kept: false };
  }
}

function insertSlice(view: EditorView, slice: Slice): void {
  const tr = view.state.tr
    .replaceSelection(slice)
    .scrollIntoView()
    .setMeta('paste', true)
    .setMeta('uiEvent', 'paste');
  view.dispatch(tr);
}

export const pasteKey = new PluginKey('panelscribePaste');

export function pastePlugin(): Plugin {
  let shift = false;
  return new Plugin({
    key: pasteKey,
    props: {
      transformCopied(slice, view) {
        keepCopy(slice.toJSON(), sliceText(slice, view.state.schema));
        return slice;
      },
      transformPasted(slice, view) {
        // Raw nodes and anchors come only from the parse rules with the token of the last copy.
        return checkPastedSlice(slice, view.state.schema, true);
      },
      transformPastedHTML(html) {
        return cleanPastedHtml(html);
      },
      clipboardTextParser(text, _context, _plain, view) {
        return textToSlice(text, view.state.schema);
      },
      handleKeyDown(_view, event) {
        shift = event.shiftKey;
        return false;
      },
      handleDOMEvents: {
        paste(view, event) {
          if (!view.editable) return false;
          const data = event.clipboardData;
          if (data === null) return false;
          event.preventDefault();
          const text = data.getData('text/plain');
          const html = data.getData('text/html');
          const { slice } = pasteSlice(view, text, html, shift);
          const cell = inTableCell(view.state.selection.$from);
          const content = cell ? inlineSlice(slice, view.state.schema) : slice;
          if (content.size > 0) insertSlice(view, content);
          return true;
        },
        drop(view, event) {
          if (view.dragging) return false;
          const data = event.dataTransfer;
          if (data === null) return false;
          // A drop of files does nothing in M3 (Section 6.4).
          if (data.files.length > 0 || !view.editable) {
            event.preventDefault();
            return true;
          }
          const position = view.posAtCoords({ left: event.clientX, top: event.clientY });
          if (position === null) return false;
          event.preventDefault();
          const { slice } = pasteSlice(
            view,
            data.getData('text/plain'),
            data.getData('text/html'),
            false,
          );
          const cell = inTableCell(view.state.doc.resolve(position.pos));
          const content = cell ? inlineSlice(slice, view.state.schema) : slice;
          if (content.size === 0) return true;
          const tr = view.state.tr.replaceRange(position.pos, position.pos, content);
          view.dispatch(tr.setMeta('uiEvent', 'drop'));
          return true;
        },
      },
    },
  });
}

export const Paste = Extension.create({
  name: 'panelscribePaste',
  addProseMirrorPlugins: () => [pastePlugin()],
});
