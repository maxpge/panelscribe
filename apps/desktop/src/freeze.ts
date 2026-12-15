// Freeze Object.prototype before all other modules (M3-DESIGN Section 13.2, rule S9).
// A key "__proto__" or "constructor" in a JSON or YAML file from a co-author then cannot change
// Object.prototype. Tauri does the same freeze with the option app.security.freezePrototype.
// This module also freezes the browser build, thus each e2e test runs with the freeze.
// A second freeze does no harm. Keep this module the first import of main.tsx.

Object.freeze(Object.prototype);

export {};
