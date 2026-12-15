// Math display with KaTeX (docs/M3-DESIGN.md Section 6.3, rules S8 and S14).
//
// KaTeX loads in its own chunk at the first math node view. Until it is ready, a math node shows its
// TeX source as text. KaTeX makes its DOM with createElement and sets styles only through the CSSOM.

import type { KatexOptions } from 'katex';

/** A TeX source longer than this shows as text with no KaTeX call (review R7). */
export const MATH_LENGTH_LIMIT = 4000;

type KatexModule = typeof import('katex');

/** The KaTeX options of rule S8. `throwOnError: true`: the error view is our own (rule S14). */
export function katexOptions(displayMode: boolean): KatexOptions {
  return {
    displayMode,
    throwOnError: true,
    trust: false,
    maxSize: 20,
    maxExpand: 1000,
    output: 'htmlAndMathml',
    // HTML extensions (\htmlClass and the others) give an error. Unicode text in math is accepted, as in Pandoc.
    strict: (errorCode: string) => (errorCode === 'htmlExtension' ? 'error' : 'ignore'),
  };
}

let katexModule: KatexModule | null = null;
let katexPromise: Promise<KatexModule> | null = null;
const waiting = new Set<() => void>();

/** Start the load of KaTeX and its CSS. The promise resolves when KaTeX is ready. */
export function loadKatex(): Promise<KatexModule> {
  katexPromise ??= Promise.all([import('katex'), import('katex/dist/katex.min.css')]).then(
    ([module]) => {
      katexModule = module;
      for (const callback of waiting) callback();
      waiting.clear();
      return module;
    },
  );
  return katexPromise;
}

/** Give KaTeX if it is loaded. Else start the load, call `onReady` later and give null. */
export function katexIfReady(onReady: () => void): KatexModule | null {
  if (katexModule !== null) return katexModule;
  waiting.add(onReady);
  loadKatex().catch(() => {
    waiting.delete(onReady);
  });
  return null;
}

/** Stop a callback of `katexIfReady`. */
export function cancelKatexWait(onReady: () => void): void {
  waiting.delete(onReady);
}

/** The result of `renderMath`. */
export type MathRenderResult = 'rendered' | 'source' | 'error';

/**
 * Render TeX into `target`. The function removes the old content first. A TeX source that is too long,
 * or KaTeX that is not loaded, gives the source as text. A KaTeX error of any type gives the source as
 * text in the error view. The function never writes HTML text.
 */
export function renderMath(
  target: HTMLElement,
  latex: string,
  displayMode: boolean,
  katex: KatexModule | null,
): MathRenderResult {
  target.replaceChildren();
  target.classList.remove('ps-math-error', 'ps-math-source');
  if (katex === null || latex.length > MATH_LENGTH_LIMIT) {
    target.classList.add('ps-math-source');
    target.textContent = latex;
    return 'source';
  }
  try {
    katex.default.render(latex, target, katexOptions(displayMode));
    return 'rendered';
  } catch {
    target.replaceChildren();
    target.classList.add('ps-math-error');
    target.textContent = latex;
    return 'error';
  }
}
