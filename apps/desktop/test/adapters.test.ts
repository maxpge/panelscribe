import type { AdapterError } from '@panelscribe/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hasTauriInternals, selectAdapter } from '../src/platform/select-adapter';
import { TAURI_COMMANDS, createTauriAdapter } from '../src/platform/tauri-adapter';

// Vitest moves vi.hoisted() and vi.mock() above the imports.
const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

describe('createTauriAdapter', () => {
  beforeEach(() => {
    invoke.mockReset();
  });

  it('calls the three commands of docs/IPC.md with camelCase arguments', async () => {
    const adapter = createTauriAdapter();
    expect(adapter.kind).toBe('tauri');
    invoke.mockResolvedValueOnce({ name: 'Panelscribe' });
    await adapter.getAppInfo();
    invoke.mockResolvedValueOnce('/home/a/paper');
    expect(await adapter.selectProjectFolder()).toBe('/home/a/paper');
    invoke.mockResolvedValueOnce('format_version: 1\n');
    await adapter.readProjectFile('/home/a/paper', 'panelscribe.yaml');
    expect(invoke.mock.calls).toEqual([
      ['get_app_info'],
      ['select_project_folder'],
      ['read_project_file', { projectRoot: '/home/a/paper', relativePath: 'panelscribe.yaml' }],
    ]);
    expect(Object.values(TAURI_COMMANDS)).toEqual([
      'get_app_info',
      'select_project_folder',
      'read_project_file',
    ]);
  });

  it('passes an AdapterError from Rust to the caller with no change', async () => {
    const error: AdapterError = {
      code: 'path.not_found',
      messageKey: 'error.path_not_found',
      params: { path: 'a.md' },
    };
    invoke.mockRejectedValueOnce(error);
    await expect(createTauriAdapter().readProjectFile('/p', 'a.md')).rejects.toBe(error);
  });

  it('has no folder list command, because the IPC contract of M0 has none', () => {
    expect(createTauriAdapter().listProjectDir).toBeUndefined();
  });
});

describe('selectAdapter', () => {
  it('finds the Tauri internals only if the global object has them', () => {
    expect(hasTauriInternals({ __TAURI_INTERNALS__: {} })).toBe(true);
    expect(hasTauriInternals({})).toBe(false);
    expect(hasTauriInternals({ __TAURI_INTERNALS__: null })).toBe(false);
  });

  it('gives the Tauri adapter in the Tauri WebView and the mock adapter in a browser', async () => {
    expect((await selectAdapter({ __TAURI_INTERNALS__: {} })).kind).toBe('tauri');
    expect((await selectAdapter({})).kind).toBe('mock');
    expect((await selectAdapter()).kind).toBe('mock');
  });
});
