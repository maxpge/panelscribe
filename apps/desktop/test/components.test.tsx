import type { ValidationReport } from '@panelscribe/core';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CommandPalette, filterCommands, type Command } from '../src/components/CommandPalette';
import { ProblemList } from '../src/components/ProblemList';
import { t } from '../src/text';

afterEach(cleanup);

function report(issues: ValidationReport['issues']): ValidationReport {
  const errorCount = issues.filter((issue) => issue.severity === 'error').length;
  return {
    ok: errorCount === 0,
    errorCount,
    warningCount: issues.length - errorCount,
    issues,
    index: { project: null, results: [], figures: [], tables: [], references: null, profiles: [] },
  };
}

describe('ProblemList', () => {
  it('shows a message if there are no problems', () => {
    render(<ProblemList report={report([])} />);
    expect(screen.getByText(t('problems.none'))).toBeTruthy();
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('shows each problem with the text from the catalog', () => {
    render(
      <ProblemList
        report={report([
          {
            code: 'story.unknown_result',
            severity: 'error',
            path: 'panelscribe.yaml',
            messageKey: 'validate.story_unknown_result',
            params: { id: 'model', file: 'results/model.md' },
          },
          {
            code: 'field.unknown',
            severity: 'warning',
            path: 'results/growth.md',
            messageKey: 'validate.field_unknown',
            params: { field: 'colour' },
          },
        ])}
      />,
    );
    expect(screen.getByText(t('problems.summary', { errors: 1, warnings: 1 }))).toBeTruthy();
    const items = within(screen.getByRole('list', { name: t('problems.list_label') })).getAllByRole(
      'listitem',
    );
    expect(items.map((item) => item.textContent)).toEqual([
      'Errorpanelscribe.yamlThe story contains model, but the file results/model.md does not exist. Add the file or remove model from the story.',
      'Warningresults/growth.mdPanelscribe does not know the field colour. Correct the name of the field or remove the field.',
    ]);
  });
});

describe('CommandPalette', () => {
  const commands = (run = vi.fn()): Command[] => [
    { id: 'open', label: 'Open project', run },
    { id: 'inspector', label: 'Show or hide the inspector', run },
    { id: 'about', label: 'Show About', movesFocus: true, run },
  ];

  it('filters the commands by the words of the query, with no letter case', () => {
    expect(filterCommands(commands(), 'SHOW').map((command) => command.id)).toEqual([
      'inspector',
      'about',
    ]);
    expect(filterCommands(commands(), 'show about').map((command) => command.id)).toEqual([
      'about',
    ]);
    expect(filterCommands(commands(), '  ').length).toBe(3);
  });

  it('runs the selected command with the keyboard and closes', () => {
    const run = vi.fn();
    const onClose = vi.fn();
    render(<CommandPalette commands={commands(run)} onClose={onClose} />);
    const input = screen.getByRole('combobox', { name: t('palette.input_label') });
    expect(document.activeElement).toBe(input);
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    const selected = screen.getByRole('option', { selected: true });
    expect(selected.textContent).toBe('Show About');
    expect(input.getAttribute('aria-activedescendant')).toBe(selected.id);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onClose).toHaveBeenCalledWith(false);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('shows a message if no command contains the text, and closes with Esc', () => {
    const onClose = vi.fn();
    render(<CommandPalette commands={commands()} onClose={onClose} />);
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: 'xyz' } });
    expect(screen.queryAllByRole('option')).toEqual([]);
    expect(screen.getByText(t('palette.no_match'))).toBeTruthy();
    expect(input.hasAttribute('aria-activedescendant')).toBe(false);
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledWith(true);
  });
});
