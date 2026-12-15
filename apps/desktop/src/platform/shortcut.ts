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

/**
 * Return true if the key event reloads the page in a browser or a WebView: F5, Ctrl+R, Cmd+R, with
 * or without Shift. A reload can lose the last characters before the recovery log has them
 * (docs/M3-DESIGN.md Section 7.3), thus the application stops these keys.
 */
export function isReloadShortcut(event: KeyboardEvent): boolean {
  if (event.key === 'F5' || event.key === 'BrowserRefresh') return true;
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return false;
  // The browser finds the R key by its place on the keyboard. Thus Ctrl+R also operates with a
  // keyboard layout that has a different letter on this key.
  return event.key.toLowerCase() === 'r' || event.code === 'KeyR';
}

/** The shortcuts of the section screen (docs/M3-DESIGN.md Section 12.2). */
export type ScreenShortcut =
  | 'toggle_focus_mode'
  | 'toggle_outline'
  | 'toggle_context_panel'
  | 'next_region'
  | 'previous_region';

/** The text keys of the shortcuts of the screen commands. */
export function screenShortcutKey(
  name: 'toggle_focus_mode' | 'toggle_outline' | 'toggle_context_panel',
): TextKey {
  const mac = isApplePlatform();
  switch (name) {
    case 'toggle_focus_mode':
      return mac ? 'shortcut.toggle_focus_mode_mac' : 'shortcut.toggle_focus_mode_other';
    case 'toggle_outline':
      return mac ? 'shortcut.toggle_outline_mac' : 'shortcut.toggle_outline_other';
    case 'toggle_context_panel':
      return mac ? 'shortcut.toggle_context_panel_mac' : 'shortcut.toggle_context_panel_other';
  }
}

/**
 * Give the screen shortcut of a key event, or null. Cmd and Ctrl operate on all systems. With Alt
 * (Option), the function compares event.code, because Option changes event.key on macOS.
 */
export function screenShortcut(event: KeyboardEvent): ScreenShortcut | null {
  const mod = event.ctrlKey || event.metaKey;
  if (event.key === 'F6' && !mod && !event.altKey) {
    return event.shiftKey ? 'previous_region' : 'next_region';
  }
  if (!mod) return null;
  if (event.key === 'Enter' && event.shiftKey && !event.altKey) return 'toggle_focus_mode';
  if (event.altKey && !event.shiftKey) {
    if (event.code === 'KeyO') return 'toggle_outline';
    if (event.code === 'KeyP') return 'toggle_context_panel';
  }
  return null;
}
