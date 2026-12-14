// The application shell: top bar, navigator, work area, inspector, status bar, command palette and dialogs.

import type { RecentProject, SnapshotInfo } from '@panelscribe/core';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { AboutView } from './components/AboutView';
import { CommandPalette, type Command } from './components/CommandPalette';
import { ConfirmDialog } from './components/ConfirmDialog';
import { HistoryPanel } from './components/HistoryPanel';
import { Inspector, type InspectorTab } from './components/Inspector';
import { MilestoneDialog } from './components/MilestoneDialog';
import { Navigator } from './components/Navigator';
import { ProjectOverview } from './components/ProjectOverview';
import { RecoveryDialog } from './components/RecoveryDialog';
import { RestoreDialog } from './components/RestoreDialog';
import { ResultView } from './components/ResultView';
import { SectionScreen } from './components/SectionScreen';
import { SessionBars } from './components/SessionBars';
import { StartScreen } from './components/StartScreen';
import { StatusBar } from './components/StatusBar';
import { TopBar } from './components/TopBar';
import { TrashPanel } from './components/TrashPanel';
import { lastMilestone } from './components/snapshot-label';
import { folderName } from './format';
import { useAdapter } from './platform/adapter-context';
import {
  isMilestoneShortcut,
  isPaletteShortcut,
  milestoneShortcutKey,
  paletteShortcutKey,
} from './platform/shortcut';
import { navCount } from './project/counts';
import { storyEntries } from './project/load-project';
import { withSessionIssues } from './project/session-issues';
import { useProject } from './project/use-project';
import { t } from './text';
import { useColourMode } from './theme/colour-mode';
import { ABOUT, OVERVIEW, type NavCount, type View } from './views';

export { folderName } from './format';

/** The dialog of the application shell. The recovery dialog comes from the project state. */
type Dialog =
  | { kind: 'milestone' }
  | { kind: 'restore'; snapshot: SnapshotInfo }
  | { kind: 'assign-new-id' }
  | { kind: 'move-to-trash'; path: string; id: string }
  | null;

export function App() {
  const adapter = useAdapter();
  const controller = useProject(adapter);
  const inspectorId = useId();
  const [view, setView] = useState<View>(OVERVIEW);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('problems');
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [recent, setRecent] = useState<RecentProject[] | null>(null);
  const [recentVersion, setRecentVersion] = useState(0);
  const { mode, toggle: toggleColourMode } = useColourMode();
  const focusBeforePalette = useRef<HTMLElement | null>(null);
  const restoreFocus = useRef(false);
  const shortcut = t(paletteShortcutKey());
  const milestoneShortcut = t(milestoneShortcutKey());

  const { state, recovery, openWithDialog, openRoot } = controller;
  const data = state.status === 'open' ? state.data : null;
  const openProjectData = data?.project ?? null;
  const session = data?.session ?? null;
  const sessionId = session?.sessionId ?? null;
  const canWrite = session?.access === 'read_write';
  // The history commands also work in a session that needs a format change (IPC.md, Section 7).
  const canUseHistory = canWrite || session?.readOnlyReason === 'format_needs_migration';
  const canSaveMilestone = canUseHistory && session?.history != null;
  // The screens show the problems of the check together with the problems of the session.
  const project = useMemo(
    () =>
      openProjectData === null || session === null
        ? null
        : { ...openProjectData, report: withSessionIssues(openProjectData.report, session) },
    [openProjectData, session],
  );
  const report = project?.report ?? null;
  const story = useMemo(() => (report === null ? [] : storyEntries(report)), [report]);
  const milestone = lastMilestone(data?.snapshots ?? null);
  const modalOpen = recovery !== null || dialog !== null;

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

  const openProject = useCallback(async () => {
    if (await openWithDialog()) setView(OVERVIEW);
  }, [openWithDialog]);

  const openRecent = useCallback(
    async (root: string) => {
      if (await openRoot(root)) setView(OVERVIEW);
    },
    [openRoot],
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

  const openPalette = useCallback(() => {
    focusBeforePalette.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setPaletteOpen(true);
  }, []);

  const closePalette = useCallback((restore: boolean) => {
    restoreFocus.current = restore;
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

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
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
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [paletteOpen, modalOpen, openPalette, closePalette, showMilestoneDialog]);

  const toggleInspector = useCallback(() => setInspectorOpen((open) => !open), []);
  const showInspectorTab = useCallback((tab: InspectorTab) => {
    setInspectorTab(tab);
    setInspectorOpen(true);
  }, []);
  const showAbout = useCallback(() => setView(ABOUT), []);
  const closeAbout = useCallback(() => setView(OVERVIEW), []);
  const openResult = useCallback((id: string) => setView({ kind: 'result', id }), []);

  const loadHistorySize = useCallback(() => {
    if (sessionId === null) return Promise.reject(new Error('No session.'));
    return adapter.getHistorySize(sessionId);
  }, [adapter, sessionId]);

  const listTrash = useCallback(() => {
    if (sessionId === null) return Promise.resolve([]);
    return adapter.listTrash(sessionId);
  }, [adapter, sessionId]);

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
        ]),
    {
      id: 'toggle-colour-mode',
      label: t('palette.toggle_colour_mode'),
      detail: t('palette.colour_mode_now', {
        mode: t(mode === 'dark' ? 'colour_mode.dark' : 'colour_mode.light'),
      }),
      run: toggleColourMode,
    },
    { id: 'show-about', label: t('palette.show_about'), movesFocus: true, run: showAbout },
  ];

  const count = (group: NavCount): number | null =>
    project?.check === 'full' ? navCount(project.report, group) : null;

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
        />
      );
  } else if (view.id === 'overview') {
    work = <ProjectOverview project={project} onOpenResult={openResult} />;
  } else {
    work = <SectionScreen id={view.id} story={story} onOpenResult={openResult} />;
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
    controller.notice === null ? null : t(controller.notice.key, controller.notice.params);

  return (
    <>
      <div className="shell" inert={paletteOpen || modalOpen}>
        <TopBar
          projectName={project === null ? null : folderName(project.root)}
          profile={report?.index.project?.profile ?? null}
          readOnly={session?.access === 'read_only'}
          inspectorOpen={inspectorOpen}
          inspectorId={inspectorId}
          shortcut={shortcut}
          onToggleInspector={toggleInspector}
          onOpenPalette={openPalette}
        />
        <div className={inspectorOpen ? 'body body-with-inspector' : 'body'}>
          <Navigator
            hasProject={project !== null}
            story={story}
            count={count}
            view={view}
            onSelect={setView}
          />
          <main className="work" aria-label={t('work.label')}>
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
        />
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
    </>
  );
}
