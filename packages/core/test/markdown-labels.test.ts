// Unit tests of listLabels and of the field inComment of listCitations (docs/M2B-DESIGN.md
// Section 9, rules LB1 to LB9).
//
// The parse of each input agrees with the pinned Pandoc 3.14 (markdown-parse-m2b.test.ts and the
// fixtures). The labels are a Panelscribe function: Pandoc does not list labels.

import { describe, expect, it } from 'vitest';
import { listCitations, listLabels, parseMarkdown } from '../src/markdown/index.js';
import type { LabelOccurrence } from '../src/markdown/types.js';
import {
  attrs,
  cstart,
  div,
  dmathLabel,
  doc,
  fn,
  fnref,
  ha,
  p,
  span,
} from './helpers/tree-build.js';

type Label = Omit<LabelOccurrence, 'position'>;

/** The labels with no positions. */
function labelsOf(text: string): Label[] {
  return listLabels(parseMarkdown(text)).map(({ position: _position, ...rest }) => rest);
}

/** A label that is not in a footnote. */
function label(text: string, source: Label['source'], prefix: Label['prefix']): Label {
  return { label: text, source, prefix, inFootnote: false, inUnusedFootnote: false };
}

describe('listLabels (Section 9)', () => {
  it('LB1: labels in source order, and a footnote at its first reference', () => {
    const text = [
      '# A {#sec:a}',
      '',
      'Text[^1] and [x]{#fig:b}.',
      '',
      '[^1]: Note $$ x $$ {#eq:n}',
      '',
      '[^2]: Unused []{#tab:u}',
      '',
      '## B {#sec:b}',
      '',
    ].join('\n');
    expect(labelsOf(text)).toEqual([
      label('sec:a', 'heading', 'sec:'),
      { ...label('eq:n', 'equation', 'eq:'), inFootnote: true },
      label('fig:b', 'span', 'fig:'),
      { ...label('tab:u', 'span', 'tab:'), inFootnote: true, inUnusedFootnote: true },
      label('sec:b', 'heading', 'sec:'),
    ]);
  });

  it('LB1: a footnote with two references gives its labels one time', () => {
    const text = 'a[^1] b[^1]\n\n[^1]: [x]{#fig:a}\n';
    expect(labelsOf(text)).toEqual([{ ...label('fig:a', 'span', 'fig:'), inFootnote: true }]);
  });

  it('LB1: the labels have the positions of the nodes', () => {
    const text = '# A {#sec:a}\n\n[x]{#fig:b}\n';
    const positions = listLabels(parseMarkdown(text)).map((item) => [
      item.position?.start.offset,
      item.position?.end.offset,
    ]);
    expect(positions).toEqual([
      [0, 12],
      [14, 25],
    ]);
  });

  it('LB1: a tree with no positions gives labels with no positions', () => {
    const tree = doc(ha(1, attrs('#sec:a'), 'A'));
    expect(listLabels(tree)).toEqual([label('sec:a', 'heading', 'sec:')]);
    expect(listLabels(tree)[0]).not.toHaveProperty('position');
  });

  it('LB2: a heading with an ID gives a label, and a heading with no ID gives no label', () => {
    expect(labelsOf('# A {#intro}\n\n## B {.c}\n\n## C\n')).toEqual([
      label('intro', 'heading', null),
    ]);
  });

  it('LB3: display math with a label gives a label', () => {
    expect(labelsOf('$$ x $$ {#eq:a}\n\n$$ y $$\n')).toEqual([label('eq:a', 'equation', 'eq:')]);
  });

  it('LB4: a div with an ID gives a label', () => {
    expect(labelsOf('::: {#box:a}\nx\n:::\n\n::: c\ny\n:::\n')).toEqual([
      label('box:a', 'div', 'box:'),
    ]);
  });

  it('LB4: a panel with an ID gives the div label, then the panel label', () => {
    expect(labelsOf('::: {#box:d .panel ref="fig:p"}\nc\n:::\n')).toEqual([
      label('box:d', 'div', 'box:'),
      label('fig:p', 'panel', null),
    ]);
  });

  it('LB4: a panel gives the value of the first ref pair', () => {
    const text = [
      '::: {.panel ref="fig:a" ref="fig:b"}',
      'x',
      ':::',
      '',
      '::: {.panel}',
      'y',
      ':::',
      '',
      '::: {ref="fig:c"}',
      'z',
      ':::',
      '',
    ].join('\n');
    expect(labelsOf(text)).toEqual([label('fig:a', 'panel', null)]);
  });

  it('LB4: labels in a div come after the label of the div', () => {
    const tree = doc(div(attrs('#box:a'), ha(2, attrs('#sec:b'), 'B'), p(span(attrs('#c'), 'x'))));
    expect(listLabels(tree)).toEqual([
      label('box:a', 'div', 'box:'),
      label('sec:b', 'heading', 'sec:'),
      label('c', 'span', null),
    ]);
  });

  it('LB5: a span and an empty span with an ID give labels', () => {
    expect(labelsOf('[x]{#fig:a} and []{#tab:b} and [y]{.c}\n')).toEqual([
      label('fig:a', 'span', 'fig:'),
      label('tab:b', 'span', 'tab:'),
    ]);
  });

  it('LB5: a span in a span gives the outer label first', () => {
    expect(labelsOf('[[x]{#b}]{#a}\n')).toEqual([
      label('a', 'span', null),
      label('b', 'span', null),
    ]);
  });

  it('LB6: comment anchors and the text of a comment start give no labels', () => {
    const text =
      '[a [b]{#fig:x} c]{.comment-start comment-id="1"}d[]{.comment-end comment-id="1"} [e]{#fig:y}\n';
    expect(labelsOf(text)).toEqual([label('fig:y', 'span', 'fig:')]);
  });

  it('LB6: a comment start in a built tree gives no labels', () => {
    const tree = doc(
      p(cstart(attrs('#fig:c', '.comment-start', 'comment-id=1'), span(attrs('#fig:x'), 'a'))),
    );
    expect(listLabels(tree)).toEqual([]);
  });

  it('LB7: the prefix is not case-sensitive', () => {
    expect(labelsOf('::: {#Fig:Upper}\n:::\n\n[x]{#EQ:a}\n')).toEqual([
      label('Fig:Upper', 'div', 'fig:'),
      label('EQ:a', 'span', 'eq:'),
    ]);
  });

  it('LB7: each reserved prefix, and no prefix', () => {
    const ids = ['fig:a', 'tab:a', 'eq:a', 'sec:a', 'box:a', 'note:a', 'vid:a', 'figure:a', 'a'];
    const text = `${ids.map((id) => `[x]{#${id}}`).join(' ')}\n`;
    expect(labelsOf(text).map((item) => item.prefix)).toEqual([
      'fig:',
      'tab:',
      'eq:',
      'sec:',
      'box:',
      'note:',
      'vid:',
      null,
      null,
    ]);
  });

  it('LB7: a panel has no prefix', () => {
    expect(labelsOf('::: {.panel ref="fig:a"}\nx\n:::\n')[0]?.prefix).toBeNull();
  });

  it('LB8: duplicate labels stay in the list', () => {
    expect(labelsOf('[x]{#dup} [y]{#dup}\n\n# A {#dup}\n')).toEqual([
      label('dup', 'span', null),
      label('dup', 'span', null),
      label('dup', 'heading', null),
    ]);
  });

  it('LB9: raw nodes give no labels', () => {
    const text = '<span id="fig:h">x</span> [x]{#a #b}\n\n::: {#c #d}\ny\n:::\n';
    expect(labelsOf(text)).toEqual([]);
  });

  it('LB9: a span in the prefix of a citation item gives no label', () => {
    expect(labelsOf('[see [x]{#fig:a} @b]\n')).toEqual([]);
  });

  it('LB1: labels in a built tree with footnotes', () => {
    const tree = doc(
      p('a', fnref('n')),
      fn('n', p(dmathLabel('x', 'eq:a'))),
      fn('u', p(span(attrs('#fig:u'), 'y'))),
    );
    expect(listLabels(tree)).toEqual([
      { ...label('eq:a', 'equation', 'eq:'), inFootnote: true },
      { ...label('fig:u', 'span', 'fig:'), inFootnote: true, inUnusedFootnote: true },
    ]);
  });
});

describe('listCitations inComment (Section 9)', () => {
  it('9: a citation in the text of a comment start has inComment true', () => {
    const text = '[a @k b]{.comment-start comment-id="1"}d[]{.comment-end comment-id="1"} and @m\n';
    const items = listCitations(parseMarkdown(text)).map(({ key, inComment }) => ({
      key,
      inComment,
    }));
    expect(items).toEqual([
      { key: 'k', inComment: true },
      { key: 'm', inComment: false },
    ]);
  });

  it('9: a citation in a footnote in a comment has inComment true', () => {
    const text = ['[a[^1]]{.comment-start comment-id="1"} b @n', '', '[^1]: See @k.', ''].join(
      '\n',
    );
    const items = listCitations(parseMarkdown(text)).map(({ key, inComment, inFootnote }) => ({
      key,
      inComment,
      inFootnote,
    }));
    expect(items).toEqual([
      { key: 'k', inComment: true, inFootnote: true },
      { key: 'n', inComment: false, inFootnote: false },
    ]);
  });

  it('9: M2b sets inComment for each citation', () => {
    const items = listCitations(parseMarkdown('@a and [@b; @c] and [x]{.c}\n'));
    expect(items.map((item) => item.inComment)).toEqual([false, false, false]);
  });
});
