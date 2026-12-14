// The application shell: top bar, navigator, work area, inspector, status bar and command palette.

import { isAdapterError } from '@panelscribe/core';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { AboutView } from './components/AboutView';
import { CommandPalette, type Command } from './components/CommandPalette';
import { Inspector } from './components/Inspector';
import { Navigator } from './components/Navigator';
import { ProjectOverview } from './components/ProjectOverview';
import { ResultView } from './components/ResultView';
import { SectionScreen } from './components/SectionScreen';
import { StartScreen } from './components/StartScreen';
import { StatusBar } from './components/StatusBar';
import { TopBar } from './components/TopBar';
import { useAdapter } from './platform/adapter-context';
import { isPaletteShortcut, paletteShortcutKey } from './platform/shortcut';
import { navCount } from './project/counts';
import { loadProject, storyEntries, type OpenProject } from './project/load-project';
import { messageText, t } from './text';
import { useColourMode } from './theme/colour-mode';
import { ABOUT, OVERVIEW, type NavCount, type View } from './views';

type ProjectState =
  | { status: 'none' }
  | { status: 'opening' }
  | { status: 'open'; project: OpenProject }
  | { status: 'failed'; error: string };

/** Give the last part of a folder path, for example "x-growth-paper". */
export function folderName(path: string): string {
  const parts = path.split(/[/\\]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

function errorText(error: unknown): string {
  if (isAdapterError(error)) return messageText(error.messageKey, error.params);
  return t('start.open_failed_unknown');
}

export function App() {
  const adapter = useAdapter();
  const inspectorId = useId();
  const [projectState, setProjectState] = useState<ProjectState>({ status: 'none' });
  const [view, setView] = useState<View>(OVERVIEW);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const { mode, toggle: toggleColourMode } = useColourMode();
  const focusBeforePalette = useRef<HTMLElement | null>(null);
  const restoreFocus = useRef(false);
  const shortcut = t(paletteShortcutKey());

  const project = projectState.status === 'open' ? projectState.project : null;
  const report = project?.report ?? null;
  const story = useMemo(() => (report === null ? [] : storyEntries(report)), [report]);

  const openProject = useCallback(async () => {
    let root: string | null;
    try {
      root = await adapter.selectProjectFolder();
    } catch (error) {
      setProjectState({ status: 'failed', error: errorText(error) });
      return;
    }
    if (root === null) return;
    setProjectState({ status: 'opening' });
    try {
      const opened = await loadProject(adapter, root);
      setProjectState({ status: 'open', project: opened });
      setView(OVERVIEW);
    } catch (error) {
      setProjectState({ status: 'failed', error: errorText(error) });
    }
  }, [adapter]);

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

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!isPaletteShortcut(event)) return;
      event.preventDefault();
      if (paletteOpen) closePalette(true);
      else openPalette();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [paletteOpen, openPalette, closePalette]);

  const toggleInspector = useCallback(() => setInspectorOpen((open) => !open), []);
  const showAbout = useCallback(() => setView(ABOUT), []);
  const closeAbout = useCallback(() => setView(OVERVIEW), []);
  const openResult = useCallback((id: string) => setView({ kind: 'result', id }), []);

  const commands: Command[] = [
    { id: 'open-project', label: t('palette.open_project'), run: () => void openProject() },
    { id: 'toggle-inspector', label: t('palette.toggle_inspector'), run: toggleInspector },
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
        opening={projectState.status === 'opening'}
        error={projectState.status === 'failed' ? projectState.error : null}
        isMock={adapter.kind === 'mock'}
        shortcut={shortcut}
        onOpen={() => void openProject()}
      />
    );
  } else if (view.kind === 'result') {
    const position = story.findIndex((entry) => entry.id === view.id);
    const entry = story[position];
    work =
      entry === undefined ? (
        <ProjectOverview project={project} onOpenResult={openResult} />
      ) : (
        <ResultView entry={entry} number={position + 1} />
      );
  } else if (view.id === 'overview') {
    work = <ProjectOverview project={project} onOpenResult={openResult} />;
  } else {
    work = <SectionScreen id={view.id} story={story} onOpenResult={openResult} />;
  }

  return (
    <>
      <div className="shell" inert={paletteOpen}>
        <TopBar
          projectName={project === null ? null : folderName(project.root)}
          profile={project?.report.index.project?.profile ?? null}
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
            {work}
          </main>
          <Inspector
            id={inspectorId}
            open={inspectorOpen}
            report={report}
            onClose={() => setInspectorOpen(false)}
          />
        </div>
        <StatusBar
          problemCount={report === null ? null : report.issues.length}
          aboutOpen={view.kind === 'about'}
          onShowProblems={() => setInspectorOpen(true)}
          onShowAbout={showAbout}
        />
      </div>
      {paletteOpen && <CommandPalette commands={commands} onClose={closePalette} />}
    </>
  );
}
