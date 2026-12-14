// The adapter type of the desktop user interface.

import type { PlatformAdapter } from '@panelscribe/core';

/**
 * The platform adapter with one optional extension.
 * The extension is not in the IPC contract of M0 (docs/IPC.md). In M0, only the mock adapter has it.
 */
export interface DesktopAdapter extends PlatformAdapter {
  /**
   * List the names of the files and folders in a project folder.
   * Use "" for the project root. Return null if the path is not a folder.
   */
  listProjectDir?(projectRoot: string, relativePath: string): Promise<string[] | null>;
}
