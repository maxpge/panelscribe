// Unit tests of the attribute recognizer and the attribute writer (docs/M2B-DESIGN.md Section 6,
// rules AT1 to AT10, and Section 10.1, rules W19 to W22).
//
// The pinned Pandoc 3.14 gave each expected result, with the reader format of the oracle
// (docs/M2B-DESIGN.md Section 12.2): "--sandbox -f
// markdown-smart-auto_identifiers-native_divs-native_spans-implicit_header_references". The input
// to Pandoc was "[x]" and the attribute block. The expected attributes are the attributes of the
// Pandoc `Span`, with the ID "" as null. No `Span` gives null. The test does not run Pandoc.

import { describe, expect, it } from 'vitest';
import { parseMarkdown } from '../src/markdown/index.js';
import {
  decodedCharAt,
  isMathLabel,
  scanAttributeBlock,
  scanAttributes,
  splitWords,
  stringView,
  textMathLabel,
} from '../src/markdown/syntax/attributes.js';
import { isHaskellSpace } from '../src/markdown/syntax/chars.js';
import type { MdAttributes } from '../src/markdown/types.js';
import {
  isAttributesInvalid,
  writeAttributeBlock,
  writeAttributeValue,
} from '../src/markdown/write/attributes.js';
import { expectFastAndLinear } from './helpers/markdown-performance.js';

interface ScanCase {
  rule: string;
  title: string;
  /** The text of the block. */
  block: string;
  /** The attributes of the Pandoc `Span`, or null. */
  attributes: MdAttributes | null;
  /** The number of ID items (rule AT10), or null. */
  idItems: number | null;
}

interface AttributeWriteCase {
  rule: string;
  title: string;
  attributes: MdAttributes;
  /** The text of the writer. Pandoc reads it back as the same attributes. */
  text: string;
}

const SCAN_CASES: ScanCase[] = [
  {
    rule: 'AT1',
    title: 'empty attributes',
    block: '{}',
    attributes: { id: null, classes: [], keyValues: [] },
    idItems: 0,
  },
  {
    rule: 'AT1',
    title: 'white space after the open brace and before the close brace',
    block: '{ #a\t}',
    attributes: { id: 'a', classes: [], keyValues: [] },
    idItems: 1,
  },
  {
    rule: 'AT1',
    title: 'items with no white space between them',
    block: '{.c#a}',
    attributes: { id: 'a', classes: ['c'], keyValues: [] },
    idItems: 1,
  },
  {
    rule: 'AT1',
    title: 'a quoted value and a class with no white space between them',
    block: '{k="v".c}',
    attributes: { id: null, classes: ['c'], keyValues: [['k', 'v']] },
    idItems: 0,
  },
  {
    rule: 'AT1',
    title: 'one line end between items',
    block: '{#a\n.b}',
    attributes: { id: 'a', classes: ['b'], keyValues: [] },
    idItems: 1,
  },
  {
    rule: 'AT1',
    title: 'one line end after the open brace',
    block: '{\n#a}',
    attributes: { id: 'a', classes: [], keyValues: [] },
    idItems: 1,
  },
  {
    rule: 'AT1',
    title: 'a blank line makes the block not valid',
    block: '{#a\n\n.b}',
    attributes: null,
    idItems: null,
  },
  {
    rule: 'AT1',
    title: 'a word with no prefix is not valid',
    block: '{word}',
    attributes: null,
    idItems: null,
  },
  {
    rule: 'AT1',
    title: 'a class and a word is not valid',
    block: '{.c d}',
    attributes: null,
    idItems: null,
  },
  {
    rule: 'AT1',
    title: 'spaces around the equals sign are not valid',
    block: '{k = v}',
    attributes: null,
    idItems: null,
  },
  {
    rule: 'AT1',
    title: 'a block with no close brace is not valid',
    block: '{#a',
    attributes: null,
    idItems: null,
  },
  {
    rule: 'AT2',
    title: 'an ID with letters, digits, "-", "_", ":" and "."',
    block: '{#a-_:.1}',
    attributes: { id: 'a-_:.1', classes: [], keyValues: [] },
    idItems: 1,
  },
  {
    rule: 'AT2',
    title: 'an ID that starts with a digit',
    block: '{#1}',
    attributes: { id: '1', classes: [], keyValues: [] },
    idItems: 1,
  },
  {
    rule: 'AT2',
    title: 'an ID with a letter and a digit that are not ASCII',
    block: '{#é٣}',
    attributes: { id: 'é٣', classes: [], keyValues: [] },
    idItems: 1,
  },
  {
    rule: 'AT2',
    title: 'an ID with "/" is not valid',
    block: '{#a/b}',
    attributes: null,
    idItems: null,
  },
  {
    rule: 'AT2',
    title: 'an empty ID item is not valid',
    block: '{#}',
    attributes: null,
    idItems: null,
  },
  {
    rule: 'AT3',
    title: 'a class with the name characters',
    block: '{.a_b:c.d-e}',
    attributes: { id: null, classes: ['a_b:c.d-e'], keyValues: [] },
    idItems: 0,
  },
  {
    rule: 'AT3',
    title: 'a class that starts with a digit is not valid',
    block: '{.1a}',
    attributes: null,
    idItems: null,
  },
  {
    rule: 'AT3',
    title: 'a class that starts with a letter that is not ASCII',
    block: '{.é}',
    attributes: { id: null, classes: ['é'], keyValues: [] },
    idItems: 0,
  },
  {
    rule: 'AT3',
    title: 'the item "-" gives the class unnumbered',
    block: '{-}',
    attributes: { id: null, classes: ['unnumbered'], keyValues: [] },
    idItems: 0,
  },
  {
    rule: 'AT4',
    title: 'a key that occurs two times',
    block: '{k=1 k=2}',
    attributes: {
      id: null,
      classes: [],
      keyValues: [
        ['k', '1'],
        ['k', '2'],
      ],
    },
    idItems: 0,
  },
  {
    rule: 'AT4',
    title: 'the pairs keep their order',
    block: '{b=1 a=2}',
    attributes: {
      id: null,
      classes: [],
      keyValues: [
        ['b', '1'],
        ['a', '2'],
      ],
    },
    idItems: 0,
  },
  {
    rule: 'AT4',
    title: 'a key that starts with a digit is not valid',
    block: '{1k=v}',
    attributes: null,
    idItems: null,
  },
  {
    rule: 'AT5',
    title: 'a value in double quotes',
    block: '{k="a b"}',
    attributes: { id: null, classes: [], keyValues: [['k', 'a b']] },
    idItems: 0,
  },
  {
    rule: 'AT5',
    title: 'a value in single quotes',
    block: "{k='a b'}",
    attributes: { id: null, classes: [], keyValues: [['k', 'a b']] },
    idItems: 0,
  },
  {
    rule: 'AT5',
    title: 'an empty value in double quotes',
    block: '{k=""}',
    attributes: { id: null, classes: [], keyValues: [['k', '']] },
    idItems: 0,
  },
  {
    rule: 'AT5',
    title: 'an empty value in single quotes',
    block: "{k=''}",
    attributes: { id: null, classes: [], keyValues: [['k', '']] },
    idItems: 0,
  },
  {
    rule: 'AT5',
    title: 'a value with no quotes',
    block: '{k=a"b}',
    attributes: { id: null, classes: [], keyValues: [['k', 'a"b']] },
    idItems: 0,
  },
  {
    rule: 'AT5',
    title: 'a quoted value that starts with a space makes the block not valid',
    block: '{k=" a"}',
    attributes: null,
    idItems: null,
  },
  {
    rule: 'AT5',
    title: 'a quoted value that starts with U+00A0 is a value with no quotes',
    block: '{k="\u00a0a"}',
    attributes: { id: null, classes: [], keyValues: [['k', '"\u00a0a"']] },
    idItems: 0,
  },
  {
    rule: 'AT5',
    title: 'a quoted value that starts with U+3000 is a value with no quotes',
    block: '{k="\u3000a"}',
    attributes: { id: null, classes: [], keyValues: [['k', '"\u3000a"']] },
    idItems: 0,
  },
  {
    rule: 'AT5',
    title: 'a quoted value that starts with U+0085',
    block: '{k="\u0085a"}',
    attributes: { id: null, classes: [], keyValues: [['k', '\u0085a']] },
    idItems: 0,
  },
  {
    rule: 'AT5',
    title: 'a quoted value that starts with U+200B',
    block: '{k="\u200ba"}',
    attributes: { id: null, classes: [], keyValues: [['k', '\u200ba']] },
    idItems: 0,
  },
  {
    rule: 'AT5',
    title: 'an escaped space at the start of a quoted value',
    block: '{k="\\ a"}',
    attributes: { id: null, classes: [], keyValues: [['k', ' a']] },
    idItems: 0,
  },
  {
    rule: 'AT5',
    title: 'an escaped quote in a quoted value',
    block: '{k="a\\"b"}',
    attributes: { id: null, classes: [], keyValues: [['k', 'a"b']] },
    idItems: 0,
  },
  {
    rule: 'AT5',
    title: 'a backslash and a letter stay in a quoted value',
    block: '{k="\\n"}',
    attributes: { id: null, classes: [], keyValues: [['k', '\\n']] },
    idItems: 0,
  },
  {
    rule: 'AT5',
    title: 'character references in a quoted value',
    block: '{k="&amp;&#65;&#x41;"}',
    attributes: { id: null, classes: [], keyValues: [['k', '&AA']] },
    idItems: 0,
  },
  {
    rule: 'AT5',
    title: 'an unknown reference stays in a quoted value',
    block: '{k="&foo;"}',
    attributes: { id: null, classes: [], keyValues: [['k', '&foo;']] },
    idItems: 0,
  },
  {
    rule: 'AT5',
    title: 'a line end in a quoted value gives a space',
    block: '{k="a\nb"}',
    attributes: { id: null, classes: [], keyValues: [['k', 'a b']] },
    idItems: 0,
  },
  {
    rule: 'AT5',
    title: 'a character reference stays in a value with no quotes',
    block: '{k=&amp;}',
    attributes: { id: null, classes: [], keyValues: [['k', '&amp;']] },
    idItems: 0,
  },
  {
    rule: 'AT5',
    title: 'an escape in a value with no quotes',
    block: '{k=a\\}b}',
    attributes: { id: null, classes: [], keyValues: [['k', 'a}b']] },
    idItems: 0,
  },
  {
    rule: 'AT5',
    title: 'a quoted value with no end quote',
    block: '{k="a}',
    attributes: { id: null, classes: [], keyValues: [['k', '"a']] },
    idItems: 0,
  },
  {
    rule: 'AT6',
    title: 'the key id sets the ID',
    block: '{id=a}',
    attributes: { id: 'a', classes: [], keyValues: [] },
    idItems: 1,
  },
  {
    rule: 'AT6',
    title: 'the key id with an empty value gives no ID',
    block: '{id=""}',
    attributes: { id: null, classes: [], keyValues: [] },
    idItems: 1,
  },
  {
    rule: 'AT6',
    title: 'the key class adds its words at its place',
    block: '{.a class="b c" .d}',
    attributes: { id: null, classes: ['a', 'b', 'c', 'd'], keyValues: [] },
    idItems: 0,
  },
  {
    rule: 'AT6',
    title: 'U+00A0 separates the words of the key class',
    block: '{class="a\u00a0b"}',
    attributes: { id: null, classes: ['a', 'b'], keyValues: [] },
    idItems: 0,
  },
  {
    rule: 'AT6',
    title: 'U+200B does not separate the words of the key class',
    block: '{class="a\u200bb"}',
    attributes: { id: null, classes: ['a\u200bb'], keyValues: [] },
    idItems: 0,
  },
  {
    rule: 'AT6',
    title: 'the key class with an empty value adds no class',
    block: '{class=""}',
    attributes: { id: null, classes: [], keyValues: [] },
    idItems: 0,
  },
  {
    rule: 'AT8',
    title: 'the ID, the classes and the pairs in source order',
    block: '{k=1 .b #a .c j=2}',
    attributes: {
      id: 'a',
      classes: ['b', 'c'],
      keyValues: [
        ['k', '1'],
        ['j', '2'],
      ],
    },
    idItems: 1,
  },
  {
    rule: 'AT10',
    title: 'two ID items: the last ID',
    block: '{#a #b}',
    attributes: { id: 'b', classes: [], keyValues: [] },
    idItems: 2,
  },
  {
    rule: 'AT10',
    title: 'an ID item and the key id: the last ID',
    block: '{#a id=b}',
    attributes: { id: 'b', classes: [], keyValues: [] },
    idItems: 2,
  },
];

const WRITE_CASES: AttributeWriteCase[] = [
  {
    rule: 'W19',
    title: 'the ID, then the classes, then the pairs',
    attributes: { id: 'a', classes: ['b', 'c'], keyValues: [['k', 'v']] },
    text: '{#a .b .c k="v"}',
  },
  {
    rule: 'W19',
    title: 'empty attributes',
    attributes: { id: null, classes: [], keyValues: [] },
    text: '{}',
  },
  {
    rule: 'W20',
    title: 'an ID that is not an ID item',
    attributes: { id: 'a b', classes: ['c'], keyValues: [] },
    text: '{id="a b" .c}',
  },
  {
    rule: 'W20',
    title: 'an ID with "/"',
    attributes: { id: 'a/b', classes: [], keyValues: [] },
    text: '{id="a/b"}',
  },
  {
    rule: 'W21',
    title: 'a class that is not an identifier',
    attributes: { id: null, classes: ['a', '1b', 'c'], keyValues: [] },
    text: '{.a class="1b" .c}',
  },
  {
    rule: 'W21',
    title: 'the class unnumbered',
    attributes: { id: null, classes: ['unnumbered'], keyValues: [] },
    text: '{.unnumbered}',
  },
  {
    rule: 'W22',
    title: 'a backslash and a quote in a value',
    attributes: { id: null, classes: [], keyValues: [['k', 'a\\"b']] },
    text: '{k="a\\\\\\"b"}',
  },
  {
    rule: 'W22',
    title: 'a space at the start of a value',
    attributes: { id: null, classes: [], keyValues: [['k', ' a']] },
    text: '{k="\\ a"}',
  },
  {
    rule: 'W22',
    title: 'U+00A0 at the start of a value',
    attributes: { id: null, classes: [], keyValues: [['k', '\u00a0a']] },
    text: '{k="\\\u00a0a"}',
  },
  {
    rule: 'W22',
    title: 'U+3000 at the start of a value',
    attributes: { id: null, classes: [], keyValues: [['k', '\u3000a']] },
    text: '{k="\\\u3000a"}',
  },
  {
    rule: 'W22',
    title: 'U+200B at the start of a value',
    attributes: { id: null, classes: [], keyValues: [['k', '\u200ba']] },
    text: '{k="\u200ba"}',
  },
  {
    rule: 'W22',
    title: 'a character reference in a value',
    attributes: { id: null, classes: [], keyValues: [['k', '&amp; &#65;']] },
    text: '{k="\\&amp; \\&#65;"}',
  },
  {
    rule: 'W22',
    title: 'an ampersand with no reference',
    attributes: { id: null, classes: [], keyValues: [['k', 'a & b &c']] },
    text: '{k="a & b &c"}',
  },
  {
    rule: 'W22',
    title: 'an empty value',
    attributes: { id: null, classes: [], keyValues: [['k', '']] },
    text: '{k=""}',
  },
  {
    rule: 'W22',
    title: 'braces and a backslash in a value',
    attributes: { id: null, classes: [], keyValues: [['k', '{a} \\n']] },
    text: '{k="{a} \\\\n"}',
  },
];

/**
 * Code points and the result of Haskell `isSpace`. Pandoc divides `class="a?b"` into two classes
 * for each code point with the result true. LF and CR are true in Haskell. In a quoted value, a
 * line end gives a space (rule AT5).
 */
const SPACE_CASES: [number, boolean][] = [
  [0x0009, true],
  [0x000a, true],
  [0x000b, true],
  [0x000c, true],
  [0x000d, true],
  [0x0020, true],
  [0x0085, false],
  [0x00a0, true],
  [0x1680, true],
  [0x2000, true],
  [0x2009, true],
  [0x200a, true],
  [0x200b, false],
  [0x2028, false],
  [0x2029, false],
  [0x202f, true],
  [0x205f, true],
  [0x3000, true],
  [0xfeff, false],
];

describe('scanAttributeBlock (rules AT1 to AT10)', () => {
  for (const item of SCAN_CASES) {
    it(`${item.rule}: ${item.title}`, () => {
      const block = scanAttributeBlock(stringView(item.block), 0);
      expect(block?.attributes ?? null).toEqual(item.attributes);
      if (block !== null) {
        expect(block.end).toBe(item.block.length);
        expect(block.idItems).toBe(item.idItems);
        expect(block.rawFormat).toBeNull();
      }
    });
  }

  it('AT1: the block can start in a text, and the end is the offset after the close brace', () => {
    const block = scanAttributeBlock(stringView('ab{#x}cd'), 2);
    expect(block?.attributes).toEqual({ id: 'x', classes: [], keyValues: [] });
    expect(block?.end).toBe(6);
    expect(scanAttributeBlock(stringView('ab{#x}cd'), 1)).toBeNull();
  });

  it('AT1: a block with a line end is multiline', () => {
    expect(scanAttributeBlock(stringView('{#a\n.b}'), 0)?.multiline).toBe(true);
    expect(scanAttributeBlock(stringView('{#a .b}'), 0)?.multiline).toBe(false);
  });

  it('AT7: a raw attribute gives a format and no attributes', () => {
    const block = scanAttributeBlock(stringView('{=html}'), 0);
    expect(block?.attributes).toBeNull();
    expect(block?.rawFormat).toBe('html');
    expect(scanAttributes('{=latex}', 0)).toEqual({ end: 8, attributes: null, rawFormat: 'latex' });
  });

  it('AT9: a value with many "&" and no ";" scans in linear time', () => {
    const make = (size: number): string => `{k="${'&a '.repeat(size / 3)}"}`;
    expect(scanAttributeBlock(stringView(make(30)), 0)?.attributes?.keyValues).toEqual([
      ['k', '&a '.repeat(10)],
    ]);
    expectFastAndLinear(make, (text) => scanAttributeBlock(stringView(text), 0), 'AT9 scan');
  });

  it('AT9: blocks with many "&" and no ";" parse in linear time', () => {
    const make = (size: number): string => `[x]{k="${'&a '.repeat(size / 3)}\n`;
    expectFastAndLinear(make, (text) => parseMarkdown(text), 'AT9 parse');
  });

  it('AT6: splitWords divides a text at the white space of rule AT5', () => {
    expect(splitWords(' a b　c​d ')).toEqual(['a', 'b', 'c​d']);
    expect(splitWords('')).toEqual([]);
  });
});

describe('Haskell isSpace (rule AT5)', () => {
  for (const [point, space] of SPACE_CASES) {
    const name = `U+${point.toString(16).toUpperCase().padStart(4, '0')}`;
    it(`AT5: ${name} is ${space ? '' : 'not '}white space`, () => {
      expect(isHaskellSpace(String.fromCodePoint(point))).toBe(space);
    });
  }
});

describe('writeAttributeBlock (rules W19 to W22)', () => {
  for (const item of WRITE_CASES) {
    it(`${item.rule}: ${item.title}`, () => {
      expect(writeAttributeBlock(item.attributes)).toBe(item.text);
      expect(scanAttributeBlock(stringView(item.text), 0)?.attributes).toEqual(item.attributes);
    });
  }

  it('W19: an empty ID and empty classes are not written', () => {
    expect(writeAttributeBlock({ id: '', classes: ['', 'a'], keyValues: [] })).toBe('{.a}');
  });

  it('W22: in a table cell, "|" in a value gets a backslash before it', () => {
    expect(writeAttributeValue('a|b', true)).toBe('"a\\|b"');
    expect(writeAttributeValue('a|b', false)).toBe('"a|b"');
    expect(writeAttributeBlock({ id: null, classes: [], keyValues: [['k', 'a|b']] }, true)).toBe(
      '{k="a\\|b"}',
    );
  });
});

describe('isAttributesInvalid (Section 10.5, attributes-invalid)', () => {
  const valid: [string, unknown][] = [
    ['empty attributes', { id: null, classes: [], keyValues: [] }],
    ['an ID with a space', { id: 'a b', classes: [], keyValues: [] }],
    ['a class that is not an identifier', { id: null, classes: ['1a'], keyValues: [] }],
    ['a value with a line end', { id: null, classes: [], keyValues: [['k', 'a\nb']] }],
    ['a key with the name characters', { id: null, classes: [], keyValues: [['a-_:.1', '']] }],
  ];
  const invalid: [string, unknown][] = [
    ['no object', null],
    ['an ID that is a number', { id: 1, classes: [], keyValues: [] }],
    ['an ID with a line end', { id: 'a\nb', classes: [], keyValues: [] }],
    ['an ID with a carriage return', { id: 'a\rb', classes: [], keyValues: [] }],
    ['no class array', { id: null, keyValues: [] }],
    ['a class with a space', { id: null, classes: ['a b'], keyValues: [] }],
    ['a class with U+3000', { id: null, classes: ['a　b'], keyValues: [] }],
    ['a class that is not a string', { id: null, classes: [1], keyValues: [] }],
    ['a pair with one item', { id: null, classes: [], keyValues: [['k']] }],
    ['a key that starts with a digit', { id: null, classes: [], keyValues: [['1k', 'v']] }],
    ['the key id', { id: null, classes: [], keyValues: [['id', 'v']] }],
    ['the key class', { id: null, classes: [], keyValues: [['class', 'v']] }],
    ['a value that is not a string', { id: null, classes: [], keyValues: [['k', null]] }],
  ];
  for (const [title, attributes] of valid) {
    it(`attributes-invalid: ${title} is valid`, () => {
      expect(isAttributesInvalid(attributes)).toBe(false);
    });
  }
  for (const [title, attributes] of invalid) {
    it(`attributes-invalid: ${title} is not valid`, () => {
      expect(isAttributesInvalid(attributes)).toBe(true);
    });
  }

  it('attributes-invalid: U+200B in a class is valid, because Haskell isSpace is false', () => {
    expect(isAttributesInvalid({ id: null, classes: ['a​b'], keyValues: [] })).toBe(false);
  });
});

describe('math labels (rules MA1 and MA5)', () => {
  it('MA1: a label is "{#eq:", one or more characters of rule AT2, then "}"', () => {
    expect(isMathLabel('{#eq:a}')).toBe(true);
    expect(isMathLabel('{#eq:a-_:.1}')).toBe(true);
    expect(isMathLabel('{#eq:}')).toBe(false);
    expect(isMathLabel('{#eq:a b}')).toBe(false);
    expect(isMathLabel('{#fig:a}')).toBe(false);
    expect(isMathLabel('{#eq:a .c}')).toBe(false);
  });

  it('MA5: white space, a label, then white space', () => {
    expect(textMathLabel(' {#eq:a} b', false)).toEqual({ start: 1, end: 8 });
    expect(textMathLabel('\t{#eq:a}\tb', false)).toEqual({ start: 1, end: 8 });
    expect(textMathLabel(' \n {#eq:a}\nb', false)).toEqual({ start: 3, end: 10 });
  });

  it('MA5: a label with no white space before it', () => {
    expect(textMathLabel('{#eq:a} b', false)).toEqual({ start: 0, end: 7 });
  });

  it('MA5: a label at the end of the text is a label only if no node follows', () => {
    expect(textMathLabel(' {#eq:a}', true)).toEqual({ start: 1, end: 8 });
    expect(textMathLabel(' {#eq:a}', false)).toBeNull();
  });

  it('MA5: not a label', () => {
    expect(textMathLabel(' {#eq:a}b', true)).toBeNull();
    expect(textMathLabel(' \n\n{#eq:a}', true)).toBeNull();
    expect(textMathLabel(' x {#eq:a}', true)).toBeNull();
    expect(textMathLabel(' {#eq:a b}', true)).toBeNull();
    expect(textMathLabel(' {#eq:}', true)).toBeNull();
    expect(textMathLabel(' {#eq:a .c}', true)).toBeNull();
  });

  it('MA5: decodedCharAt decodes an escape of ASCII punctuation', () => {
    expect(decodedCharAt(stringView('\\{'), 0)).toEqual({ value: '{', end: 2 });
    expect(decodedCharAt(stringView('\\a'), 0)).toEqual({ value: '\\', end: 1 });
  });

  it('MA5: decodedCharAt decodes a character reference', () => {
    expect(decodedCharAt(stringView('&#125;'), 0)).toEqual({ value: '}', end: 6 });
    expect(decodedCharAt(stringView('&#x7D;'), 0)).toEqual({ value: '}', end: 6 });
    expect(decodedCharAt(stringView('&amp;'), 0)).toEqual({ value: '&', end: 5 });
    expect(decodedCharAt(stringView('&nobody;'), 0)).toEqual({ value: '&', end: 1 });
    expect(decodedCharAt(stringView('&#12345678;'), 0)).toEqual({ value: '&', end: 1 });
  });

  it('MA5: decodedCharAt gives one code point', () => {
    expect(decodedCharAt(stringView('\u{1d400}x'), 0)).toEqual({ value: '\u{1d400}', end: 2 });
    expect(decodedCharAt(stringView('a\nb'), 1)).toEqual({ value: '\n', end: 2 });
  });
});
