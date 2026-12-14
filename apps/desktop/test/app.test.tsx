import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { App, folderName } from '../src/App';
import { AdapterProvider } from '../src/platform/adapter-context';
import { createMockAdapter, type MockAdapterOptions } from '../src/platform/mock-adapter';
import { t } from '../src/text';

afterEach(cleanup);

function renderApp(options: MockAdapterOptions = {}) {
  return render(
    <AdapterProvider adapter={createMockAdapter(options)}>
      <App />
    </AdapterProvider>,
  );
}

async function openExample(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: t('start.open') }));
  await screen.findByRole('heading', { level: 1, name: 'X drives tumour growth in mice' });
}

describe('App', () => {
  it('shows the start screen with the main regions and a closed inspector', () => {
    renderApp();
    expect(screen.getByRole('banner')).toBeTruthy();
    expect(screen.getByRole('navigation', { name: t('nav.label') })).toBeTruthy();
    expect(screen.getByRole('main', { name: t('work.label') })).toBeTruthy();
    expect(screen.getByRole('contentinfo')).toBeTruthy();
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(screen.getByRole('button', { name: t('start.open') })).toBeTruthy();
  });

  it('opens the example project and shows its title and story', async () => {
    renderApp();
    fireEvent.click(screen.getByRole('button', { name: t('start.open') }));
    const title = await screen.findByRole('heading', {
      level: 1,
      name: 'X drives tumour growth in mice',
    });
    expect(title).toBeTruthy();
    const story = screen.getByTestId('story');
    expect(
      within(story)
        .getAllByRole('heading', { level: 3 })
        .map((heading) => heading.textContent),
    ).toEqual(['X is up in tumours', 'Tumour growth needs X']);
    expect(screen.getByTestId('problem-count').textContent).toBe(
      t('statusbar.problems', { count: 0 }),
    );
  });

  it('opens the command palette with Ctrl+K and closes it with Esc', () => {
    renderApp();
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const palette = screen.getByRole('dialog', { name: t('palette.label') });
    expect(palette).toBeTruthy();
    fireEvent.keyDown(within(palette).getByRole('combobox'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('changes the colour mode with the palette command', () => {
    renderApp();
    const before = document.documentElement.dataset.colourMode;
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    fireEvent.click(
      screen.getByRole('option', { name: new RegExp(t('palette.toggle_colour_mode')) }),
    );
    expect(document.documentElement.dataset.colourMode).toBe(before === 'dark' ? 'light' : 'dark');
  });

  it('shows the platform "browser" in About', async () => {
    renderApp();
    fireEvent.click(screen.getByRole('button', { name: t('statusbar.about') }));
    const platform = await screen.findByTestId('about-platform');
    expect(platform.dataset.platform).toBe('browser');
    expect(platform.textContent).toBe(t('about.platform_browser'));
  });
});

describe('App in M1', () => {
  it('shows the recent projects on the start screen', async () => {
    renderApp();
    const list = await screen.findByRole('list', { name: t('recent.title') });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    fireEvent.click(within(list).getAllByRole('button', { name: t('recent.open') })[0]!);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'X drives tumour growth in mice' }),
    ).toBeTruthy();
  });

  it('shows the M1 commands in the palette only with an open project', async () => {
    renderApp();
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(
      screen.queryByRole('option', { name: new RegExp(t('palette.save_milestone')) }),
    ).toBeNull();
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' });
    await openExample();
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(
      screen.getByRole('option', { name: new RegExp(t('palette.save_milestone')) }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('option', { name: t('palette.show_trash') }));
    expect(
      screen.getByRole('tab', { name: t('inspector.trash') }).getAttribute('aria-selected'),
    ).toBe('true');
  });

  it('saves a milestone with Ctrl+Shift+S and shows it in the status bar', async () => {
    const { container } = renderApp();
    await openExample();
    fireEvent.keyDown(window, { key: 'S', ctrlKey: true, shiftKey: true });
    const dialog = screen.getByRole('dialog', { name: t('history.milestone_dialog_title') });
    expect(container.querySelector('.shell')?.hasAttribute('inert')).toBe(true);
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Sent to PI' } });
    fireEvent.click(within(dialog).getByRole('button', { name: t('history.milestone_save') }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByTestId('last-milestone').textContent).toContain('Sent to PI');
    expect(container.querySelector('.shell')?.hasAttribute('inert')).toBe(false);
  });

  it('shows the recovery dialog after the open of a project with recovered edits', async () => {
    renderApp({ scenario: 'recovery' });
    fireEvent.click(screen.getByRole('button', { name: t('start.open') }));
    const dialog = await screen.findByRole('dialog', { name: t('recovery.title') });
    expect(within(dialog).getAllByTestId('recovered-edit')).toHaveLength(2);
  });

  it('shows a conflict copy as a problem', async () => {
    renderApp({ scenario: 'conflict-copy' });
    await openExample();
    expect(screen.getByTestId('problem-count').textContent).toBe(
      t('statusbar.problems', { count: 1 }),
    );
    const problems = screen.getByRole('list', { name: t('problems.list_label') });
    expect(within(problems).getByRole('listitem').textContent).toContain(
      "sections/introduction (Ada's conflicted copy 2026-12-14).md",
    );
  });

  it('shows the read-only bar and the tag for a project with a newer format', async () => {
    renderApp({ scenario: 'too-new' });
    fireEvent.click(screen.getByRole('button', { name: t('start.open') }));
    const bar = await screen.findByTestId('read-only-bar');
    expect(bar.textContent).toContain(
      t('error.project_read_only_format_too_new', { found: 2, supported: 1 }),
    );
    expect(screen.getByTestId('read-only-tag').textContent).toBe(t('session.read_only'));
  });
});

describe('folderName', () => {
  it('gives the last part of a path on all systems', () => {
    expect(folderName('/mock/x-growth-paper')).toBe('x-growth-paper');
    expect(folderName('C:\\Users\\a\\paper\\')).toBe('paper');
    expect(folderName('/')).toBe('/');
  });
});
