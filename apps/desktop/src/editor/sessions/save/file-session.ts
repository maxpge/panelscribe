// The save controller of one open file (docs/M3-DESIGN.md Sections 7.1 to 7.8).
//
// The controller owns the open, the save and the state of the file. It runs outside React. Thus a
// save continues after the editor component unmounts. The rules of text safety:
//
// - The controller never writes with no condition. Each write has the hash of the base, or `absent`.
// - It never replaces the text of the user with a text from the disk if the user has unsaved edits.
//   Such a change is a conflict (Section 7.5), and the history keeps both texts.
// - It keeps a recovery record at most 500 ms after each change (Section 7.3).
// - One adapter call runs at a time for the file (SV8b).

import {
  exportChangeIssue,
  isAdapterError,
  makeIssue,
  type AdapterError,
  type ExportChangePlace,
  type MarkdownTreeProblem,
  type TextFile,
  type ValidationIssue,
  type WriteCondition,
} from '@panelscribe/core';
import type { DesktopAdapter } from '../../../platform/types';
import type { EditorFileRef, ReadOnlyReason, SaveState } from '../../types';
import { WorkerRequestError, type WorkerClient } from '../../worker/client';
import { WORKER_LIMITS, type FileFacts, type WorkerResultByRequest } from '../../worker/protocol';
import type { BlockPlace, DocumentHost } from './host';

/** The timing values of Sections 7.2 and 7.3, in milliseconds. */
export const SAVE_TIMING = {
  /** SV2: the save starts this time after the last change. */
  debounce: 1000,
  /** SV2: during continuous typing, the save starts this time after the first unsaved change. */
  maxWait: 10_000,
  /** Section 7.3: at most one recovery record in this time. */
  recordInterval: 500,
  /** SV11: the status shows "Saving" only after this time. */
  savingNotice: 500,
  /** SV9: the waits before the next try after a write error. Then each 30 s. */
  retries: [2000, 5000, 10_000, 30_000],
} as const;

/** The base of the open file: the text on the disk and the text of the last save (Section 7.8). */
export interface FileBase {
  /** The hash of the file on the disk, or null for a file that is not on the disk. */
  hash: string | null;
  /** The text on the disk with this hash. */
  diskText: string;
  /** The canonical text of the base: the text that the editor wrote or would write for it. */
  savedText: string;
  /** The front matter of the file (readMarkdownFile), or null. */
  frontMatter: string | null;
  canonical: boolean;
}

export type FileSessionEvent =
  | { type: 'status' }
  | { type: 'facts' }
  | { type: 'problems' }
  /** The controller replaced the editor state: an open or a load of a new version from the disk. */
  | { type: 'replaced'; reason: 'open' | 'reload' }
  /** A short status text for the editor (Section 6.8). */
  | { type: 'notice'; key: 'editor.loaded_new_version' | 'editor.saved_canonical' };

export interface FileSessionDeps {
  adapter: DesktopAdapter;
  /** The worker for open, serialize and serializeUnchecked. */
  editorWorker: WorkerClient;
  host: () => DocumentHost | null;
}

/** The catalog key of the problem for each read-only reason (Section 5.4). */
const READ_ONLY_PROBLEM_KEYS: Record<Exclude<ReadOnlyReason, 'session'>, string> = {
  check: 'editor.problem.check',
  timeLimit: 'editor.problem.time_limit',
  tooDeep: 'editor.problem.too_deep',
  tooLarge: 'editor.problem.too_large',
  worker: 'editor.problem.worker',
  frontMatter: 'editor.problem.front_matter',
  exportChange: 'editor.problem.export_change',
  readFailed: 'editor.problem.read_failed',
  missing: 'editor.problem.missing',
};

/** The catalog key of a problem of `checkMarkdownTree`. */
export function checkProblemKey(code: MarkdownTreeProblem['code']): string {
  return `editor.check.${code.replace(/-/g, '_')}`;
}

function isSaveProblem(issue: ValidationIssue): boolean {
  return issue.code.startsWith('editor.save_');
}

function errorOf(value: unknown): AdapterError | null {
  return isAdapterError(value) ? value : null;
}

function utf8Length(text: string): number {
  // The length in UTF-8 bytes, with no allocation of the bytes.
  let bytes = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      index += 1;
    } else bytes += 3;
  }
  return bytes;
}

/** The body of a text after its front matter (the same split as readMarkdownFile). */
function bodyAfter(text: string, frontMatter: string | null): string {
  if (frontMatter === null || !text.startsWith(frontMatter)) return text;
  return text.slice(frontMatter.length);
}

/** The front matter of a text, as readMarkdownFile gives it: from "---" to the end of the closing line. */
export function frontMatterOf(text: string): string | null {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (!normalized.startsWith('---\n')) return null;
  const match = /\n(?:---|\.\.\.)[ \t]*(?:\n|$)/.exec(normalized.slice(3));
  if (match === null) return null;
  const end = 3 + match.index + match[0].length;
  const block = normalized.slice(0, end);
  return block.endsWith('\n') ? block : `${block}\n`;
}

export class FileSession {
  readonly ref: EditorFileRef;
  private readonly deps: FileSessionDeps;
  private canWrite: boolean;

  /** The opaque editor state (Tiptap EditorState), or null for a plain text view. */
  state: unknown = null;
  /** The text on the disk for a read-only plain text view. */
  plainText: string | null = null;
  status: SaveState = { kind: 'loading' };
  base: FileBase | null = null;
  facts: FileFacts | null = null;
  exportChanges: ExportChangePlace[] = [];
  problems: ValidationIssue[] = [];
  /** The time of the last use in a view, for the limit of kept states. */
  lastUsed = 0;
  /** The error of the last conflict action, for the conflict message. */
  actionError: AdapterError | null = null;

  /** Each change of the document increments the version. */
  private version = 0;
  /** The version that is equal to `base.savedText`. */
  private savedVersion = 0;
  /** The newest version in the recovery log. */
  private recordedVersion = 0;

  private readonly listeners = new Set<(event: FileSessionEvent) => void>();
  private opChain: Promise<void> = Promise.resolve();
  private adapterChain: Promise<unknown> = Promise.resolve();
  private opCount = 0;

  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private savingTimer: ReturnType<typeof setTimeout> | null = null;
  private recordTimer: ReturnType<typeof setTimeout> | null = null;
  private retryIndex = 0;
  private firstDirtyAt: number | null = null;
  private lastChangeAt = 0;
  private lastRecordStart = Number.NEGATIVE_INFINITY;
  private recording = false;
  private snapshotDone = false;
  private skipSnapshotOnce = false;
  private exportChangeAccepted = false;
  private disposed = false;

  constructor(ref: EditorFileRef, canWrite: boolean, deps: FileSessionDeps) {
    this.ref = ref;
    this.canWrite = canWrite;
    this.deps = deps;
  }

  // -------------------------------------------------------------------------------------
  // Events and state
  // -------------------------------------------------------------------------------------

  subscribe(listener: (event: FileSessionEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(event: FileSessionEvent): void {
    for (const listener of [...this.listeners]) listener(event);
  }

  private setStatus(status: SaveState): void {
    this.status = status;
    this.emit({ type: 'status' });
  }

  /** True if the editor text has changes that are not on the disk. */
  get hasUnsavedChanges(): boolean {
    return this.version !== this.savedVersion;
  }

  /** True if the document can change in the editor. */
  get editable(): boolean {
    const kind = this.status.kind;
    return (
      this.state !== null &&
      kind !== 'loading' &&
      kind !== 'readOnly' &&
      kind !== 'missing' &&
      this.canWrite
    );
  }

  /** True if the file needs a snapshot before its first save (Section 7.6). */
  get canonical(): boolean {
    return this.base?.canonical ?? true;
  }

  /** True while a save, a load or a conflict action runs. */
  get busy(): boolean {
    return this.opCount > 0;
  }

  /** The front matter of the file, or null. */
  get frontMatter(): string | null {
    return this.base?.frontMatter ?? null;
  }

  /** Run an operation after the operations before it (save, load, change, conflict action). */
  private runOp<T>(operation: () => Promise<T>): Promise<T> {
    this.opCount += 1;
    const result = this.opChain.then(operation);
    this.opChain = result.then(
      () => undefined,
      () => undefined,
    );
    return result.finally(() => {
      this.opCount -= 1;
    });
  }

  /** SV8b: run one adapter call at a time for this file. */
  private adapterCall<T>(call: () => Promise<T>): Promise<T> {
    const result = this.adapterChain.then(call, call);
    this.adapterChain = result.catch(() => undefined);
    return result;
  }

  /** Wait until the running operations end. */
  settled(): Promise<void> {
    return this.opChain;
  }

  // -------------------------------------------------------------------------------------
  // Open (Section 7.1)
  // -------------------------------------------------------------------------------------

  /** OP1 to OP10. The promise resolves when the file is open, also if it is read-only. */
  open(place: BlockPlace | null): Promise<void> {
    return this.runOp(() => this.load(place, 'open'));
  }

  private async readDisk(): Promise<TextFile | 'missing' | AdapterError> {
    try {
      return await this.adapterCall(() =>
        this.deps.adapter.readProjectText(this.ref.sessionId, this.ref.relativePath),
      );
    } catch (error) {
      const adapterError = errorOf(error);
      if (adapterError?.code === 'path.not_found') return 'missing';
      return adapterError ?? { code: 'io.failed', messageKey: 'editor.error.read' };
    }
  }

  /** The result of OP1 to OP8 before the controller applies it. */
  private async prepare(
    disk: TextFile,
    place: BlockPlace | null,
  ): Promise<
    | { ok: true; state: unknown; result: Extract<WorkerResultByRequest['open'], { type: 'open' }> }
    | {
        ok: false;
        reason: Exclude<ReadOnlyReason, 'session'>;
        problems: MarkdownTreeProblem[];
        message: string | null;
        mappingChange: boolean;
      }
  > {
    if (utf8Length(disk.text) > WORKER_LIMITS.textBytes) {
      return { ok: false, reason: 'tooLarge', problems: [], message: null, mappingChange: false };
    }
    let result: WorkerResultByRequest['open'];
    try {
      result = await this.deps.editorWorker.request({
        type: 'open',
        path: this.ref.relativePath,
        text: disk.text,
        kind: this.ref.kind,
      });
    } catch (error) {
      const reason: 'timeLimit' | 'worker' =
        error instanceof WorkerRequestError && error.kind === 'timeLimit' ? 'timeLimit' : 'worker';
      return { ok: false, reason, problems: [], message: String(error), mappingChange: false };
    }
    if (result.type === 'openReadOnly') {
      return {
        ok: false,
        reason: result.reason,
        problems: result.problems,
        message: result.message,
        mappingChange: result.mappingChange,
      };
    }
    const host = this.deps.host();
    if (host === null) {
      return {
        ok: false,
        reason: 'worker',
        problems: [],
        message: 'No editor.',
        mappingChange: false,
      };
    }
    try {
      return { ok: true, state: host.createState(result.doc, place), result };
    } catch (error) {
      return {
        ok: false,
        reason: 'worker',
        problems: [],
        message: String(error),
        mappingChange: false,
      };
    }
  }

  private async load(place: BlockPlace | null, reason: 'open' | 'reload'): Promise<void> {
    if (this.disposed) return;
    const disk = await this.readDisk();
    if (disk === 'missing') {
      this.applyMissing();
      return;
    }
    if (!('text' in disk)) {
      this.setProblems([this.readOnlyIssue('readFailed')]);
      this.applyReadOnly('readFailed', disk, null);
      return;
    }
    const prepared = await this.prepare(disk, place);
    this.applyPrepared(disk, prepared, reason);
  }

  private applyMissing(): void {
    this.base = { hash: null, diskText: '', savedText: '', frontMatter: null, canonical: true };
    this.version += 1;
    this.savedVersion = this.version;
    this.recordedVersion = this.version;
    this.setProblems([this.readOnlyIssue('missing')]);
    this.setStatus({ kind: 'missing' });
  }

  private applyReadOnly(
    reason: ReadOnlyReason,
    error: AdapterError | null,
    text: string | null,
  ): void {
    this.state = null;
    this.plainText = text;
    this.version += 1;
    this.savedVersion = this.version;
    this.recordedVersion = this.version;
    this.setStatus({ kind: 'readOnly', reason, error });
    this.emit({ type: 'replaced', reason: 'open' });
  }

  private applyPrepared(
    disk: TextFile,
    prepared: Awaited<ReturnType<FileSession['prepare']>>,
    reason: 'open' | 'reload',
  ): void {
    if (!prepared.ok) {
      this.base = {
        hash: disk.contentHash,
        diskText: disk.text,
        savedText: disk.text,
        frontMatter: frontMatterOf(disk.text),
        canonical: true,
      };
      const issues = [this.readOnlyIssue(prepared.reason)];
      if (prepared.mappingChange) {
        issues.push(
          this.issue('editor.mapping_change', 'error', 'editor.problem.mapping_change', {}),
        );
      }
      for (const problem of prepared.problems) issues.push(this.checkIssue(problem));
      this.setProblems(issues);
      const error: AdapterError | null =
        prepared.message === null
          ? null
          : {
              code: 'editor.worker',
              messageKey: 'editor.error.worker',
              params: { message: prepared.message.slice(0, 300) },
            };
      this.applyReadOnly(prepared.reason, prepared.reason === 'worker' ? error : null, disk.text);
      return;
    }
    const { result, state } = prepared;
    this.base = {
      hash: disk.contentHash,
      diskText: disk.text,
      savedText: result.savedText,
      frontMatter: result.frontMatter,
      canonical: result.canonical,
    };
    this.state = state;
    this.plainText = null;
    this.facts = result.facts;
    this.exportChanges = result.exportChanges;
    this.snapshotDone = false;
    this.version += 1;
    this.savedVersion = this.version;
    this.recordedVersion = this.version;
    this.firstDirtyAt = null;
    this.clearSaveTimer();
    const issues: ValidationIssue[] = [];
    if (result.exportChanges.length > 0 && !this.exportChangeAccepted) {
      issues.push(this.readOnlyIssue('exportChange', { count: result.exportChanges.length }));
    }
    this.setProblems(issues);
    this.emit({ type: 'facts' });
    this.emit({ type: 'replaced', reason });
    if (reason === 'reload') this.emit({ type: 'notice', key: 'editor.loaded_new_version' });
    if (!this.canWrite) this.setStatus({ kind: 'readOnly', reason: 'session', error: null });
    else if (result.exportChanges.length > 0 && !this.exportChangeAccepted)
      this.setStatus({ kind: 'readOnly', reason: 'exportChange', error: null });
    else this.setStatus({ kind: 'clean' });
  }

  /** The export change places as problems with their line and column (Section 5.6, "Show the places"). */
  exportChangeIssues(): ValidationIssue[] {
    return this.exportChanges.map((place) => exportChangeIssue(this.ref.relativePath, place));
  }

  /** "Show the places": add the export change places to the problem list. */
  showExportChanges(): void {
    const rest = this.problems.filter((p) => p.code !== 'editor.export_change');
    this.setProblems([...rest, ...this.exportChangeIssues()]);
  }

  /** "Edit the file": the file becomes editable for this session (Section 5.6). */
  acceptExportChange(): void {
    this.exportChangeAccepted = true;
    if (this.status.kind === 'readOnly' && this.status.reason === 'exportChange') {
      this.setProblems(this.problems.filter((p) => p.code !== 'editor.exportChange'));
      this.setStatus(this.hasUnsavedChanges ? { kind: 'dirty' } : { kind: 'clean' });
    }
  }

  private issue(
    code: string,
    severity: 'error' | 'warning',
    messageKey: string,
    params: Record<string, string | number>,
  ): ValidationIssue {
    return makeIssue(code, severity, this.ref.relativePath, messageKey, params);
  }

  /** The problem `editor.<reason>` of a read-only file (Section 5.4). */
  private readOnlyIssue(
    reason: Exclude<ReadOnlyReason, 'session'>,
    params: Record<string, string | number> = {},
  ): ValidationIssue {
    const severity = reason === 'exportChange' ? 'warning' : 'error';
    return this.issue(`editor.${reason}`, severity, READ_ONLY_PROBLEM_KEYS[reason], params);
  }

  private checkIssue(problem: MarkdownTreeProblem): ValidationIssue {
    return this.issue('editor.check_problem', 'error', checkProblemKey(problem.code), {
      path: problem.path.join('.'),
    });
  }

  private setProblems(problems: ValidationIssue[]): void {
    this.problems = problems;
    this.emit({ type: 'problems' });
  }

  /** Change the write access of the session. */
  setCanWrite(canWrite: boolean): void {
    if (this.canWrite === canWrite) return;
    this.canWrite = canWrite;
    if (!canWrite && this.state !== null && this.status.kind !== 'readOnly') {
      this.setStatus({ kind: 'readOnly', reason: 'session', error: null });
    } else if (canWrite && this.status.kind === 'readOnly' && this.status.reason === 'session') {
      this.setStatus(this.hasUnsavedChanges ? { kind: 'dirty' } : { kind: 'clean' });
    }
  }

  // -------------------------------------------------------------------------------------
  // Changes from the editor (SV1)
  // -------------------------------------------------------------------------------------

  /** The editor view calls this for each transaction. `docChanged` is true for a change of the text. */
  noteState(state: unknown, docChanged: boolean): void {
    this.state = state;
    // An open is not an edit. The status is `loading` until the open is complete (Section 7.8).
    if (!docChanged || this.disposed || this.status.kind === 'loading') return;
    this.version += 1;
    this.lastChangeAt = Date.now();
    this.firstDirtyAt ??= this.lastChangeAt;
    if (this.status.kind === 'clean') this.setStatus({ kind: 'dirty' });
    this.scheduleRecord();
    if (this.status.kind !== 'conflict') this.scheduleSave();
  }

  // -------------------------------------------------------------------------------------
  // Save (Section 7.2)
  // -------------------------------------------------------------------------------------

  private clearSaveTimer(): void {
    if (this.saveTimer !== null) clearTimeout(this.saveTimer);
    this.saveTimer = null;
  }

  private scheduleSave(delay?: number): void {
    if (this.disposed) return;
    this.clearSaveTimer();
    const now = Date.now();
    let wait = delay;
    if (wait === undefined) {
      const due = Math.min(
        this.lastChangeAt + SAVE_TIMING.debounce,
        (this.firstDirtyAt ?? now) + SAVE_TIMING.maxWait,
      );
      wait = Math.max(0, due - now);
    }
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.save();
    }, wait);
  }

  /** Save now if the file has unsaved changes (SV2: change of file, blur, "Save now"). */
  save(): Promise<void> {
    this.clearSaveTimer();
    if (!this.hasUnsavedChanges) return this.opChain;
    return this.runOp(() => this.saveNow());
  }

  /** "Save without a snapshot": one save with no snapshot (Section 7.6). */
  saveWithoutSnapshot(): Promise<void> {
    this.skipSnapshotOnce = true;
    return this.save();
  }

  private canSave(): boolean {
    const kind = this.status.kind;
    return (
      !this.disposed &&
      this.state !== null &&
      this.base !== null &&
      this.canWrite &&
      kind !== 'conflict' &&
      kind !== 'readOnly' &&
      kind !== 'missing' &&
      kind !== 'loading'
    );
  }

  /** Serialize the document. A worker error or a time limit gives one more try (Section 7.9). */
  private async serialize(json: unknown): Promise<WorkerResultByRequest['serialize']> {
    const request = () =>
      this.deps.editorWorker.request({
        type: 'serialize',
        path: this.ref.relativePath,
        doc: json,
        frontMatter: this.base?.frontMatter ?? null,
      });
    try {
      return await request();
    } catch (error) {
      if (error instanceof WorkerRequestError && error.kind !== 'disposed') return request();
      throw error;
    }
  }

  private async saveNow(): Promise<void> {
    if (!this.canSave() || !this.hasUnsavedChanges) return;
    const base = this.base as FileBase;
    const host = this.deps.host();
    if (host === null) return;

    // SV7: the snapshot of a file that is not canonical comes first (Section 7.6).
    if (!base.canonical && !this.snapshotDone && !this.skipSnapshotOnce) {
      try {
        await this.adapterCall(() =>
          this.deps.adapter.takeSnapshotWithText(
            this.ref.sessionId,
            this.ref.relativePath,
            base.diskText,
            'before-save',
          ),
        );
        this.snapshotDone = true;
      } catch (error) {
        this.setStatus({ kind: 'cannotSave', cause: 'snapshot', error: errorOf(error) });
        return;
      }
    }

    const version = this.version;
    const json = host.docJson(this.state);
    this.firstDirtyAt = null;
    this.savingTimer = setTimeout(() => {
      this.savingTimer = null;
      if (this.status.kind === 'dirty' || this.status.kind === 'cannotSave')
        this.setStatus({ kind: 'saving' });
    }, SAVE_TIMING.savingNotice);
    try {
      await this.saveVersion(version, json);
    } finally {
      if (this.savingTimer !== null) clearTimeout(this.savingTimer);
      this.savingTimer = null;
    }
  }

  private async saveVersion(version: number, json: unknown): Promise<void> {
    let result: WorkerResultByRequest['serialize'];
    try {
      result = await this.serialize(json);
    } catch (error) {
      if (this.disposed) return;
      this.setStatus({ kind: 'cannotSave', cause: 'worker', error: null });
      this.addSaveProblem(
        this.issue('editor.save_worker', 'error', 'editor.problem.save_worker', {
          message: String(error).slice(0, 300),
        }),
      );
      this.scheduleRecord();
      return;
    }
    if (this.disposed) return;
    if (result.type === 'serializeFailed') {
      // SV10: the save stops. The editor keeps the text. The recovery log gets the unchecked text.
      this.setStatus({ kind: 'cannotSave', cause: 'check', error: null });
      this.addSaveProblem(...this.saveCheckIssues(result));
      this.scheduleRecord();
      return;
    }
    this.facts = result.facts;
    this.emit({ type: 'facts' });
    const base = this.base as FileBase;
    if (result.text === base.savedText && base.hash !== null) {
      // SV5: the text is the saved text. No write.
      this.savedVersion = version;
      this.afterSave(version);
      return;
    }
    const condition: WriteCondition =
      base.hash === null ? { kind: 'absent' } : { kind: 'hash', hash: base.hash };
    let written: string;
    try {
      const write = await this.adapterCall(() =>
        this.deps.adapter.writeProjectFile(
          this.ref.sessionId,
          this.ref.relativePath,
          result.text,
          condition,
        ),
      );
      written = write.contentHash;
    } catch (error) {
      if (this.disposed) return;
      const adapterError = errorOf(error);
      if (adapterError?.code === 'file.conflict' || adapterError?.code === 'path.not_found') {
        await this.enterConflictFromDisk();
        return;
      }
      this.setStatus({ kind: 'cannotSave', cause: 'write', error: adapterError });
      const wait = SAVE_TIMING.retries[Math.min(this.retryIndex, SAVE_TIMING.retries.length - 1)];
      this.retryIndex += 1;
      this.scheduleSave(wait);
      return;
    }
    const wasCanonical = base.canonical;
    this.base = {
      hash: written,
      diskText: result.text,
      savedText: result.text,
      frontMatter: base.frontMatter,
      canonical: true,
    };
    this.savedVersion = version;
    // M1 adds a "saved" record. No record until the next change.
    this.recordedVersion = Math.max(this.recordedVersion, version);
    this.skipSnapshotOnce = false;
    if (!wasCanonical) this.emit({ type: 'notice', key: 'editor.saved_canonical' });
    this.afterSave(version);
  }

  private afterSave(version: number): void {
    this.retryIndex = 0;
    this.setProblems(this.problems.filter((p) => !isSaveProblem(p)));
    if (this.version === version) {
      this.setStatus({ kind: 'clean' });
    } else {
      this.setStatus({ kind: 'dirty' });
      this.firstDirtyAt ??= this.lastChangeAt;
      this.scheduleSave();
    }
  }

  private addSaveProblem(...issues: ValidationIssue[]): void {
    const rest = this.problems.filter((p) => !isSaveProblem(p));
    this.setProblems([...rest, ...issues]);
  }

  /** SV10: the problems of a save that stopped. */
  private saveCheckIssues(
    result: Extract<WorkerResultByRequest['serialize'], { type: 'serializeFailed' }>,
  ): ValidationIssue[] {
    const issues = [
      this.issue('editor.save_check', 'error', 'editor.problem.save_check', {
        message: result.message.slice(0, 300),
      }),
    ];
    for (const problem of result.problems) {
      issues.push({ ...this.checkIssue(problem), code: 'editor.save_check_problem' });
    }
    return issues;
  }

  // -------------------------------------------------------------------------------------
  // Recovery log (Section 7.3)
  // -------------------------------------------------------------------------------------

  private scheduleRecord(): void {
    if (this.recordTimer !== null || this.recording || this.disposed) return;
    const wait = Math.max(0, this.lastRecordStart + SAVE_TIMING.recordInterval - Date.now());
    this.recordTimer = setTimeout(() => {
      this.recordTimer = null;
      void this.record();
    }, wait);
  }

  /** The text of the user for the recovery log: checked, else unchecked, else the plain text. */
  private async userText(): Promise<string> {
    const host = this.deps.host();
    if (host === null || this.state === null) return this.plainText ?? '';
    const json = host.docJson(this.state);
    const frontMatter = this.base?.frontMatter ?? null;
    try {
      const result = await this.deps.editorWorker.request({
        type: 'serialize',
        path: this.ref.relativePath,
        doc: json,
        frontMatter,
      });
      if (result.type === 'serialize') return result.text;
    } catch {
      // The worker stopped or took too long. The client makes a new worker for the next request.
    }
    try {
      const unchecked = await this.deps.editorWorker.request({
        type: 'serializeUnchecked',
        path: this.ref.relativePath,
        doc: json,
        frontMatter,
      });
      return unchecked.text;
    } catch {
      const body = host.plainText(this.state);
      return frontMatter === null ? body : `${frontMatter}\n${body}`;
    }
  }

  private async record(): Promise<void> {
    if (this.disposed || this.recording) return;
    if (this.version <= this.recordedVersion || !this.hasUnsavedChanges) return;
    if (this.state === null || this.base === null) return;
    this.recording = true;
    this.lastRecordStart = Date.now();
    const version = this.version;
    try {
      const text = await this.userText();
      const baseHash = this.base.hash;
      await this.adapterCall(async () => {
        // A save of this version or a newer version came first: the record is old.
        if (version <= this.savedVersion || this.disposed) return;
        await this.deps.adapter.recordEdit(
          this.ref.sessionId,
          this.ref.relativePath,
          text,
          baseHash,
        );
      });
      this.recordedVersion = Math.max(this.recordedVersion, version);
    } catch {
      // The next change tries again.
    } finally {
      this.recording = false;
    }
    if (this.version > this.recordedVersion && this.hasUnsavedChanges) this.scheduleRecord();
  }

  // -------------------------------------------------------------------------------------
  // Changes from a different program (Section 7.4)
  // -------------------------------------------------------------------------------------

  /** A `filesChanged` change for this file. The hash is null for a file larger than 64 MiB. */
  externalChange(change: 'created' | 'modified' | 'removed', hash: string | null): Promise<void> {
    return this.runOp(() => this.handleExternal(change, hash, null));
  }

  /** Read the file again and apply Section 7.4 (`rescan` and `recheck`). */
  recheck(): Promise<void> {
    return this.runOp(async () => {
      const disk = await this.readDisk();
      if (disk === 'missing') {
        if (this.base?.hash === null && this.status.kind === 'missing') return;
        await this.handleExternal('removed', null, null);
      } else if ('text' in disk) {
        await this.handleExternal('modified', disk.contentHash, disk);
      }
    });
  }

  private async handleExternal(
    change: 'created' | 'modified' | 'removed',
    hash: string | null,
    known: TextFile | null,
  ): Promise<void> {
    if (this.disposed || this.base === null) return;
    if (change === 'removed') {
      if (this.base.hash === null) return;
      if (this.hasUnsavedChanges || this.status.kind === 'conflict') {
        this.enterConflict(true);
      } else {
        // The last text stays in the view, read-only (Section 7.4).
        this.base = { ...this.base, hash: null };
        this.setStatus({ kind: 'missing' });
      }
      return;
    }
    if (this.status.kind === 'conflict' && this.status.removed) {
      // Section 7.5: the removed file is on the disk again. The conflict becomes a conflict with the
      // new text, thus the user can load it, keep their version or compare.
      await this.fileAgain(known);
      return;
    }
    if (hash !== null && hash === this.base.hash) return;
    if (this.status.kind === 'conflict') {
      // The message stays. The next decision reads the newest file.
      this.emit({ type: 'status' });
      return;
    }
    if (!this.hasUnsavedChanges) {
      await this.reload(known);
      return;
    }
    const disk = known ?? (await this.readDisk());
    if (disk === 'missing') {
      this.enterConflict(true);
      return;
    }
    if (!('text' in disk)) {
      this.enterConflict(false);
      return;
    }
    if (disk.contentHash === this.base.hash) return;
    if (await this.adoptSameText(disk)) return;
    if (this.ref.kind === 'result' && this.base.frontMatter !== null) {
      const newFrontMatter = frontMatterOf(disk.text);
      const oldBody = bodyAfter(
        this.base.diskText.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'),
        this.base.frontMatter,
      );
      const newBody =
        newFrontMatter === null
          ? null
          : bodyAfter(disk.text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'), newFrontMatter);
      if (newFrontMatter !== null && newBody === oldBody) {
        // Only the front matter changed. The next save writes the new front matter and the body of the user.
        this.base = {
          ...this.base,
          hash: disk.contentHash,
          diskText: disk.text,
          frontMatter: newFrontMatter,
          savedText: '',
        };
        this.setStatus({ kind: 'dirty' });
        this.scheduleSave(0);
        return;
      }
    }
    this.enterConflict(false);
  }

  /** The checked text of the user, or null if the check finds a problem. */
  private async userTextChecked(): Promise<string | null> {
    const host = this.deps.host();
    if (host === null || this.state === null) return null;
    try {
      const result = await this.serialize(host.docJson(this.state));
      return result.type === 'serialize' ? result.text : null;
    } catch {
      return null;
    }
  }

  /** Load the file again from the disk. The view stays editable during the read (Section 7.4). */
  private async reload(known: TextFile | null): Promise<void> {
    const versionBefore = this.version;
    const host = this.deps.host();
    const place = host !== null && this.state !== null ? host.place(this.state) : null;
    const disk = known ?? (await this.readDisk());
    if (this.version !== versionBefore) {
      // The user typed during the read: drop the new document. This is a conflict.
      this.enterConflict(disk === 'missing');
      return;
    }
    if (disk === 'missing') {
      this.base = this.base === null ? null : { ...this.base, hash: null };
      this.setStatus({ kind: 'missing' });
      return;
    }
    if (!('text' in disk)) {
      this.applyReadOnly('readFailed', disk, null);
      return;
    }
    const prepared = await this.prepare(disk, place);
    if (this.version !== versionBefore) {
      this.enterConflict(false);
      return;
    }
    this.applyPrepared(disk, prepared, 'reload');
  }

  private async enterConflictFromDisk(): Promise<void> {
    const disk = await this.readDisk();
    this.enterConflict(disk === 'missing');
  }

  /** If the disk has the text of the user, the file becomes clean: both made the same change. */
  private async adoptSameText(disk: TextFile): Promise<boolean> {
    if (this.base === null) return false;
    const versionBefore = this.version;
    const text = await this.userTextChecked();
    if (text === null || text !== disk.text || this.version !== versionBefore) return false;
    this.base = {
      ...this.base,
      hash: disk.contentHash,
      diskText: disk.text,
      savedText: disk.text,
      canonical: true,
    };
    this.savedVersion = versionBefore;
    this.recordedVersion = Math.max(this.recordedVersion, versionBefore);
    this.clearSaveTimer();
    this.setStatus({ kind: 'clean' });
    return true;
  }

  /** A file that was removed during a conflict is on the disk again (Section 7.5). */
  private async fileAgain(known: TextFile | null): Promise<void> {
    const disk = known ?? (await this.readDisk());
    if (disk === 'missing') return;
    if (!('text' in disk)) {
      this.enterConflict(false);
      return;
    }
    if (await this.adoptSameText(disk)) return;
    this.enterConflict(false);
  }

  private enterConflict(removed: boolean): void {
    this.clearSaveTimer();
    this.actionError = null;
    this.setStatus({ kind: 'conflict', removed });
    this.scheduleRecord();
  }

  // -------------------------------------------------------------------------------------
  // Conflict actions (Section 7.5)
  // -------------------------------------------------------------------------------------

  /** "Load the new version": the history keeps the text of the user, then the editor loads the disk text. */
  loadNewVersion(): Promise<boolean> {
    return this.runOp(async () => {
      if (this.status.kind !== 'conflict') return false;
      const text = await this.userText();
      try {
        await this.adapterCall(() =>
          this.deps.adapter.takeSnapshotWithText(
            this.ref.sessionId,
            this.ref.relativePath,
            text,
            'before-load',
          ),
        );
      } catch (error) {
        this.actionError = errorOf(error) ?? {
          code: 'io.failed',
          messageKey: 'editor.error.snapshot',
        };
        this.emit({ type: 'status' });
        return false;
      }
      const host = this.deps.host();
      const place = host !== null && this.state !== null ? host.place(this.state) : null;
      const disk = await this.readDisk();
      if (disk === 'missing') {
        this.applyMissing();
        return true;
      }
      if (!('text' in disk)) {
        this.actionError = disk;
        this.emit({ type: 'status' });
        return false;
      }
      const prepared = await this.prepare(disk, place);
      this.applyPrepared(disk, prepared, 'reload');
      return true;
    });
  }

  /**
   * "Close the file" for a removed file (Section 5.5): the history keeps the text of the user. Then
   * the file has the state "missing", as a removed file with no changes.
   */
  closeRemovedFile(): Promise<boolean> {
    return this.runOp(async () => {
      if (this.status.kind !== 'conflict' || !this.status.removed) return false;
      const text = await this.userText();
      try {
        await this.adapterCall(() =>
          this.deps.adapter.takeSnapshotWithText(
            this.ref.sessionId,
            this.ref.relativePath,
            text,
            'before-load',
          ),
        );
      } catch (error) {
        this.actionError = errorOf(error) ?? {
          code: 'io.failed',
          messageKey: 'editor.error.snapshot',
        };
        this.emit({ type: 'status' });
        return false;
      }
      this.clearSaveTimer();
      this.actionError = null;
      this.applyMissing();
      return true;
    });
  }

  /** "Keep my version": the history keeps the disk text, then the editor writes the text of the user. */
  keepMyVersion(): Promise<boolean> {
    return this.runOp(async () => {
      if (this.status.kind !== 'conflict' || this.base === null) return false;
      const host = this.deps.host();
      if (host === null || this.state === null) return false;
      const disk = await this.readDisk();
      let condition: WriteCondition;
      if (disk === 'missing') {
        condition = { kind: 'absent' };
      } else if (!('text' in disk)) {
        this.actionError = disk;
        this.emit({ type: 'status' });
        return false;
      } else {
        try {
          await this.adapterCall(() =>
            this.deps.adapter.takeSnapshotWithText(
              this.ref.sessionId,
              this.ref.relativePath,
              disk.text,
              'before-save',
            ),
          );
        } catch (error) {
          this.actionError = errorOf(error) ?? {
            code: 'io.failed',
            messageKey: 'editor.error.snapshot',
          };
          this.emit({ type: 'status' });
          return false;
        }
        condition = { kind: 'hash', hash: disk.contentHash };
      }
      const version = this.version;
      let result: WorkerResultByRequest['serialize'];
      try {
        result = await this.serialize(host.docJson(this.state));
      } catch {
        this.actionError = {
          code: 'editor.worker',
          messageKey: 'editor.error.worker',
          params: { message: '' },
        };
        this.emit({ type: 'status' });
        return false;
      }
      if (result.type === 'serializeFailed') {
        this.actionError = { code: 'editor.check', messageKey: 'editor.error.save_check' };
        this.addSaveProblem(...this.saveCheckIssues(result));
        this.emit({ type: 'status' });
        return false;
      }
      try {
        const write = await this.adapterCall(() =>
          this.deps.adapter.writeProjectFile(
            this.ref.sessionId,
            this.ref.relativePath,
            result.text,
            condition,
          ),
        );
        this.base = {
          hash: write.contentHash,
          diskText: result.text,
          savedText: result.text,
          frontMatter: this.base.frontMatter,
          canonical: true,
        };
      } catch (error) {
        // A new change on the disk: the message stays with the newest hash.
        this.actionError = errorOf(error);
        this.emit({ type: 'status' });
        return false;
      }
      this.savedVersion = version;
      this.recordedVersion = Math.max(this.recordedVersion, version);
      this.actionError = null;
      this.afterSave(version);
      return true;
    });
  }

  /** "Compare": the blocks of the text of the user and of the disk text. */
  async compare(): Promise<WorkerResultByRequest['compare'] | AdapterError> {
    const mine = await this.userText();
    const disk = await this.readDisk();
    const theirs = disk === 'missing' ? '' : 'text' in disk ? disk.text : null;
    if (theirs === null) return disk as AdapterError;
    return this.deps.editorWorker.request({ type: 'compare', mine, theirs });
  }

  /**
   * "Make the file" for a missing file, or "Make the file again with my version" for a removed file
   * with no unsaved changes. The editor writes its text with the condition `absent`.
   */
  makeFile(): Promise<boolean> {
    return this.runOp(async () => {
      if (this.status.kind !== 'missing' || !this.canWrite) return false;
      const host = this.deps.host();
      let text = '';
      if (host !== null && this.state !== null) {
        const result = await this.serialize(host.docJson(this.state)).catch(() => null);
        if (result === null || result.type !== 'serialize') return false;
        text = result.text;
      }
      try {
        await this.adapterCall(() =>
          this.deps.adapter.writeProjectFile(this.ref.sessionId, this.ref.relativePath, text, {
            kind: 'absent',
          }),
        );
      } catch (error) {
        this.actionError = errorOf(error);
        this.emit({ type: 'status' });
        return false;
      }
      await this.load(host !== null && this.state !== null ? host.place(this.state) : null, 'open');
      return true;
    });
  }

  /** Stop all timers and work. The text stays in the recovery log. */
  dispose(): void {
    this.disposed = true;
    this.clearSaveTimer();
    if (this.recordTimer !== null) clearTimeout(this.recordTimer);
    if (this.savingTimer !== null) clearTimeout(this.savingTimer);
    this.recordTimer = null;
    this.savingTimer = null;
    this.listeners.clear();
  }
}
