// Vitest project for the CLI.
// The tests use the source of @panelscribe/core. Thus they do not need a build of the core.
import { fileURLToPath } from 'node:url';
import { defineProject } from 'vitest/config';

export default defineProject({
  resolve: {
    alias: [
      {
        find: /^@panelscribe\/core$/,
        replacement: fileURLToPath(new URL('../core/src/index.ts', import.meta.url)),
      },
    ],
  },
  test: {
    name: 'cli',
    include: ['test/**/*.test.ts', 'test/**/*.test.mjs'],
    environment: 'node',
  },
});
