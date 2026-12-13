// The colour mode. The application follows the system setting until the user changes the mode.
// The mode is the attribute data-colour-mode on the <html> element. styles.css sets the colours for each mode.

import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

export type ColourMode = 'light' | 'dark';

const DARK_QUERY = '(prefers-color-scheme: dark)';

function darkQuery(): MediaQueryList | null {
  return typeof window.matchMedia === 'function' ? window.matchMedia(DARK_QUERY) : null;
}

function subscribe(callback: () => void): () => void {
  const query = darkQuery();
  query?.addEventListener('change', callback);
  return () => query?.removeEventListener('change', callback);
}

/** Give the colour mode of the operating system. */
export function systemColourMode(): ColourMode {
  return darkQuery()?.matches ? 'dark' : 'light';
}

/** Set the colour mode on the <html> element. */
export function applyColourMode(mode: ColourMode): void {
  document.documentElement.dataset.colourMode = mode;
}

/** Give the colour mode of the operating system. The value changes when the system setting changes. */
export function useSystemColourMode(): ColourMode {
  return useSyncExternalStore(subscribe, systemColourMode, () => 'light');
}

/**
 * Give the current colour mode and a function that changes it.
 * The application follows the system until the first change. The application does not keep the change after a restart.
 */
export function useColourMode(): { mode: ColourMode; toggle: () => void } {
  const system = useSystemColourMode();
  const [chosen, setChosen] = useState<ColourMode | null>(null);
  const mode = chosen ?? system;
  useEffect(() => {
    applyColourMode(mode);
  }, [mode]);
  const toggle = useCallback(() => setChosen(mode === 'dark' ? 'light' : 'dark'), [mode]);
  return { mode, toggle };
}
