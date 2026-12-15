// Tests of the screens of part B for the section editor (docs/M3-DESIGN.md Sections 5, 9, 11 and 12):
// the editor area with the outline and the context panel, the status bar, the navigator, the regions, the
// screen shortcuts, the unsaved dialog, the editor workspace and the data of the "@" picker.

import {
  validateProjectFolder,
  type ManuscriptWordCount,
  type ProjectIndex,
  type ValidationIssue,
} from '@panelscribe/core';
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  within,
} from '@testing-library/react';
import { forwardRef, useEffect, useImperativeHandle } from 'react';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AboutView, DICTIONARY_NOTICES } from '../src/components/AboutView';
import {
  ContextPanel,
  EditorArea,
  OutlinePanel,
  type EditorAreaProps,
} from '../src/components/EditorArea';
import { Navigator, sectionName, type NavSection } from '../src/components/Navigator';
import { REGION_ORDER, moveToRegion, visibleRegions } from '../src/components/regions';
import { SAVING_DELAY_MS, StatusBar, saveStateKey } from '../src/components/StatusBar';
import { UnsavedDialog } from '../src/components/UnsavedDialog';
import type { ProjectSessions } from '../src/editor/sessions';
import type {
  EditorStatus,
  Outline,
  SaveState,
  SectionContext,
  SectionEditorHandle,
  SectionEditorProps,
} from '../src/editor/types';
import { AdapterProvider } from '../src/platform/adapter-context';
import { MOCK_PROJECT_ROOT, createMockAdapter } from '../src/platform/mock-adapter';
import { createAdapterReader } from '../src/platform/project-reader';
import { screenShortcut } from '../src/platform/shortcut';
import type { DesktopAdapter, EditorPlace } from '../src/platform/types';
import {
  createPickerSource,
  filterLiterature,
  figureItems,
  literatureDetail,
  literatureEntries,
  panelLetter,
  tableItems,
} from '../src/project/picker-source';
import {
  PLACE_WRITE_INTERVAL_MS,
  defaultSpellingLanguage,
  useEditorWorkspace,
  type SessionsModule,
} from '../src/project/use-editor';
import { t } from '../src/text';
import { REPO_ROOT, readText } from './helpers';
import {
  DEFAULT_SECTIONS,
  pickerOrderFor,
  sameView,
  sectionFilePath,
  sectionLabelKey,
} from '../src/views';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

// ---------------------------------------------------------------------------------------------
// The editor of part A is replaced by a stub. The stub gives an outline and a context, and a handle.
// ---------------------------------------------------------------------------------------------

const stub = vi.hoisted(() => ({
  outline: null as Outline | null,
  context: null as SectionContext | null,
  handle: {
    focus: () => undefined,
    scrollToHeading: (_index: number) => undefined,
    selectFirstOccurrence: (_key: string) => undefined,
    commands: () => [],
    runCommand: () => undefined,
  },
  props: null as SectionEditorProps | null,
}));

vi.mock('../src/editor/SectionEditor', () => ({
  default: forwardRef<SectionEditorHandle, SectionEditorProps>(function StubEditor(props, ref) {
    useImperativeHandle(ref, () => stub.handle as SectionEditorHandle);
    useEffect(() => {
      stub.props = props;
      if (stub.outline !== null) props.onOutline(stub.outline);
      if (stub.context !== null) props.onContext(stub.context);
      props.onPlace({ block: 2, offset: 1, blockHash: '0123abcd', at: '2026-12-15T09:00:00.000Z' });
    });
    return <div data-testid="stub-editor">{props.file.relativePath}</div>;
  }),
}));

const OUTLINE: Outline = {
  totalWords: 2100,
  entries: [
    { headingIndex: 0, level: 2, title: 'Imaging', ownWords: 9, totalWords: 9, current: false },
    { headingIndex: 1, level: 5, title: '', ownWords: null, totalWords: null, current: true },
  ],
};

const CONTEXT: SectionContext = {
  cited: [
    { key: 'smith2020', detail: 'Smith 2020. Protein levels', known: true },
    { key: 'nobody1999', detail: null, known: false },
  ],
  figures: [{ key: 'fig:growth', detail: null, known: true }],
  tables: [],
  otherReferences: [{ key: 'eq:model', detail: null, known: false }],
};

function areaProps(overrides: Partial<EditorAreaProps> = {}): EditorAreaProps {
  return {
    adapter: {} as DesktopAdapter,
    file: { sessionId: 's1', relativePath: 'sections/methods.md', kind: 'section' },
    canWrite: true,
    layout: 'screen',
    name: 'Methods',
    pickerOrder: 'figuresFirst',
    pickerSource: { figures: () => [], tables: () => [], literature: () => [] },
    focusMode: false,
    spellingLanguage: 'en-GB',
    initialPlace: null,
    editorRef: { current: null },
    getEditor: () => stub.handle as SectionEditorHandle,
    onStatus: () => undefined,
    onPlace: () => undefined,
    onProblems: () => undefined,
    onLeaveFocusMode: () => undefined,
    onCommandsChange: () => undefined,
    ...overrides,
  };
}

describe('EditorArea', () => {
  it('loads the editor and shows the outline and the context from its events', async () => {
    stub.outline = OUTLINE;
    stub.context = CONTEXT;
    const onPlace = vi.fn();
    render(<EditorArea {...areaProps({ onPlace })} />);
    expect(await screen.findByTestId('stub-editor')).toBeTruthy();
    expect(stub.props?.file.relativePath).toBe('sections/methods.md');
    expect(stub.props?.spellingLanguage).toBe('en-GB');
    const outline = screen.getByTestId('outline');
    expect(outline.getAttribute('data-region')).toBe('outline');
    expect(await within(outline).findByText('2,100')).toBeTruthy();
    expect(within(outline).getByText('Imaging')).toBeTruthy();
    const context = screen.getByTestId('context-panel');
    expect(within(context).getByText('smith2020')).toBeTruthy();
    // The path goes with the place.
    expect(onPlace).toHaveBeenCalledWith(
      'sections/methods.md',
      expect.objectContaining({ block: 2 }),
    );
    expect(screen.getByTestId('stub-editor').closest('[data-region="text"]')).not.toBeNull();
  });

  it('calls the handle of the editor from the outline and the context panel', async () => {
    stub.outline = OUTLINE;
    stub.context = CONTEXT;
    const scroll = vi.spyOn(stub.handle, 'scrollToHeading');
    const select = vi.spyOn(stub.handle, 'selectFirstOccurrence');
    render(<EditorArea {...areaProps()} />);
    await screen.findByTestId('stub-editor');
    fireEvent.click(await screen.findByText('Imaging'));
    expect(scroll).toHaveBeenCalledWith(0);
    fireEvent.click(screen.getByText('smith2020'));
    expect(select).toHaveBeenCalledWith('smith2020');
  });

  it('hides a column, shows it over the text, and the pane always shows both with the to-do list', async () => {
    stub.outline = null;
    stub.context = null;
    const { rerender } = render(
      <EditorArea {...areaProps({ outline: 'hidden', context: 'overlay' })} />,
    );
    await screen.findByTestId('stub-editor');
    expect(screen.queryByTestId('outline')).toBeNull();
    expect(screen.getByTestId('context-panel').className).toContain('side-overlay');
    rerender(
      <EditorArea
        {...areaProps({
          layout: 'pane',
          outline: 'hidden',
          context: 'hidden',
          file: { sessionId: 's1', relativePath: 'results/growth.md', kind: 'result' },
          todo: [{ text: 'Add the number of mice', done: false }],
        })}
      />,
    );
    expect(screen.getByTestId('outline')).toBeTruthy();
    const context = screen.getByTestId('context-panel');
    expect(context.getAttribute('aria-label')).toBe(t('context.label_result'));
    const todo = within(context).getByTestId('todo-list');
    const box = within(todo).getByRole('checkbox');
    expect(box).toHaveProperty('disabled', true);
    expect(within(todo).getByText('Add the number of mice')).toBeTruthy();
  });
});

describe('OutlinePanel', () => {
  it('shows the total, the headings with their words and the current heading', () => {
    render(
      <OutlinePanel name="Methods" outline={OUTLINE} mode="shown" onSelect={() => undefined} />,
    );
    const nav = screen.getByRole('navigation', { name: t('outline.label') });
    const links = within(nav).getAllByRole('link');
    expect(links).toHaveLength(2);
    expect(links[0]?.getAttribute('aria-label')).toBe(
      t('outline.entry_label', { title: 'Imaging', count: '9' }),
    );
    // An empty title and an unknown count.
    expect(links[1]?.getAttribute('aria-label')).toBe(
      t('outline.entry_label', { title: t('outline.no_title'), count: '–' }),
    );
    expect(links[1]?.getAttribute('aria-current')).toBe('location');
    expect(links[1]?.parentElement?.className).toContain('outline-level-4');
  });

  it('says that the text has no headings', () => {
    render(
      <OutlinePanel
        name="Abstract"
        outline={{ totalWords: null, entries: [] }}
        mode="shown"
        onSelect={() => undefined}
      />,
    );
    expect(screen.getByText(t('outline.empty'))).toBeTruthy();
  });
});

describe('ContextPanel', () => {
  it('shows the groups and marks the unknown keys as text', () => {
    render(
      <ContextPanel
        kind="section"
        context={CONTEXT}
        todo={null}
        mode="shown"
        onSelect={() => undefined}
      />,
    );
    const panel = screen.getByTestId('context-panel');
    expect(within(panel).getByText(t('context.cited', { count: 2 }))).toBeTruthy();
    expect(within(panel).getByText(t('context.not_in_references'))).toBeTruthy();
    expect(within(panel).getAllByText(t('context.not_in_project'))).toHaveLength(1);
    // The group with no items.
    expect(within(panel).getAllByText(t('context.none'))).toHaveLength(1);
    expect(within(panel).queryByTestId('todo-list')).toBeNull();
  });

  it('shows a key with HTML as text (rule S15)', () => {
    const key = '<img src=x onerror=alert(1)>';
    const { container } = render(
      <ContextPanel
        kind="section"
        context={{ ...CONTEXT, cited: [{ key, detail: key, known: false }] }}
        todo={null}
        mode="shown"
        onSelect={() => undefined}
      />,
    );
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getAllByText(key).length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------------------------
// The status bar
// ---------------------------------------------------------------------------------------------

function status(save: SaveState, extra: Partial<EditorStatus> = {}): EditorStatus {
  return {
    file: { sessionId: 's1', relativePath: 'sections/methods.md', kind: 'section' },
    save,
    words: 2100,
    canonical: true,
    spellingLanguage: 'en-US',
    spellingProblems: 0,
    ...extra,
  };
}

function renderStatusBar(editor: EditorStatus | null, extra: Record<string, unknown> = {}) {
  return render(
    <StatusBar
      problemCount={0}
      lastMilestone={null}
      notice={null}
      aboutOpen={false}
      onShowProblems={() => undefined}
      onShowAbout={() => undefined}
      editor={editor}
      spellingLanguage="en-GB"
      {...extra}
    />,
  );
}

describe('StatusBar in M3', () => {
  it('gives a text for each save state that it shows', () => {
    expect(saveStateKey({ kind: 'clean' })).toBe('statusbar.saved');
    expect(saveStateKey({ kind: 'dirty' })).toBe('statusbar.not_saved');
    expect(saveStateKey({ kind: 'saving' })).toBe('statusbar.saving');
    expect(saveStateKey({ kind: 'conflict', removed: false })).toBe('statusbar.conflict');
    expect(saveStateKey({ kind: 'cannotSave', cause: 'write', error: null })).toBe(
      'statusbar.cannot_save',
    );
    expect(saveStateKey({ kind: 'loading' })).toBeNull();
    expect(saveStateKey({ kind: 'missing' })).toBeNull();
    expect(saveStateKey({ kind: 'readOnly', reason: 'tooLarge', error: null })).toBeNull();
  });

  it('shows the save state, the words and the spelling language', () => {
    const onChange = vi.fn();
    renderStatusBar(status({ kind: 'clean' }), { onChangeSpellingLanguage: onChange });
    expect(screen.getByTestId('save-state').textContent).toBe(t('statusbar.saved'));
    expect(screen.getByTestId('status-words').textContent).toBe(
      t('statusbar.words', { count: '2,100' }),
    );
    const language = screen.getByTestId('spelling-language');
    expect(language.textContent).toBe(t('spelling_language.en_gb'));
    fireEvent.click(language);
    expect(onChange).toHaveBeenCalledOnce();
    expect(screen.queryByTestId('form-note')).toBeNull();
    expect(screen.getByRole('contentinfo').getAttribute('data-region')).toBe('statusbar');
  });

  it('shows "Saving" only after 500 ms', () => {
    vi.useFakeTimers();
    renderStatusBar(status({ kind: 'saving' }));
    expect(screen.getByTestId('save-state').textContent).toBe(t('statusbar.not_saved'));
    act(() => {
      vi.advanceTimersByTime(SAVING_DELAY_MS);
    });
    expect(screen.getByTestId('save-state').textContent).toBe(t('statusbar.saving'));
  });

  it('makes a conflict a button that shows the message of the editor', () => {
    const onShow = vi.fn();
    renderStatusBar(status({ kind: 'conflict', removed: false }), { onShowEditorMessage: onShow });
    fireEvent.click(screen.getByRole('button', { name: t('statusbar.conflict') }));
    expect(onShow).toHaveBeenCalledOnce();
  });

  it('shows the form note and the read-only reason', () => {
    const { rerender } = renderStatusBar(status({ kind: 'dirty' }, { canonical: false }));
    expect(screen.getByTestId('form-note').textContent).toBe(t('statusbar.form_note'));
    rerender(
      <StatusBar
        problemCount={0}
        lastMilestone={null}
        notice={null}
        aboutOpen={false}
        onShowProblems={() => undefined}
        onShowAbout={() => undefined}
        editor={status({ kind: 'readOnly', reason: 'tooDeep', error: null }, { canonical: false })}
      />,
    );
    expect(screen.queryByTestId('form-note')).toBeNull();
    expect(screen.getByTestId('status-read-only').textContent).toBe(
      t('statusbar.read_only', { reason: t('statusbar.read_only_too_deep') }),
    );
    expect(screen.queryByTestId('spelling-language')).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------
// The navigator, the views and the regions
// ---------------------------------------------------------------------------------------------

describe('Navigator in M3', () => {
  const story = [{ id: 'growth', result: null }];
  const sections: NavSection[] = [
    { id: 'abstract', missing: false, words: 150 },
    { id: 'results', missing: false, words: null },
    { id: 'discussion', missing: true, words: null },
    { id: 'statements', missing: false, words: 1234 },
  ];

  it('shows the sections in the order of the project, with the Results at their place', () => {
    const onSelect = vi.fn();
    render(
      <Navigator
        hasProject
        story={story}
        sections={sections}
        count={() => null}
        view={{ kind: 'section', id: 'abstract' }}
        onSelect={onSelect}
      />,
    );
    const nav = screen.getByRole('navigation', { name: t('nav.label') });
    const labels = [...nav.querySelectorAll('.nav-list > li > button .nav-label')].map(
      (item) => item.textContent,
    );
    expect(labels).toEqual([
      t('nav.overview'),
      t('nav.board'),
      t('nav.abstract'),
      t('nav.results'),
      t('nav.discussion'),
      'statements',
      t('nav.extended_data'),
      t('nav.supplementary'),
      t('nav.tables'),
      t('nav.references'),
      t('nav.export'),
    ]);
    expect(within(nav).getAllByTestId('nav-file-missing')).toHaveLength(1);
    expect(within(nav).getByText('1,234')).toBeTruthy();
    const abstract = within(nav).getByRole('button', { name: new RegExp(t('nav.abstract')) });
    expect(abstract.getAttribute('aria-current')).toBe('page');
    fireEvent.click(within(nav).getByRole('button', { name: /statements/ }));
    expect(onSelect).toHaveBeenCalledWith({ kind: 'section', id: 'statements' });
  });

  it('puts the Results after the sections if the list has no entry "results"', () => {
    render(
      <Navigator
        hasProject
        story={story}
        sections={[{ id: 'methods', missing: false, words: null }]}
        count={() => null}
        view={{ kind: 'screen', id: 'overview' }}
        onSelect={() => undefined}
      />,
    );
    const labels = [...document.querySelectorAll('.nav-list > li > button .nav-label')].map(
      (item) => item.textContent,
    );
    expect(labels.slice(2, 4)).toEqual([t('nav.methods'), t('nav.results')]);
    expect(sectionName('methods')).toBe(t('nav.methods'));
    expect(sectionName('statements')).toBe('statements');
  });
});

describe('views', () => {
  it('gives the file path, the label and the picker order of a section', () => {
    expect(sectionFilePath('introduction')).toBe('sections/introduction.md');
    expect(sectionLabelKey('methods')).toBe('nav.methods');
    expect(sectionLabelKey('toString')).toBeNull();
    expect(sectionLabelKey('__proto__')).toBeNull();
    expect(pickerOrderFor('introduction')).toBe('literatureFirst');
    expect(pickerOrderFor('discussion')).toBe('literatureFirst');
    expect(pickerOrderFor('methods')).toBe('figuresFirst');
    expect(pickerOrderFor(null)).toBe('figuresFirst');
    expect(DEFAULT_SECTIONS).toContain('results');
  });

  it('keeps sections and fixed screens with the same ID apart', () => {
    expect(sameView({ kind: 'section', id: 'results' }, { kind: 'screen', id: 'results' })).toBe(
      false,
    );
    expect(sameView({ kind: 'section', id: 'a' }, { kind: 'section', id: 'a' })).toBe(true);
    expect(sameView({ kind: 'about' }, { kind: 'about' })).toBe(true);
  });
});

describe('regions', () => {
  function layout(extra = ''): HTMLElement {
    const root = document.createElement('div');
    for (const name of [...REGION_ORDER].reverse()) {
      const region = document.createElement('div');
      region.dataset['region'] = name;
      const button = document.createElement('button');
      button.textContent = name;
      region.append(button);
      if (name === extra) region.hidden = true;
      root.append(region);
    }
    document.body.append(root);
    return root;
  }

  it('moves through the shown regions in the fixed order and back', () => {
    const root = layout('context');
    expect(visibleRegions(root).map((region) => region.name)).toEqual([
      'navigator',
      'outline',
      'text',
      'inspector',
      'statusbar',
    ]);
    expect(moveToRegion(root, 1)).toBe('navigator');
    expect(moveToRegion(root, 1)).toBe('outline');
    expect(moveToRegion(root, -1)).toBe('navigator');
    expect(moveToRegion(root, -1)).toBe('statusbar');
    expect(document.activeElement?.textContent).toBe('statusbar');
    root.remove();
  });

  it('skips regions and lets the editor take the focus of the text', () => {
    const root = layout();
    const focusText = vi.fn(() => true);
    const onlyText = { skip: (name: string) => name !== 'text', focusText };
    expect(moveToRegion(root, 1, onlyText)).toBe('text');
    expect(focusText).toHaveBeenCalledOnce();
    root.remove();
    expect(moveToRegion(document.createElement('div'), 1)).toBeNull();
  });
});

describe('screenShortcut', () => {
  const key = (init: KeyboardEventInit) => screenShortcut(new KeyboardEvent('keydown', init));

  it('finds the shortcuts of the section screen', () => {
    expect(key({ key: 'F6' })).toBe('next_region');
    expect(key({ key: 'F6', shiftKey: true })).toBe('previous_region');
    expect(key({ key: 'Enter', ctrlKey: true, shiftKey: true })).toBe('toggle_focus_mode');
    expect(key({ key: 'Enter', metaKey: true, shiftKey: true })).toBe('toggle_focus_mode');
    // Option changes event.key on macOS. The code stays.
    expect(key({ key: 'ø', code: 'KeyO', metaKey: true, altKey: true })).toBe('toggle_outline');
    expect(key({ key: 'π', code: 'KeyP', ctrlKey: true, altKey: true })).toBe(
      'toggle_context_panel',
    );
  });

  it('ignores other keys', () => {
    expect(key({ key: 'F6', ctrlKey: true })).toBeNull();
    expect(key({ key: 'Enter', ctrlKey: true })).toBeNull();
    expect(key({ key: 'o', code: 'KeyO', altKey: true })).toBeNull();
    expect(key({ key: 'O', code: 'KeyO', ctrlKey: true, altKey: true, shiftKey: true })).toBeNull();
  });
});

describe('UnsavedDialog', () => {
  it('lists the files and gives the two actions', () => {
    const onGoToFile = vi.fn();
    const onClose = vi.fn();
    render(
      <UnsavedDialog
        paths={['sections/methods.md', 'results/growth.md']}
        reason="window"
        onGoToFile={onGoToFile}
        onClose={onClose}
      />,
    );
    const dialog = screen.getByRole('alertdialog');
    expect(within(dialog).getByText(t('unsaved.text'))).toBeTruthy();
    expect(within(dialog).getByText('results/growth.md')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: t('unsaved.close_window') }));
    expect(onClose).toHaveBeenCalledOnce();
    fireEvent.click(within(dialog).getByRole('button', { name: t('unsaved.go_to_file') }));
    expect(onGoToFile).toHaveBeenCalledOnce();
  });
});

// ---------------------------------------------------------------------------------------------
// The editor workspace
// ---------------------------------------------------------------------------------------------

function fakeSessions(sessionId: string) {
  const listeners = new Set<() => void>();
  let words = new Map<string, ManuscriptWordCount>();
  let labelProblems: ValidationIssue[] = [];
  const sessions = {
    sessionId,
    flushAll: vi.fn(async () => ({ unsaved: ['sections/methods.md'] })),
    recheck: vi.fn(async () => undefined),
    dispose: vi.fn(),
    wordsByPath: () => words,
    labelIndex: { problems: () => labelProblems },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    sessions: sessions as unknown as ProjectSessions,
    raw: sessions,
    change(next: Map<string, ManuscriptWordCount>, problems: ValidationIssue[]) {
      words = next;
      labelProblems = problems;
      for (const listener of listeners) listener();
    },
  };
}

function placeAt(at: string): EditorPlace {
  return { block: 1, offset: 2, blockHash: 'abcdef01', at };
}

describe('useEditorWorkspace', () => {
  it('chooses en-GB only for a British system language', () => {
    expect(defaultSpellingLanguage('en-GB')).toBe('en-GB');
    expect(defaultSpellingLanguage('en-gb-oxendict')).toBe('en-GB');
    expect(defaultSpellingLanguage('en-US')).toBe('en-US');
    expect(defaultSpellingLanguage('de-DE')).toBe('en-US');
    expect(defaultSpellingLanguage(undefined)).toBe('en-US');
  });

  it('loads the sessions with the project root and gives the words and the problems', async () => {
    const adapter = createMockAdapter({ eventDelayMs: 0, storage: null });
    const { sessionId } = await adapter.openProject(MOCK_PROJECT_ROOT);
    const fake = fakeSessions(sessionId);
    const getEditorSessions = vi.fn(() => fake.sessions);
    const loadModule = async (): Promise<SessionsModule> => ({ getEditorSessions });
    const { result } = renderHook(() =>
      useEditorWorkspace(adapter, { sessionId, root: MOCK_PROJECT_ROOT }, loadModule),
    );
    await vi.waitFor(() => expect(result.current.sessions).not.toBeNull());
    expect(getEditorSessions).toHaveBeenCalledWith(adapter, sessionId, MOCK_PROJECT_ROOT);
    await vi.waitFor(() => expect(result.current.stateReady).toBe(true));

    const issue: ValidationIssue = {
      code: 'editor.labels_time_limit',
      severity: 'warning',
      path: 'sections/x.md',
      messageKey: 'validate.read_failed',
      params: {},
    };
    const count = { text: 12 } as ManuscriptWordCount;
    act(() => fake.change(new Map([['sections/methods.md', count]]), [issue]));
    expect(result.current.words.get('sections/methods.md')).toBe(count);
    expect(result.current.problems).toEqual([issue]);
    act(() => result.current.noteProblems('sections/a.md', [{ ...issue, path: 'sections/a.md' }]));
    expect(result.current.problems.map((item) => item.path)).toEqual([
      'sections/a.md',
      'sections/x.md',
    ]);

    expect(await result.current.flush()).toEqual(['sections/methods.md']);
    expect(fake.raw.flushAll).toHaveBeenCalledWith(5000);
    await result.current.recheck(['sections/a.md']);
    expect(fake.raw.recheck).toHaveBeenCalledWith(['sections/a.md']);
    act(() => result.current.dispose(sessionId));
    expect(fake.raw.dispose).toHaveBeenCalledWith(sessionId);
    expect(result.current.sessions).toBeNull();
  });

  it('writes the last places a maximum of one time in 2 s, and at a flush', async () => {
    const adapter = createMockAdapter({ eventDelayMs: 0, storage: null });
    const { sessionId } = await adapter.openProject(MOCK_PROJECT_ROOT);
    const write = vi.spyOn(adapter, 'writeEditorState');
    const loadModule = async (): Promise<SessionsModule> => ({
      getEditorSessions: () => fakeSessions(sessionId).sessions,
    });
    const { result } = renderHook(() =>
      useEditorWorkspace(adapter, { sessionId, root: MOCK_PROJECT_ROOT }, loadModule),
    );
    await vi.waitFor(() => expect(result.current.stateReady).toBe(true));
    vi.useFakeTimers();
    act(() => result.current.notePlace('sections/a.md', placeAt('2026-12-15T09:00:00.000Z')));
    act(() => result.current.notePlace('sections/b.md', placeAt('2026-12-15T09:00:01.000Z')));
    expect(result.current.placeFor('sections/b.md')?.block).toBe(1);
    expect(result.current.placeFor('toString')).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(write).toHaveBeenCalledTimes(1);
    act(() => result.current.notePlace('sections/c.md', placeAt('2026-12-15T09:00:02.000Z')));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PLACE_WRITE_INTERVAL_MS - 10);
    });
    expect(write).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(write).toHaveBeenCalledTimes(2);
    expect(Object.keys(write.mock.calls[1]?.[1].files ?? {}).sort()).toEqual([
      'sections/a.md',
      'sections/b.md',
      'sections/c.md',
    ]);
    // A change of the language, then a flush: the flush writes at once.
    act(() => result.current.setSpellingLanguage('en-GB'));
    expect(result.current.spellingLanguage).toBe('en-GB');
    vi.useRealTimers();
    await act(async () => {
      await result.current.flush(10);
    });
    expect(write).toHaveBeenCalledTimes(3);
    expect((await adapter.readEditorState(sessionId)).spellingLanguage).toBe('en-GB');
  });

  it('gives no values of a different session', async () => {
    const adapter = createMockAdapter({ eventDelayMs: 0, storage: null });
    const { sessionId } = await adapter.openProject(MOCK_PROJECT_ROOT);
    const loadModule = async (): Promise<SessionsModule> => ({
      getEditorSessions: () => fakeSessions(sessionId).sessions,
    });
    const { result, rerender } = renderHook(
      ({ project }: { project: { sessionId: string; root: string } | null }) =>
        useEditorWorkspace(adapter, project, loadModule),
      {
        initialProps: {
          project: { sessionId, root: MOCK_PROJECT_ROOT } as {
            sessionId: string;
            root: string;
          } | null,
        },
      },
    );
    await vi.waitFor(() => expect(result.current.sessions).not.toBeNull());
    act(() =>
      result.current.noteStatus({
        file: { sessionId, relativePath: 'sections/a.md', kind: 'section' },
        save: { kind: 'clean' },
        words: 1,
        canonical: true,
        spellingLanguage: 'en-US',
        spellingProblems: 0,
      }),
    );
    expect(result.current.statusByPath.size).toBe(1);
    rerender({ project: null });
    expect(result.current.sessions).toBeNull();
    expect(result.current.statusByPath.size).toBe(0);
    expect(result.current.stateReady).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
// The data of the "@" picker
// ---------------------------------------------------------------------------------------------

describe('the picker source', () => {
  let index: ProjectIndex;

  beforeAll(async () => {
    const adapter = createMockAdapter({ storage: null });
    const reader = createAdapterReader(adapter, MOCK_PROJECT_ROOT);
    if (reader === null) throw new Error('No reader.');
    index = (await validateProjectFolder(reader)).index;
  });

  it('gives the figures in story order, each with its panels', () => {
    const keys = figureItems(index).map((item) => item.key);
    // The story is [x-up, growth]. growth-model2 has no Result and comes last.
    expect(keys).toEqual([
      'fig:x-up',
      'fig:x-up.levels',
      'fig:x-up.staining',
      'fig:growth',
      'fig:growth.volume',
      'fig:growth.weight',
      'fig:growth.survival',
      'fig:growth-model2',
      'fig:growth-model2.volume',
    ]);
    const panel = figureItems(index).find((item) => item.key === 'fig:growth.weight');
    expect(panel?.detail).toBe(t('picker_source.panel', { letter: 'b', figure: 'fig:growth' }));
    expect(tableItems(index).map((item) => item.key)).toEqual(['tab:cohort']);
  });

  it('gives the literature with the author, the year and the title', () => {
    const entries = literatureEntries(index.references);
    expect(entries.map((entry) => entry.key)).toEqual(['lee2021', 'smith2020']);
    expect(literatureDetail(entries[1]!)).toBe('Smith 2020. Protein levels in human tumours');
    expect(literatureEntries(null)).toEqual([]);
  });

  it('filters the literature: key matches first, then title, author and year', () => {
    const entries = literatureEntries(index.references);
    expect(filterLiterature(entries, 'SMITH').map((entry) => entry.key)).toEqual(['smith2020']);
    expect(filterLiterature(entries, 'growth').map((entry) => entry.key)).toEqual(['lee2021']);
    expect(filterLiterature(entries, '2020').map((entry) => entry.key)).toEqual(['smith2020']);
    expect(filterLiterature(entries, 'l').map((entry) => entry.key)).toEqual([
      'lee2021',
      'smith2020',
    ]);
    expect(filterLiterature(entries, '')).toHaveLength(2);
  });

  it('reads the index at each call', () => {
    let current: ProjectIndex | null = null;
    const source = createPickerSource(() => current);
    expect(source.figures()).toEqual([]);
    expect(source.literature('')).toEqual([]);
    current = index;
    expect(source.tables()).toHaveLength(1);
    expect(source.literature('lee')).toEqual([
      { key: 'lee2021', label: 'lee2021', detail: 'Lee 2021. Protein X and cell growth' },
    ]);
  });

  it('gives the panel letters a to z, then aa', () => {
    expect([0, 1, 25, 26, 27].map(panelLetter)).toEqual(['a', 'b', 'z', 'aa', 'ab']);
  });
});

describe('AboutView in M3', () => {
  it('shows the copyright notices of the spelling dictionaries (Section 10.6)', async () => {
    render(
      <AdapterProvider adapter={createMockAdapter({ storage: null })}>
        <AboutView onClose={() => undefined} />
      </AdapterProvider>,
    );
    const list = await screen.findByTestId('about-dictionaries');
    const items = within(list)
      .getAllByRole('listitem')
      .map((item) => item.textContent);
    expect(items).toEqual([...DICTIONARY_NOTICES]);
    expect(items.some((item) => item?.includes('J Ross Beresford'))).toBe(true);
    expect(screen.getByText(t('about.dictionaries_text'))).toBeTruthy();
  });

  it('copies each notice from the licence file of the dictionaries with no change', () => {
    const licence = readText(join(REPO_ROOT, 'crates/backend/dictionaries/LICENSE-SCOWL.txt'));
    for (const notice of DICTIONARY_NOTICES) {
      expect(licence).toContain(notice.replace(/^[A-Z]+: /, ''));
    }
  });
});
