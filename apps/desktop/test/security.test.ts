// @vitest-environment node
import { join } from 'node:path';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';
import { PRODUCTION_CSP } from '../csp';
import viteConfig from '../vite.config';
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
