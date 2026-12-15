import { defineConfig } from 'vitest/config';

// The speed tests of the Markdown mapper. "npm run test:performance" runs them one file at a time, so
// that no other test file makes the measurements slow (see vitest.config.ts).
export default defineConfig({
  test: {
    name: 'core-performance',
    include: ['test/markdown-performance*.test.ts'],
    environment: 'node',
    fileParallelism: false,
  },
});
