// The "@" picker (docs/M3-DESIGN.md Section 5.8): the open rules, the filter, the group order, the
// insertion, Shift+Enter and the ARIA attributes.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import type { LabelOccurrence } from '@panelscribe/core';
import {
  buildGroups,
  filterItems,
  flatItems,
  GROUP_LIMIT,
  groupOrder,
  labelItems,
  moveIndex,
  QUERY_LIMIT,
} from '../../src/editor/picker/items';
import {
  canOpenAt,
  closePicker,
  insertPickerItem,
  openPicker,
  opensAfter,
  PICKER_LISTBOX_ID,
  pickerListboxId,
  pickerKey,
  setActiveOption,
} from '../../src/editor/picker/plugin';
import { PickerPopup } from '../../src/editor/picker/PickerPopup';
import type { PickerItem, PickerSource } from '../../src/editor/types';
import { handleRequest } from '../../src/editor/worker/handlers';
import { destroyEditor, fullEditor, markdownOf, textPos, typeText } from './helpers';

let editor: Editor | null = null;

afterEach(() => {
  cleanup();
  if (editor !== null) destroyEditor(editor);
  editor = null;
});

function open(markdown: string): Editor {
  editor = fullEditor(markdown);
  editor.setEditable(true, false);
  return editor;
}

function at(current: Editor, pos: number): void {
  current.view.dispatch(
    current.state.tr.setSelection(TextSelection.create(current.state.doc, pos)),
  );
}

/** Put the cursor after the first occurrence of a text. */
function after(current: Editor, text: string): void {
  at(current, textPos(current.state.doc, text) + text.length);
}

function picker(current: Editor) {
  return pickerKey.getState(current.state);
}

/** The text of a save of the document: the worker writes it with the check (Section 7.2, SV4). */
function savedText(current: Editor): string {
  const result = handleRequest({
    id: 0,
    type: 'serialize',
    path: 'sections/introduction.md',
    doc: current.state.doc.toJSON(),
    frontMatter: null,
  });
  if (result.type !== 'serialize') throw new Error(`The save fails: ${JSON.stringify(result)}`);
  return result.text;
}

function item(key: string, detail: string | null = null): PickerItem {
  return { key, label: key, detail };
}

describe('open rules', () => {
  it.each([
    ['the start of a paragraph', ''],
    ['a space', 'A '],
    ['an opening parenthesis', 'A ('],
    ['an opening bracket', 'A ['],
    ['a quotation mark', 'A "'],
    ['a typographic quotation mark', 'A “'],
  ])('opens after %s', (_name, before) => {
    expect(opensAfter(before)).toBe(true);
  });

  it.each([
    ['a letter (an e-mail address)', 'name'],
    ['a digit', 'A 1'],
    ['a full stop', 'A.'],
  ])('does not open after %s', (_name, before) => {
    expect(opensAfter(before)).toBe(false);
  });

  it('opens when the user types "@" after a space', () => {
    const current = open('A b.\n');
    after(current, 'A ');
    typeText(current, '@');
    expect(picker(current)?.active).toBe(true);
    expect(picker(current)?.typed).toBe(true);
    expect(current.state.doc.textContent).toBe('A @b.');
  });

  it('does not open in an e-mail address', () => {
    const current = open('Mail name now.\n');
    after(current, 'name');
    typeText(current, '@');
    expect(picker(current)?.active).toBe(false);
    expect(current.state.doc.textContent).toBe('Mail name@ now.');
  });

  it('does not open in a code span or a code block', () => {
    const current = open('A `co de` b.\n\n```\nx y\n```\n');
    after(current, 'co ');
    typeText(current, '@');
    expect(picker(current)?.active).toBe(false);
    after(current, 'x ');
    typeText(current, '@');
    expect(picker(current)?.active).toBe(false);
    expect(canOpenAt(current.state.selection.$from)).toBe(false);
  });

  it('does not open in a link', () => {
    const current = open('A [li nk](https://example.org) b.\n');
    after(current, 'li ');
    typeText(current, '@');
    expect(picker(current)?.active).toBe(false);
  });

  it('does not open in a read-only editor', () => {
    const current = open('A b.\n');
    current.setEditable(false, false);
    after(current, 'A ');
    expect(openPicker(current.view, 'all')).toBe(false);
  });

  it('follows the filter text and closes at a space at the start, at Escape and at a long text', () => {
    const current = open('A b.\n');
    after(current, 'A ');
    typeText(current, '@fig');
    expect(picker(current)?.query).toBe('fig');
    typeText(current, ':gr');
    expect(picker(current)?.query).toBe('fig:gr');
    closePicker(current.view);
    expect(picker(current)?.active).toBe(false);

    after(current, 'fig:gr');
    typeText(current, ' @');
    expect(picker(current)?.active).toBe(true);
    typeText(current, ' ');
    expect(picker(current)?.active).toBe(false);

    typeText(current, '@');
    typeText(current, 'x'.repeat(QUERY_LIMIT + 1));
    expect(picker(current)?.active).toBe(false);
  });

  it('closes when the "@" goes away', () => {
    const current = open('A b.\n');
    after(current, 'A ');
    typeText(current, '@');
    const view = current.view;
    const pos = view.state.selection.head;
    view.dispatch(view.state.tr.delete(pos - 1, pos));
    expect(picker(current)?.active).toBe(false);
  });

  it('opens with no "@" with the shortcut, with a scope', () => {
    const current = open('A b.\n');
    after(current, 'A ');
    expect(openPicker(current.view, 'literature')).toBe(true);
    expect(picker(current)).toMatchObject({ active: true, typed: false, scope: 'literature' });
  });
});

describe('filter and group order', () => {
  const items = [item('fig:growth', 'Growth'), item('fig:size'), item('fig:a', 'Has growth too')];

  it('ignores case and puts the items whose key starts with the filter first', () => {
    const result = filterItems(items, 'GROWTH');
    expect(result.items.map((entry) => entry.key)).toEqual(['fig:growth', 'fig:a']);
    expect(filterItems(items, 'fig:g').items.map((entry) => entry.key)).toEqual(['fig:growth']);
    const keyFirst = filterItems([item('b', 'smith'), item('smith2020')], 'smith');
    expect(keyFirst.items.map((entry) => entry.key)).toEqual(['smith2020', 'b']);
  });

  it(`shows a maximum of ${GROUP_LIMIT} items in a group`, () => {
    const many = Array.from({ length: GROUP_LIMIT + 5 }, (_, index) => item(`fig:f${index}`));
    const result = filterItems(many, '');
    expect(result.items).toHaveLength(GROUP_LIMIT);
    expect(result.more).toBe(true);
  });

  it('gives the group order of each setting and scope', () => {
    expect(groupOrder('literatureFirst', 'all')).toEqual([
      'literature',
      'figures',
      'tables',
      'sections',
      'labels',
    ]);
    expect(groupOrder('figuresFirst', 'all')).toEqual([
      'figures',
      'tables',
      'sections',
      'labels',
      'literature',
    ]);
    expect(groupOrder('figuresFirst', 'figures')).toEqual(['figures']);
    expect(groupOrder('figuresFirst', 'literature')).toEqual(['literature']);
  });

  it('puts sec: labels in the sections group and other labels in the labels group', () => {
    const labels = [
      { label: 'sec:intro', prefix: 'sec:', inUnusedFootnote: false },
      { label: 'eq:model', prefix: 'eq:', inUnusedFootnote: false },
      { label: 'eq:model', prefix: 'eq:', inUnusedFootnote: false },
      { label: 'box:hidden', prefix: 'box:', inUnusedFootnote: true },
      { label: 'plain', prefix: null, inUnusedFootnote: false },
    ] as unknown as LabelOccurrence[];
    const result = labelItems(labels);
    expect(result.sections.map((entry) => entry.key)).toEqual(['sec:intro']);
    expect(result.labels.map((entry) => entry.key)).toEqual(['eq:model']);
  });

  it('removes empty groups and gives the items in display order', () => {
    const groups = buildGroups(
      {
        figures: [item('fig:a')],
        tables: [],
        sections: [item('sec:a')],
        labels: [],
        literature: [item('smith2020')],
      },
      groupOrder('literatureFirst', 'all'),
      '',
    );
    expect(groups.map((group) => group.id)).toEqual(['literature', 'figures', 'sections']);
    expect(flatItems(groups).map((entry) => entry.item.key)).toEqual([
      'smith2020',
      'fig:a',
      'sec:a',
    ]);
  });

  it('moves the index with the keys', () => {
    expect(moveIndex(-1, 5, 'ArrowDown')).toBe(0);
    expect(moveIndex(0, 5, 'ArrowDown')).toBe(1);
    expect(moveIndex(4, 5, 'ArrowDown')).toBe(4);
    expect(moveIndex(0, 5, 'ArrowUp')).toBe(0);
    expect(moveIndex(3, 5, 'ArrowUp')).toBe(2);
    expect(moveIndex(3, 5, 'Home')).toBe(0);
    expect(moveIndex(1, 5, 'End')).toBe(4);
    expect(moveIndex(0, 0, 'ArrowDown')).toBe(-1);
  });
});

describe('insertion', () => {
  it('makes a reference atom from "@" and the filter text, in one undo step', () => {
    const current = open('See\n');
    after(current, 'See');
    typeText(current, ' @fig');
    expect(insertPickerItem(current.view, 'fig:growth', false)).toBe(true);
    expect(markdownOf(current)).toBe('See @fig:growth\n');
    expect(picker(current)?.active).toBe(false);
    current.commands.undo();
    // The text "@fig" comes back as text. The writer escapes the "@" of text.
    expect(current.state.doc.textContent).toBe('See @fig');
    expect(markdownOf(current)).toBe('See \\@fig\n');
  });

  it('makes a bracketed citation for a literature key', () => {
    const current = open('See\n');
    after(current, 'See');
    typeText(current, ' @smi');
    insertPickerItem(current.view, 'smith2020', false);
    expect(markdownOf(current)).toBe('See [@smith2020]\n');
  });

  it('adds an item to the bracketed citation directly before the cursor', () => {
    const current = open('See [@smith2020] now.\n');
    after(current, 'See ');
    at(current, current.state.selection.head + 1);
    openPicker(current.view, 'literature');
    insertPickerItem(current.view, 'jones2021', false);
    expect(markdownOf(current)).toBe('See [@smith2020; @jones2021] now.\n');
  });

  it('keeps the picker open with Shift+Enter and joins the next item', () => {
    const current = open('See\n');
    after(current, 'See');
    typeText(current, ' @');
    insertPickerItem(current.view, 'fig:a', true);
    expect(picker(current)).toMatchObject({ active: true, chain: true, query: '' });
    insertPickerItem(current.view, 'fig:b', false);
    expect(markdownOf(current)).toBe('See [@fig:a; @fig:b]\n');
  });

  it('uses the typed filter after the shortcut and replaces it with the atom', () => {
    const current = open('Start.\n');
    after(current, 'Start.');
    typeText(current, ' ');
    openPicker(current.view, 'figures');
    typeText(current, 'weight');
    expect(picker(current)).toMatchObject({ active: true, typed: false, query: 'weight' });
    insertPickerItem(current.view, 'fig:x-up.weight', false);
    expect(savedText(current)).toBe('Start. @fig:x-up.weight\n');
  });

  it('uses the typed filter after the literature shortcut', () => {
    const current = open('Start.\n');
    after(current, 'Start.');
    typeText(current, ' ');
    openPicker(current.view, 'literature');
    typeText(current, 'lee');
    expect(picker(current)?.query).toBe('lee');
    insertPickerItem(current.view, 'lee2021', false);
    expect(savedText(current)).toBe('Start. [@lee2021]\n');
  });

  it('uses the typed filter after Shift+Enter and adds the item to the group', () => {
    const current = open('Start.\n');
    after(current, 'Start.');
    typeText(current, ' @growth.vol');
    insertPickerItem(current.view, 'fig:growth.volume', true);
    typeText(current, 'weight');
    expect(picker(current)).toMatchObject({ active: true, chain: true, query: 'weight' });
    insertPickerItem(current.view, 'fig:x-up.weight', false);
    expect(savedText(current)).toBe('Start. [@fig:growth.volume; @fig:x-up.weight]\n');
  });

  // Each pair of kinds and modes: the first atom, then the second with a shortcut or with Shift+Enter.
  // A space separates two atoms. After a textual reference, the writer writes the space as "&#32;":
  // Pandoc reads "@fig:a [@lee2021]" as one citation with a suffix.
  it.each([
    [
      'a reference, then the literature shortcut',
      'fig:a',
      false,
      'literature',
      'lee2021',
      'Start. @fig:a&#32;[@lee2021]\n',
    ],
    [
      'a reference, then the figure shortcut',
      'fig:a',
      false,
      'figures',
      'fig:b',
      'Start. @fig:a @fig:b\n',
    ],
    [
      'a reference, Shift+Enter, then literature',
      'fig:a',
      true,
      null,
      'lee2021',
      'Start. @fig:a&#32;[@lee2021]\n',
    ],
    [
      'a reference, Shift+Enter, then a reference',
      'fig:a',
      true,
      null,
      'fig:b',
      'Start. [@fig:a; @fig:b]\n',
    ],
    [
      'a citation, then the figure shortcut',
      'lee2021',
      false,
      'figures',
      'fig:a',
      'Start. [@lee2021] @fig:a\n',
    ],
    [
      'a citation, then the literature shortcut',
      'lee2021',
      false,
      'literature',
      'smith2020',
      'Start. [@lee2021; @smith2020]\n',
    ],
    [
      'a citation, Shift+Enter, then a reference',
      'lee2021',
      true,
      null,
      'fig:a',
      'Start. [@lee2021] @fig:a\n',
    ],
    [
      'a citation, Shift+Enter, then literature',
      'lee2021',
      true,
      null,
      'smith2020',
      'Start. [@lee2021; @smith2020]\n',
    ],
  ] as const)('%s gives a text that saves', (_name, first, chain, scope, second, expected) => {
    const current = open('Start.\n');
    after(current, 'Start.');
    typeText(current, ' @');
    insertPickerItem(current.view, first, chain);
    if (scope !== null) openPicker(current.view, scope);
    insertPickerItem(current.view, second, false);
    expect(savedText(current)).toBe(expected);
  });

  it('puts a space between the new atom and a citation atom after the cursor', () => {
    const current = open('See [@smith2020] now.\n');
    after(current, 'See ');
    openPicker(current.view, 'figures');
    insertPickerItem(current.view, 'fig:a', false);
    expect(savedText(current)).toBe('See @fig:a&#32;[@smith2020] now.\n');
  });

  it('sets aria attributes on the editor while the picker is open', () => {
    const current = open('A b.\n');
    after(current, 'A ');
    typeText(current, '@');
    const dom = current.view.dom;
    expect(dom.getAttribute('aria-controls')).toBe(pickerListboxId(current.state));
    // ARIA 1.2 does not permit aria-expanded on the role textbox.
    expect(dom.hasAttribute('aria-expanded')).toBe(false);
    expect(dom.getAttribute('aria-autocomplete')).toBe('list');
    setActiveOption(current.view, 'ps-picker-option-2');
    expect(dom.getAttribute('aria-activedescendant')).toBe('ps-picker-option-2');
    closePicker(current.view);
    expect(dom.hasAttribute('aria-controls')).toBe(false);
    expect(dom.hasAttribute('aria-activedescendant')).toBe(false);
  });

  it('gives each editor a different listbox ID, thus two editors do not refer to the same list', () => {
    const first = open('A b.\n');
    const second = fullEditor('C d.\n');
    try {
      const firstId = pickerListboxId(first.state);
      const secondId = pickerListboxId(second.state);
      expect(firstId.startsWith(PICKER_LISTBOX_ID)).toBe(true);
      expect(secondId.startsWith(PICKER_LISTBOX_ID)).toBe(true);
      expect(firstId).not.toBe(secondId);
    } finally {
      destroyEditor(second);
    }
  });
});

describe('the popup', () => {
  const source: PickerSource = {
    figures: () => [item('fig:growth', 'Growth'), item('fig:size', 'Size')],
    tables: () => [item('tab:mice')],
    literature: (query: string) =>
      [item('smith2020', 'A title'), item('jones2021')].filter((entry) =>
        entry.key.includes(query),
      ),
  };

  function show(query: string, onInsert = vi.fn(), onActive = vi.fn()) {
    let handler: ((key: string, shift: boolean) => boolean) | null = null;
    const state = {
      active: true,
      from: 1,
      typed: true,
      scope: 'all' as const,
      query,
      chain: false,
      activeId: null,
    };
    const result = render(
      <PickerPopup
        picker={state}
        listboxId="ps-picker-listbox-7"
        source={source}
        order="literatureFirst"
        labels={[]}
        position={{ left: 0, top: 0 }}
        onInsert={onInsert}
        onActive={onActive}
        setKeyHandler={(next) => {
          handler = next;
        }}
      />,
    );
    return { result, key: (key: string, shift = false) => act(() => handler?.(key, shift)) };
  }

  it('is a listbox with groups and options with IDs', () => {
    const onActive = vi.fn();
    show('', vi.fn(), onActive);
    const listbox = screen.getByRole('listbox');
    expect(listbox.id).toBe('ps-picker-listbox-7');
    // Literature, figures and tables. The empty groups do not show.
    const groups = screen.getAllByRole('group');
    expect(groups).toHaveLength(3);
    const options = screen.getAllByRole('option');
    expect(options.map((option) => option.id)).toEqual([
      'ps-picker-listbox-7-option-0',
      'ps-picker-listbox-7-option-1',
      'ps-picker-listbox-7-option-2',
      'ps-picker-listbox-7-option-3',
      'ps-picker-listbox-7-option-4',
    ]);
    expect(options[0]?.getAttribute('aria-selected')).toBe('true');
    expect(options[1]?.getAttribute('aria-selected')).toBe('false');
    expect(onActive).toHaveBeenLastCalledWith('ps-picker-listbox-7-option-0');
  });

  it('moves the active option with the keys and inserts with Enter and Shift+Enter', () => {
    const onInsert = vi.fn();
    const onActive = vi.fn();
    const { key } = show('', onInsert, onActive);
    key('ArrowDown');
    expect(onActive).toHaveBeenLastCalledWith('ps-picker-listbox-7-option-1');
    key('End');
    expect(onActive).toHaveBeenLastCalledWith('ps-picker-listbox-7-option-4');
    key('Enter');
    expect(onInsert).toHaveBeenLastCalledWith('tab:mice', false);
    key('Home');
    key('Enter', true);
    expect(onInsert).toHaveBeenLastCalledWith('smith2020', true);
    key('Tab');
    expect(onInsert).toHaveBeenLastCalledWith('smith2020', false);
  });

  it('filters with the query and inserts with the mouse', () => {
    const onInsert = vi.fn();
    show('size', onInsert);
    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(1);
    fireEvent.mouseDown(options[0] as HTMLElement);
    expect(onInsert).toHaveBeenCalledWith('fig:size', false);
  });

  it('shows the literature of a Promise when it comes', async () => {
    let resolve: (items: readonly PickerItem[]) => void = () => undefined;
    const later: PickerSource = {
      ...source,
      literature: () =>
        new Promise<readonly PickerItem[]>((done) => {
          resolve = done;
        }),
    };
    render(
      <PickerPopup
        picker={{
          active: true,
          from: 1,
          typed: true,
          scope: 'literature',
          query: '',
          chain: false,
          activeId: null,
        }}
        listboxId="ps-picker-listbox-8"
        source={later}
        order="literatureFirst"
        labels={[]}
        position={{ left: 0, top: 0 }}
        onInsert={vi.fn()}
        onActive={vi.fn()}
        setKeyHandler={vi.fn()}
      />,
    );
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    await act(async () => {
      resolve([item('late2024')]);
      await Promise.resolve();
    });
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['late2024']);
  });
});
