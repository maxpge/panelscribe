// The application shell: top bar, navigator, work area, inspector, status bar, command palette and dialogs.

import { resultPath, type RecentProject, type SnapshotInfo } from '@panelscribe/core';
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AboutView } from './components/AboutView';
import { CommandPalette, type Command } from './components/CommandPalette';
import { ConfirmDialog } from './components/ConfirmDialog';
import { EditorArea, type SideMode } from './components/EditorArea';
import { FixedScreen } from './components/FixedScreen';
import { HistoryPanel } from './components/HistoryPanel';
import { Inspector, type InspectorTab } from './components/Inspector';
import { MilestoneDialog } from './components/MilestoneDialog';
import { Navigator, sectionName, type NavSection } from './components/Navigator';
import { ProjectOverview } from './components/ProjectOverview';
import { RecoveryDialog } from './components/RecoveryDialog';
import { RestoreDialog } from './components/RestoreDialog';
import { ResultView } from './components/ResultView';
import { SectionScreen } from './components/SectionScreen';
import { SessionBars } from './components/SessionBars';
import { StartScreen } from './components/StartScreen';
import { LANGUAGE_KEYS, StatusBar } from './components/StatusBar';
import { TopBar } from './components/TopBar';
import { TrashPanel } from './components/TrashPanel';
import { UnsavedDialog } from './components/UnsavedDialog';
import { moveToRegion } from './components/regions';
import { lastMilestone } from './components/snapshot-label';
import type { EditorCommand, EditorStatus, SectionEditorHandle } from './editor/types';
import { folderName } from './format';
import { useAdapter } from './platform/adapter-context';
import {
  isMilestoneShortcut,
  isReloadShortcut,
  isPaletteShortcut,
  milestoneShortcutKey,
  paletteShortcutKey,
  screenShortcut,
  screenShortcutKey,
} from './platform/shortcut';
import { navCount } from './project/counts';
import { storyEntries } from './project/load-project';
import { createPickerSource } from './project/picker-source';
import { withIssues, withSessionIssues } from './project/session-issues';
import { useEditorWorkspace } from './project/use-editor';
import { errorText, useProject, type EditorBridge } from './project/use-project';
import { t } from './text';
import { useColourMode } from './theme/colour-mode';
import {
  ABOUT,
  DEFAULT_SECTIONS,
  OVERVIEW,
  pickerOrderFor,
  sectionFilePath,
  type NavCount,
  type View,
} from './views';

export { folderName } from './format';

/** The work area is narrower than this: the context panel closes (docs/M3-DESIGN.md Section 5.1). */
const CONTEXT_MIN_REM = 60;
/** The work area is narrower than this: the outline also closes. */
const OUTLINE_MIN_REM = 45;

/** The dialog of the application shell. The recovery dialog comes from the project state. */
type Dialog =
  | { kind: 'milestone' }
  | { kind: 'restore'; snapshot: SnapshotInfo }
  | { kind: 'assign-new-id' }
  | { kind: 'move-to-trash'; path: string; id: string }
  | {
      kind: 'unsaved';
      paths: readonly string[];
      reason: 'project' | 'window';
      resolve: (close: boolean) => void;
    }
  | null;

/** The screen of a Markdown file of the project, or null. */
export function viewOfPath(path: string): View | null {
  const match = /^(sections|results)\/([^/]+)\.md$/.exec(path);
  if (match === null) return null;
  const id = match[2] ?? '';
  return match[1] === 'sections' ? { kind: 'section', id } : { kind: 'result', id };
}

/** The width of an element in rem. Null before the first measure or without ResizeObserver. */
function useWidthRem(element: HTMLElement | null): number | null {
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    if (element === null || typeof ResizeObserver === 'undefined') return;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const observer = new ResizeObserver((entries) => {
      const box = entries[0]?.contentRect;
      if (box !== undefined) setWidth(box.width / rem);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return width;
}

/** The mode of a side column from the choice of the user and the width of the work area. */
function sideMode(choice: boolean | null, wide: boolean): SideMode {
  const shown = choice ?? wide;
  if (!shown) return 'hidden';
  return wide ? 'shown' : 'overlay';
}

export function App() {
  const adapter = useAdapter();
  const editorBridge = useRef<EditorBridge | null>(null);
  const controller = useProject(adapter, editorBridge);
  const inspectorId = useId();
  const [view, setView] = useState<View>(OVERVIEW);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('problems');
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [recent, setRecent] = useState<RecentProject[] | null>(null);
  const [recentVersion, setRecentVersion] = useState(0);
  const [focusMode, setFocusMode] = useState(false);
  /** The message of the hidden live region after the last change of focus mode. */
  const [focusMessage, setFocusMessage] = useState<'on' | 'off' | null>(null);
  const [outlineChoice, setOutlineChoice] = useState<boolean | null>(null);
  const [contextChoice, setContextChoice] = useState<boolean | null>(null);
  const [editorCommands, setEditorCommands] = useState<readonly EditorCommand[]>([]);
  const [makeFileError, setMakeFileError] = useState<string | null>(null);
  const [workElement, setWorkElement] = useState<HTMLElement | null>(null);
  const { mode, toggle: toggleColourMode } = useColourMode();
  const focusBeforePalette = useRef<HTMLElement | null>(null);
  const restoreFocus = useRef(false);
  const editorHandle = useRef<SectionEditorHandle | null>(null);
  const paletteOpenRef = useRef(false);
  const shortcut = t(paletteShortcutKey());
  const milestoneShortcut = t(milestoneShortcutKey());
  const workWidth = useWidthRem(workElement);

  const { state, recovery, openWithDialog, openRoot } = controller;
  const data = state.status === 'open' ? state.data : null;
  const openProjectData = data?.project ?? null;
  const session = data?.session ?? null;
  const sessionId = session?.sessionId ?? null;
  const sessionRoot = session?.root ?? null;
  const canWrite = session?.access === 'read_write';
  // The history commands also work in a session that needs a format change (IPC.md, Section 7).
  const canUseHistory = canWrite || session?.readOnlyReason === 'format_needs_migration';
  const canSaveMilestone = canUseHistory && session?.history != null;

  const editorProject = useMemo(
    () => (sessionId === null || sessionRoot === null ? null : { sessionId, root: sessionRoot }),
    [sessionId, sessionRoot],
  );
  const editor = useEditorWorkspace(adapter, editorProject);

  // The screens show the problems of the check together with the problems of the session and the editor.
  const project = useMemo(
    () =>
      openProjectData === null || session === null
        ? null
        : {
            ...openProjectData,
            report: withIssues(withSessionIssues(openProjectData.report, session), editor.problems),
          },
    [openProjectData, session, editor.problems],
  );
  const report = project?.report ?? null;
  const story = useMemo(() => (report === null ? [] : storyEntries(report)), [report]);
  const milestone = lastMilestone(data?.snapshots ?? null);
  const modalOpen = recovery !== null || dialog !== null;

  // The sections of panelscribe.yaml for the navigator (Section 5.11).
  const sectionIds = report?.index.project?.sections ?? null;
  const navSections = useMemo((): NavSection[] => {
    const ids = [...new Set(sectionIds ?? DEFAULT_SECTIONS)];
    const missing = new Set(
      (report?.issues ?? [])
        .filter((issue) => issue.code === 'section.file_missing')
        .map((issue) => String(issue.params.id)),
    );
    return ids.map((id) => ({
      id,
      missing: missing.has(id),
      words: editor.words.get(sectionFilePath(id))?.text ?? null,
    }));
  }, [sectionIds, report, editor.words]);

  // The data of the "@" picker from the project model (Section 5.8).
  const projectIndex = report?.index ?? null;
  const pickerSource = useMemo(() => createPickerSource(() => projectIndex), [projectIndex]);

  // The open file of the editor, if the screen has one.
  const entryOfView =
    view.kind === 'result' ? (story.find((entry) => entry.id === view.id) ?? null) : null;
  // A Result file with a front matter that is not valid has issues with its own path. The editor then
  // shows the file read-only with the reason (docs/M3-DESIGN.md Section 5.4, frontMatter).
  const resultFileExists =
    view.kind === 'result' &&
    (entryOfView?.result != null ||
      (report?.issues.some((issue) => issue.path === resultPath(view.id)) ?? false));
  const editorPath =
    project === null || sessionId === null
      ? null
      : view.kind === 'section'
        ? sectionFilePath(view.id)
        : view.kind === 'result' && resultFileExists
          ? resultPath(view.id)
          : null;
  const editorStatus: EditorStatus | null =
    editorPath === null ? null : (editor.statusByPath.get(editorPath) ?? null);
  const editorReady = editor.sessions !== null && editor.stateReady;
  const sectionScreenOpen = view.kind === 'section' && editorPath !== null;
  const contextWide = workWidth === null || workWidth >= CONTEXT_MIN_REM;
  const outlineWide = workWidth === null || workWidth >= OUTLINE_MIN_REM;
  const outlineMode = sideMode(outlineChoice, outlineWide);
  const contextMode = sideMode(contextChoice, contextWide);

  // A change of the width class gives the automatic behaviour back.
  const [widthClass, setWidthClass] = useState(`${outlineWide}:${contextWide}`);
  if (widthClass !== `${outlineWide}:${contextWide}`) {
    setWidthClass(`${outlineWide}:${contextWide}`);
    setOutlineChoice(null);
    setContextChoice(null);
  }

  // Focus mode needs an editor screen. A conflict or an error stops it (Section 5.7).
  const saveKind = editorStatus?.save.kind ?? null;
  const focusAllowed = editorPath !== null && saveKind !== 'conflict' && saveKind !== 'cannotSave';
  const focusActive = focusMode && focusAllowed;
  if (focusMode && !focusAllowed) setFocusMode(false);

  // Read the recent projects for the start screen.
  const showStart = data === null;
  useEffect(() => {
    if (!showStart) return;
    let active = true;
    adapter.listRecentProjects().then(
      (list) => {
        if (active) setRecent(list);
      },
      () => {
        if (active) setRecent([]);
      },
    );
    return () => {
      active = false;
    };
  }, [adapter, showStart, recentVersion]);

  // ---------------------------------------------------------------------------------------------
  // The editor and the close (docs/M3-DESIGN.md Section 7.7)
  // ---------------------------------------------------------------------------------------------

  /** Ask the user what to do with unsaved changes. Give true to close. */
  const askUnsaved = useCallback(
    (paths: readonly string[], reason: 'project' | 'window') =>
      new Promise<boolean>((resolve) => setDialog({ kind: 'unsaved', paths, reason, resolve })),
    [],
  );

  const { flush, recheck, dispose } = editor;
  useEffect(() => {
    editorBridge.current = {
      beforeWrite: async () => {
        await flush();
      },
      afterWrite: (paths) => recheck(paths),
      beforeClose: async () => {
        const unsaved = await flush();
        return unsaved.length === 0 ? true : askUnsaved(unsaved, 'project');
      },
      dispose,
    };
  }, [flush, recheck, dispose, askUnsaved]);

  const onCloseRequested = useEffectEvent(async () => {
    const unsaved = await flush();
    const close = unsaved.length === 0 ? true : await askUnsaved(unsaved, 'window');
    await adapter.confirmClose(close).catch(() => undefined);
  });

  // The backend asks before the window closes (closeRequested).
  useEffect(() => {
    let active = true;
    let stop: (() => Promise<void>) | null = null;
    adapter
      .subscribeAppEvents((event) => {
        if (event.type === 'closeRequested') void onCloseRequested();
      })
      .then(
        (unsubscribe) => {
          if (active) stop = unsubscribe;
          else void unsubscribe().catch(() => undefined);
        },
        () => undefined,
      );
    return () => {
      active = false;
      if (stop !== null) void stop().catch(() => undefined);
    };
  }, [adapter]);

  // An own write sends no change event: after "Make the file", the check reads the project again.
  const { reloadProject } = controller;
  const missingPaths = useRef(new Set<string>());
  useEffect(() => {
    let created = false;
    for (const [path, status] of editor.statusByPath) {
      if (status.save.kind === 'missing') missingPaths.current.add(path);
      else if (status.save.kind !== 'loading' && missingPaths.current.delete(path)) created = true;
    }
    if (created) void reloadProject(true);
  }, [editor.statusByPath, reloadProject]);

  const makeFile = useCallback(async () => {
    if (sessionId === null || editorPath === null) return;
    setMakeFileError(null);
    try {
      await adapter.writeProjectFile(sessionId, editorPath, '', { kind: 'absent' });
    } catch (error) {
      setMakeFileError(errorText(error));
    }
    await recheck([editorPath]);
  }, [adapter, sessionId, editorPath, recheck]);

  // ---------------------------------------------------------------------------------------------
  // Actions
  // ---------------------------------------------------------------------------------------------

  const selectView = useCallback((next: View) => {
    setMakeFileError(null);
    setView(next);
  }, []);

  const openProject = useCallback(async () => {
    if (await openWithDialog()) selectView(OVERVIEW);
  }, [openWithDialog, selectView]);

  const openRecent = useCallback(
    async (root: string) => {
      if (await openRoot(root)) selectView(OVERVIEW);
    },
    [openRoot, selectView],
  );

  const forgetRecent = useCallback(
    (root: string) => {
      adapter.forgetRecentProject(root).then(
        () => setRecentVersion((version) => version + 1),
        () => setRecentVersion((version) => version + 1),
      );
    },
    [adapter],
  );

  const refreshEditorCommands = useCallback(() => {
    setEditorCommands(editorHandle.current?.commands() ?? []);
  }, []);

  const onCommandsChange = useCallback(() => {
    // The palette reads the commands again only while it is open. Each change of the text calls this.
    if (paletteOpenRef.current) refreshEditorCommands();
  }, [refreshEditorCommands]);

  const openPalette = useCallback(() => {
    focusBeforePalette.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    refreshEditorCommands();
    paletteOpenRef.current = true;
    setPaletteOpen(true);
  }, [refreshEditorCommands]);

  const closePalette = useCallback((restore: boolean) => {
    restoreFocus.current = restore;
    paletteOpenRef.current = false;
    setPaletteOpen(false);
  }, []);

  // Give the focus back after the palette closes. The shell is inert while the palette is open,
  // so the focus can move only after the next render.
  useEffect(() => {
    if (paletteOpen) return;
    if (restoreFocus.current) focusBeforePalette.current?.focus();
    restoreFocus.current = false;
    focusBeforePalette.current = null;
  }, [paletteOpen]);

  const showMilestoneDialog = useCallback(() => {
    if (canSaveMilestone) setDialog({ kind: 'milestone' });
  }, [canSaveMilestone]);

  const toggleFocusMode = useCallback(() => {
    if (!focusAllowed) return;
    setFocusMessage(focusActive ? 'off' : 'on');
    setFocusMode(!focusActive);
    // The text keeps the focus. The other regions are hidden in focus mode.
    setTimeout(() => editorHandle.current?.focus(), 0);
  }, [focusAllowed, focusActive]);

  const leaveFocusMode = useCallback(() => {
    setFocusMessage('off');
    setFocusMode(false);
  }, []);

  const toggleOutline = useCallback(() => {
    if (!sectionScreenOpen) return;
    setOutlineChoice(outlineMode === 'hidden');
  }, [sectionScreenOpen, outlineMode]);

  const toggleContextPanel = useCallback(() => {
    if (!sectionScreenOpen) return;
    setContextChoice(contextMode === 'hidden');
  }, [sectionScreenOpen, contextMode]);

  const changeSpellingLanguage = useCallback(() => {
    if (sessionId === null) return;
    editor.setSpellingLanguage(editor.spellingLanguage === 'en-US' ? 'en-GB' : 'en-US');
  }, [editor, sessionId]);

  const moveRegion = useCallback(
    (direction: 1 | -1) => {
      moveToRegion(document, direction, {
        skip: (name) => focusActive && name !== 'text',
        focusText: () => {
          const handle = editorHandle.current;
          if (handle === null) return false;
          handle.focus();
          return true;
        },
      });
    },
    [focusActive],
  );

  const onKeyDown = useEffectEvent((event: KeyboardEvent): void => {
    if (isPaletteShortcut(event)) {
      if (modalOpen) return;
      event.preventDefault();
      if (paletteOpen) closePalette(true);
      else openPalette();
      return;
    }
    if (isMilestoneShortcut(event)) {
      // The browser must not show its "Save as" dialog.
      event.preventDefault();
      if (!modalOpen && !paletteOpen) showMilestoneDialog();
      return;
    }
    if (modalOpen || paletteOpen) return;
    if (event.key === 'Escape' && focusActive && !event.defaultPrevented) {
      // The editor stops focus mode itself when the text has the focus (onLeaveFocusMode).
      const active = document.activeElement;
      if (!(active instanceof Element) || active.closest('.ps-section-editor') === null) {
        event.preventDefault();
        leaveFocusMode();
      }
      return;
    }
    const action = screenShortcut(event);
    if (action === null) return;
    event.preventDefault();
    if (action === 'next_region') moveRegion(1);
    else if (action === 'previous_region') moveRegion(-1);
    else if (action === 'toggle_focus_mode') toggleFocusMode();
    else if (action === 'toggle_outline') toggleOutline();
    else toggleContextPanel();
  });

  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKeyDown(event);
    // Section 7.3: a reload stops the async record and the async save. The capture phase stops the
    // reload keys before a dialog or the editor can stop the event.
    const stopReload = (event: KeyboardEvent) => {
      if (isReloadShortcut(event)) event.preventDefault();
    };
    window.addEventListener('keydown', listener);
    window.addEventListener('keydown', stopReload, true);
    return () => {
      window.removeEventListener('keydown', listener);
      window.removeEventListener('keydown', stopReload, true);
    };
  }, []);

  const toggleInspector = useCallback(() => setInspectorOpen((open) => !open), []);
  const showInspectorTab = useCallback((tab: InspectorTab) => {
    setInspectorTab(tab);
    setInspectorOpen(true);
  }, []);
  const showAbout = useCallback(() => selectView(ABOUT), [selectView]);
  const closeAbout = useCallback(() => selectView(OVERVIEW), [selectView]);
  const openResult = useCallback((id: string) => selectView({ kind: 'result', id }), [selectView]);

  const showEditorMessage = useCallback(() => {
    const message = document.querySelector<HTMLElement>('.ps-section-editor [role="alert"]');
    message?.focus();
  }, []);

  const loadHistorySize = useCallback(() => {
    if (sessionId === null) return Promise.reject(new Error('No session.'));
    return adapter.getHistorySize(sessionId);
  }, [adapter, sessionId]);

  const listTrash = useCallback(() => {
    if (sessionId === null) return Promise.resolve([]);
    return adapter.listTrash(sessionId);
  }, [adapter, sessionId]);

  // ---------------------------------------------------------------------------------------------
  // Commands (Section 12)
  // ---------------------------------------------------------------------------------------------

  const commands: Command[] = [
    { id: 'open-project', label: t('palette.open_project'), run: () => void openProject() },
    ...(canSaveMilestone
      ? [
          {
            id: 'save-milestone',
            label: t('palette.save_milestone'),
            detail: milestoneShortcut,
            movesFocus: true,
            run: showMilestoneDialog,
          },
        ]
      : []),
    { id: 'toggle-inspector', label: t('palette.toggle_inspector'), run: toggleInspector },
    ...(data === null
      ? []
      : [
          {
            id: 'show-history',
            label: t('palette.show_history'),
            run: () => showInspectorTab('history'),
          },
          {
            id: 'show-trash',
            label: t('palette.show_trash'),
            run: () => showInspectorTab('trash'),
          },
          {
            id: 'spelling-language',
            label: t('palette.spelling_language'),
            detail: t('palette.spelling_language_now', {
              language: t(LANGUAGE_KEYS[editor.spellingLanguage]),
            }),
            run: changeSpellingLanguage,
          },
        ]),
    ...(focusAllowed
      ? [
          {
            id: 'toggle-focus-mode',
            label: t('palette.toggle_focus_mode'),
            detail: t(screenShortcutKey('toggle_focus_mode')),
            run: toggleFocusMode,
          },
        ]
      : []),
    ...(sectionScreenOpen
      ? [
          {
            id: 'toggle-outline',
            label: t('palette.toggle_outline'),
            detail: t(screenShortcutKey('toggle_outline')),
            run: toggleOutline,
          },
          {
            id: 'toggle-context-panel',
            label: t('palette.toggle_context_panel'),
            detail: t(screenShortcutKey('toggle_context_panel')),
            run: toggleContextPanel,
          },
        ]
      : []),
    ...(saveKind === 'missing' && canWrite
      ? [{ id: 'make-file', label: t('palette.make_file'), run: () => void makeFile() }]
      : []),
    ...editorCommands.map((command): Command => ({
      id: `editor-${command.id}`,
      label: t(command.labelKey),
      ...(command.shortcutKey === null ? {} : { detail: t(command.shortcutKey) }),
      // The command runs after the palette gives the focus back to the text.
      run: () => {
        setTimeout(() => editorHandle.current?.runCommand(command.id), 0);
      },
    })),
    {
      id: 'toggle-colour-mode',
      label: t('palette.toggle_colour_mode'),
      detail: t('palette.colour_mode_now', {
        mode: t(mode === 'dark' ? 'colour_mode.dark' : 'colour_mode.light'),
      }),
      run: toggleColourMode,
    },
    ...(data === null
      ? []
      : navSections.map((section): Command => ({
          id: `go-to-section-${section.id}`,
          label: t('palette.go_to_section', {
            name: section.id === 'results' ? t('nav.results') : sectionName(section.id),
          }),
          movesFocus: true,
          run: () =>
            selectView(
              section.id === 'results'
                ? { kind: 'screen', id: 'results' }
                : { kind: 'section', id: section.id },
            ),
        }))),
    { id: 'show-about', label: t('palette.show_about'), movesFocus: true, run: showAbout },
  ];

  const count = (group: NavCount): number | null =>
    project?.check === 'full' ? navCount(project.report, group) : null;

  // ---------------------------------------------------------------------------------------------
  // The work area
  // ---------------------------------------------------------------------------------------------

  const editorProps = {
    adapter,
    canWrite,
    pickerSource,
    focusMode: focusActive,
    spellingLanguage: editor.spellingLanguage,
    editorRef: editorHandle,
    getEditor: () => editorHandle.current,
    onStatus: editor.noteStatus,
    onPlace: editor.notePlace,
    onProblems: editor.noteProblems,
    onLeaveFocusMode: leaveFocusMode,
    onCommandsChange,
  };

  let work: ReactNode;
  if (view.kind === 'about') {
    work = <AboutView onClose={closeAbout} />;
  } else if (project === null) {
    work = (
      <StartScreen
        opening={state.status === 'opening'}
        error={state.status === 'failed' ? state.error : null}
        isMock={adapter.kind === 'mock'}
        shortcut={shortcut}
        recent={recent}
        onOpen={() => void openProject()}
        onOpenRecent={(root) => void openRecent(root)}
        onForgetRecent={forgetRecent}
      />
    );
  } else if (view.kind === 'result') {
    const position = story.findIndex((entry) => entry.id === view.id);
    const entry = story[position];
    work =
      entry === undefined ? (
        <ProjectOverview project={project} onOpenResult={openResult} />
      ) : (
        <ResultView
          entry={entry}
          number={position + 1}
          canWrite={canWrite}
          onMoveToTrash={(path) => setDialog({ kind: 'move-to-trash', path, id: entry.id })}
          textPane={
            editorPath !== null && sessionId !== null && editorReady ? (
              <EditorArea
                key={`${sessionId}:${editorPath}`}
                {...editorProps}
                file={{ sessionId, relativePath: editorPath, kind: 'result' }}
                layout="pane"
                name={entry.result?.frontMatter.title ?? entry.id}
                pickerOrder={pickerOrderFor(null)}
                initialPlace={editor.placeFor(editorPath)}
                todo={entry.result?.frontMatter.todo ?? []}
              />
            ) : null
          }
        />
      );
  } else if (view.kind === 'section') {
    work =
      sessionId === null || !editorReady ? (
        <p className="note">{t('editor_area.loading')}</p>
      ) : (
        <SectionScreen
          key={`${sessionId}:${view.id}`}
          {...editorProps}
          sessionId={sessionId}
          id={view.id}
          title={sectionName(view.id)}
          pickerOrder={pickerOrderFor(view.id)}
          initialPlace={editor.placeFor(sectionFilePath(view.id))}
          outline={outlineMode}
          context={contextMode}
        />
      );
  } else if (view.id === 'overview') {
    work = <ProjectOverview project={project} onOpenResult={openResult} />;
  } else {
    work = <FixedScreen id={view.id} story={story} onOpenResult={openResult} />;
  }

  const historyContent =
    data === null ? null : (
      <HistoryPanel
        key={data.session.sessionId}
        session={data.session}
        snapshots={data.snapshots}
        snapshotsError={data.snapshotsError}
        historyVersion={controller.historyVersion}
        lastSave={controller.lastSave}
        lastRestore={controller.lastRestore}
        milestoneShortcut={milestoneShortcut}
        onSaveMilestone={showMilestoneDialog}
        onTakeSnapshot={controller.takeSnapshot}
        onRestore={(snapshot) => setDialog({ kind: 'restore', snapshot })}
        onSetLocation={controller.setHistoryLocation}
        onLoadSize={loadHistorySize}
      />
    );

  const trashContent =
    data === null ? null : (
      <TrashPanel
        sessionId={data.session.sessionId}
        trashVersion={controller.trashVersion}
        canWrite={canWrite}
        onList={listTrash}
        onRestore={controller.restoreFromTrash}
      />
    );

  const notice =
    makeFileError !== null
      ? t('make_file.failed', { message: makeFileError })
      : controller.notice === null
        ? null
        : t(controller.notice.key, controller.notice.params);

  const closeUnsaved = (close: boolean) => {
    if (dialog?.kind !== 'unsaved') return;
    const first = dialog.paths[0];
    setDialog(null);
    dialog.resolve(close);
    if (!close && first !== undefined) {
      const target = viewOfPath(first);
      if (target !== null) selectView(target);
    }
  };

  const shellClasses = ['shell'];
  if (focusActive) shellClasses.push('focus-mode');
  const bodyClasses = ['body'];
  if (inspectorOpen) bodyClasses.push('body-with-inspector');

  return (
    <>
      <div className={shellClasses.join(' ')} inert={paletteOpen || modalOpen}>
        <TopBar
          projectName={project === null ? null : folderName(project.root)}
          profile={report?.index.project?.profile ?? null}
          readOnly={session?.access === 'read_only'}
          inspectorOpen={inspectorOpen}
          inspectorId={inspectorId}
          shortcut={shortcut}
          words={editorStatus?.words ?? null}
          onToggleInspector={toggleInspector}
          onOpenPalette={openPalette}
        />
        <div className={bodyClasses.join(' ')}>
          <Navigator
            hasProject={project !== null}
            story={story}
            sections={navSections}
            count={count}
            view={view}
            onSelect={selectView}
          />
          <main className="work" aria-label={t('work.label')} ref={setWorkElement}>
            {session !== null && view.kind !== 'about' && (
              <SessionBars
                key={session.sessionId}
                session={session}
                migration={controller.migration}
                watcherError={controller.watcherError}
                onStartMigration={controller.startMigration}
                onRestoreSnapshot={controller.restoreSnapshot}
                onSetHistoryLocation={controller.setHistoryLocation}
              />
            )}
            {work}
          </main>
          <Inspector
            id={inspectorId}
            open={inspectorOpen}
            tab={inspectorTab}
            onSelectTab={setInspectorTab}
            report={report}
            onAssignNewId={canWrite ? () => setDialog({ kind: 'assign-new-id' }) : undefined}
            history={historyContent}
            trash={trashContent}
            onClose={() => setInspectorOpen(false)}
          />
        </div>
        <StatusBar
          problemCount={report === null ? null : report.issues.length}
          lastMilestone={milestone}
          notice={notice}
          aboutOpen={view.kind === 'about'}
          onShowProblems={() => showInspectorTab('problems')}
          onShowAbout={showAbout}
          editor={editorStatus}
          spellingLanguage={data === null ? null : editor.spellingLanguage}
          onShowEditorMessage={showEditorMessage}
          onChangeSpellingLanguage={changeSpellingLanguage}
        />
        <div className="visually-hidden" aria-live="polite" data-testid="focus-mode-message">
          {focusActive ? t('focus_mode.on') : focusMessage === 'off' ? t('focus_mode.off') : ''}
        </div>
      </div>
      {paletteOpen && <CommandPalette commands={commands} onClose={closePalette} />}
      {recovery !== null && (
        <RecoveryDialog
          prompt={recovery}
          canWrite={canWrite}
          canRestore={canUseHistory}
          onRestoreSnapshot={controller.restoreSnapshot}
          onDismissInterrupted={controller.dismissInterrupted}
          onKeep={controller.keepEdits}
          onDiscard={controller.discardEdits}
          onClose={controller.closeRecovery}
        />
      )}
      {recovery === null && dialog?.kind === 'milestone' && (
        <MilestoneDialog onSave={controller.saveMilestone} onClose={() => setDialog(null)} />
      )}
      {recovery === null && dialog?.kind === 'restore' && (
        <RestoreDialog
          snapshot={dialog.snapshot}
          onRestore={controller.restoreSnapshot}
          onClose={() => setDialog(null)}
        />
      )}
      {recovery === null && dialog?.kind === 'assign-new-id' && (
        <ConfirmDialog
          title={t('problem.assign_new_id')}
          text={t('problem.assign_new_id_confirm')}
          confirmLabel={t('problem.assign_new_id')}
          onConfirm={controller.assignNewProjectId}
          onClose={() => setDialog(null)}
          testId="assign-id-dialog"
        />
      )}
      {recovery === null && dialog?.kind === 'move-to-trash' && (
        <ConfirmDialog
          title={t('result.move_to_trash')}
          text={t('result.move_to_trash_confirm', { id: dialog.id })}
          confirmLabel={t('result.move_to_trash')}
          onConfirm={() => controller.deleteToTrash(dialog.path)}
          onClose={() => setDialog(null)}
          testId="trash-confirm-dialog"
        />
      )}
      {dialog?.kind === 'unsaved' && (
        <UnsavedDialog
          paths={dialog.paths}
          reason={dialog.reason}
          onGoToFile={() => closeUnsaved(false)}
          onClose={() => closeUnsaved(true)}
        />
      )}
    </>
  );
}
