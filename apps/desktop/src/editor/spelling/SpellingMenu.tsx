// The spelling menu (docs/M3-DESIGN.md Section 10.8): up to 5 suggestions, "Add to the project
// dictionary" and "Ignore". Up and Down move, Enter selects, Esc closes.

import { useEffect, useRef, useState } from 'react';
import { t } from '../../text';
import { usePopupPosition, type PopupPosition } from '../popup-position';

export interface SpellingMenuProps {
  word: string;
  suggestions: readonly string[] | null;
  position: PopupPosition;
  onReplace(word: string): void;
  onAdd(): void;
  onIgnore(): void;
  onClose(): void;
}

export function SpellingMenu(props: SpellingMenuProps) {
  const { word, suggestions, position, onReplace, onAdd, onIgnore, onClose } = props;
  const [index, setIndex] = useState(0);
  const menuRef = useRef<HTMLDivElement>(null);
  usePopupPosition(menuRef, position);
  const items: { key: string; label: string; run: () => void }[] = [
    ...(suggestions ?? []).map((suggestion) => ({
      key: `s:${suggestion}`,
      label: suggestion,
      run: () => onReplace(suggestion),
    })),
    { key: 'add', label: t('spelling.add'), run: onAdd },
    { key: 'ignore', label: t('spelling.ignore'), run: onIgnore },
  ];

  useEffect(() => {
    menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]')[index]?.focus();
  }, [index, suggestions]);

  return (
    <div
      ref={menuRef}
      className="ps-spelling-menu"
      role="menu"
      aria-label={t('spelling.menu_label', { word })}
      onKeyDown={(event) => {
        if (event.key === 'ArrowDown') setIndex((value) => Math.min(items.length - 1, value + 1));
        else if (event.key === 'ArrowUp') setIndex((value) => Math.max(0, value - 1));
        else if (event.key === 'Home') setIndex(0);
        else if (event.key === 'End') setIndex(items.length - 1);
        else if (event.key === 'Escape') onClose();
        else return;
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      {suggestions !== null && suggestions.length === 0 ? (
        <div className="ps-menu-note" role="presentation">
          {t('spelling.no_suggestions')}
        </div>
      ) : null}
      {items.map((item, itemIndex) => (
        <button
          key={item.key}
          type="button"
          role="menuitem"
          tabIndex={itemIndex === index ? 0 : -1}
          className="ps-menu-item"
          onMouseDown={(event) => event.preventDefault()}
          onClick={item.run}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}
