// The spelling marks of the editor (docs/M3-DESIGN.md Sections 10.5 and 10.7).

import { Extension } from '@tiptap/core';
import type { Node as PmNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import type { SpellingLanguage } from '../../platform/types';
import type { SpellingService } from './service';
import { blockWords, isCheckedBlock, type WordRange } from './words';

export const CHANGE_DELAY_MS = 300;
export const TYPING_DELAY_MS = 1000;
export const GROUP_BLOCKS = 50;

export interface SpellingConfig {
  service: SpellingService;
  language: SpellingLanguage;
  /** The number of marked words after each change of the marks. */
  onCount(count: number): void;
}

let config: SpellingConfig | null = null;

/** The editor component sets the service and the language of the open file. */
export function setSpellingConfig(next: SpellingConfig | null): void {
  config = next;
}

interface Range {
  from: number;
  to: number;
}

export interface SpellingState {
  decorations: DecorationSet;
  /** The changed ranges that wait for a check. */
  dirty: Range[];
  /** The ranges of the check that runs now. A change during the check puts them back to dirty. */
  checking: Range[];
  /** True if each block waits for a check (open, load, change of the language or the dictionary). */
  full: boolean;
  /** The time of the last change of the text. */
  changedAt: number;
}

type SpellingMeta =
  | { type: 'full' }
  | { type: 'set'; ranges: Range[]; decorations: Decoration[]; doc: PmNode }
  | { type: 'clear' }
  /** The view takes ranges for a check. */
  | { type: 'take'; ranges: Range[] }
  /** The check stopped because the text changed: the ranges wait again. */
  | { type: 'requeue' }
  | { type: 'dirty'; ranges: Range[] };

export const spellingKey = new PluginKey<SpellingState>('panelscribeSpelling');

function changed(tr: Transaction): Range[] {
  const ranges: Range[] = [];
  tr.mapping.maps.forEach((map, index) => {
    map.forEach((_oldStart, _oldEnd, newStart, newEnd) => {
      const mapping = tr.mapping.slice(index + 1);
      ranges.push({ from: mapping.map(newStart, -1), to: mapping.map(newEnd, 1) });
    });
  });
  return ranges;
}

function apply(tr: Transaction, value: SpellingState): SpellingState {
  const meta = tr.getMeta(spellingKey) as SpellingMeta | undefined;
  if (meta?.type === 'clear') {
    return { ...value, decorations: DecorationSet.empty, dirty: [], checking: [], full: false };
  }
  if (meta?.type === 'full') return { ...value, full: true, dirty: [], checking: [] };
  if (meta?.type === 'take') return { ...value, dirty: [], checking: meta.ranges, full: false };
  if (meta?.type === 'requeue') {
    return { ...value, dirty: [...value.dirty, ...value.checking], checking: [] };
  }
  if (meta?.type === 'dirty') return { ...value, dirty: [...value.dirty, ...meta.ranges] };
  let next = value;
  if (tr.docChanged) {
    const map = (range: Range) => ({
      from: tr.mapping.map(range.from, -1),
      to: tr.mapping.map(range.to, 1),
    });
    next = {
      decorations: value.decorations.map(tr.mapping, tr.doc),
      dirty: [...value.dirty.map(map), ...changed(tr)],
      checking: value.checking.map(map),
      full: value.full,
      changedAt: Date.now(),
    };
  }
  if (meta?.type === 'set' && meta.doc === tr.before) {
    let decorations = next.decorations;
    for (const range of meta.ranges)
      decorations = decorations.remove(decorations.find(range.from, range.to));
    decorations = decorations.add(tr.doc, meta.decorations);
    next = { ...next, decorations };
  }
  return next;
}

/** The text blocks in a range of the document. */
function blocksIn(doc: PmNode, ranges: readonly Range[]): { node: PmNode; pos: number }[] {
  const seen = new Set<number>();
  const blocks: { node: PmNode; pos: number }[] = [];
  for (const range of ranges) {
    const from = Math.max(0, Math.min(range.from, doc.content.size));
    const to = Math.max(from, Math.min(range.to, doc.content.size));
    doc.nodesBetween(from, to === from ? Math.min(from + 1, doc.content.size) : to, (node, pos) => {
      if (node.isTextblock) {
        if (isCheckedBlock(node) && !seen.has(pos)) {
          seen.add(pos);
          blocks.push({ node, pos });
        }
        return false;
      }
      return true;
    });
  }
  return blocks;
}

function allBlocks(doc: PmNode): { node: PmNode; pos: number }[] {
  const blocks: { node: PmNode; pos: number }[] = [];
  doc.descendants((node, pos) => {
    if (node.isTextblock) {
      if (isCheckedBlock(node)) blocks.push({ node, pos });
      return false;
    }
    return true;
  });
  return blocks;
}

function idle(callback: () => void): void {
  const request = (globalThis as { requestIdleCallback?: (run: () => void) => number })
    .requestIdleCallback;
  if (typeof request === 'function') request(callback);
  else setTimeout(callback, 0);
}

/** The view part: it runs the checks and dispatches the marks. */
class SpellingView {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  private destroyed = false;

  constructor(private readonly view: EditorView) {
    this.schedule(0);
  }

  update(view: EditorView, previous: EditorState): void {
    const state = spellingKey.getState(view.state);
    const before = spellingKey.getState(previous);
    if (state === undefined) return;
    if (state.decorations !== before?.decorations) {
      config?.onCount(state.decorations.find().length);
    }
    if (state.full || state.dirty.length > 0) this.schedule(state.full ? 0 : CHANGE_DELAY_MS);
  }

  private schedule(delay: number): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.run();
    }, delay);
  }

  private async run(): Promise<void> {
    if (this.running || this.destroyed || config === null) return;
    const current = config;
    const state = spellingKey.getState(this.view.state);
    if (state === undefined) return;
    this.running = true;
    try {
      if (state.full) {
        this.view.dispatch(this.view.state.tr.setMeta(spellingKey, { type: 'clear' }));
        await this.checkGroups(allBlocks(this.view.state.doc), current);
      } else if (state.dirty.length > 0) {
        const blocks = blocksIn(this.view.state.doc, state.dirty);
        await this.checkBlocks(blocks, current);
      }
    } finally {
      this.running = false;
    }
  }

  private async checkGroups(
    blocks: { node: PmNode; pos: number }[],
    current: SpellingConfig,
  ): Promise<void> {
    for (let start = 0; start < blocks.length; start += GROUP_BLOCKS) {
      if (this.destroyed) return;
      await new Promise<void>((resolve) => idle(resolve));
      const ok = await this.checkBlocks(blocks.slice(start, start + GROUP_BLOCKS), current);
      if (!ok) return;
    }
  }

  /** Check the blocks and set their marks. False if the document changed during the check. */
  private async checkBlocks(
    blocks: { node: PmNode; pos: number }[],
    current: SpellingConfig,
  ): Promise<boolean> {
    if (blocks.length === 0) return true;
    const doc = this.view.state.doc;
    const ranges = blocks.map((block) => ({
      from: block.pos,
      to: block.pos + block.node.nodeSize,
    }));
    this.view.dispatch(this.view.state.tr.setMeta(spellingKey, { type: 'take', ranges }));
    const words: WordRange[] = [];
    for (const block of blocks) words.push(...blockWords(block.node, block.pos));
    const unknown = await current.service.unknownWords(
      current.language,
      words.map((range) => range.word),
    );
    if (this.destroyed || config !== current) return false;
    if (this.view.state.doc !== doc) {
      // The text changed during the check: the blocks wait for the next check.
      this.view.dispatch(this.view.state.tr.setMeta(spellingKey, { type: 'requeue' }));
      return false;
    }
    const spelling = spellingKey.getState(this.view.state);
    const typing = spelling !== undefined && Date.now() - spelling.changedAt < TYPING_DELAY_MS;
    const head = this.view.state.selection.head;
    let deferred = false;
    const decorations: Decoration[] = [];
    for (const range of words) {
      if (!unknown.has(range.word)) continue;
      // SP10: no mark on the word at the cursor while the user types it.
      if (typing && head >= range.start && head <= range.end) {
        deferred = true;
        continue;
      }
      decorations.push(
        Decoration.inline(range.start, range.end, { class: 'ps-spelling' }, { word: range.word }),
      );
    }
    this.view.dispatch(
      this.view.state.tr.setMeta(spellingKey, { type: 'set', ranges, decorations, doc }),
    );
    if (deferred) {
      this.view.dispatch(this.view.state.tr.setMeta(spellingKey, { type: 'dirty', ranges }));
      this.schedule(TYPING_DELAY_MS);
    }
    return true;
  }

  destroy(): void {
    this.destroyed = true;
    if (this.timer !== null) clearTimeout(this.timer);
  }
}

export function spellingPlugin(): Plugin<SpellingState> {
  return new Plugin<SpellingState>({
    key: spellingKey,
    state: {
      init: () => ({
        decorations: DecorationSet.empty,
        dirty: [],
        checking: [],
        full: true,
        changedAt: 0,
      }),
      apply: (tr, value) => apply(tr, value),
    },
    props: {
      decorations: (state) => spellingKey.getState(state)?.decorations,
    },
    view: (view) => new SpellingView(view),
  });
}

/** Check each block again (a new file, a new language or a new project dictionary). */
export function recheckSpelling(view: EditorView): void {
  view.dispatch(
    view.state.tr.setMeta(spellingKey, { type: 'full' }).setMeta('addToHistory', false),
  );
}

/** The marked word at a position, or null. */
export function markedWordAt(
  state: EditorState,
  pos: number,
): { from: number; to: number; word: string } | null {
  const decorations = spellingKey.getState(state)?.decorations.find(pos, pos) ?? [];
  const found = decorations[0];
  if (found === undefined) return null;
  return {
    from: found.from,
    to: found.to,
    word: String((found.spec as { word?: string }).word ?? ''),
  };
}

/** The first marked word after a position, then from the start of the document. */
export function nextMarkedWord(
  state: EditorState,
  pos: number,
): { from: number; to: number; word: string } | null {
  const all = spellingKey.getState(state)?.decorations.find() ?? [];
  if (all.length === 0) return null;
  const sorted = [...all].sort((a, b) => a.from - b.from);
  const next = sorted.find((item) => item.from > pos) ?? sorted[0];
  if (next === undefined) return null;
  return {
    from: next.from,
    to: next.to,
    word: String((next.spec as { word?: string }).word ?? ''),
  };
}

export const Spelling = Extension.create({
  name: 'panelscribeSpelling',
  addProseMirrorPlugins: () => [spellingPlugin()],
});
