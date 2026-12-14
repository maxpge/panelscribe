// Vitest configuration of the desktop user interface (project "desktop").
// The unit tests use jsdom. Build the core package first: npm run build -w packages/core.

import { defineProject, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config.ts';

export default mergeConfig(
  viteConfig,
  defineProject({
    test: {
      name: 'desktop',
      include: ['test/**/*.test.{ts,tsx}'],
      environment: 'jsdom',
      restoreMocks: true,
    },
  }),
);
