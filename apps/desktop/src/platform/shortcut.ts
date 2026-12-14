// The keyboard shortcuts: the command palette (Cmd+K on Apple systems, Ctrl+K on other systems)
// and Save milestone (Cmd+Shift+S on Apple systems, Ctrl+Shift+S on other systems).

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

/** The text key of the shortcut for Save milestone. */
export function milestoneShortcutKey(): TextKey {
  return isApplePlatform() ? 'shortcut.milestone_mac' : 'shortcut.milestone_other';
}

/** Return true if the key event is the shortcut of Save milestone. Both Ctrl+Shift+S and Cmd+Shift+S operate on all systems. */
export function isMilestoneShortcut(event: KeyboardEvent): boolean {
  return (
    event.key.toLowerCase() === 's' &&
    (event.ctrlKey || event.metaKey) &&
    event.shiftKey &&
    !event.altKey
  );
}
