// The keyboard shortcut of the command palette: Cmd+K on Apple systems, Ctrl+K on other systems.

import type { TextKey } from '../text';

/** Return true if the system is macOS or iOS. */
export function isApplePlatform(): boolean {
  const platform =
    typeof navigator === 'undefined' ? '' : navigator.platform || navigator.userAgent;
  return /Mac|iPhone|iPad/.test(platform);
}

/** The text key of the shortcut for the command palette. */
export function paletteShortcutKey(): TextKey {
  return isApplePlatform() ? 'shortcut.palette_mac' : 'shortcut.palette_other';
}

/** Return true if the key event is the shortcut of the command palette. Both Ctrl+K and Cmd+K operate on all systems. */
export function isPaletteShortcut(event: KeyboardEvent): boolean {
  return (
    event.key.toLowerCase() === 'k' &&
    (event.ctrlKey || event.metaKey) &&
    !event.altKey &&
    !event.shiftKey
  );
}
