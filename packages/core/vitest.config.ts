import { defineProject } from 'vitest/config';

// The speed tests (markdown-performance*.test.ts) measure time. Other test files that run at the same
// time make the measurements slow. Thus "npm test" does not run them. "npm run test:performance" runs
// them in a separate step, one file at a time (vitest.performance.config.ts).
export default defineProject({
  test: {
    name: 'core',
    include: ['test/**/*.test.ts'],
    exclude: ['test/markdown-performance*.test.ts'],
    environment: 'node',
  },
});
