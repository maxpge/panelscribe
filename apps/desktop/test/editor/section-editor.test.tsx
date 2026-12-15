// The editor component (docs/M3-DESIGN.md Section 17.2): load, status, outline, commands, typing and
// save, with a fake adapter and workers that run the real handlers in this thread.

import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { TextSelection } from '@tiptap/pm/state';
import SectionEditor, { documentHeadings, headingTitle } from '../../src/editor/SectionEditor';
import { getEditorHost } from '../../src/editor/host';
import { getEditorSessions, type ProjectSessions } from '../../src/editor/sessions';
import type {
  DesktopAdapter,
  EditorStatus,
  Outline,
  SectionEditorHandle,
  SectionEditorProps,
} from '../../src/editor/types';
import { FakeProject, WorkerControl } from './fakes';
import { docFromMarkdown, schemaEditor } from './helpers';

const PATH = 'sections/methods.md';
const TEXT = '# Methods\n\nWe stained the cells.\n\n## Mice\n\nAll mice grew.\n';

// jsdom has no layout. ProseMirror asks for the rectangles of a range when it scrolls the selection.
if (typeof Range !== 'undefined' && typeof Range.prototype.getClientRects !== 'function') {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0);
}

let project: FakeProject;
let adapter: DesktopAdapter;
let sessions: ProjectSessions;

beforeEach(() => {
  project = new FakeProject();
  project.files.set(PATH, TEXT);
  adapter = {
    ...project.adapter(),
    checkSpelling: () => Promise.resolve([]),
    suggestSpelling: () => Promise.resolve([]),
  } as unknown as DesktopAdapter;
  const control = new WorkerControl();
  sessions = getEditorSessions(adapter, project.sessionId, null, {
    workerFactory: control.factory,
    timeLimitMs: 5000,
    noWindowEvents: true,
  });
});

afterEach(() => {
  cleanup();
  sessions.dispose(project.sessionId);
});

function props(overrides: Partial<SectionEditorProps> = {}): SectionEditorProps {
  return {
    adapter,
    file: { sessionId: project.sessionId, relativePath: PATH, kind: 'section' },
    canWrite: true,
    layout: 'screen',
    pickerOrder: 'literatureFirst',
    pickerSource: { figures: () => [], tables: () => [], literature: () => [] },
    focusMode: false,
    spellingLanguage: 'en-GB',
    initialPlace: null,
    onStatus: vi.fn(),
    onOutline: vi.fn(),
    onContext: vi.fn(),
    onPlace: vi.fn(),
    onProblems: vi.fn(),
    onLeaveFocusMode: vi.fn(),
    onCommandsChange: vi.fn(),
    ...overrides,
  };
}

describe('the editor element', () => {
  it('turns off the spell check, the auto-correction and the capitals of the system (S13)', () => {
    const element = getEditorHost().view.dom;
    expect(element.getAttribute('spellcheck')).toBe('false');
    expect(element.getAttribute('autocorrect')).toBe('off');
    expect(element.getAttribute('autocapitalize')).toBe('off');
  });

  it('has the name of the section as its accessible name, not the file path', async () => {
    const statuses: EditorStatus[] = [];
    render(
      <SectionEditor
        {...props({ name: 'Methods', onStatus: (status) => statuses.push(status) })}
      />,
    );
    await waitFor(() => expect(statuses.at(-1)?.save.kind).toBe('clean'));
    expect(getEditorHost().view.dom.getAttribute('aria-label')).toBe('Text of Methods');
  });
});

describe('SectionEditor', () => {
  it('loads the file, reports the status and the outline, and gives the commands', async () => {
    const statuses: EditorStatus[] = [];
    const outlines: Outline[] = [];
    const handle = createRef<SectionEditorHandle>();
    const { container } = render(
      <SectionEditor
        ref={handle}
        {...props({
          onStatus: (status) => statuses.push(status),
          onOutline: (outline) => outlines.push(outline),
        })}
      />,
    );
    await waitFor(() =>
      expect(container.querySelector('.ps-editor')?.textContent).toContain('We stained the cells.'),
    );
    await waitFor(() => expect(statuses.at(-1)?.save.kind).toBe('clean'));
    expect(statuses.at(-1)?.canonical).toBe(true);
    await waitFor(() => expect(outlines.at(-1)?.entries.length).toBe(2));
    const textbox = container.querySelector('[role="textbox"]');
    expect(textbox?.getAttribute('aria-label')).toContain(PATH);
    expect(textbox?.getAttribute('contenteditable')).toBe('true');
    const ids = handle.current?.commands().map((command) => command.id) ?? [];
    expect(ids).toContain('bold');
    // A file with no edit has nothing to save.
    expect(ids).not.toContain('save_now');
    expect(ids).not.toContain('load_new_version');
    const view = getEditorHost().view;
    act(() => {
      view.dispatch(view.state.tr.insertText('X', 3));
    });
    expect(handle.current?.commands().map((command) => command.id)).toContain('save_now');
  });

  it('saves a change of the text', async () => {
    const statuses: EditorStatus[] = [];
    const { container } = render(
      <SectionEditor {...props({ onStatus: (status) => statuses.push(status) })} />,
    );
    await waitFor(() => expect(statuses.at(-1)?.save.kind).toBe('clean'));
    const host = getEditorHost();
    const view = host.view;
    act(() => {
      const end = view.state.doc.content.size - 1;
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, end)));
      view.dispatch(view.state.tr.insertText(' Then they died.'));
    });
    expect(container.querySelector('.ps-editor')?.textContent).toContain('Then they died.');
    await waitFor(
      () => expect(project.files.get(PATH)).toBe(TEXT.replace('grew.', 'grew. Then they died.')),
      {
        timeout: 4000,
      },
    );
    await waitFor(() => expect(statuses.at(-1)?.save.kind).toBe('clean'));
  });

  it('opens a file and makes no record, no snapshot and no write with no edit', async () => {
    // A text that is not canonical: a save would take a snapshot first (Section 7.6).
    project.files.set(PATH, 'Methods\n=======\n\nWe stained the cells.\n');
    const statuses: EditorStatus[] = [];
    render(<SectionEditor {...props({ onStatus: (status) => statuses.push(status) })} />);
    await waitFor(() => expect(statuses.at(-1)?.save.kind).toBe('clean'));
    expect(statuses.at(-1)?.canonical).toBe(false);
    const view = getEditorHost().view;
    // A transaction with no change of the document (for example the spell check or a click).
    act(() => {
      view.dispatch(view.state.tr.setMeta('panelscribe:test', true));
    });
    await new Promise((resolve) => setTimeout(resolve, 1600));
    const session = sessions.file(PATH);
    expect(session?.hasUnsavedChanges).toBe(false);
    expect(project.records).toEqual([]);
    expect(project.snapshots).toEqual([]);
    expect(project.writes).toEqual([]);
    expect(statuses.at(-1)?.save.kind).toBe('clean');
  });

  it('loads a new version from the disk and makes no record and no write', async () => {
    const statuses: EditorStatus[] = [];
    const { container } = render(
      <SectionEditor {...props({ onStatus: (status) => statuses.push(status) })} />,
    );
    await waitFor(() => expect(statuses.at(-1)?.save.kind).toBe('clean'));
    act(() => {
      project.externalWrite(PATH, '# Methods\n\nOther text.\n');
    });
    await waitFor(() =>
      expect(container.querySelector('.ps-editor')?.textContent).toContain('Other text.'),
    );
    await new Promise((resolve) => setTimeout(resolve, 1600));
    expect(sessions.file(PATH)?.hasUnsavedChanges).toBe(false);
    expect(project.records).toEqual([]);
    expect(project.writes).toEqual([]);
  });

  it('runs a command from the palette', async () => {
    const handle = createRef<SectionEditorHandle>();
    const statuses: EditorStatus[] = [];
    render(
      <SectionEditor ref={handle} {...props({ onStatus: (status) => statuses.push(status) })} />,
    );
    await waitFor(() => expect(statuses.at(-1)?.save.kind).toBe('clean'));
    const view = getEditorHost().view;
    act(() => {
      const start = 12;
      view.dispatch(
        view.state.tr.setSelection(TextSelection.create(view.state.doc, start, start + 7)),
      );
      handle.current?.runCommand('bold');
    });
    await waitFor(() => expect(project.files.get(PATH)).toContain('**'), { timeout: 4000 });
  });

  it('closes the undo group at a save (Section 6.8)', async () => {
    const handle = createRef<SectionEditorHandle>();
    const statuses: EditorStatus[] = [];
    render(
      <SectionEditor ref={handle} {...props({ onStatus: (status) => statuses.push(status) })} />,
    );
    await waitFor(() => expect(statuses.at(-1)?.save.kind).toBe('clean'));
    const view = getEditorHost().view;
    act(() => {
      const end = view.state.doc.content.size - 1;
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, end)));
      // The two changes come in less time than the group delay of 500 ms.
      view.dispatch(view.state.tr.insertText('AAA'));
      handle.current?.runCommand('save_now');
      view.dispatch(view.state.tr.insertText('BBB'));
      handle.current?.runCommand('undo');
    });
    const text = view.state.doc.textContent;
    expect(text).toContain('grew.AAA');
    expect(text).not.toContain('BBB');
  });

  it('is read-only for a read-only session', async () => {
    const statuses: EditorStatus[] = [];
    const { container } = render(
      <SectionEditor
        {...props({ canWrite: false, onStatus: (status) => statuses.push(status) })}
      />,
    );
    await waitFor(() => expect(statuses.at(-1)?.save.kind).toBe('readOnly'));
    await waitFor(() =>
      expect(container.querySelector('[role="textbox"]')?.getAttribute('contenteditable')).toBe(
        'false',
      ),
    );
  });

  it('shows the bar and the button for a missing file', async () => {
    project.files.delete(PATH);
    const { container } = render(<SectionEditor {...props()} />);
    await waitFor(() => expect(container.querySelector('button')).not.toBeNull());
  });
});

describe('headings', () => {
  it('gives the heading titles as plain text and counts only headings outside footnotes', () => {
    const editor = schemaEditor();
    const doc = docFromMarkdown(
      editor,
      '# The *Myc* gene $x$\n\nText[^1].\n\n## Next {#sec:next}\n\n[^1]: Note.\n',
    );
    const headings = documentHeadings(doc);
    expect(headings.map((entry) => entry.heading.level)).toEqual([1, 2]);
    expect(headingTitle(doc.child(0))).toContain('Myc');
    editor.destroy();
  });
});
