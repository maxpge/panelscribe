// The label index of a project (docs/M3-DESIGN.md Section 7.9, "Label index").
//
// The index keeps the labels and the word count of each Markdown file of `sections/` and `results/`.
// The "@" picker, the navigator and the dashboard of M8 use it. The index worker reads the files, one
// request at a time. The open files update the index from their save results.

import {
  isAdapterError,
  makeIssue,
  type LabelOccurrence,
  type ManuscriptWordCount,
  type ValidationIssue,
} from '@panelscribe/core';
import type { DesktopAdapter } from '../../platform/types';
import { WORKER_LIMITS } from '../worker/protocol';
import type { WorkerClient } from '../worker/client';

/** The folders with Markdown files that the index reads. */
export const INDEXED_FOLDERS = ['sections', 'results'] as const;

export interface IndexEntry {
  labels: LabelOccurrence[];
  words: ManuscriptWordCount;
}

/** True for a path of a Markdown file that the index reads. */
export function isIndexedPath(path: string): boolean {
  const slash = path.indexOf('/');
  if (slash < 0 || path.indexOf('/', slash + 1) >= 0) return false;
  const folder = path.slice(0, slash);
  return (INDEXED_FOLDERS as readonly string[]).includes(folder) && path.endsWith('.md');
}

export class LabelIndex {
  private readonly entries = new Map<string, IndexEntry>();
  private readonly failed = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private queue: Promise<void> = Promise.resolve();
  private generation = 0;
  private disposed = false;

  constructor(
    private readonly adapter: DesktopAdapter,
    private readonly sessionId: string,
    private readonly worker: WorkerClient,
  ) {}

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private changed(): void {
    for (const listener of [...this.listeners]) listener();
  }

  /** Read all files of the indexed folders again. `projectRoot` is necessary to list the folders. */
  rebuild(projectRoot: string | null): Promise<void> {
    const generation = ++this.generation;
    return this.enqueue(async () => {
      if (projectRoot === null || this.adapter.listProjectDir === undefined) return;
      const paths: string[] = [];
      for (const folder of INDEXED_FOLDERS) {
        let names: string[] | null;
        try {
          names = await this.adapter.listProjectDir(projectRoot, folder);
        } catch {
          names = null;
        }
        for (const name of names ?? []) {
          const path = `${folder}/${name}`;
          if (isIndexedPath(path)) paths.push(path);
        }
      }
      const known = new Set(paths);
      for (const path of [...this.entries.keys()]) {
        if (!known.has(path)) this.entries.delete(path);
      }
      for (const path of paths) {
        if (this.disposed || generation !== this.generation) return;
        await this.read(path);
      }
      this.changed();
    });
  }

  private enqueue(task: () => Promise<void>): Promise<void> {
    const result = this.queue.then(task, task);
    this.queue = result.catch(() => undefined);
    return result;
  }

  /** Read one file again (a `filesChanged` event or a recheck). */
  update(path: string): Promise<void> {
    if (!isIndexedPath(path)) return Promise.resolve();
    return this.enqueue(async () => {
      await this.read(path);
      this.changed();
    });
  }

  /** A file is not on the disk now. */
  remove(path: string): void {
    const had = this.entries.delete(path) || this.failed.delete(path);
    if (had) this.changed();
  }

  /** The open file gives its facts after a save or an open. */
  set(path: string, entry: IndexEntry): void {
    if (!isIndexedPath(path)) return;
    this.entries.set(path, entry);
    this.failed.delete(path);
    this.changed();
  }

  private async read(path: string): Promise<void> {
    if (this.disposed) return;
    let text: string;
    try {
      const file = await this.adapter.readProjectText(this.sessionId, path);
      text = file.text;
    } catch (error) {
      if (isAdapterError(error) && error.code === 'path.not_found') this.entries.delete(path);
      return;
    }
    if (text.length > WORKER_LIMITS.textBytes) {
      this.failed.add(path);
      this.entries.delete(path);
      return;
    }
    try {
      const result = await this.worker.request({ type: 'labels', path, text });
      this.entries.set(path, { labels: result.labels, words: result.words });
      this.failed.delete(path);
    } catch {
      // A file over the time limit has no labels. The problem list shows one warning.
      this.failed.add(path);
      this.entries.delete(path);
    }
  }

  /** Wait until the queued reads end. */
  idle(): Promise<void> {
    return this.queue;
  }

  entry(path: string): IndexEntry | undefined {
    return this.entries.get(path);
  }

  paths(): string[] {
    return [...this.entries.keys()];
  }

  /** The labels of all files, with no label of an unused footnote. */
  labels(): { path: string; label: LabelOccurrence }[] {
    const result: { path: string; label: LabelOccurrence }[] = [];
    for (const [path, entry] of this.entries) {
      for (const label of entry.labels) {
        if (!label.inUnusedFootnote) result.push({ path, label });
      }
    }
    return result;
  }

  words(): Map<string, ManuscriptWordCount> {
    const result = new Map<string, ManuscriptWordCount>();
    for (const [path, entry] of this.entries) result.set(path, entry.words);
    return result;
  }

  /** One warning for each file over the time limit. */
  problems(): ValidationIssue[] {
    return [...this.failed].map((path) =>
      makeIssue('editor.labels_time_limit', 'warning', path, 'editor.problem.labels_time_limit'),
    );
  }

  dispose(): void {
    this.disposed = true;
    this.generation += 1;
    this.listeners.clear();
  }
}
