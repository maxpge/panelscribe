// Short status texts of the editor plugins (for example a guard that stopped a change).
// The editor component shows the newest text for 3 s.

import type { TextKey } from '../../text';

type Listener = (key: TextKey) => void;

const listeners = new Set<Listener>();

/** Show a short status text in the editor. */
export function notice(key: TextKey): void {
  for (const listener of [...listeners]) listener(key);
}

export function subscribeNotices(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
