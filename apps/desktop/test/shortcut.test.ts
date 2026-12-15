import { describe, expect, it } from 'vitest';
import { isReloadShortcut } from '../src/platform/shortcut';

function key(init: KeyboardEventInit): KeyboardEvent {
  return new KeyboardEvent('keydown', init);
}

describe('isReloadShortcut (Section 7.3)', () => {
  it.each([
    ['F5', { key: 'F5' }],
    ['Ctrl+F5', { key: 'F5', ctrlKey: true }],
    ['the reload key of the keyboard', { key: 'BrowserRefresh' }],
    ['Ctrl+R', { key: 'r', code: 'KeyR', ctrlKey: true }],
    ['Ctrl+Shift+R', { key: 'R', code: 'KeyR', ctrlKey: true, shiftKey: true }],
    ['Cmd+R', { key: 'r', code: 'KeyR', metaKey: true }],
    ['Ctrl+R with a Cyrillic layout', { key: 'к', code: 'KeyR', ctrlKey: true }],
  ])('finds %s', (_name, init) => {
    expect(isReloadShortcut(key(init))).toBe(true);
  });

  it.each([
    ['R', { key: 'r', code: 'KeyR' }],
    ['Shift+R', { key: 'R', code: 'KeyR', shiftKey: true }],
    ['Ctrl+Alt+R', { key: 'r', code: 'KeyR', ctrlKey: true, altKey: true }],
    ['Ctrl+S', { key: 's', code: 'KeyS', ctrlKey: true }],
    ['F6', { key: 'F6' }],
  ])('does not find %s', (_name, init) => {
    expect(isReloadShortcut(key(init))).toBe(false);
  });
});
