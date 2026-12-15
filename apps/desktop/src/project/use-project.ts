// The open project: the session, the check report, the snapshots and the events of the backend.
// The application has one open project at a time (docs/M1-DESIGN.md, Section 13.1).

import {
  MIGRATIONS,
  MigrationError,
  PROJECT_FILE,
  isAdapterError,
  planMigration,
  runMigration,
  type AdapterError,
  type HistoryLocation,
  type InterruptedChange,
  type MessageParams,
  type ProjectEvent,
  type RecoveredEdit,
  type RestoreResult,
  type SessionInfo,
  type SnapshotInfo,
  type SnapshotResult,
  type Unsubscribe,
} from '@panelscribe/core';
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import type { DesktopAdapter } from '../platform/types';
import { messageText, t, type TextKey } from '../text';
import { loadProject, type OpenProject } from './load-project';
import { ProjectCache } from './project-cache';

/** The time with no new change event before the reload starts. */
export const RELOAD_DELAY_MS = 100;
/** The time that the status bar shows a quiet message. */
export const NOTICE_MS = 3000;

/** The data of the open project. */
export interface ProjectData {
  session: SessionInfo;
  project: OpenProject;
  /** The snapshots, newest first, or null if the session has no history store. */
  snapshots: SnapshotInfo[] | null;
  /**
   * The message if the application cannot read the list of snapshots, for example because a long
   * snapshot holds the history store. Then `snapshots` is empty.
   */
  snapshotsError: string | null;
}

/** The snapshots, or the message of the error. */
type SnapshotListing = Pick<ProjectData, 'snapshots' | 'snapshotsError'>;

export type ProjectState =
  | { status: 'none' }
  | { status: 'opening' }
  | { status: 'open'; data: ProjectData }
  | { status: 'failed'; error: string };

/** A quiet message in the status bar. */
export interface Notice {
  key: TextKey;
  params?: MessageParams;
  serial: number;
}

/** The recovered edits and the interrupted change that the application shows after the open. */
export interface RecoveryPrompt {
  edits: RecoveredEdit[];
  interruptedChange: InterruptedChange | null;
}

/** The state of the format change. */
export type MigrationState =
  | { status: 'idle' }
  | { status: 'running' }
  | { status: 'not_available' }
  | { status: 'failed'; snapshotId: string };

/**
 * The editor of the open project (docs/M3-DESIGN.md Sections 7.4 and 7.7). M1 writes of the backend send
 * no change event. Thus the project controller tells the editor before and after each write.
 */
export interface EditorBridge {
  /** Save each dirty file. The project controller calls it before a write of M1. */
  beforeWrite(): Promise<void>;
  /** Read the open files again after a write of M1. */
  afterWrite(paths: readonly string[] | 'all'): Promise<void>;
  /**
   * Save each dirty file before the close of a session. Give false to stop the close (the user wants to
   * go to a file with unsaved changes).
   */
  beforeClose(sessionId: string): Promise<boolean>;
  /** Stop the work of the editor for a session. The project controller calls it before closeProject. */
  dispose(sessionId: string): void;
}

/** Give the text of an error from the adapter. */
export function errorText(error: unknown): string {
  if (isAdapterError(error)) return messageText(error.messageKey, error.params);
  return t('start.open_failed_unknown');
}

export function useProject(
  adapter: DesktopAdapter,
  editor: { readonly current: EditorBridge | null } = { current: null },
) {
  const [state, setState] = useState<ProjectState>({ status: 'none' });
  const [notice, setNotice] = useState<Notice | null>(null);
  const [recovery, setRecovery] = useState<RecoveryPrompt | null>(null);
  const [watcherError, setWatcherError] = useState<AdapterError | null>(null);
  const [historyVersion, setHistoryVersion] = useState(0);
  const [trashVersion, setTrashVersion] = useState(0);
  const [lastSave, setLastSave] = useState<SnapshotResult | null>(null);
  const [lastRestore, setLastRestore] = useState<RestoreResult | null>(null);
  const [migration, setMigration] = useState<MigrationState>({ status: 'idle' });

  const sessionRef = useRef<SessionInfo | null>(null);
  const recoveryRef = useRef<RecoveryPrompt | null>(null);
  useEffect(() => {
    recoveryRef.current = recovery;
  }, [recovery]);
  const cacheRef = useRef(new ProjectCache());
  const noticeSerial = useRef(0);
  const reloadTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reloadSerial = useRef(0);
  const pending = useRef({ reopen: false, rescan: false });

  const showNotice = useCallback((key: TextKey, params?: MessageParams) => {
    noticeSerial.current += 1;
    setNotice(
      params === undefined
        ? { key, serial: noticeSerial.current }
        : { key, params, serial: noticeSerial.current },
    );
  }, []);

  // Remove the quiet message after NOTICE_MS.
  useEffect(() => {
    if (notice === null) return;
    const timer = setTimeout(() => {
      setNotice((current) => (current?.serial === notice.serial ? null : current));
    }, NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  /** Keep the new session data. */
  const commitSession = useCallback((session: SessionInfo) => {
    sessionRef.current = session;
    setState((current) =>
      current.status === 'open' ? { status: 'open', data: { ...current.data, session } } : current,
    );
  }, []);

  const listSnapshots = useCallback(
    async (session: SessionInfo): Promise<SnapshotListing> => {
      if (session.history === null) return { snapshots: null, snapshotsError: null };
      try {
        return { snapshots: await adapter.listSnapshots(session.sessionId), snapshotsError: null };
      } catch (error) {
        // Keep the error: an empty list would tell the user that the history store has no snapshots.
        return { snapshots: [], snapshotsError: errorText(error) };
      }
    },
    [adapter],
  );

  /** Read the snapshots again. */
  const refreshSnapshots = useCallback(async () => {
    const session = sessionRef.current;
    if (session === null) return;
    const listing = await listSnapshots(session);
    if (sessionRef.current?.sessionId !== session.sessionId) return;
    setState((current) =>
      current.status === 'open'
        ? { status: 'open', data: { ...current.data, ...listing } }
        : current,
    );
  }, [listSnapshots]);

  /** Check the project again. With full = true, the check reads all files again. */
  const reloadProject = useCallback(
    async (full: boolean) => {
      const session = sessionRef.current;
      if (session === null) return;
      if (full) cacheRef.current.clear();
      reloadSerial.current += 1;
      const serial = reloadSerial.current;
      const project = await loadProject(adapter, session.root, cacheRef.current);
      if (serial !== reloadSerial.current || sessionRef.current?.sessionId !== session.sessionId)
        return;
      setState((current) =>
        current.status === 'open'
          ? { status: 'open', data: { ...current.data, project } }
          : current,
      );
    },
    [adapter],
  );

  /** Get the recovered edits and the interrupted change. */
  const checkRecovery = useCallback(
    async (session: SessionInfo) => {
      if (session.recoveredEditCount === 0 && session.interruptedChange === null) {
        setRecovery(null);
        return;
      }
      try {
        const recoveryState = await adapter.getRecoveryState(session.sessionId);
        if (sessionRef.current?.sessionId !== session.sessionId) return;
        const empty = recoveryState.edits.length === 0 && recoveryState.interruptedChange === null;
        setRecovery(empty ? null : recoveryState);
      } catch {
        setRecovery(null);
      }
    },
    [adapter],
  );

  /**
   * Open a project folder. The application closes the current session first.
   * With quiet = true, the screen keeps the current project until the new data is ready.
   * Return true if the project is open.
   */
  const openRoot = useCallback(
    async (root: string, quiet = false): Promise<boolean> => {
      const previous = sessionRef.current;
      // Save the open files first. The user can stop the close (Section 7.7).
      if (previous !== null && editor.current !== null) {
        if (!(await editor.current.beforeClose(previous.sessionId))) return false;
        if (sessionRef.current !== previous) return false;
      }
      if (!quiet) setState({ status: 'opening' });
      setWatcherError(null);
      setLastSave(null);
      setLastRestore(null);
      setMigration({ status: 'idle' });
      sessionRef.current = null;
      if (previous !== null) {
        editor.current?.dispose(previous.sessionId);
        try {
          await adapter.closeProject(previous.sessionId);
        } catch {
          // Possibly the backend closed the session already. The open continues.
        }
      }
      try {
        const session = await adapter.openProject(root);
        sessionRef.current = session;
        cacheRef.current = new ProjectCache();
        const [project, listing] = await Promise.all([
          loadProject(adapter, session.root, cacheRef.current),
          listSnapshots(session),
        ]);
        if (sessionRef.current?.sessionId !== session.sessionId) return false;
        setState({ status: 'open', data: { session, project, ...listing } });
        await checkRecovery(session);
        return true;
      } catch (error) {
        sessionRef.current = null;
        setRecovery(null);
        setState({ status: 'failed', error: errorText(error) });
        return false;
      }
    },
    [adapter, checkRecovery, editor, listSnapshots],
  );

  /** Show the folder dialog and open the selected folder. Return true if a project is open after the dialog. */
  const openWithDialog = useCallback(async (): Promise<boolean> => {
    let root: string | null;
    try {
      root = await adapter.selectProjectFolder();
    } catch (error) {
      setState({ status: 'failed', error: errorText(error) });
      return false;
    }
    if (root === null) return false;
    return openRoot(root);
  }, [adapter, openRoot]);

  // ---------------------------------------------------------------------------
  // Events of the backend.
  // ---------------------------------------------------------------------------

  const runPendingReload = useEffectEvent(() => {
    reloadTimer.current = null;
    const session = sessionRef.current;
    if (session === null) return;
    const { reopen, rescan } = pending.current;
    pending.current = { reopen: false, rescan: false };
    if (reopen) {
      // A read-only session: a correction of panelscribe.yaml can change the access. Open the project again.
      void openRoot(session.root, true).then(() => showNotice('change.reloaded'));
      return;
    }
    void reloadProject(rescan).then(
      () => showNotice(rescan ? 'change.rescan' : 'change.reloaded'),
      () => undefined,
    );
  });

  const scheduleReload = useEffectEvent(() => {
    if (reloadTimer.current !== null) clearTimeout(reloadTimer.current);
    reloadTimer.current = setTimeout(() => runPendingReload(), RELOAD_DELAY_MS);
  });

  const onProjectEvent = useEffectEvent((event: ProjectEvent) => {
    const session = sessionRef.current;
    if (session === null || event.sessionId !== session.sessionId) return;
    switch (event.type) {
      case 'filesChanged':
        cacheRef.current.invalidate(event.changes);
        if (
          session.access === 'read_only' &&
          event.changes.some((change) => change.path === PROJECT_FILE)
        ) {
          pending.current.reopen = true;
        }
        scheduleReload();
        break;
      case 'rescan':
        cacheRef.current.clear();
        pending.current.rescan = true;
        scheduleReload();
        break;
      case 'conflictCopies':
        commitSession({ ...session, conflictCopies: event.copies });
        break;
      case 'historyChanged':
        setHistoryVersion((version) => version + 1);
        void refreshSnapshots();
        break;
      case 'watcherFailed':
        setWatcherError(event.error);
        break;
    }
  });

  const sessionId = state.status === 'open' ? state.data.session.sessionId : null;

  useEffect(() => {
    if (sessionId === null || adapter.subscribeProjectEvents === undefined) return;
    let active = true;
    let unsubscribe: Unsubscribe | null = null;
    adapter
      .subscribeProjectEvents(sessionId, (event) => onProjectEvent(event))
      .then(
        (stop) => {
          if (active) unsubscribe = stop;
          else void stop().catch(() => undefined);
        },
        (error: unknown) => {
          if (active && isAdapterError(error) && error.code !== 'session.not_found')
            setWatcherError(error);
        },
      );
    return () => {
      active = false;
      if (unsubscribe !== null) void unsubscribe().catch(() => undefined);
    };
  }, [adapter, sessionId]);

  useEffect(
    () => () => {
      if (reloadTimer.current !== null) clearTimeout(reloadTimer.current);
    },
    [],
  );

  // ---------------------------------------------------------------------------
  // Actions. Each action throws the AdapterError of the backend. The caller shows it.
  // ---------------------------------------------------------------------------

  const requireSession = useCallback((): SessionInfo => {
    const session = sessionRef.current;
    if (session === null)
      throw { code: 'session.not_found', messageKey: 'error.session_not_found' };
    return session;
  }, []);

  const saveMilestone = useCallback(
    async (name: string) => {
      const session = requireSession();
      const result = await adapter.saveMilestone(session.sessionId, name);
      setLastSave(result);
      setLastRestore(null);
      showNotice('history.snapshot_saved');
      await refreshSnapshots();
    },
    [adapter, refreshSnapshots, requireSession, showNotice],
  );

  const takeSnapshot = useCallback(async () => {
    const session = requireSession();
    const result = await adapter.takeSnapshot(session.sessionId, 'auto');
    setLastSave(result);
    setLastRestore(null);
    showNotice(result.created ? 'history.snapshot_saved' : 'history.no_change');
    await refreshSnapshots();
  }, [adapter, refreshSnapshots, requireSession, showNotice]);

  const restoreSnapshot = useCallback(
    async (snapshotId: string) => {
      const session = requireSession();
      await editor.current?.beforeWrite();
      const result = await adapter.restoreSnapshot(session.sessionId, snapshotId);
      void editor.current?.afterWrite('all');
      setLastRestore(result);
      setLastSave(null);
      setRecovery((current) =>
        current === null || current.edits.length === 0
          ? null
          : { ...current, interruptedChange: null },
      );
      commitSession({ ...session, interruptedChange: null });
      setTrashVersion((version) => version + 1);
      showNotice('history.restored', { count: result.writtenFileCount });
      await Promise.all([reloadProject(true), refreshSnapshots()]);
    },
    [adapter, commitSession, editor, refreshSnapshots, reloadProject, requireSession, showNotice],
  );

  const deleteToTrash = useCallback(
    async (path: string) => {
      const session = requireSession();
      await editor.current?.beforeWrite();
      const entry = await adapter.deleteToTrash(session.sessionId, path);
      void editor.current?.afterWrite([path]);
      setTrashVersion((version) => version + 1);
      showNotice('trash.moved', { path: entry.originalPath });
      cacheRef.current.invalidate([
        { path, change: 'removed', kind: entry.kind, contentHash: null },
      ]);
      await reloadProject(false);
    },
    [adapter, editor, reloadProject, requireSession, showNotice],
  );

  const restoreFromTrash = useCallback(
    async (entryId: string) => {
      const session = requireSession();
      await editor.current?.beforeWrite();
      const result = await adapter.restoreFromTrash(session.sessionId, entryId);
      void editor.current?.afterWrite([result.restoredPath]);
      setTrashVersion((version) => version + 1);
      showNotice('trash.restored', { path: result.restoredPath });
      await reloadProject(true);
    },
    [adapter, editor, reloadProject, requireSession, showNotice],
  );

  const setHistoryLocation = useCallback(
    async (location: HistoryLocation) => {
      const session = requireSession();
      const history = await adapter.setHistoryLocation(session.sessionId, location);
      commitSession({ ...session, history });
      setHistoryVersion((version) => version + 1);
    },
    [adapter, commitSession, requireSession],
  );

  const assignNewProjectId = useCallback(async () => {
    const session = requireSession();
    // The backend closes the session and opens the project again with a new session.
    if (editor.current !== null) {
      if (!(await editor.current.beforeClose(session.sessionId))) return;
      editor.current.dispose(session.sessionId);
    }
    const next = await adapter.assignNewProjectId(session.sessionId);
    sessionRef.current = next;
    cacheRef.current.clear();
    const [project, listing] = await Promise.all([
      loadProject(adapter, next.root, cacheRef.current),
      listSnapshots(next),
    ]);
    if (sessionRef.current?.sessionId !== next.sessionId) return;
    setState({ status: 'open', data: { session: next, project, ...listing } });
  }, [adapter, editor, listSnapshots, requireSession]);

  /** Remove edits from the recovery prompt. Close the prompt when it is empty. */
  const dropEdits = useCallback((editIds: readonly string[]) => {
    setRecovery((current) => {
      if (current === null) return null;
      const edits = current.edits.filter((edit) => !editIds.includes(edit.editId));
      return edits.length === 0 && current.interruptedChange === null
        ? null
        : { ...current, edits };
    });
  }, []);

  const keepEdits = useCallback(
    async (editIds: string[]) => {
      const session = requireSession();
      const paths = (recoveryRef.current?.edits ?? [])
        .filter((edit) => editIds.includes(edit.editId))
        .map((edit) => edit.path);
      await editor.current?.beforeWrite();
      await adapter.keepRecoveredEdits(session.sessionId, editIds);
      void editor.current?.afterWrite(paths.length === 0 ? 'all' : paths);
      dropEdits(editIds);
      await Promise.all([reloadProject(true), refreshSnapshots()]);
    },
    [adapter, dropEdits, editor, refreshSnapshots, reloadProject, requireSession],
  );

  const discardEdits = useCallback(
    async (editIds: string[]) => {
      const session = requireSession();
      await adapter.discardRecoveredEdits(session.sessionId, editIds);
      dropEdits(editIds);
    },
    [adapter, dropEdits, requireSession],
  );

  const dismissInterrupted = useCallback(async () => {
    const session = requireSession();
    await adapter.dismissInterruptedChange(session.sessionId);
    commitSession({ ...session, interruptedChange: null });
    setRecovery((current) =>
      current === null || current.edits.length === 0
        ? null
        : { ...current, interruptedChange: null },
    );
  }, [adapter, commitSession, requireSession]);

  /** Close the recovery prompt. The recovered edits stay in the recovery log until the next open. */
  const closeRecovery = useCallback(() => setRecovery(null), []);

  const startMigration = useCallback(async () => {
    const session = requireSession();
    const steps = planMigration(
      session.formatVersion ?? 0,
      session.supportedFormatVersion,
      adapter.migrationSteps ?? MIGRATIONS,
    );
    if (steps === null) {
      setMigration({ status: 'not_available' });
      return;
    }
    setMigration({ status: 'running' });
    try {
      const next = await runMigration(adapter, session, steps);
      commitSession(next);
      setMigration({ status: 'idle' });
      showNotice('migration.done', { supported: next.supportedFormatVersion });
      await Promise.all([reloadProject(true), refreshSnapshots()]);
    } catch (error) {
      if (error instanceof MigrationError) {
        setMigration({ status: 'failed', snapshotId: error.snapshotId });
        await refreshSnapshots();
      } else {
        setMigration({ status: 'idle' });
        throw error;
      }
    }
  }, [adapter, commitSession, refreshSnapshots, reloadProject, requireSession, showNotice]);

  return {
    state,
    notice,
    recovery,
    watcherError,
    historyVersion,
    trashVersion,
    lastSave,
    lastRestore,
    migration,
    openRoot,
    openWithDialog,
    reloadProject,
    saveMilestone,
    takeSnapshot,
    restoreSnapshot,
    deleteToTrash,
    restoreFromTrash,
    setHistoryLocation,
    assignNewProjectId,
    keepEdits,
    discardEdits,
    dismissInterrupted,
    closeRecovery,
    startMigration,
  };
}

export type ProjectController = ReturnType<typeof useProject>;
