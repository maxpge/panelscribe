// Math with KaTeX (docs/M3-DESIGN.md Section 6.3, rules S8 and S14, review case R7).

import { describe, expect, it } from 'vitest';
import katex from 'katex';
import { katexOptions, MATH_LENGTH_LIMIT, renderMath } from '../../src/editor/views/math';

const module = { default: katex } as unknown as typeof import('katex');

function render(latex: string, display = false) {
  const target = document.createElement('span');
  const result = renderMath(target, latex, display, module);
  return { target, result };
}

function attributesOf(root: Element): string[] {
  const names: string[] = [];
  for (const element of [root, ...root.querySelectorAll('*')]) {
    for (const attribute of element.attributes) names.push(attribute.name);
  }
  return names;
}

describe('KaTeX rules (S8)', () => {
  it('uses trust false, maxExpand 1000 and throwOnError true', () => {
    expect(katexOptions(false)).toMatchObject({
      trust: false,
      maxExpand: 1000,
      throwOnError: true,
      displayMode: false,
    });
    expect(katexOptions(true).displayMode).toBe(true);
  });

  it.each([
    ['\\href', '\\href{https://example.org}{x}'],
    ['\\url', '\\url{https://example.org}'],
    ['\\includegraphics', '\\includegraphics[height=1em]{https://example.org/a.png}'],
  ])('%s gives no a, no img, no href and no src', (_name, latex) => {
    const { target } = render(latex);
    expect(target.querySelector('a')).toBeNull();
    expect(target.querySelector('img')).toBeNull();
    const names = attributesOf(target);
    expect(names).not.toContain('href');
    expect(names).not.toContain('src');
  });

  it.each([
    '\\htmlClass{x}{y}',
    '\\htmlId{x}{y}',
    '\\htmlStyle{color:red}{y}',
    '\\htmlData{a=b}{y}',
  ])('%s gives the error view', (latex) => {
    const { target, result } = render(latex);
    expect(result).toBe('error');
    expect(target.classList.contains('ps-math-error')).toBe(true);
    expect(target.textContent).toBe(latex);
  });

  it('renders the formulas of R7 with maxExpand 1000', () => {
    const relations = Array.from({ length: 60 }, () => 'a \\le b').join(' ');
    const dots = Array.from({ length: 120 }, () => '\\dots').join(' ');
    expect(render(relations).result).toBe('rendered');
    expect(render(dots).result).toBe('rendered');
  });

  it('gives the error view for a macro that expands with no end', () => {
    const { result, target } = render('\\def\\a{\\a}\\a');
    expect(result).toBe('error');
    expect(target.textContent).toBe('\\def\\a{\\a}\\a');
  });

  it('gives the error view or the text for 5,000 nested braces', () => {
    const latex = `${'{'.repeat(5000)}x${'}'.repeat(5000)}`;
    const { result, target } = render(latex);
    expect(['error', 'source']).toContain(result);
    expect(target.textContent).toBe(latex);
  });

  it(`shows a text of more than ${MATH_LENGTH_LIMIT} characters as text with no KaTeX call`, () => {
    const latex = 'x+'.repeat(MATH_LENGTH_LIMIT);
    const { result, target } = render(latex);
    expect(result).toBe('source');
    expect(target.classList.contains('ps-math-source')).toBe(true);
    expect(target.textContent).toBe(latex);
  });

  it('has no style attribute in the error view', () => {
    const { target } = render('\\frac{');
    expect(target.classList.contains('ps-math-error')).toBe(true);
    expect(attributesOf(target)).not.toContain('style');
    expect(target.children).toHaveLength(0);
  });

  it('shows the source as text before KaTeX is loaded', () => {
    const target = document.createElement('span');
    expect(renderMath(target, 'x^2', false, null)).toBe('source');
    expect(target.textContent).toBe('x^2');
  });

  it('renders display math', () => {
    const { target, result } = render('\\int_0^1 x\\,dx', true);
    expect(result).toBe('rendered');
    expect(target.querySelector('.katex-display')).not.toBeNull();
  });
});
