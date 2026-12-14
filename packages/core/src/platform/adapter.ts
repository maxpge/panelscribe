// The platform adapter isolates the UI from Tauri.
// The desktop build uses the Tauri adapter. Tests and the browser build use the mock adapter.
// Keep this file in agreement with docs/IPC.md.

/** The operating system family. "browser" means the browser build with the mock adapter. */
export type PlatformKind = 'macos' | 'windows' | 'linux' | 'browser';

/** The status of one bundled sidecar program. */
export interface SidecarStatus {
  /** The program name: "pandoc" or "typst". */
  name: 'pandoc' | 'typst';
  /** The pinned version, for example "3.14". */
  pinnedVersion: string;
  /** The version that the program reports, or null if the program is not available. */
  foundVersion: string | null;
}

/** Data about the running application. */
export interface AppInfo {
  name: string;
  version: string;
  platform: PlatformKind;
  sidecars: SidecarStatus[];
}

/** An error that crosses the IPC border. The message key is in the ui-text catalog. */
export interface AdapterError {
  /** A stable error code, for example "path.outside_project". */
  code: string;
  /** A key in the ui-text catalog. */
  messageKey: string;
  /** Values for the placeholders in the message. */
  params?: Record<string, string | number>;
}

export interface PlatformAdapter {
  readonly kind: 'tauri' | 'mock';
  /** Get data about the application and the sidecars. */
  getAppInfo(): Promise<AppInfo>;
  /**
   * Show a folder dialog. Return the absolute path, or null if the user cancels.
   * If the dialog fails, the promise rejects with an AdapterError with the code "io.failed"
   * and the message key "error.dialog_failed" or "error.path_not_unicode". See docs/IPC.md.
   */
  selectProjectFolder(): Promise<string | null>;
  /**
   * Read one UTF-8 text file in a project.
   * The path is relative to the project root. The backend refuses paths outside the root.
   * The Tauri backend reads only in a root that the user selected with selectProjectFolder in this session.
   * It reads only regular files of 64 MiB or less. docs/IPC.md gives the error codes and message keys.
   */
  readProjectFile(projectRoot: string, relativePath: string): Promise<string>;
}

/** Return true if the value has the shape of an AdapterError. */
export function isAdapterError(value: unknown): value is AdapterError {
  if (value === null || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return typeof record.code === 'string' && typeof record.messageKey === 'string';
}
