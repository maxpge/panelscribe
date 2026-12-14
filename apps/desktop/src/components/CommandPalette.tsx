// The command palette (Ctrl+K or Cmd+K). Type to filter the commands.
// Push the arrow keys to select a command, Enter to run it and Esc to close the palette.

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { t } from '../text';

export interface Command {
  id: string;
  label: string;
  /** An optional second text, for example the current colour mode. */
  detail?: string;
  /** True if the command moves the keyboard focus. Then the palette does not give the focus back. */
  movesFocus?: boolean;
  run: () => void;
}

export interface CommandPaletteProps {
  commands: readonly Command[];
  /** Close the palette. If restoreFocus is true, the focus goes back to the element that had it before. */
  onClose: (restoreFocus: boolean) => void;
}

/** Give the commands that contain the query text. The comparison ignores the letter case. */
export function filterCommands(commands: readonly Command[], query: string): Command[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return commands.filter((command) => {
    const label = command.label.toLowerCase();
    return words.every((word) => label.includes(word));
  });
}

export function CommandPalette({ commands, onClose }: CommandPaletteProps) {
  const titleId = useId();
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const matches = filterCommands(commands, query);
  const activeIndex = Math.min(active, matches.length - 1);
  const optionId = (index: number): string => `${listId}-option-${index}`;

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const run = (command: Command): void => {
    onClose(command.movesFocus !== true);
    command.run();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        if (matches.length > 0) setActive((activeIndex + 1) % matches.length);
        break;
      case 'ArrowUp':
        event.preventDefault();
        if (matches.length > 0) setActive((activeIndex - 1 + matches.length) % matches.length);
        break;
      case 'Home':
        event.preventDefault();
        setActive(0);
        break;
      case 'End':
        event.preventDefault();
        setActive(Math.max(matches.length - 1, 0));
        break;
      case 'Enter': {
        event.preventDefault();
        const command = matches[activeIndex];
        if (command !== undefined) run(command);
        break;
      }
      case 'Escape':
        event.preventDefault();
        onClose(true);
        break;
      case 'Tab':
        // The palette is modal. The focus stays in the text field.
        event.preventDefault();
        break;
    }
  };

  return (
    <div
      className="palette-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose(true);
      }}
    >
      <div className="palette" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId} className="visually-hidden">
          {t('palette.label')}
        </h2>
        <input
          ref={inputRef}
          className="palette-input"
          type="text"
          role="combobox"
          aria-label={t('palette.input_label')}
          aria-expanded="true"
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={activeIndex >= 0 ? optionId(activeIndex) : undefined}
          placeholder={t('palette.placeholder')}
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
        />
        <ul
          id={listId}
          className="palette-list"
          role="listbox"
          aria-label={t('palette.list_label')}
        >
          {matches.map((command, index) => (
            <li
              key={command.id}
              id={optionId(index)}
              role="option"
              aria-selected={index === activeIndex}
              className="palette-option"
              data-command={command.id}
              onMouseMove={() => {
                if (index !== activeIndex) setActive(index);
              }}
              onClick={() => run(command)}
            >
              <span>{command.label}</span>
              {command.detail !== undefined && (
                <span className="palette-detail">{command.detail}</span>
              )}
            </li>
          ))}
        </ul>
        {matches.length === 0 && <p className="palette-empty">{t('palette.no_match')}</p>}
      </div>
    </div>
  );
}
