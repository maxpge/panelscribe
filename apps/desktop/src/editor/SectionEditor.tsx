// The section editor component (docs/M3-DESIGN.md Sections 5 and 17.2). Part B loads it with
// React.lazy(() => import('./editor/SectionEditor')). This module is the editor chunk.

import './editor.css';
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ForwardedRef,
} from 'react';
import type { EditorState } from '@tiptap/pm/state';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import { closeHistory } from '@tiptap/pm/history';
import type { Node as PmNode } from '@tiptap/pm/model';
import {
  buildOutline,
  checkNode,
  nodeFromJson,
  type CitationOccurrence,
  type LabelOccurrence,
  type MdAttributes,
  type MdCitationItem,
  type OutlineHeading,
} from '@panelscribe/core';
import '../text/editor';
import { messageText, t, type TextKey } from '../text';
import { isApplePlatform } from '../platform/shortcut';
import { getEditorHost, setShortcutHandler } from './host';
import { getEditorSessions, type FileSession, type ProjectSessions } from './sessions';
import type {
  ContextItem,
  EditorCommandId,
  EditorStatus,
  PickerItem,
  SectionContext,
  SectionEditorHandle,
  SectionEditorProps,
} from './types';
import {
  availableCommands,
  commandOf,
  linkAt,
  runEditorCommand,
  selectedAtom,
  attributeTarget,
  type CommandContext,
} from './commands';
import { placeOf } from './place';
import { subscribeNotices } from './plugins/notices';
import { PickerPopup } from './picker/PickerPopup';
import {
  closePicker,
  insertPickerItem,
  openPicker,
  pickerKey,
  pickerListboxId,
  setActiveOption,
  setPickerKeyHandler,
  type PickerState,
} from './picker/plugin';
import { SpellingMenu } from './spelling/SpellingMenu';
import {
  markedWordAt,
  nextMarkedWord,
  recheckSpelling,
  setSpellingConfig,
} from './spelling/plugin';
import { spellingService } from './spelling/service';
import { AtomEditor, type AtomResult, type AtomTarget } from './views/AtomEditor';
import { LinkDialog } from './LinkDialog';
import type { CompareBlock } from './worker/protocol';
import { WORKER_LIMITS } from './worker/protocol';

const OUTLINE_DELAY_MS = 200;
const PLACE_DELAY_MS = 2000;
const NOTICE_MS = 3000;

interface Point {
  left: number;
  /** The place under the cursor. */
  top: number;
  /** The top of the cursor. The popup goes over the cursor if the space under it is too small. */
  caretTop?: number | undefined;
}

interface SpellMenuState {
  word: string;
  from: number;
  to: number;
  suggestions: readonly string[] | null;
  position: Point;
}

interface AtomEditState {
  target: AtomTarget;
  position: Point;
  apply(result: AtomResult): void;
}

/** The plain text of a heading, as `inlinePlainText` of the core gives it (request of part B). */
export function headingTitle(node: PmNode): string {
  let text = '';
  node.forEach((child) => {
    if (child.isText) text += child.text ?? '';
    else if (child.type.name === 'inlineMath') text += String(child.attrs.latex);
    else if (child.type.name === 'citation') {
      text += (child.attrs.items as MdCitationItem[]).map((item) => `@${item.key}`).join('; ');
    } else if (child.type.name === 'hardBreak') text += ' ';
  });
  return text.replace(/\s+/g, ' ').trim();
}

/** The headings outside footnote definitions, with their positions. */
export function documentHeadings(doc: PmNode): { heading: OutlineHeading; pos: number }[] {
  const headings: { heading: OutlineHeading; pos: number }[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === 'footnoteDefinition') return false;
    if (node.type.name === 'heading') {
      const level = Number(node.attrs.level) as OutlineHeading['level'];
      headings.push({ heading: { level, title: headingTitle(node) }, pos });
      return false;
    }
    return node.isBlock && !node.isTextblock;
  });
  return headings;
}

/** The context panel data (Section 9.2) from the citations of the newest worker result. */
export function sectionContext(
  citations: readonly CitationOccurrence[],
  known: (key: string) => { known: boolean; detail: string | null },
): SectionContext {
  const context: SectionContext = { cited: [], figures: [], tables: [], otherReferences: [] };
  const seen = new Set<string>();
  for (const citation of citations) {
    if (seen.has(citation.key)) continue;
    seen.add(citation.key);
    const { known: isKnown, detail } = known(citation.key);
    const item: ContextItem = { key: citation.key, detail, known: isKnown };
    if (citation.kind === 'citation') context.cited.push(item);
    else if (citation.key.startsWith('fig:')) context.figures.push(item);
    else if (citation.key.startsWith('tab:')) context.tables.push(item);
    else context.otherReferences.push(item);
  }
  return context;
}

function SectionEditorInner(props: SectionEditorProps, ref: ForwardedRef<SectionEditorHandle>) {
  const {
    adapter,
    file,
    canWrite,
    layout,
    pickerOrder,
    pickerSource,
    focusMode,
    spellingLanguage,
  } = props;
  const host = useMemo(() => getEditorHost(), []);
  const sessions: ProjectSessions = useMemo(
    () => getEditorSessions(adapter, file.sessionId),
    [adapter, file.sessionId],
  );
  const spelling = useMemo(
    () => spellingService(adapter, file.sessionId),
    [adapter, file.sessionId],
  );
  const mac = useMemo(() => isApplePlatform(), []);
  const containerRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const [session, setSession] = useState<FileSession | null>(null);
  const [, setRevision] = useState(0);
  const [picker, setPicker] = useState<PickerState | null>(null);
  const [pickerPoint, setPickerPoint] = useState<Point | null>(null);
  const [spellMenu, setSpellMenu] = useState<SpellMenuState | null>(null);
  const [atomEdit, setAtomEdit] = useState<AtomEditState | null>(null);
  const [compare, setCompare] = useState<CompareBlock[] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [labels, setLabels] = useState<readonly LabelOccurrence[]>([]);
  /** The href of the link of "Open the link" while its dialog is open (rule S3). */
  const [linkToOpen, setLinkToOpen] = useState<string | null>(null);
  const spellingCount = useRef<number | null>(null);
  /** The href of the link at the cursor, for the status bar (Section 5.9). */
  const linkAtCursor = useRef<string | null>(null);
  const propsRef = useRef(props);
  const sessionRef = useRef<FileSession | null>(null);
  useLayoutEffect(() => {
    propsRef.current = props;
    sessionRef.current = session;
  });

  const rerender = useCallback(() => setRevision((value) => value + 1), []);

  const showNotice = useCallback((text: string) => {
    setNotice(text);
    window.setTimeout(() => setNotice((current) => (current === text ? null : current)), NOTICE_MS);
  }, []);

  // ---------------------------------------------------------------------------------
  // Reports to part B
  // ---------------------------------------------------------------------------------

  const reportStatus = useCallback(() => {
    const current = sessionRef.current;
    if (current === null) return;
    const status: EditorStatus = {
      file: propsRef.current.file,
      save: current.status,
      words: current.facts?.words.text ?? null,
      canonical: current.canonical,
      spellingLanguage: propsRef.current.spellingLanguage,
      spellingProblems: spellingCount.current,
      link: linkAtCursor.current,
    };
    propsRef.current.onStatus(status);
  }, []);

  const knownKey = useCallback(
    (key: string): { known: boolean; detail: string | null } => {
      const source = propsRef.current.pickerSource;
      const find = (items: readonly PickerItem[]) => items.find((item) => item.key === key);
      if (key.startsWith('fig:'))
        return { known: find(source.figures()) !== undefined, detail: null };
      if (key.startsWith('tab:'))
        return { known: find(source.tables()) !== undefined, detail: null };
      if (/^(sec|eq|box|note|vid):/.test(key)) {
        return {
          known: sessions.labelIndex.labels().some((entry) => entry.label.label === key),
          detail: null,
        };
      }
      const literature = source.literature(key);
      const item = Array.isArray(literature)
        ? find(literature as readonly PickerItem[])
        : undefined;
      return { known: item !== undefined, detail: item?.detail ?? null };
    },
    [sessions],
  );

  const reportOutline = useCallback(() => {
    const current = sessionRef.current;
    const state = current?.state as EditorState | null | undefined;
    if (current === null || state === null || state === undefined) return;
    const headings = documentHeadings(state.doc);
    const head = state.selection.head;
    let currentHeadingIndex: number | null = null;
    headings.forEach((entry, index) => {
      if (entry.pos <= head) currentHeadingIndex = index;
    });
    const data = buildOutline(
      headings.map((entry) => entry.heading),
      current.facts?.words ?? null,
      { currentHeadingIndex },
    );
    propsRef.current.onOutline({ totalWords: data.totalWords, entries: data.rows });
  }, []);

  const reportContext = useCallback(() => {
    const current = sessionRef.current;
    if (current?.facts == null) return;
    propsRef.current.onContext(sectionContext(current.facts.citations, knownKey));
  }, [knownKey]);

  // ---------------------------------------------------------------------------------
  // The session of the file and the editor view
  // ---------------------------------------------------------------------------------

  const attachView = useCallback(
    (current: FileSession) => {
      const container = textRef.current;
      const state = current.state as EditorState | null;
      if (container === null || state === null) return;
      host.show(current, container, state, current.editable);
      const name = propsRef.current.name ?? current.ref.relativePath;
      host.view.dom.setAttribute('aria-label', t('editor.label', { name }));
      recheckSpelling(host.view);
    },
    [host],
  );

  useEffect(() => {
    const ref = { sessionId: file.sessionId, relativePath: file.relativePath, kind: file.kind };
    const initial = propsRef.current.initialPlace;
    const current = sessions.acquire(
      ref,
      canWrite,
      initial === null
        ? null
        : { block: initial.block, offset: initial.offset, blockHash: initial.blockHash },
    );
    setSession(current);
    sessionRef.current = current;
    const unsubscribe = current.subscribe((event) => {
      if (event.type === 'replaced') {
        attachView(current);
        reportOutline();
      } else if (event.type === 'status') {
        if (host.owner === current) host.editor.setEditable(current.editable, false);
        reportStatus();
        propsRef.current.onCommandsChange();
      } else if (event.type === 'problems') {
        propsRef.current.onProblems(current.ref.relativePath, current.problems);
      } else if (event.type === 'facts') {
        reportStatus();
        reportOutline();
        reportContext();
      } else if (event.type === 'notice') {
        showNotice(t(event.key));
      }
      rerender();
    });
    if (current.state !== null) attachView(current);
    reportStatus();
    reportOutline();
    reportContext();
    propsRef.current.onProblems(current.ref.relativePath, current.problems);
    return () => {
      unsubscribe();
      const state = current.state as EditorState | null;
      if (state !== null) {
        const place = placeOf(state.doc, state.selection.head);
        if (place !== null) propsRef.current.onPlace({ ...place, at: new Date().toISOString() });
      }
      if (host.owner === current) closePicker(host.view);
      host.hide(current);
      sessions.release(current.ref.relativePath);
    };
  }, [
    sessions,
    file.sessionId,
    file.relativePath,
    file.kind,
    host,
    attachView,
    reportStatus,
    reportOutline,
    reportContext,
    rerender,
    showNotice,
    canWrite,
  ]);

  useEffect(() => {
    session?.setCanWrite(canWrite);
  }, [session, canWrite]);

  const pointAt = useCallback(
    (pos: number): Point => {
      const container = containerRef.current;
      if (container === null) return { left: 0, top: 0 };
      const box = container.getBoundingClientRect();
      try {
        const coords = host.view.coordsAtPos(pos);
        return {
          left: coords.left - box.left,
          top: coords.bottom - box.top + 4,
          caretTop: coords.top - box.top,
        };
      } catch {
        return { left: 0, top: 0 };
      }
    },
    [host],
  );

  // The transactions of the view: changes of the text, the picker, the outline and the place.
  useEffect(() => {
    let outlineTimer: number | null = null;
    let placeTimer: number | null = null;
    const onTransaction = () => {
      const current = sessionRef.current;
      if (current === null || host.owner !== current) return;
      const state = host.view.state;
      // Compare with the state of the session, not with the last transaction. An open or a load
      // puts a new state in the view with `updateState`, which is not a transaction. Thus the next
      // transaction must not count the new document as a change of the user.
      const previous = current.state as EditorState | null;
      const docChanged = previous !== null && state.doc !== previous.doc;
      current.noteState(state, docChanged);
      const link = linkAt(host.editor)?.href ?? null;
      if (link !== linkAtCursor.current) {
        linkAtCursor.current = link;
        reportStatus();
      }
      const pickerState = pickerKey.getState(state) ?? null;
      setPicker(pickerState);
      setPickerPoint(pickerState?.active === true ? pointAt(pickerState.from) : null);
      if (docChanged) {
        if (outlineTimer !== null) window.clearTimeout(outlineTimer);
        outlineTimer = window.setTimeout(reportOutline, OUTLINE_DELAY_MS);
      }
      if (placeTimer !== null) window.clearTimeout(placeTimer);
      placeTimer = window.setTimeout(() => {
        const place = placeOf(state.doc, host.view.state.selection.head);
        if (place !== null) propsRef.current.onPlace({ ...place, at: new Date().toISOString() });
        reportOutline();
      }, PLACE_DELAY_MS);
      propsRef.current.onCommandsChange();
    };
    host.editor.on('transaction', onTransaction);
    return () => {
      host.editor.off('transaction', onTransaction);
      if (outlineTimer !== null) window.clearTimeout(outlineTimer);
      if (placeTimer !== null) window.clearTimeout(placeTimer);
    };
  }, [host, reportOutline, reportStatus, pointAt]);

  // The label index for the picker.
  useEffect(() => {
    const update = () => setLabels(sessions.labelIndex.labels().map((entry) => entry.label));
    update();
    return sessions.subscribe(update);
  }, [sessions]);

  // Spell check: the service, the language and the count of the marks.
  useEffect(() => {
    setSpellingConfig({
      service: spelling,
      language: spellingLanguage,
      onCount: (count) => {
        spellingCount.current = count;
        reportStatus();
      },
    });
    if (host.owner !== null) recheckSpelling(host.view);
    const unsubscribe = spelling.subscribe(() => {
      if (host.owner !== null) recheckSpelling(host.view);
    });
    return () => {
      unsubscribe();
    };
  }, [spelling, spellingLanguage, host, reportStatus]);

  useEffect(() => subscribeNotices((key: TextKey) => showNotice(t(key))), [showNotice]);

  // ---------------------------------------------------------------------------------
  // Popups
  // ---------------------------------------------------------------------------------

  const openSpellingMenu = useCallback(
    (next: boolean) => {
      const state = host.view.state;
      const found = next
        ? nextMarkedWord(state, state.selection.head)
        : markedWordAt(state, state.selection.head);
      if (found === null) return;
      if (next) {
        host.view.dispatch(
          state.tr
            .setSelection(TextSelection.create(state.doc, found.from, found.to))
            .scrollIntoView(),
        );
      }
      setSpellMenu({ ...found, suggestions: null, position: pointAt(found.to) });
      void spelling.suggest(propsRef.current.spellingLanguage, found.word).then((suggestions) => {
        setSpellMenu((menu) =>
          menu !== null && menu.from === found.from ? { ...menu, suggestions } : menu,
        );
      });
    },
    [host, pointAt, spelling],
  );

  const closeSpellingMenu = useCallback(() => {
    setSpellMenu(null);
    host.view.focus();
  }, [host]);

  const editItem = useCallback(() => {
    const atom = selectedAtom(host.editor);
    if (atom === null) return;
    const node = host.view.state.doc.nodeAt(atom.pos);
    if (node === null) return;
    const position = pointAt(atom.pos);
    const replace = (attrs: Record<string, unknown> | null) => {
      const state = host.view.state;
      const tr =
        attrs === null
          ? state.tr.delete(atom.pos, atom.pos + node.nodeSize)
          : state.tr.setNodeMarkup(atom.pos, undefined, attrs);
      closeHistory(tr);
      host.view.dispatch(tr);
    };
    let target: AtomTarget;
    if (node.type.name === 'citation') {
      target = {
        kind: 'citation',
        mode: node.attrs.mode as 'bracketed' | 'textual',
        items: [...(node.attrs.items as MdCitationItem[])],
      };
    } else {
      const attributes = (node.attrs.attributes ?? null) as MdAttributes | null;
      target = {
        kind: 'math',
        display: node.type.name === 'displayMath',
        latex: String(node.attrs.latex),
        label: attributes?.id ?? '',
      };
    }
    setAtomEdit({
      target,
      position,
      apply: (result) => {
        if (result.kind === 'citation') replace({ mode: result.mode, items: result.items });
        else if (result.kind === 'math') {
          if (result.latex === '') replace(null);
          else if (node.type.name === 'displayMath')
            replace({ latex: result.latex, attributes: result.attributes });
          else replace({ latex: result.latex });
        }
      },
    });
  }, [host, pointAt]);

  const editLink = useCallback(() => {
    const link = linkAt(host.editor);
    const { from, to } = link ?? host.view.state.selection;
    setAtomEdit({
      target: { kind: 'link', href: link?.href ?? '' },
      position: pointAt(from),
      apply: (result) => {
        if (result.kind !== 'link') return;
        const type = host.view.state.schema.marks.link;
        if (type === undefined) return;
        let tr = host.view.state.tr.removeMark(from, to, type);
        if (result.href !== null && to > from)
          tr = tr.addMark(from, to, type.create({ href: result.href, title: null }));
        host.view.dispatch(tr);
      },
    });
  }, [host, pointAt]);

  const editAttributes = useCallback(() => {
    const found = attributeTarget(host.editor);
    if (found === null) return;
    const state = host.view.state;
    if (found.kind === 'node') {
      const node = state.doc.nodeAt(found.pos);
      if (node === null) return;
      setAtomEdit({
        target: {
          kind: 'attributes',
          node: node.type.name as 'heading' | 'div',
          attributes: (node.attrs.attributes ?? null) as MdAttributes | null,
        },
        position: pointAt(found.pos + 1),
        apply: (result) => {
          if (result.kind !== 'attributes') return;
          const attrs =
            node.type.name === 'div' && result.attributes === null
              ? { attributes: { id: null, classes: [], keyValues: [] } }
              : { attributes: result.attributes };
          host.view.dispatch(
            host.view.state.tr.setNodeMarkup(found.pos, undefined, { ...node.attrs, ...attrs }),
          );
        },
      });
      return;
    }
    const type = state.schema.marks.span;
    const $pos = state.doc.resolve(found.pos);
    const mark = type?.isInSet($pos.marks());
    if (type === undefined || mark === undefined) return;
    // The range of the span in the text block.
    let from = -1;
    let to = -1;
    $pos.parent.forEach((child, offset) => {
      const start = $pos.start() + offset;
      if (mark.isInSet(child.marks)) {
        if (from < 0 || start !== to) {
          if (start <= found.pos) from = start;
          else if (from >= 0 && to < found.pos) from = start;
        }
        if (from >= 0 && start >= from) to = start + child.nodeSize;
      }
    });
    setAtomEdit({
      target: {
        kind: 'attributes',
        node: 'span',
        attributes: mark.attrs.attributes as MdAttributes,
      },
      position: pointAt(found.pos),
      apply: (result) => {
        if (result.kind !== 'attributes' || from < 0) return;
        const attributes = result.attributes ?? { id: null, classes: [], keyValues: [] };
        host.view.dispatch(
          host.view.state.tr
            .removeMark(from, to, mark)
            .addMark(from, to, type.create({ attributes })),
        );
      },
    });
  }, [host, pointAt]);

  const spanIdUsed = useCallback(
    (id: string) => {
      let used = false;
      host.view.state.doc.descendants((node) => {
        if (used) return false;
        for (const mark of node.marks) {
          const attributes = mark.attrs.attributes as MdAttributes | undefined;
          if (mark.type.name === 'span' && attributes?.id === id) used = true;
        }
        return !used;
      });
      return used;
    },
    [host],
  );

  const pasteMarkdown = useCallback(() => {
    const current = sessionRef.current;
    if (current === null || typeof navigator === 'undefined' || navigator.clipboard === undefined)
      return;
    const at = host.view.state.selection;
    void navigator.clipboard.readText().then(
      async (text) => {
        if (text === '') {
          showNotice(t('editor.paste.markdown_empty'));
          return;
        }
        if (text.length > WORKER_LIMITS.pasteChars) {
          showNotice(t('editor.paste.too_large'));
          host.view.dispatch(host.view.state.tr.insertText(text.replace(/\s*\n\s*/g, ' ')));
          return;
        }
        try {
          const result = await sessions.editorWorker.request({ type: 'pasteMarkdown', text });
          if (result.depth > WORKER_LIMITS.depth) {
            showNotice(t('editor.guard.depth'));
            return;
          }
          const doc = nodeFromJson(host.view.state.schema, result.slice);
          checkNode(doc);
          const state = host.view.state;
          const from = Math.min(at.from, state.doc.content.size);
          const to = Math.min(at.to, state.doc.content.size);
          const tr = state.tr.replaceWith(from, to, doc.content);
          closeHistory(tr);
          host.view.dispatch(tr.scrollIntoView());
        } catch {
          showNotice(t('editor.paste.markdown_failed'));
        }
      },
      () => showNotice(t('editor.paste.markdown_failed')),
    );
  }, [host, sessions, showNotice]);

  const commandContext = useCallback(
    (): CommandContext => ({
      editor: host.owner === sessionRef.current ? host.editor : null,
      session: sessionRef.current,
      mac,
      openPicker: (scope) => {
        host.view.focus();
        openPicker(host.view, scope);
      },
      editItem,
      editLink,
      editAttributes,
      pasteMarkdown,
      openSpellingMenu,
      // Rule S3: the dialog shows the full address. Only its button "Open" opens the link.
      openLink: (url) => setLinkToOpen(url),
      compare: () => {
        void sessionRef.current?.compare().then((result) => {
          if ('blocks' in result) setCompare(result.blocks);
        });
      },
    }),
    [host, mac, editItem, editLink, editAttributes, pasteMarkdown, openSpellingMenu],
  );

  // The shortcuts of the host editor run the commands of this component.
  useEffect(() => {
    setShortcutHandler((name) => {
      if (host.owner !== sessionRef.current) return false;
      if (name === 'escape') {
        if (pickerKey.getState(host.view.state)?.active === true) return false;
        if (propsRef.current.focusMode) {
          propsRef.current.onLeaveFocusMode();
          return true;
        }
        return false;
      }
      if (name === 'edit_item_enter') {
        if (pickerKey.getState(host.view.state)?.active === true) return false;
        if (selectedAtom(host.editor) === null) return false;
        editItem();
        return true;
      }
      return runEditorCommand(name as EditorCommandId, commandContext());
    });
    return () => setShortcutHandler(null);
  }, [host, commandContext, editItem]);

  useImperativeHandle(
    ref,
    (): SectionEditorHandle => ({
      focus: () => {
        if (host.owner === sessionRef.current) host.view.focus();
        else textRef.current?.focus();
      },
      scrollToHeading: (headingIndex) => {
        const state = host.view.state;
        const entry = documentHeadings(state.doc)[headingIndex];
        if (entry === undefined) return;
        host.view.dispatch(
          state.tr.setSelection(TextSelection.create(state.doc, entry.pos + 1)).scrollIntoView(),
        );
        host.view.focus();
        (host.view.nodeDOM(entry.pos) as HTMLElement | null)?.scrollIntoView?.({ block: 'start' });
      },
      selectFirstOccurrence: (key) => {
        const state = host.view.state;
        let found: number | null = null;
        state.doc.descendants((node, pos) => {
          if (found !== null) return false;
          if (
            node.type.name === 'citation' &&
            (node.attrs.items as MdCitationItem[]).some((item) => item.key === key)
          ) {
            found = pos;
            return false;
          }
          return true;
        });
        if (found === null) return;
        host.view.dispatch(
          state.tr.setSelection(NodeSelection.create(state.doc, found)).scrollIntoView(),
        );
        host.view.focus();
      },
      commands: () => availableCommands(commandContext()).map((id) => commandOf(id, mac)),
      runCommand: (id) => {
        runEditorCommand(id, commandContext());
      },
    }),
    [host, commandContext, mac],
  );

  // ---------------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------------

  const status = session?.status ?? { kind: 'loading' as const };
  const showEditor = session !== null && session.state !== null;
  const pickerPosition = picker?.active === true ? pickerPoint : null;
  const errorText = (
    error: { messageKey: string; params?: Record<string, string | number> } | null,
  ) => (error === null ? '' : messageText(error.messageKey, error.params));

  let bar: React.ReactNode = null;
  if (status.kind === 'readOnly') {
    const reason = status.reason;
    const key = {
      session: 'editor.read_only.session',
      check: 'editor.read_only.check',
      timeLimit: 'editor.read_only.time_limit',
      tooDeep: 'editor.read_only.too_deep',
      tooLarge: 'editor.read_only.too_large',
      worker: 'editor.read_only.worker',
      frontMatter: 'editor.read_only.front_matter',
      exportChange: 'editor.read_only.export_change',
      missing: 'editor.read_only.missing',
      readFailed: 'editor.read_only.read_failed',
    }[reason] as TextKey;
    bar = (
      <div className="ps-editor-bar" role="status">
        <p>
          {t(key, { message: errorText(status.error), count: session?.exportChanges.length ?? 0 })}
        </p>
        {reason === 'exportChange' ? (
          <>
            <button type="button" onClick={() => session?.acceptExportChange()}>
              {t('editor.edit_file')}
            </button>
            <button type="button" onClick={() => session?.showExportChanges()}>
              {t('editor.show_places')}
            </button>
          </>
        ) : null}
        {reason === 'worker' || reason === 'readFailed' ? (
          <button type="button" onClick={() => void session?.recheck()}>
            {t('editor.try_again')}
          </button>
        ) : null}
      </div>
    );
  } else if (status.kind === 'missing') {
    bar = (
      <div className="ps-editor-bar" role="status">
        <p>{t('editor.file_missing')}</p>
        {canWrite ? (
          <button type="button" onClick={() => void session?.makeFile()}>
            {t('editor.make_file')}
          </button>
        ) : null}
      </div>
    );
  } else if (status.kind === 'conflict') {
    bar = (
      <div className="ps-editor-bar ps-editor-conflict" role="alert" tabIndex={-1}>
        <p>{t(status.removed ? 'editor.conflict.removed' : 'editor.conflict.changed')}</p>
        {session?.actionError ? (
          <p>{t('editor.conflict.action_failed', { message: errorText(session.actionError) })}</p>
        ) : null}
        {status.removed ? (
          <>
            <button type="button" onClick={() => void session?.keepMyVersion()}>
              {t('editor.conflict.make_again')}
            </button>
            <button type="button" onClick={() => void session?.closeRemovedFile()}>
              {t('editor.conflict.close')}
            </button>
          </>
        ) : (
          <>
            <button type="button" onClick={() => void session?.loadNewVersion()}>
              {t('editor.conflict.load')}
            </button>
            <button type="button" onClick={() => void session?.keepMyVersion()}>
              {t('editor.conflict.keep')}
            </button>
            <button type="button" onClick={() => commandContext().compare()}>
              {t('editor.conflict.compare')}
            </button>
          </>
        )}
      </div>
    );
  } else if (status.kind === 'cannotSave') {
    bar = (
      <div className="ps-editor-bar ps-editor-conflict" role="alert" tabIndex={-1}>
        <p>{t(`editor.cannot_save.${status.cause}` as TextKey)}</p>
        {status.cause === 'snapshot' ? (
          <button type="button" onClick={() => void session?.saveWithoutSnapshot()}>
            {t('editor.save_without_snapshot')}
          </button>
        ) : null}
      </div>
    );
  }

  const classes = ['ps-section-editor', `ps-layout-${layout}`];
  if (focusMode) classes.push('ps-focus-mode');
  return (
    <div ref={containerRef} className={classes.join(' ')}>
      {bar}
      {status.kind === 'loading' ? (
        <p className="ps-editor-loading">{t('editor.loading')}</p>
      ) : null}
      {!showEditor && session?.plainText != null ? (
        <pre className="ps-plain-text" aria-label={t('editor.plain_text_label')} tabIndex={0}>
          {session.plainText}
        </pre>
      ) : null}
      <div ref={textRef} className="ps-editor-text" hidden={!showEditor} tabIndex={-1} />
      {picker?.active === true && pickerPosition !== null ? (
        <PickerPopup
          picker={picker}
          listboxId={pickerListboxId(host.view.state)}
          source={pickerSource}
          order={pickerOrder}
          labels={labels}
          position={pickerPosition}
          onInsert={(key, keepOpen) => insertPickerItem(host.view, key, keepOpen)}
          onActive={(id) => setActiveOption(host.view, id)}
          setKeyHandler={setPickerKeyHandler}
        />
      ) : null}
      {spellMenu === null ? null : (
        <SpellingMenu
          word={spellMenu.word}
          suggestions={spellMenu.suggestions}
          position={spellMenu.position}
          onReplace={(word) => {
            const state = host.view.state;
            host.view.dispatch(state.tr.insertText(word, spellMenu.from, spellMenu.to));
            closeSpellingMenu();
          }}
          onAdd={() => {
            void spelling.addToDictionary(spellMenu.word).then((ok) => {
              if (!ok) showNotice(t('spelling.add_failed'));
            });
            closeSpellingMenu();
          }}
          onIgnore={() => {
            spelling.ignore(spellMenu.word);
            closeSpellingMenu();
          }}
          onClose={closeSpellingMenu}
        />
      )}
      {atomEdit === null ? null : (
        <AtomEditor
          target={atomEdit.target}
          position={atomEdit.position}
          idUsed={spanIdUsed}
          onApply={(result) => {
            atomEdit.apply(result);
            setAtomEdit(null);
            host.view.focus();
          }}
          onCancel={() => {
            setAtomEdit(null);
            host.view.focus();
          }}
        />
      )}
      {linkToOpen === null ? null : (
        <LinkDialog
          href={linkToOpen}
          onOpen={(address) => {
            setLinkToOpen(null);
            void adapter
              .openExternalLink(address)
              .catch(() => showNotice(t('editor.open_link_failed')));
            host.view.focus();
          }}
          onCancel={() => {
            setLinkToOpen(null);
            host.view.focus();
          }}
        />
      )}
      {compare === null ? null : (
        <div className="ps-compare" role="dialog" aria-label={t('editor.compare.title')}>
          <h2>{t('editor.compare.title')}</h2>
          <div className="ps-compare-columns">
            <section aria-label={t('editor.compare.mine')}>
              <h3>{t('editor.compare.mine')}</h3>
              {compare
                .filter((block) => block.kind !== 'theirs')
                .map((block, index) => (
                  <p
                    key={index}
                    className={block.kind === 'mine' ? 'ps-compare-changed' : undefined}
                  >
                    {block.text}
                  </p>
                ))}
            </section>
            <section aria-label={t('editor.compare.theirs')}>
              <h3>{t('editor.compare.theirs')}</h3>
              {compare
                .filter((block) => block.kind !== 'mine')
                .map((block, index) => (
                  <p
                    key={index}
                    className={block.kind === 'theirs' ? 'ps-compare-changed' : undefined}
                  >
                    {block.text}
                  </p>
                ))}
            </section>
          </div>
          <div className="ps-atom-editor-buttons">
            <button
              type="button"
              onClick={() => {
                setCompare(null);
                void session?.loadNewVersion();
              }}
            >
              {t('editor.conflict.load')}
            </button>
            <button
              type="button"
              onClick={() => {
                setCompare(null);
                void session?.keepMyVersion();
              }}
            >
              {t('editor.conflict.keep')}
            </button>
            <button type="button" onClick={() => setCompare(null)}>
              {t('editor.compare.close')}
            </button>
          </div>
        </div>
      )}
      <div className="ps-editor-notice" aria-live="polite">
        {notice}
      </div>
    </div>
  );
}

const SectionEditor = forwardRef<SectionEditorHandle, SectionEditorProps>(SectionEditorInner);
SectionEditor.displayName = 'SectionEditor';

export default SectionEditor;
