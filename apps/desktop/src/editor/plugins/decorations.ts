// The display decorations of the editor (docs/M3-DESIGN.md Section 5.9): the numbers of the footnotes,
// the ID labels of headings, the labels of divs and the current block of focus mode.

import { Extension } from '@tiptap/core';
import type { Node as PmNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { MdAttributes } from '@panelscribe/core';

const LABEL_TYPES = new Set(['heading', 'div', 'footnoteReference', 'footnoteDefinition']);
const CURRENT_TYPES = new Set(['listItem', 'tableCell', 'tableHeader']);

function attributesOf(node: PmNode): MdAttributes | null {
  const value = node.attrs.attributes as MdAttributes | null | undefined;
  return value ?? null;
}

function labelElement(text: string, className: string): () => HTMLElement {
  return () => {
    const span = document.createElement('span');
    span.className = className;
    span.contentEditable = 'false';
    span.textContent = text;
    return span;
  };
}

/** The text of the label of a div: the ID, then the classes (`box:terms .panel`). */
export function divLabel(attributes: MdAttributes | null): string {
  if (attributes === null) return '';
  const parts: string[] = [];
  if (attributes.id !== null && attributes.id !== '') parts.push(attributes.id);
  for (const name of attributes.classes) parts.push(`.${name}`);
  return parts.join(' ');
}

/** The footnote numbers in the order of the first reference. */
export function footnoteNumbers(doc: PmNode): Map<string, number> {
  const numbers = new Map<string, number>();
  doc.descendants((node) => {
    if (node.type.name === 'footnoteReference') {
      const label = String(node.attrs.label);
      if (!numbers.has(label)) numbers.set(label, numbers.size + 1);
      return false;
    }
    return node.isBlock;
  });
  return numbers;
}

export function buildLabelDecorations(doc: PmNode): DecorationSet {
  const numbers = footnoteNumbers(doc);
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    const name = node.type.name;
    if (name === 'footnoteReference') {
      const number = numbers.get(String(node.attrs.label));
      if (number !== undefined) {
        decorations.push(Decoration.node(pos, pos + node.nodeSize, {}, { footnoteNumber: number }));
      }
      return false;
    }
    if (name === 'footnoteDefinition') {
      const number = numbers.get(String(node.attrs.label));
      decorations.push(
        Decoration.node(pos, pos + node.nodeSize, {
          'data-ps-number': number === undefined ? '–' : String(number),
        }),
      );
    } else if (name === 'heading') {
      const id = attributesOf(node)?.id;
      if (typeof id === 'string' && id !== '') {
        decorations.push(
          Decoration.widget(pos + node.nodeSize - 1, labelElement(id, 'ps-label'), {
            side: 1,
            ignoreSelection: true,
            key: `h:${id}`,
          }),
        );
      }
    } else if (name === 'div') {
      const text = divLabel(attributesOf(node));
      if (text !== '') {
        decorations.push(
          Decoration.widget(pos + 1, labelElement(text, 'ps-label ps-div-label'), {
            side: -1,
            ignoreSelection: true,
            key: `d:${text}`,
          }),
        );
      }
    }
    return !node.isTextblock;
  });
  return DecorationSet.create(doc, decorations);
}

/** True if a transaction changed a node with a label in the old or the new document. */
export function touchesLabels(tr: Transaction): boolean {
  if (!tr.docChanged) return false;
  let found = false;
  tr.steps.forEach((step, index) => {
    if (found) return;
    const before = tr.docs[index];
    const after = tr.docs[index + 1] ?? tr.doc;
    step.getMap().forEach((oldStart, oldEnd, newStart, newEnd) => {
      if (found) return;
      const check = (doc: PmNode | undefined, from: number, to: number) => {
        if (doc === undefined) return;
        const end = Math.min(Math.max(to, from + 1), doc.content.size);
        const start = Math.min(from, end);
        doc.nodesBetween(start, end, (node) => {
          if (LABEL_TYPES.has(node.type.name)) found = true;
          return !found;
        });
      };
      check(before, oldStart, oldEnd);
      check(after, newStart, newEnd);
    });
  });
  return found;
}

export const labelKey = new PluginKey<DecorationSet>('panelscribeLabels');

export function labelPlugin(): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: labelKey,
    state: {
      init: (_config, state) => buildLabelDecorations(state.doc),
      apply: (tr, value, _old, state) => {
        if (tr.getMeta(labelKey) === 'rebuild' || touchesLabels(tr)) {
          return buildLabelDecorations(state.doc);
        }
        return tr.docChanged ? value.map(tr.mapping, tr.doc) : value;
      },
    },
    props: {
      decorations: (state) => labelKey.getState(state),
    },
  });
}

/** The block of focus mode that contains the cursor (Section 5.7). */
export function currentBlockRange(state: EditorState): { from: number; to: number } | null {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth);
    if (depth === 1 || CURRENT_TYPES.has(node.type.name)) {
      const from = $from.before(depth);
      return { from, to: from + node.nodeSize };
    }
  }
  return null;
}

export const currentKey = new PluginKey('panelscribeCurrent');

export function currentPlugin(): Plugin {
  return new Plugin({
    key: currentKey,
    props: {
      decorations(state) {
        const range = currentBlockRange(state);
        if (range === null) return DecorationSet.empty;
        return DecorationSet.create(state.doc, [
          Decoration.node(range.from, range.to, { class: 'ps-current' }),
        ]);
      },
    },
  });
}

export const Labels = Extension.create({
  name: 'panelscribeLabels',
  addProseMirrorPlugins: () => [labelPlugin(), currentPlugin()],
});
