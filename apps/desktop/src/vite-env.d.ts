/// <reference types="vite/client" />

/** The version from apps/desktop/package.json. Vite sets the value at build time. */
declare const __APP_VERSION__: string;

/** The pinned sidecar versions from sidecars.json. Vite sets the value at build time. */
declare const __PINNED_VERSIONS__: { pandoc: string; typst: string };
