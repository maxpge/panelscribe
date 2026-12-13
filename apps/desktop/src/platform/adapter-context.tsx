// A React context that gives the platform adapter to the components.

import { createContext, useContext, type ReactNode } from 'react';
import type { DesktopAdapter } from './types';

const AdapterContext = createContext<DesktopAdapter | null>(null);

export function AdapterProvider({
  adapter,
  children,
}: {
  adapter: DesktopAdapter;
  children: ReactNode;
}) {
  return <AdapterContext.Provider value={adapter}>{children}</AdapterContext.Provider>;
}

/** Get the platform adapter. Use this hook only inside an AdapterProvider. */
export function useAdapter(): DesktopAdapter {
  const adapter = useContext(AdapterContext);
  if (adapter === null) throw new Error('useAdapter() needs an AdapterProvider.');
  return adapter;
}
