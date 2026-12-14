// Select the platform adapter at start.
// In the Tauri WebView, Tauri sets the global object __TAURI_INTERNALS__. In a normal browser, it does not exist.

import { createTauriAdapter } from './tauri-adapter';
import type { DesktopAdapter } from './types';

/** Return true if the Tauri internals exist on the global object. */
export function hasTauriInternals(scope: object = globalThis): boolean {
  const value: unknown = (scope as Record<string, unknown>)['__TAURI_INTERNALS__'];
  return typeof value === 'object' && value !== null;
}

/**
 * Give the Tauri adapter in the Tauri WebView. Give the mock adapter in all other cases.
 * The mock adapter is a separate chunk. Thus the Tauri application does not load the example project,
 * and window.__panelscribeMock does not exist in the Tauri application.
 * In the browser, "?mockScenario=<name>" in the URL selects a start state of the mock adapter.
 */
export async function selectAdapter(scope: object = globalThis): Promise<DesktopAdapter> {
  if (hasTauriInternals(scope)) return createTauriAdapter();
  const { createMockAdapter, installMockControls, scenarioFromSearch } =
    await import('./mock-adapter');
  const search = typeof location === 'undefined' ? '' : location.search;
  const adapter = createMockAdapter({ scenario: scenarioFromSearch(search) });
  if (typeof window !== 'undefined') installMockControls(adapter, window);
  return adapter;
}
