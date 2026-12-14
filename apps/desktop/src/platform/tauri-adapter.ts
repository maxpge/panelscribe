// The Tauri adapter. It calls the three Rust commands of docs/IPC.md.
// The Rust side rejects a call with an AdapterError object. The adapter passes the error on with no change.

import type { AppInfo } from '@panelscribe/core';
import { invoke } from '@tauri-apps/api/core';
import type { DesktopAdapter } from './types';

/** The names of the Tauri commands. Keep them in agreement with docs/IPC.md. */
export const TAURI_COMMANDS = {
  getAppInfo: 'get_app_info',
  selectProjectFolder: 'select_project_folder',
  readProjectFile: 'read_project_file',
} as const;

/** Make the adapter for the Tauri WebView. */
export function createTauriAdapter(): DesktopAdapter {
  return {
    kind: 'tauri',
    getAppInfo: () => invoke<AppInfo>(TAURI_COMMANDS.getAppInfo),
    selectProjectFolder: () => invoke<string | null>(TAURI_COMMANDS.selectProjectFolder),
    readProjectFile: (projectRoot, relativePath) =>
      invoke<string>(TAURI_COMMANDS.readProjectFile, { projectRoot, relativePath }),
  };
}
