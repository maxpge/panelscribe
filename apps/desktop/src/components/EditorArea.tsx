// The text of a section or a Result with its outline and its context panel (docs/M3-DESIGN.md Sections 5.1,
// 5.2 and 9). The editor component of part A loads in its own chunk (Section 14.3).

import type { TodoItem, ValidationIssue } from '@panelscribe/core';
import { Component, Suspense, lazy, useCallback, useState, type ReactNode, type Ref } from 'react';
import type {
  ContextItem,
  EditorFileRef,
  EditorStatus,
  Outline,
  PickerSource,
  SectionContext,
  SectionEditorHandle,
} from '../editor/types';
import { formatCount } from '../format';
import type { DesktopAdapter, EditorPlace, SpellingLanguage } from '../platform/types';
import { t, type TextKey } from '../text';
import { WarningIcon } from './Icon';

const SectionEditor = lazy(() => import('../editor/SectionEditor'));

/** How a side column shows: in the grid, over the text (narrow window) or not. */
export type SideMode = 'shown' | 'overlay' | 'hidden';

export interface EditorAreaProps {
  adapter: DesktopAdapter;
  file: EditorFileRef;
  canWrite: boolean;
  layout: 'screen' | 'pane';
  /** The name of the section or the Result for the first row of the outline. */
  name: string;
  pickerOrder: 'figuresFirst' | 'literatureFirst';
  pickerSource: PickerSource;
  focusMode: boolean;
  spellingLanguage: SpellingLanguage;
  initialPlace: EditorPlace | null;
  /** Only for the layout 'screen'. The pane always shows the outline over the text. */
  outline?: SideMode;
  /** Only for the layout 'screen'. The pane always shows the context under the text. */
  context?: SideMode;
  /** The to-do list of the front matter of a Result. Only the pane shows it. */
  todo?: readonly TodoItem[] | null;
  editorRef: Ref<SectionEditorHandle>;
  /** Give the handle of the editor for the actions of the outline and the context panel. */
  getEditor: () => SectionEditorHandle | null;
  onStatus: (status: EditorStatus) => void;
  onPlace: (path: string, place: EditorPlace) => void;
  onProblems: (path: string, issues: readonly ValidationIssue[]) => void;
  onLeaveFocusMode: () => void;
  onCommandsChange: () => void;
}

const EMPTY_CONTEXT: SectionContext = { cited: [], figures: [], tables: [], otherReferences: [] };

/** Show a message if the editor chunk cannot load. */
class EditorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override render(): ReactNode {
    if (this.state.failed) {
      return (
        <p className="alert" role="alert">
          {t('editor_area.load_failed')}
        </p>
      );
    }
    return this.props.children;
  }
}

export function EditorArea(props: EditorAreaProps) {
  const {
    adapter,
    file,
    canWrite,
    layout,
    name,
    pickerOrder,
    pickerSource,
    focusMode,
    spellingLanguage,
    initialPlace,
    todo,
    editorRef,
    getEditor,
    onStatus,
    onPlace,
    onProblems,
    onLeaveFocusMode,
    onCommandsChange,
  } = props;
  const outlineMode = layout === 'pane' ? 'shown' : (props.outline ?? 'shown');
  const contextMode = layout === 'pane' ? 'shown' : (props.context ?? 'shown');
  const [outline, setOutline] = useState<Outline>({ totalWords: null, entries: [] });
  const [context, setContext] = useState<SectionContext>(EMPTY_CONTEXT);
  const path = file.relativePath;

  const notePlace = useCallback((place: EditorPlace) => onPlace(path, place), [onPlace, path]);

  const outlinePanel =
    outlineMode === 'hidden' ? null : (
      <OutlinePanel
        name={name}
        outline={outline}
        mode={outlineMode}
        onSelect={(index) => getEditor()?.scrollToHeading(index)}
      />
    );
  const contextPanel =
    contextMode === 'hidden' ? null : (
      <ContextPanel
        kind={file.kind}
        context={context}
        todo={layout === 'pane' ? (todo ?? []) : null}
        mode={contextMode}
        onSelect={(key) => getEditor()?.selectFirstOccurrence(key)}
      />
    );

  return (
    <div
      className={`editor-area editor-area-${layout}`}
      data-outline={outlineMode}
      data-context={contextMode}
    >
      {outlinePanel}
      <div className="text-column" data-region="text">
        <EditorBoundary>
          <Suspense fallback={<p className="note">{t('editor_area.loading')}</p>}>
            <SectionEditor
              key={`${file.sessionId}\u0000${path}`}
              ref={editorRef}
              adapter={adapter}
              file={file}
              name={name}
              canWrite={canWrite}
              layout={layout}
              pickerOrder={pickerOrder}
              pickerSource={pickerSource}
              focusMode={focusMode}
              spellingLanguage={spellingLanguage}
              initialPlace={initialPlace}
              onStatus={onStatus}
              onOutline={setOutline}
              onContext={setContext}
              onPlace={notePlace}
              onProblems={onProblems}
              onLeaveFocusMode={onLeaveFocusMode}
              onCommandsChange={onCommandsChange}
            />
          </Suspense>
        </EditorBoundary>
      </div>
      {contextPanel}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Outline
// ---------------------------------------------------------------------------------------------

function words(count: number | null): string {
  return count === null ? '–' : formatCount(count);
}

export interface OutlinePanelProps {
  name: string;
  outline: Outline;
  mode: SideMode;
  onSelect: (headingIndex: number) => void;
}

/** The outline: the section with its word count, then each heading of the levels 1 to 4. */
export function OutlinePanel({ name, outline, mode, onSelect }: OutlinePanelProps) {
  return (
    <nav
      className={mode === 'overlay' ? 'outline side-overlay' : 'outline'}
      aria-label={t('outline.label')}
      data-region="outline"
      data-testid="outline"
    >
      <ul className="outline-list">
        <li className="outline-row outline-total">
          <span
            className="outline-entry"
            aria-label={t('outline.entry_label', { title: name, count: words(outline.totalWords) })}
          >
            <span className="outline-title">{name}</span>
            <span className="outline-words" aria-hidden="true">
              {words(outline.totalWords)}
            </span>
          </span>
        </li>
        {outline.entries.map((entry) => (
          <li
            key={entry.headingIndex}
            className={`outline-row outline-level-${Math.min(entry.level, 4)}`}
          >
            <a
              href={`#heading-${entry.headingIndex}`}
              className="outline-entry"
              aria-current={entry.current ? 'location' : undefined}
              aria-label={t('outline.entry_label', {
                title: entry.title === '' ? t('outline.no_title') : entry.title,
                count: words(entry.ownWords),
              })}
              onClick={(event) => {
                event.preventDefault();
                onSelect(entry.headingIndex);
              }}
            >
              <span className="outline-title" title={entry.title}>
                {entry.title === '' ? t('outline.no_title') : entry.title}
              </span>
              <span className="outline-words" aria-hidden="true">
                {words(entry.ownWords)}
              </span>
            </a>
          </li>
        ))}
      </ul>
      {outline.entries.length === 0 && <p className="outline-empty">{t('outline.empty')}</p>}
    </nav>
  );
}

// ---------------------------------------------------------------------------------------------
// Context panel
// ---------------------------------------------------------------------------------------------

export interface ContextPanelProps {
  kind: 'section' | 'result';
  context: SectionContext;
  /** The to-do list of a Result, or null in the section screen. */
  todo: readonly TodoItem[] | null;
  mode: SideMode;
  onSelect: (key: string) => void;
}

interface ContextGroup {
  heading: string;
  items: ContextItem[];
  unknownKey: TextKey;
}

/** The context panel "In this section" (Section 9.2). */
export function ContextPanel({ kind, context, todo, mode, onSelect }: ContextPanelProps) {
  const groups: ContextGroup[] = [
    {
      heading: t('context.cited', { count: context.cited.length }),
      items: context.cited,
      unknownKey: 'context.not_in_references',
    },
    { heading: t('context.figures'), items: context.figures, unknownKey: 'context.not_in_project' },
    { heading: t('context.tables'), items: context.tables, unknownKey: 'context.not_in_project' },
    {
      heading: t('context.other'),
      items: context.otherReferences,
      unknownKey: 'context.not_in_project',
    },
  ];
  return (
    <aside
      className={mode === 'overlay' ? 'context-panel side-overlay' : 'context-panel'}
      aria-label={t(kind === 'result' ? 'context.label_result' : 'context.label')}
      data-region="context"
      data-testid="context-panel"
    >
      <h2 className="context-title">
        {t(kind === 'result' ? 'context.label_result' : 'context.label')}
      </h2>
      {groups.map((group) => (
        <section key={group.heading} className="context-group">
          <h3>{group.heading}</h3>
          {group.items.length === 0 ? (
            <p className="context-none">{t('context.none')}</p>
          ) : (
            <ul className="context-list">
              {group.items.map((item) => (
                <li key={item.key}>
                  <button
                    type="button"
                    className={item.known ? 'context-item' : 'context-item context-unknown'}
                    title={t('context.select_title', { key: item.key })}
                    onClick={() => onSelect(item.key)}
                  >
                    <span className="context-key">
                      {!item.known && <WarningIcon />}
                      <code>{item.key}</code>
                    </span>
                    {item.detail !== null && <span className="context-detail">{item.detail}</span>}
                    {!item.known && <span className="context-detail">{t(group.unknownKey)}</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
      {todo !== null && (
        <section className="context-group">
          <h3>{t('context.todo')}</h3>
          {todo.length === 0 ? (
            <p className="context-none">{t('context.none')}</p>
          ) : (
            <ul className="context-list context-todo" data-testid="todo-list">
              {todo.map((item, index) => (
                <li key={index}>
                  <label>
                    <input type="checkbox" checked={item.done === true} disabled readOnly />
                    <span>{item.text}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </aside>
  );
}
