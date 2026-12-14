// ESLint flat configuration for the whole repository.
import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

// The attributes that screen readers read or that the screen shows. Their values must come from t().
const TEXT_ATTRIBUTES = '/^(aria-label|title|placeholder|alt)$/';
const TEXT_MESSAGE =
  'Use t() with a key in packages/core/src/ui-text/en/app.json. Do not write literal text in a component.';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/target/**',
      '**/coverage/**',
      'apps/desktop/src-tauri/gen/**',
      'apps/desktop/src-tauri/binaries/**',
      'test-results/**',
      'playwright-report/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: { ...globals.node },
    },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  // The desktop user interface (apps/desktop).
  {
    ignores: [
      'apps/desktop/test-results/**',
      'apps/desktop/playwright-report/**',
      'apps/desktop/e2e/screenshots/**',
    ],
  },
  {
    files: ['apps/desktop/src/**/*.{ts,tsx}', 'apps/desktop/test/**/*.{ts,tsx}'],
    languageOptions: {
      globals: { ...globals.browser },
    },
  },
  {
    ...reactHooks.configs.flat.recommended,
    files: ['apps/desktop/src/**/*.{ts,tsx}'],
  },
  {
    // All visible text comes from the ui-text catalog (PLAN Section 9).
    files: ['apps/desktop/src/**/*.tsx'],
    rules: {
      'no-restricted-syntax': [
        'error',
        { selector: 'JSXText[value=/\\S/]', message: TEXT_MESSAGE },
        {
          selector: `:matches(JSXElement, JSXFragment) > JSXExpressionContainer > Literal[value=/[A-Za-z]/]`,
          message: TEXT_MESSAGE,
        },
        {
          selector: `:matches(JSXElement, JSXFragment) > JSXExpressionContainer > TemplateLiteral`,
          message: TEXT_MESSAGE,
        },
        {
          selector: `JSXAttribute[name.name=${TEXT_ATTRIBUTES}][value.type='Literal']`,
          message: TEXT_MESSAGE,
        },
        {
          selector: `JSXAttribute[name.name=${TEXT_ATTRIBUTES}] > JSXExpressionContainer > :matches(Literal, TemplateLiteral)`,
          message: TEXT_MESSAGE,
        },
      ],
    },
  },
);
