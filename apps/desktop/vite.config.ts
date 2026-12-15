// Vite configuration of the desktop user interface.
// The same build runs in the Tauri WebView and in a normal browser (with the mock adapter).

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { PRODUCTION_CSP } from './csp.ts';

function readJson<T>(relativePath: string): T {
  return JSON.parse(readFileSync(new URL(relativePath, import.meta.url), 'utf8')) as T;
}

const packageJson = readJson<{ version: string }>('./package.json');
const sidecars = readJson<{ pandoc: { version: string }; typst: { version: string } }>(
  '../../sidecars.json',
);

/**
 * Rule S12 (docs/M3-DESIGN.md Section 13.1): the app and the Markdown worker use the file of
 * decode-named-character-reference with the table of named characters. Its browser file sets innerHTML
 * of an element when the module loads, and a worker has no document.
 */
export const DECODE_ENTITY_FILE = createRequire(import.meta.url).resolve(
  'decode-named-character-reference',
);

/** The port of the preview server. The e2e tests use it. */
export const PREVIEW_PORT = 4173;

export default defineConfig({
  // Relative asset paths: the build works from any folder and from the Tauri protocol.
  base: './',
  plugins: [react()],
  resolve: {
    alias: [{ find: /^decode-named-character-reference$/, replacement: DECODE_ENTITY_FILE }],
  },
  // The Markdown worker is an ES module (docs/M3-DESIGN.md Section 7.9). The default of Vite is iife.
  worker: {
    format: 'es',
  },
  define: {
    __APP_VERSION__: JSON.stringify(packageJson.version),
    __PINNED_VERSIONS__: JSON.stringify({
      pandoc: sidecars.pandoc.version,
      typst: sidecars.typst.version,
    }),
  },
  // Tauri shows Rust errors in the terminal. Vite must not clear them.
  clearScreen: false,
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // No source maps in the release build.
    sourcemap: false,
  },
  server: {
    port: 5173,
    strictPort: true,
  },
  preview: {
    port: PREVIEW_PORT,
    strictPort: true,
    // The preview server sends the production policy. Thus the e2e tests run under the same policy as Tauri.
    headers: {
      'Content-Security-Policy': PRODUCTION_CSP,
    },
  },
});
