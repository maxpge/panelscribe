// Fake adapter, fake worker and fake document host for the tests of the save controller.

import type {
  AdapterError,
  ProjectEvent,
  SnapshotResult,
  TextFile,
  WriteCondition,
  WriteResult,
} from '@panelscribe/core';
import type { DesktopAdapter, TextSnapshotKind } from '../../src/platform/types';
import type { WorkerLike } from '../../src/editor/worker/client';
import { handleRequest } from '../../src/editor/worker/handlers';
import type { WorkerRequest, WorkerResponse } from '../../src/editor/worker/protocol';
import type { BlockPlace, DocumentHost } from '../../src/editor/sessions/save/host';

/** A hash of a text for the fake disk. */
export function fakeHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${text.length.toString(16)}-${hash.toString(16).padStart(8, '0')}`;
}

type FailMethod = 'readProjectText' | 'writeProjectFile' | 'recordEdit' | 'takeSnapshotWithText';

export interface Deferred {
  release(): void;
  promise: Promise<void>;
}

function deferred(): Deferred {
  let release = () => undefined as void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { release, promise };
}

/** An in-memory project with the adapter methods of the save controller. */
export class FakeProject {
  readonly sessionId = 'session-1';
  readonly files = new Map<string, string>();
  /** The recovery records. `at` is the time of the call (Date.now, also with fake timers). */
  readonly records: { path: string; text: string; baseHash: string | null; at: number }[] = [];
  readonly snapshots: { path: string; text: string; kind: TextSnapshotKind }[] = [];
  readonly writes: { path: string; text: string; condition: WriteCondition }[] = [];
  /** The texts that a write replaced on the disk. */
  readonly replaced: { path: string; text: string }[] = [];
  readonly calls: string[] = [];
  private readonly failures = new Map<FailMethod, { count: number; error: AdapterError }>();
  private readonly holds = new Map<FailMethod, Deferred[]>();
  private listeners: ((event: ProjectEvent) => void)[] = [];
  /** The number of adapter calls that run now, for each path. */
  private readonly running = new Map<string, number>();
  maxParallel = 0;

  failNext(method: FailMethod, count = 1, error?: AdapterError): void {
    this.failures.set(method, {
      count,
      error: error ?? { code: 'io.failed', messageKey: 'error.io_failed' },
    });
  }

  /** The next call of the method waits until release(). Each hold applies to one call. */
  hold(method: FailMethod): Deferred {
    const hold = deferred();
    const list = this.holds.get(method) ?? [];
    list.push(hold);
    this.holds.set(method, list);
    return hold;
  }

  private async enter<T>(method: FailMethod, path: string, body: () => T): Promise<T> {
    this.calls.push(`${method} ${path}`);
    const count = (this.running.get(path) ?? 0) + 1;
    this.running.set(path, count);
    this.maxParallel = Math.max(this.maxParallel, count);
    try {
      await Promise.resolve();
      const hold = this.holds.get(method)?.shift();
      if (hold !== undefined) await hold.promise;
      const failure = this.failures.get(method);
      if (failure !== undefined && failure.count > 0) {
        failure.count -= 1;
        throw failure.error;
      }
      return body();
    } finally {
      this.running.set(path, (this.running.get(path) ?? 1) - 1);
    }
  }

  /** A different program writes the file. `notify: false` sends no event. */
  externalWrite(path: string, text: string, notify = true): void {
    this.files.set(path, text);
    if (notify) {
      this.emit({
        type: 'filesChanged',
        sessionId: this.sessionId,
        changes: [{ path, change: 'modified', kind: 'file', contentHash: fakeHash(text) }],
      });
    }
  }

  externalRemove(path: string, notify = true): void {
    this.files.delete(path);
    if (notify) {
      this.emit({
        type: 'filesChanged',
        sessionId: this.sessionId,
        changes: [{ path, change: 'removed', kind: 'file', contentHash: null }],
      });
    }
  }

  emit(event: ProjectEvent): void {
    for (const listener of [...this.listeners]) listener(event);
  }

  /** The last recovery record of a path. */
  lastRecord(path: string): string | null {
    for (let index = this.records.length - 1; index >= 0; index -= 1) {
      const record = this.records[index];
      if (record?.path === path) return record.text;
    }
    return null;
  }

  adapter(): DesktopAdapter {
    const adapter = {
      readProjectText: (sessionId: string, path: string): Promise<TextFile> =>
        this.enter('readProjectText', path, () => {
          const text = this.files.get(path);
          if (text === undefined) {
            throw { code: 'path.not_found', messageKey: 'error.path_not_found' } as AdapterError;
          }
          return { text, contentHash: fakeHash(text) };
        }),
      writeProjectFile: (
        sessionId: string,
        path: string,
        text: string,
        condition: WriteCondition,
      ): Promise<WriteResult> =>
        this.enter('writeProjectFile', path, () => {
          const now = this.files.get(path);
          if (condition.kind === 'absent' && now !== undefined) {
            throw { code: 'file.conflict', messageKey: 'error.file_conflict' } as AdapterError;
          }
          if (condition.kind === 'hash') {
            if (now === undefined) {
              throw { code: 'path.not_found', messageKey: 'error.path_not_found' } as AdapterError;
            }
            if (fakeHash(now) !== condition.hash) {
              throw { code: 'file.conflict', messageKey: 'error.file_conflict' } as AdapterError;
            }
          }
          if (now !== undefined) this.replaced.push({ path, text: now });
          this.files.set(path, text);
          this.writes.push({ path, text, condition });
          return { contentHash: fakeHash(text) };
        }),
      recordEdit: (
        sessionId: string,
        path: string,
        text: string,
        baseHash: string | null,
      ): Promise<void> =>
        this.enter('recordEdit', path, () => {
          this.records.push({ path, text, baseHash, at: Date.now() });
        }),
      takeSnapshotWithText: (
        sessionId: string,
        path: string,
        text: string,
        kind: TextSnapshotKind,
      ): Promise<SnapshotResult> =>
        this.enter('takeSnapshotWithText', path, () => {
          this.snapshots.push({ path, text, kind });
          return { snapshotId: `s${this.snapshots.length}` } as unknown as SnapshotResult;
        }),
      subscribeProjectEvents: (sessionId: string, onEvent: (event: ProjectEvent) => void) => {
        this.listeners.push(onEvent);
        return Promise.resolve(() => {
          this.listeners = this.listeners.filter((listener) => listener !== onEvent);
          return Promise.resolve();
        });
      },
    };
    return adapter as unknown as DesktopAdapter;
  }
}

export type WorkerMode = 'normal' | 'hang' | 'crash';

/** A worker that runs the real handlers in this thread. A test can make it hang or crash. */
export class FakeWorker implements WorkerLike {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onmessageerror: ((event: MessageEvent) => void) | null = null;
  terminated = false;
  readonly received: WorkerRequest[] = [];

  constructor(private readonly control: WorkerControl) {}

  postMessage(message: WorkerRequest): void {
    this.received.push(message);
    this.control.requests.push(message.type);
    const mode = this.control.nextMode(message);
    if (mode === 'hang') return;
    void Promise.resolve().then(() => {
      if (this.terminated) return;
      if (mode === 'crash') {
        this.onerror?.(new Event('error'));
        return;
      }
      let response: WorkerResponse;
      try {
        response = { id: message.id, ok: true, result: handleRequest(message), ms: 1 };
      } catch (error) {
        response = {
          id: message.id,
          ok: false,
          error: { kind: 'exception', message: String(error) },
        };
      }
      this.onmessage?.({ data: response } as MessageEvent);
    });
  }

  terminate(): void {
    this.terminated = true;
  }
}

/** The control of the fake workers: the mode of the next requests of each type. */
export class WorkerControl {
  readonly requests: string[] = [];
  readonly workers: FakeWorker[] = [];
  private readonly modes: { type: string | null; mode: WorkerMode; count: number }[] = [];

  /** The next `count` requests of the type (or of any type) get the mode. */
  setNext(mode: WorkerMode, type: string | null = null, count = 1): void {
    this.modes.push({ type, mode, count });
  }

  nextMode(message: WorkerRequest): WorkerMode {
    const entry = this.modes.find((item) => item.type === null || item.type === message.type);
    if (entry === undefined) return 'normal';
    entry.count -= 1;
    if (entry.count <= 0) this.modes.splice(this.modes.indexOf(entry), 1);
    return entry.mode;
  }

  factory = (): WorkerLike => {
    const worker = new FakeWorker(this);
    this.workers.push(worker);
    return worker;
  };
}

/** The state of the fake document host: the ProseMirror JSON of the document. */
export interface FakeState {
  json: unknown;
  place: BlockPlace | null;
}

export const fakeHost: DocumentHost = {
  createState: (json, place) => ({ json, place }) satisfies FakeState,
  docJson: (state) => (state as FakeState).json,
  plainText: () => 'plain text',
  place: (state) => (state as FakeState).place,
};

/** The ProseMirror JSON of a Markdown text. */
export function docFor(markdown: string, kind: 'section' | 'result' = 'section'): unknown {
  const result = handleRequest({ id: 0, type: 'open', path: 'x.md', text: markdown, kind });
  if (result.type !== 'open') throw new Error(`The text does not open: ${result.type}`);
  return result.doc;
}

/** The text that the editor writes for a Markdown text. */
export function savedTextFor(markdown: string, kind: 'section' | 'result' = 'section'): string {
  const result = handleRequest({ id: 0, type: 'open', path: 'x.md', text: markdown, kind });
  if (result.type !== 'open') throw new Error(`The text does not open: ${result.type}`);
  return result.savedText;
}
