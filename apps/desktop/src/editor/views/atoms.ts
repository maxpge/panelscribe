// The DOM node views of the atoms (docs/M3-DESIGN.md Sections 5.9 and 6.3).
//
// The node views are plain DOM node views, not React node views. Each root has
// contenteditable="false" and spellcheck="false". The content comes from the attributes with
// textContent and createElement. No attribute value goes into innerHTML (rule S2).

import type { Node as PmNode } from '@tiptap/pm/model';
import type { Decoration, NodeView } from '@tiptap/pm/view';
import type {
  MdAttributes,
  MdCitationItem,
  RawBlockReason,
  RawInlineReason,
} from '@panelscribe/core';
import { t, type TextKey } from '../../text';
import { cancelKatexWait, katexIfReady, renderMath } from './math';
import { atomLabels } from './labels';

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  node.setAttribute('contenteditable', 'false');
  node.setAttribute('spellcheck', 'false');
  return node;
}

/** The text of a citation chip: the keys, in brackets for a bracketed group. */
export function citationChipText(mode: unknown, items: readonly MdCitationItem[]): string {
  const keys = items.map((item) => {
    const label = atomLabels.label(item.kind, item.key);
    const text = label ?? item.key;
    return item.suppressAuthor ? `-${text}` : text;
  });
  if (mode === 'textual') {
    const [first, ...rest] = keys;
    return rest.length === 0 ? (first ?? '') : `${first ?? ''} [${rest.join('; ')}]`;
  }
  return `[${keys.join('; ')}]`;
}

/** The base of the atom node views: re-render on a change of the attributes. */
abstract class AtomView implements NodeView {
  dom: HTMLElement;
  protected node: PmNode;

  constructor(node: PmNode, dom: HTMLElement) {
    this.node = node;
    this.dom = dom;
  }

  update(node: PmNode, decorations: readonly Decoration[]): boolean {
    if (node.type !== this.node.type) return false;
    const changed = node.attrs !== this.node.attrs && !sameAttrs(node, this.node);
    this.node = node;
    if (changed) this.render();
    this.decorate(decorations);
    return true;
  }

  ignoreMutation(): boolean {
    return true;
  }

  stopEvent(): boolean {
    return false;
  }

  abstract render(): void;

  protected decorate(_decorations: readonly Decoration[]): void {}
}

function sameAttrs(a: PmNode, b: PmNode): boolean {
  return JSON.stringify(a.attrs) === JSON.stringify(b.attrs);
}

export class CitationView extends AtomView {
  private readonly unsubscribe: () => void;

  constructor(node: PmNode) {
    super(node, element('span', 'ps-atom ps-citation'));
    this.render();
    this.unsubscribe = atomLabels.subscribe(() => this.render());
  }

  render(): void {
    const items = (this.node.attrs.items ?? []) as MdCitationItem[];
    const reference = items.length > 0 && items.every((item) => item.kind === 'reference');
    this.dom.classList.toggle('ps-citation--reference', reference);
    this.dom.classList.toggle(
      'ps-unknown',
      items.some((item) => !atomLabels.isKnown(item.kind, item.key)),
    );
    this.dom.textContent = citationChipText(this.node.attrs.mode, items);
  }

  destroy(): void {
    this.unsubscribe();
  }
}

export class MathView extends AtomView {
  private readonly display: boolean;
  private readonly body: HTMLElement;
  private readonly label: HTMLElement | null;
  private readonly onReady = (): void => this.render();

  constructor(node: PmNode, display: boolean) {
    super(node, element('span', display ? 'ps-atom ps-math ps-display-math' : 'ps-atom ps-math'));
    this.display = display;
    this.body = document.createElement('span');
    this.body.className = 'ps-math-body';
    this.dom.append(this.body);
    this.label = display ? document.createElement('span') : null;
    if (this.label !== null) {
      this.label.className = 'ps-math-label';
      this.dom.append(this.label);
    }
    this.render();
  }

  render(): void {
    const latex = typeof this.node.attrs.latex === 'string' ? this.node.attrs.latex : '';
    const katex = katexIfReady(this.onReady);
    const result = renderMath(this.body, latex, this.display, katex);
    this.dom.classList.toggle('ps-math--error', result === 'error');
    if (result === 'error') this.dom.title = t('atom.math_error');
    else this.dom.removeAttribute('title');
    if (this.label !== null) {
      const attributes = this.node.attrs.attributes as MdAttributes | null;
      this.label.textContent = attributes?.id ?? '';
    }
  }

  destroy(): void {
    cancelKatexWait(this.onReady);
  }
}

export class FootnoteReferenceView extends AtomView {
  private number: number | null = null;

  constructor(node: PmNode, decorations: readonly Decoration[]) {
    super(node, element('sup', 'ps-atom ps-footnote-ref'));
    this.decorate(decorations);
    this.render();
  }

  render(): void {
    const label = typeof this.node.attrs.label === 'string' ? this.node.attrs.label : '';
    // ARIA 1.2 does not permit a name on the role superscript of <sup>. The name goes on an inner
    // element with the role of a note reference.
    const reference = document.createElement('span');
    reference.setAttribute('role', 'doc-noteref');
    reference.setAttribute('aria-label', t('atom.footnote_reference', { label }));
    reference.textContent = this.number === null ? label : String(this.number);
    this.dom.replaceChildren(reference);
  }

  protected override decorate(decorations: readonly Decoration[]): void {
    let number: number | null = null;
    for (const decoration of decorations) {
      const spec = decoration.spec as { footnoteNumber?: number };
      if (typeof spec.footnoteNumber === 'number') number = spec.footnoteNumber;
    }
    if (number !== this.number) {
      this.number = number;
      this.render();
    }
  }
}

/** The catalog text for each reason of a raw node. The user sees a text, not the reason code. */
const RAW_KINDS: Record<RawBlockReason | RawInlineReason, TextKey> = {
  'atx-heading-level': 'atom.raw_kind.atx_heading_level',
  'definition-list': 'atom.raw_kind.definition_list',
  'fenced-code-attributes': 'atom.raw_kind.fenced_code_attributes',
  'fenced-div': 'atom.raw_kind.fenced_div',
  'footnote-definition': 'atom.raw_kind.footnote_definition',
  'html-block': 'atom.raw_kind.html_block',
  'line-block': 'atom.raw_kind.line_block',
  'list-marker': 'atom.raw_kind.list_marker',
  'pandoc-table': 'atom.raw_kind.pandoc_table',
  'pipe-table-shape': 'atom.raw_kind.pipe_table_shape',
  'reference-definition': 'atom.raw_kind.reference_definition',
  'table-caption': 'atom.raw_kind.table_caption',
  'tex-block': 'atom.raw_kind.tex_block',
  'title-block': 'atom.raw_kind.title_block',
  'yaml-block': 'atom.raw_kind.yaml_block',
  attributes: 'atom.raw_kind.attributes',
  'bracketed-span': 'atom.raw_kind.bracketed_span',
  'heading-attributes': 'atom.raw_kind.heading_attributes',
  'html-inline': 'atom.raw_kind.html_inline',
  image: 'atom.raw_kind.image',
  'inline-note': 'atom.raw_kind.inline_note',
  'math-attributes': 'atom.raw_kind.math_attributes',
  'reference-link': 'atom.raw_kind.reference_link',
  strikeout: 'atom.raw_kind.strikeout',
  subscript: 'atom.raw_kind.subscript',
  superscript: 'atom.raw_kind.superscript',
  'task-marker': 'atom.raw_kind.task_marker',
  'tex-inline': 'atom.raw_kind.tex_inline',
};

/** The title of a raw node. A reason that the catalog does not know gives the general text. */
export function rawTitle(reason: unknown): string {
  const key = Object.hasOwn(RAW_KINDS, String(reason))
    ? RAW_KINDS[String(reason) as keyof typeof RAW_KINDS]
    : undefined;
  return key === undefined ? t('atom.raw_reason') : t('atom.raw_reason_known', { kind: t(key) });
}

export class RawInlineView extends AtomView {
  constructor(node: PmNode) {
    super(node, element('code', 'ps-atom ps-raw'));
    this.render();
  }

  render(): void {
    const value = typeof this.node.attrs.value === 'string' ? this.node.attrs.value : '';
    this.dom.textContent = value;
    this.dom.title = rawTitle(this.node.attrs.reason);
  }
}

export class RawBlockView extends AtomView {
  constructor(node: PmNode) {
    super(node, element('div', 'ps-raw-block'));
    this.render();
  }

  render(): void {
    const label = document.createElement('span');
    label.className = 'ps-raw-label';
    label.textContent = t('atom.raw');
    const pre = document.createElement('pre');
    pre.className = 'ps-raw';
    pre.textContent = typeof this.node.attrs.value === 'string' ? this.node.attrs.value : '';
    this.dom.replaceChildren(label, pre);
    this.dom.title = rawTitle(this.node.attrs.reason);
  }
}

/** The plain text of a comment: the text of its inline JSON nodes. */
export function commentText(content: unknown): string {
  if (!Array.isArray(content)) return '';
  const parts: string[] = [];
  const stack: unknown[] = [...content].reverse();
  for (let item = stack.pop(); item !== undefined; item = stack.pop()) {
    if (typeof item !== 'object' || item === null) continue;
    const json = item as { type?: unknown; text?: unknown; attrs?: Record<string, unknown> };
    if (json.type === 'text' && typeof json.text === 'string') parts.push(json.text);
    else if (json.type === 'hardBreak') parts.push(' ');
    else if (json.attrs && typeof json.attrs.latex === 'string') parts.push(json.attrs.latex);
  }
  return parts.join('').slice(0, 500);
}

function keyValue(attributes: MdAttributes | null, key: string): string {
  return attributes?.keyValues.find(([name]) => name === key)?.[1] ?? '';
}

export class AnchorView extends AtomView {
  constructor(node: PmNode) {
    super(node, element('span', `ps-atom ps-anchor ps-anchor--${node.type.name}`));
    this.dom.setAttribute('role', 'img');
    this.render();
  }

  render(): void {
    const attributes = (this.node.attrs.attributes ?? null) as MdAttributes | null;
    const id = attributes?.id ?? '';
    let name: string;
    if (this.node.type.name === 'spanAnchor') {
      name = t('atom.span_anchor', { id });
    } else if (this.node.type.name === 'commentStart') {
      name = t('atom.comment_start', {
        author: keyValue(attributes, 'author'),
        text: commentText(this.node.attrs.content),
      });
    } else {
      name = t('atom.comment_end', { id });
    }
    this.dom.setAttribute('aria-label', name);
    this.dom.title = name;
  }
}
