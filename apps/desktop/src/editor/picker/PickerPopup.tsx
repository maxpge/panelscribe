// The popup of the "@" picker (docs/M3-DESIGN.md Section 5.8). The text cursor stays in the editor.

import { useEffect, useMemo, useRef, useState } from 'react';
import type { LabelOccurrence } from '@panelscribe/core';
import { t } from '../../text';
import { usePopupPosition, type PopupPosition } from '../popup-position';
import type { PickerItem, PickerSource } from '../types';
import {
  buildGroups,
  flatItems,
  GROUP_KEYS,
  groupOrder,
  labelItems,
  moveIndex,
  type PickerGroup,
} from './items';
import { pickerOptionId, type PickerState } from './plugin';

export interface PickerPopupProps {
  picker: PickerState;
  /** The listbox ID of the picker of the editor (pickerListboxId). */
  listboxId: string;
  source: PickerSource;
  order: 'figuresFirst' | 'literatureFirst';
  labels: readonly LabelOccurrence[];
  /** The place of the popup in the editor container (popup-position.ts). */
  position: PopupPosition;
  onInsert(key: string, keepOpen: boolean): void;
  onActive(id: string | null): void;
  /** The popup gives its key handler to the plugin. */
  setKeyHandler(handler: ((key: string, shift: boolean) => boolean) | null): void;
}

const NO_ITEMS: readonly PickerItem[] = [];

export function PickerPopup(props: PickerPopupProps) {
  const { picker, listboxId, source, order, labels, position, onInsert, onActive, setKeyHandler } =
    props;
  const [loaded, setLoaded] = useState<{
    result: unknown;
    items: readonly PickerItem[];
  } | null>(null);
  const [selection, setSelection] = useState({
    query: picker.query,
    scope: picker.scope,
    index: 0,
  });
  const listRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  usePopupPosition(rootRef, position);

  // The literature can come later (a Promise in M6). The other groups show first.
  const result = useMemo(() => source.literature(picker.query), [source, picker.query]);
  useEffect(() => {
    if (Array.isArray(result)) return;
    let current = true;
    void Promise.resolve(result).then(
      (items) => {
        if (current) setLoaded({ result, items });
      },
      () => {
        if (current) setLoaded({ result, items: [] });
      },
    );
    return () => {
      current = false;
    };
  }, [result]);
  const literature: readonly PickerItem[] = Array.isArray(result)
    ? (result as readonly PickerItem[])
    : loaded !== null && loaded.result === result
      ? loaded.items
      : NO_ITEMS;

  const groups: PickerGroup[] = useMemo(() => {
    const { sections, labels: other } = labelItems(labels);
    return buildGroups(
      { figures: source.figures(), tables: source.tables(), sections, labels: other, literature },
      groupOrder(order, picker.scope),
      picker.query,
    );
  }, [source, labels, literature, order, picker.scope, picker.query]);
  const flat = useMemo(() => flatItems(groups), [groups]);
  // The index of the first option of each group.
  const starts = useMemo(() => {
    const values: number[] = [];
    let start = 0;
    for (const group of groups) {
      values.push(start);
      start += group.items.length;
    }
    return values;
  }, [groups]);

  // A new query or scope selects the first option again.
  const index =
    selection.query === picker.query && selection.scope === picker.scope ? selection.index : 0;
  const active = flat.length === 0 ? -1 : Math.min(index, flat.length - 1);

  useEffect(() => {
    onActive(active < 0 ? null : pickerOptionId(listboxId, active));
    if (active >= 0) {
      document.getElementById(pickerOptionId(listboxId, active))?.scrollIntoView?.({
        block: 'nearest',
      });
    }
  }, [active, onActive, listboxId]);

  useEffect(() => {
    setKeyHandler((key, shift) => {
      if (key === 'Enter' || key === 'Tab') {
        const entry = flat[active];
        if (entry === undefined) return false;
        onInsert(entry.item.key, key === 'Enter' && shift);
        return true;
      }
      setSelection({
        query: picker.query,
        scope: picker.scope,
        index: moveIndex(active, flat.length, key),
      });
      return true;
    });
    return () => setKeyHandler(null);
  }, [flat, active, onInsert, setKeyHandler, picker.query, picker.scope]);

  return (
    <div className="ps-picker" ref={rootRef}>
      <div
        id={listboxId}
        ref={listRef}
        role="listbox"
        aria-label={t('picker.label')}
        className="ps-picker-list"
      >
        {groups.map((group, groupIndex) => {
          const start = starts[groupIndex] ?? 0;
          const headingId = `${listboxId}-group-${group.id}`;
          return (
            <div
              key={group.id}
              role="group"
              aria-labelledby={headingId}
              className="ps-picker-group"
            >
              <div id={headingId} className="ps-picker-heading" role="presentation">
                {t(GROUP_KEYS[group.id])}
              </div>
              {group.items.map((item, position) => {
                const itemIndex = start + position;
                const selected = itemIndex === active;
                return (
                  <div
                    key={`${group.id}:${item.key}`}
                    id={pickerOptionId(listboxId, itemIndex)}
                    role="option"
                    aria-selected={selected}
                    className={selected ? 'ps-picker-option ps-active' : 'ps-picker-option'}
                    onMouseDown={(event) => {
                      // The text cursor stays in the editor.
                      event.preventDefault();
                      onInsert(item.key, event.shiftKey);
                    }}
                  >
                    <span className="ps-picker-key">{item.label}</span>
                    {item.detail === null ? null : (
                      <span className="ps-picker-detail">{item.detail}</span>
                    )}
                  </div>
                );
              })}
              {group.more ? (
                <div className="ps-picker-more" role="presentation">
                  {t('picker.more')}
                </div>
              ) : null}
            </div>
          );
        })}
        {groups.length === 0 ? (
          <div className="ps-picker-more" role="presentation">
            {t('picker.none')}
          </div>
        ) : null}
      </div>
      <div className="ps-picker-help">{t('picker.help')}</div>
      <div className="ps-visually-hidden" aria-live="polite">
        {t('picker.count', { count: flat.length })}
      </div>
    </div>
  );
}
