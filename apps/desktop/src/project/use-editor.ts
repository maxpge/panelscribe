// The editor of the open project: the sessions module of part A, the file editor-state.json (last places
// and the spelling language), the status of the open files and their problems
// (docs/M3-DESIGN.md Sections 7.7, 10.8, 11 and 17.2).

import type { ManuscriptWordCount, ValidationIssue } from '@panelscribe/core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ProjectSessions } from '../editor/sessions';
import type { EditorStatus } from '../editor/types';
import {
  emptyEditorState,
  type DesktopAdapter,
  type EditorPlace,
  type EditorStateFile,
  type SpellingLanguage,
} from '../platform/types';

/** The minimum time between two writes of editor-state.json (Section 11). */
export const PLACE_WRITE_INTERVAL_MS = 2000;
/** The maximum time that flushAll waits before a close (Section 7.7). */
export const FLUSH_TIMEOUT_MS = 5000;

/** The sessions module of the editor. Part B loads it with import() (Section 14.3). */
export interface SessionsModule {
  getEditorSessions(
    adapter: DesktopAdapter,
    sessionId: string,
    projectRoot?: string | null,
  ): ProjectSessions;
}

/** Load the sessions module. The module has no static import of the editor chunk. */
export function loadSessionsModule(): Promise<SessionsModule> {
  return import('../editor/sessions');
}

/** The spelling language from the language of the system: en-GB gives English (UK), else English (US). */
export function defaultSpellingLanguage(language: string | undefined): SpellingLanguage {
  return language !== undefined && language.toLowerCase().startsWith('en-gb') ? 'en-GB' : 'en-US';
}

function systemLanguage(): string | undefined {
  return typeof navigator === 'undefined' ? undefined : navigator.language;
}

/** The open project for the editor: the session and the project root. */
export interface EditorProject {
  sessionId: string;
  root: string;
}

export interface EditorWorkspace {
  /** The sessions of the open project, or null while the module loads. */
  sessions: ProjectSessions | null;
  spellingLanguage: SpellingLanguage;
  setSpellingLanguage: (language: SpellingLanguage) => void;
  /** The last place of a file from editor-state.json, or null. */
  placeFor: (path: string) => EditorPlace | null;
  /** Keep the place of a file. The file editor-state.json changes a maximum of one time in 2 s. */
  notePlace: (path: string, place: EditorPlace) => void;
  /** True after the read of editor-state.json. The editor waits for the place. */
  stateReady: boolean;
  /** The status of each open file, by path. */
  statusByPath: ReadonlyMap<string, EditorStatus>;
  noteStatus: (status: EditorStatus) => void;
  /** The problems of the editor: the problems of each file and the problems of the label index. */
  problems: readonly ValidationIssue[];
  noteProblems: (path: string, issues: readonly ValidationIssue[]) => void;
  /** The word count of each Markdown file. */
  words: ReadonlyMap<string, ManuscriptWordCount>;
  /** Save each dirty file and write editor-state.json. Give the paths with unsaved changes. */
  flush: (timeoutMs?: number) => Promise<string[]>;
  /** Read the open files again after a write of M1 (Section 7.4). */
  recheck: (paths: readonly string[] | 'all') => Promise<void>;
  /** Stop the work of a session. Call flush first. */
  dispose: (sessionId: string) => void;
}

/** A value with the session ID of its project. */
interface Tagged<T> {
  sessionId: string | null;
  value: T;
}

function untagged<T>(value: T): Tagged<T> {
  return { sessionId: null, value };
}

/** The value if it has the session ID, else the fallback. */
function valueFor<T>(tagged: Tagged<T>, sessionId: string | null, fallback: T): T {
  return sessionId !== null && tagged.sessionId === sessionId ? tagged.value : fallback;
}

interface IndexData {
  words: ReadonlyMap<string, ManuscriptWordCount>;
  problems: readonly ValidationIssue[];
}

const EMPTY_INDEX: IndexData = { words: new Map(), problems: [] };
const EMPTY_STATE: EditorStateFile = emptyEditorState();
const EMPTY_MAP: ReadonlyMap<string, never> = new Map<string, never>();

export function useEditorWorkspace(
  adapter: DesktopAdapter,
  project: EditorProject | null,
  loadModule: () => Promise<SessionsModule> = loadSessionsModule,
): EditorWorkspace {
  const sessionId = project?.sessionId ?? null;
  const root = project?.root ?? null;
  // Each value has the session ID of its project. A value of a different session is not used.
  const [loaded, setLoaded] = useState<Tagged<ProjectSessions | null>>(untagged(null));
  const [stored, setStored] = useState<Tagged<EditorStateFile | null>>(untagged(null));
  const [statuses, setStatuses] = useState<Tagged<ReadonlyMap<string, EditorStatus>>>(
    untagged(new Map()),
  );
  const [fileProblems, setFileProblems] = useState<
    Tagged<ReadonlyMap<string, readonly ValidationIssue[]>>
  >(untagged(new Map()));
  const [indexData, setIndexData] = useState<Tagged<IndexData>>(untagged(EMPTY_INDEX));

  const sessionsRef = useRef<ProjectSessions | null>(null);
  const stateRef = useRef<{ sessionId: string | null; state: EditorStateFile }>({
    sessionId: null,
    state: emptyEditorState(),
  });
  const writeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastWrite = useRef(0);
  const dirtyState = useRef(false);
  const writing = useRef<Promise<void>>(Promise.resolve());

  // ---------------------------------------------------------------------------------
  // editor-state.json
  // ---------------------------------------------------------------------------------

  /** Write the state now, after the write that runs. A failure is not shown: the state is not text. */
  const writeState = useCallback((): Promise<void> => {
    if (writeTimer.current !== null) {
      clearTimeout(writeTimer.current);
      writeTimer.current = null;
    }
    const { sessionId: id, state } = stateRef.current;
    if (id === null || !dirtyState.current) return writing.current;
    dirtyState.current = false;
    lastWrite.current = Date.now();
    writing.current = writing.current
      .then(() => adapter.writeEditorState(id, state))
      .catch(() => undefined);
    return writing.current;
  }, [adapter]);

  const scheduleWrite = useCallback(() => {
    dirtyState.current = true;
    if (writeTimer.current !== null) return;
    const wait = Math.max(0, lastWrite.current + PLACE_WRITE_INTERVAL_MS - Date.now());
    writeTimer.current = setTimeout(() => {
      writeTimer.current = null;
      void writeState();
    }, wait);
  }, [writeState]);

  const changeState = useCallback(
    (change: (state: EditorStateFile) => EditorStateFile) => {
      const id = stateRef.current.sessionId;
      if (id === null) return;
      const next = change(stateRef.current.state);
      stateRef.current = { sessionId: id, state: next };
      setStored({ sessionId: id, value: next });
      scheduleWrite();
    },
    [scheduleWrite],
  );

  // Read the state at the open of a project.
  useEffect(() => {
    stateRef.current = { sessionId, state: emptyEditorState() };
    dirtyState.current = false;
    if (sessionId === null) return;
    let active = true;
    adapter.readEditorState(sessionId).then(
      (state) => {
        if (!active || stateRef.current.sessionId !== sessionId) return;
        stateRef.current = { sessionId, state };
        setStored({ sessionId, value: state });
      },
      () => {
        if (active) setStored({ sessionId, value: emptyEditorState() });
      },
    );
    return () => {
      active = false;
    };
  }, [adapter, sessionId]);

  // ---------------------------------------------------------------------------------
  // The sessions module
  // ---------------------------------------------------------------------------------

  useEffect(() => {
    sessionsRef.current = null;
    if (sessionId === null) return;
    let active = true;
    let unsubscribe: (() => void) | null = null;
    loadModule().then(
      (module) => {
        if (!active) return;
        const next = module.getEditorSessions(adapter, sessionId, root);
        sessionsRef.current = next;
        setLoaded({ sessionId, value: next });
        const update = () => {
          setIndexData({
            sessionId,
            value: { words: next.wordsByPath(), problems: next.labelIndex.problems() },
          });
        };
        update();
        unsubscribe = next.subscribe(update);
      },
      () => undefined,
    );
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [adapter, sessionId, root, loadModule]);

  // ---------------------------------------------------------------------------------
  // Actions
  // ---------------------------------------------------------------------------------

  const sessions = valueFor(loaded, sessionId, null);
  const storedState = valueFor(stored, sessionId, null);
  const editorState = storedState ?? EMPTY_STATE;
  const statusByPath = valueFor(statuses, sessionId, EMPTY_MAP);
  const problemsByPath = valueFor(fileProblems, sessionId, EMPTY_MAP);
  const { words, problems: labelProblems } = valueFor(indexData, sessionId, EMPTY_INDEX);

  const spellingLanguage =
    editorState.spellingLanguage ?? defaultSpellingLanguage(systemLanguage());

  const setSpellingLanguage = useCallback(
    (language: SpellingLanguage) => {
      changeState((state) => ({ ...state, spellingLanguage: language }));
    },
    [changeState],
  );

  const placeFor = useCallback(
    (path: string): EditorPlace | null =>
      Object.hasOwn(editorState.files, path) ? (editorState.files[path] ?? null) : null,
    [editorState],
  );

  const notePlace = useCallback(
    (path: string, place: EditorPlace) => {
      changeState((state) => ({ ...state, files: { ...state.files, [path]: place } }));
    },
    [changeState],
  );

  const noteStatus = useCallback(
    (status: EditorStatus) => {
      if (sessionId === null || status.file.sessionId !== sessionId) return;
      setStatuses((current) => {
        const next = new Map(valueFor(current, sessionId, EMPTY_MAP));
        next.set(status.file.relativePath, status);
        return { sessionId, value: next };
      });
    },
    [sessionId],
  );

  const noteProblems = useCallback(
    (path: string, issues: readonly ValidationIssue[]) => {
      if (sessionId === null) return;
      setFileProblems((current) => {
        const before = valueFor(current, sessionId, EMPTY_MAP);
        const old = before.get(path);
        if ((old === undefined || old.length === 0) && issues.length === 0) return current;
        const next = new Map(before);
        if (issues.length === 0) next.delete(path);
        else next.set(path, issues);
        return { sessionId, value: next };
      });
    },
    [sessionId],
  );

  const flush = useCallback(
    async (timeoutMs: number = FLUSH_TIMEOUT_MS): Promise<string[]> => {
      const current = sessionsRef.current;
      const result = current === null ? { unsaved: [] } : await current.flushAll(timeoutMs);
      await writeState();
      return result.unsaved;
    },
    [writeState],
  );

  const recheck = useCallback(async (paths: readonly string[] | 'all') => {
    await sessionsRef.current?.recheck(paths);
  }, []);

  const dispose = useCallback((id: string) => {
    const current = sessionsRef.current;
    if (current !== null && current.sessionId === id) {
      current.dispose(id);
      sessionsRef.current = null;
      setLoaded(untagged(null));
    }
  }, []);

  // Stop the timer at the end.
  useEffect(
    () => () => {
      if (writeTimer.current !== null) clearTimeout(writeTimer.current);
    },
    [],
  );

  const problems = useMemo(
    () => [...[...problemsByPath.values()].flat(), ...labelProblems],
    [problemsByPath, labelProblems],
  );

  return {
    sessions,
    spellingLanguage,
    setSpellingLanguage,
    placeFor,
    notePlace,
    stateReady: storedState !== null,
    statusByPath,
    noteStatus,
    problems,
    noteProblems,
    words,
    flush,
    recheck,
    dispose,
  };
}
