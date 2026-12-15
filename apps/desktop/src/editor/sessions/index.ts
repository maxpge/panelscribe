// The sessions module of the editor (docs/M3-DESIGN.md Sections 7 and 14.3).
//
// Part B loads this module with import() at the open of a project. The module has no static import of
// Tiptap, ProseMirror, KaTeX or the editor chunk. The editor chunk gives the document functions with
// setDocumentHost() when the first file opens in a view.

import {
  PROJECT_DICTIONARY_FILE,
  type ManuscriptWordCount,
  type ProjectEvent,
} from '@panelscribe/core';
import '../../text/editor';
import type { DesktopAdapter } from '../../platform/types';
import type { EditorFileRef, EditorSessions, SaveState } from '../types';
import { createMarkdownWorker, WorkerClient, type WorkerLike } from '../worker/client';
import { WORKER_LIMITS } from '../worker/protocol';
import { disposeSpellingService, findSpellingService } from '../spelling/service';
import { LabelIndex, isIndexedPath } from './label-index';
import { FileSession } from './save/file-session';
import type { BlockPlace, DocumentHost } from './save/host';

export { FileSession, SAVE_TIMING } from './save/file-session';
export type { FileSessionEvent, FileBase } from './save/file-session';
export type { BlockPlace, DocumentHost } from './save/host';
export { LabelIndex, isIndexedPath } from './label-index';

/** The maximum number of kept editor states with no unsaved changes (Section 7.8). */
export const MAX_KEPT_CLEAN_STATES = 5;

let documentHost: DocumentHost | null = null;

/** The editor chunk calls this one time, before the first open of a file in a view. */
export function setDocumentHost(host: DocumentHost): void {
  documentHost = host;
}

export interface SessionsOptions {
  /** The project root, to list `sections/` and `results/` for the label index. Null: no list. */
  projectRoot?: string | null;
  /** For tests: the factory of the two workers. */
  workerFactory?: () => WorkerLike;
  /** For tests: the time limit of a worker request. */
  timeLimitMs?: number;
  /** For tests: no listeners on the window and the document. */
  noWindowEvents?: boolean;
}

/** The sessions of one project session, with the internal functions of the editor. */
export class ProjectSessions implements EditorSessions {
  readonly sessionId: string;
  readonly adapter: DesktopAdapter;
  readonly editorWorker: WorkerClient;
  readonly indexWorker: WorkerClient;
  readonly labelIndex: LabelIndex;
  private readonly files = new Map<string, FileSession>();
  private readonly inView = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private unsubscribeEvents: (() => Promise<void>) | null = null;
  private readonly removeWindowListeners: (() => void)[] = [];
  private projectRoot: string | null;
  private disposed = false;
  private notifyQueued = false;

  constructor(adapter: DesktopAdapter, sessionId: string, options: SessionsOptions = {}) {
    this.adapter = adapter;
    this.sessionId = sessionId;
    this.projectRoot = options.projectRoot ?? null;
    const factory = options.workerFactory ?? createMarkdownWorker;
    const limit = options.timeLimitMs ?? WORKER_LIMITS.timeMs;
    this.editorWorker = new WorkerClient(factory, limit);
    this.indexWorker = new WorkerClient(factory, limit);
    this.labelIndex = new LabelIndex(adapter, sessionId, this.indexWorker);
    this.labelIndex.subscribe(() => this.notify());
    this.subscribeEvents();
    if (options.noWindowEvents !== true) this.addWindowListeners();
    void this.labelIndex.rebuild(this.projectRoot);
  }

  // -------------------------------------------------------------------------------------
  // Events
  // -------------------------------------------------------------------------------------

  private subscribeEvents(): void {
    if (this.adapter.subscribeProjectEvents === undefined) return;
    this.adapter
      .subscribeProjectEvents(this.sessionId, (event) => this.onProjectEvent(event))
      .then((unsubscribe) => {
        if (this.disposed) void unsubscribe();
        else this.unsubscribeEvents = unsubscribe;
      })
      .catch(() => undefined);
  }

  private addWindowListeners(): void {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    // SV2: a blur of the window or a hidden document saves each dirty file.
    const onBlur = () => this.saveAll();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') this.saveAll();
    };
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVisibility);
    this.removeWindowListeners.push(
      () => window.removeEventListener('blur', onBlur),
      () => document.removeEventListener('visibilitychange', onVisibility),
    );
  }

  /** A project event from the backend (Section 7.4). The changes come in order. */
  onProjectEvent(event: ProjectEvent): void {
    if (this.disposed || event.sessionId !== this.sessionId) return;
    if (event.type === 'filesChanged') {
      for (const change of event.changes) {
        if (change.kind !== 'file') continue;
        // Section 10.4: a change of dictionary.txt reads the file again. The marks update.
        if (change.path === PROJECT_DICTIONARY_FILE) {
          void findSpellingService(this.sessionId)?.loadDictionary();
        }
        const session = this.files.get(change.path);
        if (session !== undefined) void session.externalChange(change.change, change.contentHash);
        if (change.change === 'removed') this.labelIndex.remove(change.path);
        else if (isIndexedPath(change.path)) void this.labelIndex.update(change.path);
      }
    } else if (event.type === 'rescan') {
      void this.recheck('all');
      void this.labelIndex.rebuild(this.projectRoot);
    }
  }

  // -------------------------------------------------------------------------------------
  // Files
  // -------------------------------------------------------------------------------------

  /** Set the project root after the module starts. The label index reads the folders again. */
  setProjectRoot(projectRoot: string | null): void {
    if (projectRoot === this.projectRoot) return;
    this.projectRoot = projectRoot;
    void this.labelIndex.rebuild(projectRoot);
  }

  file(relativePath: string): FileSession | undefined {
    return this.files.get(relativePath);
  }

  /**
   * Get the session of a file for a view. A new session opens the file. A kept session keeps its state
   * and its undo history.
   */
  acquire(ref: EditorFileRef, canWrite: boolean, place: BlockPlace | null): FileSession {
    let session = this.files.get(ref.relativePath);
    if (session === undefined) {
      session = new FileSession(ref, canWrite, {
        adapter: this.adapter,
        editorWorker: this.editorWorker,
        host: () => documentHost,
      });
      this.files.set(ref.relativePath, session);
      session.subscribe((event) => this.onFileEvent(ref.relativePath, event.type));
      void session.open(place);
    } else {
      session.setCanWrite(canWrite);
    }
    session.lastUsed = Date.now();
    this.inView.add(ref.relativePath);
    this.evict();
    this.notify();
    return session;
  }

  /** The view does not show the file now. A dirty file saves now (SV2, change of file). */
  release(relativePath: string): void {
    this.inView.delete(relativePath);
    const session = this.files.get(relativePath);
    if (session === undefined) return;
    session.lastUsed = Date.now();
    if (session.hasUnsavedChanges) void session.save();
    this.evict();
  }

  private onFileEvent(path: string, type: string): void {
    if (type === 'facts') {
      const session = this.files.get(path);
      if (session?.facts) {
        this.labelIndex.set(path, { labels: session.facts.labels, words: session.facts.words });
      }
    }
    if (type === 'status' || type === 'facts') this.notify();
    if (type === 'status') this.evict();
  }

  /** Section 7.8: keep at most 5 clean states. A state with unsaved changes stays. */
  private evict(): void {
    const clean = [...this.files.values()].filter(
      (session) =>
        !this.inView.has(session.ref.relativePath) &&
        !session.hasUnsavedChanges &&
        !session.busy &&
        (session.status.kind === 'clean' ||
          session.status.kind === 'readOnly' ||
          session.status.kind === 'missing'),
    );
    if (clean.length <= MAX_KEPT_CLEAN_STATES) return;
    clean.sort((a, b) => a.lastUsed - b.lastUsed);
    for (const session of clean.slice(0, clean.length - MAX_KEPT_CLEAN_STATES)) {
      session.dispose();
      this.files.delete(session.ref.relativePath);
    }
  }

  private saveAll(): void {
    for (const session of this.files.values()) {
      if (session.hasUnsavedChanges) void session.save();
    }
  }

  // -------------------------------------------------------------------------------------
  // EditorSessions
  // -------------------------------------------------------------------------------------

  async flushAll(timeoutMs: number): Promise<{ unsaved: string[] }> {
    const saves = [...this.files.values()].map((session) =>
      session.save().then(() => session.settled()),
    );
    let timer: ReturnType<typeof setTimeout> | null = null;
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, timeoutMs);
    });
    await Promise.race([Promise.allSettled(saves), timeout]);
    if (timer !== null) clearTimeout(timer);
    const unsaved = [...this.files.values()]
      .filter((session) => session.hasUnsavedChanges)
      .map((session) => session.ref.relativePath);
    return { unsaved };
  }

  async recheck(paths: readonly string[] | 'all'): Promise<void> {
    const targets =
      paths === 'all'
        ? [...this.files.values()]
        : paths.flatMap((path) => {
            const session = this.files.get(path);
            return session === undefined ? [] : [session];
          });
    const indexed = paths === 'all' ? this.labelIndex.paths() : paths.filter(isIndexedPath);
    await Promise.all([
      ...targets.map((session) => session.recheck()),
      ...indexed.map((path) => this.labelIndex.update(path)),
    ]);
  }

  dispose(sessionId: string): void {
    if (sessionId !== this.sessionId || this.disposed) return;
    this.disposed = true;
    for (const session of this.files.values()) session.dispose();
    this.files.clear();
    this.labelIndex.dispose();
    this.editorWorker.dispose();
    this.indexWorker.dispose();
    for (const remove of this.removeWindowListeners) remove();
    if (this.unsubscribeEvents !== null) void this.unsubscribeEvents();
    this.listeners.clear();
    disposeSpellingService(this.sessionId);
    registry.delete(registryKey(this.adapter, this.sessionId));
  }

  wordsByPath(): ReadonlyMap<string, ManuscriptWordCount> {
    const words = this.labelIndex.words();
    for (const [path, session] of this.files) {
      if (session.facts !== null && isIndexedPath(path)) words.set(path, session.facts.words);
    }
    return words;
  }

  saveStateByPath(): ReadonlyMap<string, SaveState> {
    const states = new Map<string, SaveState>();
    for (const [path, session] of this.files) states.set(path, session.status);
    return states;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Notify the listeners one time for each task, also after many changes. */
  private notify(): void {
    if (this.notifyQueued || this.disposed) return;
    this.notifyQueued = true;
    queueMicrotask(() => {
      this.notifyQueued = false;
      for (const listener of [...this.listeners]) listener();
    });
  }

  hasUnsaved(): boolean {
    for (const session of this.files.values()) if (session.hasUnsavedChanges) return true;
    return false;
  }

  get isDisposed(): boolean {
    return this.disposed;
  }
}

const registry = new Map<string, ProjectSessions>();
const adapterIds = new WeakMap<DesktopAdapter, number>();
let nextAdapterId = 1;

function registryKey(adapter: DesktopAdapter, sessionId: string): string {
  let id = adapterIds.get(adapter);
  if (id === undefined) {
    id = nextAdapterId++;
    adapterIds.set(adapter, id);
  }
  return `${id}\u0000${sessionId}`;
}

/**
 * The sessions of a project session (docs/M3-DESIGN.md Section 17.2). Each call with the same adapter and
 * session ID gives the same object. The optional `projectRoot` lets the label index list `sections/` and
 * `results/` (`listProjectDir` needs the root).
 */
export function getEditorSessions(
  adapter: DesktopAdapter,
  sessionId: string,
  projectRoot: string | null = null,
  options: Omit<SessionsOptions, 'projectRoot'> = {},
): ProjectSessions {
  const key = registryKey(adapter, sessionId);
  let sessions = registry.get(key);
  if (sessions === undefined) {
    sessions = new ProjectSessions(adapter, sessionId, { ...options, projectRoot });
    registry.set(key, sessions);
  } else if (projectRoot !== null) {
    sessions.setProjectRoot(projectRoot);
  }
  return sessions;
}

/** The sessions of a project session if they exist. The editor chunk uses this. */
export function findEditorSessions(
  adapter: DesktopAdapter,
  sessionId: string,
): ProjectSessions | undefined {
  return registry.get(registryKey(adapter, sessionId));
}
