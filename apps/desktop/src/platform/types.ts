// The adapter type of the desktop user interface.

import type { MigrationStep, PlatformAdapter } from '@panelscribe/core';

/**
 * The platform adapter with one optional extension for the browser build.
 * Both M1 adapters have listProjectDir() and subscribeProjectEvents() (docs/IPC.md).
 */
export interface DesktopAdapter extends PlatformAdapter {
  /**
   * The migration steps that the application uses instead of MIGRATIONS from @panelscribe/core.
   * Only the mock adapter has this field, for its scenario "needs-migration". M1 has no real migration step.
   */
  readonly migrationSteps?: readonly MigrationStep[];
}
