// @vitest-environment node
import { join } from 'node:path';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';
import { PRODUCTION_CSP } from '../csp';
import viteConfig, { DECODE_ENTITY_FILE } from '../vite.config';
import { DESKTOP_ROOT, REPO_ROOT, listFiles, readJson, readText } from './helpers';

describe('the Content Security Policy', () => {
  it('is the same in tauri.conf.json and in the preview server', () => {
    const tauri = readJson<{ app: { security: { csp: string } } }>(
      join(DESKTOP_ROOT, 'src-tauri/tauri.conf.json'),
    );
    expect(tauri.app.security.csp).toBe(PRODUCTION_CSP);
    expect(viteConfig.preview?.headers).toEqual({ 'Content-Security-Policy': PRODUCTION_CSP });
  });

  it('has no unsafe source', () => {
    expect(PRODUCTION_CSP).not.toMatch(/unsafe-|\*/);
  });

  it('index.html has no inline script, no inline style and no external address', () => {
    const html = readText(join(DESKTOP_ROOT, 'index.html'));
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/);
    expect(html).not.toMatch(/<style|\sstyle=/);
    expect(html).not.toMatch(/https?:\/\//);
  });

  it('the source code has no external address and no inline style attribute', () => {
    for (const path of listFiles(join(DESKTOP_ROOT, 'src'))) {
      const text = readText(join(DESKTOP_ROOT, 'src', path));
      expect(text, path).not.toMatch(/https?:\/\/(?!www\.w3\.org)/);
      expect(text, path).not.toMatch(/\bstyle=\{/);
      expect(text, path).not.toMatch(/dangerouslySetInnerHTML|\beval\(|new Function\(/);
    }
  });
});

describe('the ESLint rule for literal text', () => {
  const lint = async (code: string): Promise<number[]> => {
    const eslint = new ESLint({ cwd: REPO_ROOT });
    const [result] = await eslint.lintText(code, {
      filePath: join(REPO_ROOT, 'apps/desktop/src/Probe.tsx'),
    });
    return (result?.messages ?? [])
      .filter((message) => message.ruleId === 'no-restricted-syntax')
      .map((message) => message.line);
  };

  it('refuses literal JSX text and literal values of text attributes', async () => {
    const lines = await lint(
      [
        "import { t } from './text';",
        'export function Probe({ name }: { name: string }) {',
        '  return (',
        '    <div>',
        '      Open project',
        '      <button type="button" aria-label="Close" />',
        "      <span title={'Close'} />",
        '      <input placeholder={`Type ${name}`} />',
        '      <img alt="Figure" src="x.png" />',
        "      {'Literal child'}",
        '      <span title={t(\'about.close\')} className="ok">{name}</span>',
        "      {' '}",
        '    </div>',
        '  );',
        '}',
        '',
      ].join('\n'),
    );
    // The JSX text "Open project" starts directly after <div> on line 4.
    expect(lines).toEqual([4, 6, 7, 8, 9, 10]);
  }, 30_000);
});

describe('the frozen Object.prototype (rule S9)', () => {
  it('tauri.conf.json sets freezePrototype to true', () => {
    const tauri = readJson<{ app: { security: { freezePrototype: boolean } } }>(
      join(DESKTOP_ROOT, 'src-tauri/tauri.conf.json'),
    );
    expect(tauri.app.security.freezePrototype).toBe(true);
  });

  it('main.tsx imports freeze.ts before all other modules', () => {
    const main = readText(join(DESKTOP_ROOT, 'src/main.tsx'));
    const imports = [...main.matchAll(/^import\s.*$/gm)].map((match) => match[0]);
    expect(imports[0]).toBe("import './freeze';");
    const freeze = readText(join(DESKTOP_ROOT, 'src/freeze.ts'));
    expect(freeze).toMatch(/^Object\.freeze\(Object\.prototype\);$/m);
    expect(freeze).not.toMatch(/^import\s/m);
  });
});

describe('the Vite configuration', () => {
  it('uses the index.js file of decode-named-character-reference (rule S12)', () => {
    const aliases = viteConfig.resolve?.alias;
    expect(Array.isArray(aliases)).toBe(true);
    const alias = (aliases as { find: RegExp | string; replacement: string }[]).find(
      (entry) =>
        entry.find instanceof RegExp && entry.find.test('decode-named-character-reference'),
    );
    expect(alias?.replacement).toBe(DECODE_ENTITY_FILE);
    expect(DECODE_ENTITY_FILE.split(/[\\/]/).slice(-2)).toEqual([
      'decode-named-character-reference',
      'index.js',
    ]);
    // The alias applies only to the package name, not to its other files.
    expect((alias?.find as RegExp).test('decode-named-character-reference/index.dom.js')).toBe(
      false,
    );
    // The file has the table of names. It does not use the DOM.
    const text = readText(DECODE_ENTITY_FILE);
    expect(text).not.toMatch(/innerHTML|document\./);
  });

  it('makes ES module workers', () => {
    expect(viteConfig.worker?.format).toBe('es');
  });
});

describe('the ESLint rules of M3 (rules S2 and S16, Section 14.3)', () => {
  const lint = async (code: string, path: string): Promise<string[]> => {
    const eslint = new ESLint({ cwd: REPO_ROOT });
    const [result] = await eslint.lintText(code, { filePath: join(REPO_ROOT, path) });
    expect(result?.messages.filter((message) => message.fatal)).toEqual([]);
    return (result?.messages ?? []).map((message) => `${message.line} ${message.ruleId}`);
  };

  it('refuse the HTML sinks in apps/desktop/src (rule S2)', async () => {
    const code = [
      'export function probe(element: HTMLElement, range: Range): void {',
      "  element.innerHTML = 'a';",
      "  element['outerHTML'] = 'a';",
      "  element.insertAdjacentHTML('beforeend', 'a');",
      "  document.write('a');",
      "  range.createContextualFragment('a');",
      '  const { innerHTML } = element;',
      "  element.textContent = 'a' + innerHTML;",
      '}',
      "export const props = { dangerouslySetInnerHTML: { __html: '' } };",
      '',
    ].join('\n');
    for (const path of ['apps/desktop/src/Probe.ts', 'apps/desktop/src/editor/Probe.ts']) {
      expect(await lint(code, path), path).toEqual([
        '2 no-restricted-properties',
        '3 no-restricted-properties',
        '4 no-restricted-properties',
        '5 no-restricted-properties',
        '6 no-restricted-properties',
        '7 no-restricted-properties',
        '10 no-restricted-syntax',
      ]);
    }
    const jsx = 'export const Probe = () => <div dangerouslySetInnerHTML={{ __html: "" }} />;\n';
    expect(await lint(jsx, 'apps/desktop/src/components/Probe.tsx')).toEqual([
      '1 no-restricted-syntax',
    ]);
  }, 30_000);

  it('refuse setContent, insertContent, insertContentAt and the option content in the editor (rule S16)', async () => {
    const code = [
      "import { Editor } from '@tiptap/core';",
      "const editor = new Editor({ content: '<p>a</p>' });",
      'const empty = new Editor({ content: null, extensions: [] });',
      "const options = { extensions: [], content: { type: 'doc' } };",
      "editor.commands.setContent('<p>a</p>');",
      "editor.chain().insertContent({ type: 'text' }).run();",
      "editor.commands.insertContentAt(0, 'a');",
      "editor.setOptions({ content: 'a' });",
      "const spec = { content: 'inline*', group: 'block' };",
      'export { empty, options, spec };',
      '',
    ].join('\n');
    expect(await lint(code, 'apps/desktop/src/editor/Probe.ts')).toEqual([
      '2 no-restricted-syntax',
      '4 no-restricted-syntax',
      '5 no-restricted-syntax',
      '6 no-restricted-syntax',
      '7 no-restricted-syntax',
      '8 no-restricted-syntax',
    ]);
  }, 30_000);

  it('permit only type imports and two dynamic imports from src/editor in the screens', async () => {
    const code = [
      "import { lazy } from 'react';",
      "import type { EditorStatus } from '../editor/types';",
      "import { type PickerItem } from '../editor/types';",
      "import { createState } from '../editor/host';",
      "import { Editor } from '@tiptap/core';",
      "export const Lazy = lazy(() => import('../editor/SectionEditor'));",
      "export const sessions = () => import('../editor/sessions');",
      "export const host = () => import('../editor/host');",
      "export const katex = () => import('katex');",
      'export const any = (path: string) => import(path);',
      'export type Probe = EditorStatus | PickerItem;',
      'export { createState, Editor };',
      '',
    ].join('\n');
    expect(await lint(code, 'apps/desktop/src/components/Probe.ts')).toEqual([
      '4 @typescript-eslint/no-restricted-imports',
      '5 @typescript-eslint/no-restricted-imports',
      '8 no-restricted-syntax',
      '9 no-restricted-syntax',
      '10 no-restricted-syntax',
    ]);
    // The editor itself can import its own modules.
    expect(await lint(code, 'apps/desktop/src/editor/Probe.ts')).toEqual([]);
  }, 30_000);
});
