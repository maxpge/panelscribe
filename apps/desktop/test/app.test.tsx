import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { App, folderName } from '../src/App';
import { AdapterProvider } from '../src/platform/adapter-context';
import { createMockAdapter } from '../src/platform/mock-adapter';
import { t } from '../src/text';

afterEach(cleanup);

function renderApp() {
  return render(
    <AdapterProvider adapter={createMockAdapter()}>
      <App />
    </AdapterProvider>,
  );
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

describe('folderName', () => {
  it('gives the last part of a path on all systems', () => {
    expect(folderName('/mock/x-growth-paper')).toBe('x-growth-paper');
    expect(folderName('C:\\Users\\a\\paper\\')).toBe('paper');
    expect(folderName('/')).toBe('/');
  });
});
