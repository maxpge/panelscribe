// Citations and raw nodes in source order (docs/M2-DESIGN.md Section 6.4).
//
// The walks use explicit stacks, not recursion. Labels are keys of a `Map`, never of a plain object (S4).

import { findReservedPrefix } from '../ids.js';
import { parseBody } from './parse.js';
import type {
  CitationOccurrence,
  MdBlock,
  MdCitationGroup,
  MdFootnoteDefinition,
  MdInline,
  MdRoot,
  RawNodeOccurrence,
} from './types.js';

type AnyNode = MdRoot | MdBlock | MdInline | { type: string; children?: unknown[] };

interface Frame {
  nodes: readonly AnyNode[];
  index: number;
  inFootnote: boolean;
  /** True in a footnote definition that the walk visits at its place: it has no reference. */
  unused: boolean;
}

function childrenOf(node: AnyNode): AnyNode[] | null {
  const children = (node as { children?: unknown }).children;
  return Array.isArray(children) ? (children as AnyNode[]) : null;
}

/**
 * Visit each node in document order: depth first, children in order. If `visit` gives a list of
 * blocks, the walk visits them next (a footnote definition at its first reference, rule F2).
 * The walk does not visit the definitions of `skipped` at their place.
 */
function walk(
  root: MdRoot,
  skipped: ReadonlySet<MdFootnoteDefinition>,
  visit: (node: AnyNode, inFootnote: boolean, unused: boolean) => readonly AnyNode[] | null,
): void {
  const stack: Frame[] = [{ nodes: root.children, index: 0, inFootnote: false, unused: false }];
  while (stack.length > 0) {
    const frame = stack[stack.length - 1];
    if (frame === undefined) break;
    const node = frame.nodes[frame.index];
    if (node === undefined) {
      stack.pop();
      continue;
    }
    frame.index += 1;
    const inserted = visit(node, frame.inFootnote, frame.unused);
    if (inserted !== null) {
      stack.push({ nodes: inserted, index: 0, inFootnote: true, unused: false });
      continue;
    }
    if (node.type === 'footnoteDefinition' && skipped.has(node as MdFootnoteDefinition)) continue;
    const children = childrenOf(node);
    if (children === null) continue;
    // The walk visits a referenced definition at its reference. Thus a definition here is unused.
    stack.push({
      nodes: children,
      index: 0,
      inFootnote: frame.inFootnote || node.type === 'footnoteDefinition',
      unused: frame.unused || node.type === 'footnoteDefinition',
    });
  }
}

/** The last definition of each label, and the definitions that a reference outside a note finds. */
function referencedDefinitions(root: MdRoot): Map<string, MdFootnoteDefinition> {
  const last = new Map<string, MdFootnoteDefinition>();
  const labels = new Set<string>();
  const stack: { node: AnyNode; inFootnote: boolean }[] = [{ node: root, inFootnote: false }];
  while (stack.length > 0) {
    const item = stack.pop();
    if (item === undefined) break;
    const { node } = item;
    if (node.type === 'footnoteDefinition')
      last.set((node as MdFootnoteDefinition).label, node as MdFootnoteDefinition);
    if (node.type === 'footnoteReference' && !item.inFootnote)
      labels.add((node as { label: string }).label);
    const children = childrenOf(node);
    if (children === null) continue;
    const inFootnote = item.inFootnote || node.type === 'footnoteDefinition';
    for (const child of children) stack.push({ node: child, inFootnote });
  }
  const referenced = new Map<string, MdFootnoteDefinition>();
  for (const label of labels) {
    const definition = last.get(label);
    if (definition !== undefined) referenced.set(label, definition);
  }
  return referenced;
}

/**
 * List the citation items and reference items in source order. The items of a footnote definition
 * come at the place of its first reference (rules F2 and F6).
 */
export function listCitationItems(root: MdRoot): CitationOccurrence[] {
  const referenced = referencedDefinitions(root);
  const visited = new Set<MdFootnoteDefinition>();
  const occurrences: CitationOccurrence[] = [];
  let groupIndex = 0;
  walk(root, new Set(referenced.values()), (node, inFootnote, unused) => {
    if (node.type === 'footnoteReference' && !inFootnote) {
      const definition = referenced.get((node as { label: string }).label);
      if (definition !== undefined && !visited.has(definition)) {
        visited.add(definition);
        return definition.children;
      }
      return null;
    }
    if (node.type !== 'citationGroup') return null;
    const groups: { group: MdCitationGroup; inAffix: boolean }[] = [
      { group: node as MdCitationGroup, inAffix: false },
    ];
    for (let at = 0; at < groups.length; at += 1) {
      const entry = groups[at];
      if (entry === undefined) break;
      addGroup(entry.group, entry.inAffix, inFootnote, unused);
      for (const item of entry.group.items) {
        for (const affix of [item.prefix, item.suffix]) {
          for (const nested of affixGroups(affix)) groups.push({ group: nested, inAffix: true });
        }
      }
    }
    return null;
  });
  return occurrences;

  function addGroup(
    group: MdCitationGroup,
    inAffix: boolean,
    inFootnote: boolean,
    unused: boolean,
  ): void {
    group.items.forEach((item, itemIndex) => {
      const occurrence: CitationOccurrence = {
        key: item.key,
        kind: findReservedPrefix(item.key) === null ? 'citation' : 'reference',
        mode: group.mode,
        suppressAuthor: item.suppressAuthor,
        authorInText: group.mode === 'textual' && itemIndex === 0,
        groupIndex,
        itemIndex,
        groupSize: group.items.length,
        prefix: item.prefix,
        suffix: item.suffix,
        inFootnote,
        inUnusedFootnote: unused,
        inAffix,
      };
      if (group.position !== undefined) occurrence.position = group.position;
      occurrences.push(occurrence);
    });
    groupIndex += 1;
  }
}

/**
 * The textual citation groups in the text of a prefix or a suffix, in order. Pandoc reads the
 * affix as inline Markdown. The parse puts "x " before the affix, thus the affix is not at the
 * start of a block.
 */
function affixGroups(affix: string): MdCitationGroup[] {
  if (!affix.includes('@')) return [];
  const first = parseBody(`x ${affix}`).children[0];
  if (first?.type !== 'paragraph') return [];
  const result: MdCitationGroup[] = [];
  const stack: AnyNode[] = [...first.children].reverse();
  while (stack.length > 0) {
    const node = stack.pop();
    if (node === undefined) break;
    if (node.type === 'citationGroup') {
      const group = node as MdCitationGroup;
      const copy: MdCitationGroup = { type: 'citationGroup', mode: group.mode, items: group.items };
      result.push(copy);
      continue;
    }
    const children = childrenOf(node);
    if (children !== null)
      for (let at = children.length - 1; at >= 0; at -= 1) stack.push(children[at]!);
  }
  return result;
}

/** List the raw nodes in source order. */
export function listRawNodeItems(root: MdRoot): RawNodeOccurrence[] {
  const occurrences: RawNodeOccurrence[] = [];
  const stack: AnyNode[] = [root];
  while (stack.length > 0) {
    const node = stack.pop();
    if (node === undefined) break;
    if (node.type === 'rawBlock' || node.type === 'rawInline') {
      const raw = node as
        Extract<MdBlock, { type: 'rawBlock' }> | Extract<MdInline, { type: 'rawInline' }>;
      const occurrence: RawNodeOccurrence = {
        kind: raw.type === 'rawBlock' ? 'block' : 'inline',
        reason: raw.reason,
        value: raw.value,
      };
      if (raw.position !== undefined) occurrence.position = raw.position;
      occurrences.push(occurrence);
    }
    const children = childrenOf(node);
    if (children === null) continue;
    for (let index = children.length - 1; index >= 0; index -= 1) {
      const child = children[index];
      if (child !== undefined) stack.push(child);
    }
  }
  return occurrences;
}
