// ESLint flat configuration for the whole repository.
import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

// The attributes that screen readers read or that the screen shows. Their values must come from t().
const TEXT_ATTRIBUTES = '/^(aria-label|title|placeholder|alt)$/';
const TEXT_MESSAGE =
  'Use t() with a key in packages/core/src/ui-text/en/app.json. Do not write literal text in a component.';

// All visible text comes from the ui-text catalog (PLAN Section 9).
const TEXT_SYNTAX = [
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
];

// Rule S2 (docs/M3-DESIGN.md Section 13.1): no HTML text becomes live DOM.
const HTML_MESSAGE =
  'Do not make DOM from HTML text (rule S2). Use createElement, textContent or React elements.';
const HTML_PROPERTIES = [
  ...[
    'innerHTML',
    'outerHTML',
    'insertAdjacentHTML',
    'createContextualFragment',
    'setHTMLUnsafe',
  ].map((property) => ({ property, message: HTML_MESSAGE })),
  { object: 'document', property: 'write', message: HTML_MESSAGE },
  { object: 'document', property: 'writeln', message: HTML_MESSAGE },
];
const HTML_SYNTAX = [
  {
    selector:
      ':matches(JSXAttribute[name.name="dangerouslySetInnerHTML"], Property[key.name="dangerouslySetInnerHTML"])',
    message: HTML_MESSAGE,
  },
];

// Rule S16 (docs/M3-DESIGN.md Section 13.1): the editor never loads JSON or HTML through Tiptap.
// All documents and slices come from nodeFromJson and checkNode.
const CONTENT_MESSAGE =
  'Do not use setContent, insertContent, insertContentAt or the editor option content (rule S16). Make the nodes with nodeFromJson and checkNode.';
const EDITOR_CONTENT_SYNTAX = [
  {
    selector: 'MemberExpression[property.name=/^(setContent|insertContent|insertContentAt)$/]',
    message: CONTENT_MESSAGE,
  },
  {
    selector: 'MemberExpression[property.value=/^(setContent|insertContent|insertContentAt)$/]',
    message: CONTENT_MESSAGE,
  },
  {
    // The option content of new Editor(), useEditor() and setOptions(), and of each object with
    // editor options. The value null (no content) is permitted.
    selector: `:matches(NewExpression[callee.name='Editor'] > ObjectExpression, CallExpression[callee.name='useEditor'] > ObjectExpression, CallExpression[callee.property.name='setOptions'] > ObjectExpression, ObjectExpression:has(> Property[key.name=/^(extensions|schemaSpec|editorProps|injectCSS)$/])) > Property[key.name='content']:not([value.raw='null'])`,
    message: CONTENT_MESSAGE,
  },
];

// Section 14.3: the screens (part B) import only types from the editor (part A). Thus Tiptap and
// ProseMirror do not go into the main chunk. Only these two dynamic imports load editor code.
const EDITOR_IMPORT_MESSAGE =
  'Import only types from src/editor (M3-DESIGN Section 14.3). Load editor code only with the dynamic imports of SectionEditor and sessions.';
const EDITOR_DYNAMIC_IMPORT_SYNTAX = [
  {
    selector: `ImportExpression[source.type!='Literal']`,
    message: EDITOR_IMPORT_MESSAGE,
  },
  {
    selector: `ImportExpression[source.value=/(^|\\/)editor(\\/|$)/]:not([source.value=/^\\.{1,2}\\/(\\.\\.\\/)*editor\\/(SectionEditor|sessions)$/])`,
    message: EDITOR_IMPORT_MESSAGE,
  },
  {
    selector: `ImportExpression[source.value=/^(@tiptap\\/|prosemirror-|katex)/]`,
    message: EDITOR_IMPORT_MESSAGE,
  },
];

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
  // Each file of apps/desktop/src: rule S2. The objects below set the full list of each rule for
  // their files, because a later object replaces the options of an earlier object.
  {
    files: ['apps/desktop/src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-properties': ['error', ...HTML_PROPERTIES],
      'no-restricted-syntax': ['error', ...HTML_SYNTAX],
    },
  },
  // The screens (part B): all files of apps/desktop/src out of src/editor.
  {
    files: ['apps/desktop/src/**/*.{ts,tsx}'],
    ignores: ['apps/desktop/src/editor/**'],
    rules: {
      'no-restricted-syntax': ['error', ...HTML_SYNTAX, ...EDITOR_DYNAMIC_IMPORT_SYNTAX],
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '(^|/)editor(/|$)',
              allowTypeImports: true,
              message: EDITOR_IMPORT_MESSAGE,
            },
            {
              regex: '^(@tiptap/|prosemirror-|katex($|/))',
              allowTypeImports: true,
              message: EDITOR_IMPORT_MESSAGE,
            },
          ],
        },
      ],
    },
  },
  {
    files: ['apps/desktop/src/**/*.tsx'],
    ignores: ['apps/desktop/src/editor/**'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...TEXT_SYNTAX,
        ...HTML_SYNTAX,
        ...EDITOR_DYNAMIC_IMPORT_SYNTAX,
      ],
    },
  },
  // The editor (part A): rule S16 in addition.
  {
    files: ['apps/desktop/src/editor/**/*.ts'],
    rules: {
      'no-restricted-syntax': ['error', ...HTML_SYNTAX, ...EDITOR_CONTENT_SYNTAX],
    },
  },
  {
    files: ['apps/desktop/src/editor/**/*.tsx'],
    rules: {
      'no-restricted-syntax': ['error', ...TEXT_SYNTAX, ...HTML_SYNTAX, ...EDITOR_CONTENT_SYNTAX],
    },
  },
);
