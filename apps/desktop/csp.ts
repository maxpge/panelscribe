// The production Content Security Policy.
// Tauri (src-tauri/tauri.conf.json, app.security.csp) and the browser preview server use this exact policy.
// A unit test makes sure that the two copies agree. docs/SECURITY.md gives the reason for each directive.

export const PRODUCTION_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' asset: http://asset.localhost data: blob:",
  "font-src 'self' data:",
  "connect-src 'self' ipc: http://ipc.localhost",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
  "frame-src 'none'",
].join('; ');
