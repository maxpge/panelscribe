// The spell check front end (docs/M3-DESIGN.md Section 10): SP1 to SP10, the cache, the groups, the
// project dictionary and the word files of fixtures/spelling/.

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import { isScienceWord } from '@panelscribe/core';
import type { DesktopAdapter, SpellingLanguage } from '../../src/platform/types';
import {
  CHECK_LIMIT,
  findSpellingService,
  SUGGEST_TIME_MS,
  SpellingService,
  spellingService,
} from '../../src/editor/spelling/service';
import { getEditorSessions } from '../../src/editor/sessions';
import {
  markedWordAt,
  nextMarkedWord,
  recheckSpelling,
  setSpellingConfig,
  spellingKey,
} from '../../src/editor/spelling/plugin';
import {
  blockCheckText,
  blockWords,
  isCheckedBlock,
  OBJECT,
  skipWord,
  textWords,
  withoutAccents,
} from '../../src/editor/spelling/words';
import { REPO_ROOT } from '../helpers';
import { FakeProject, WorkerControl } from './fakes';
import {
  destroyEditor,
  docFromMarkdown,
  fullEditor,
  schemaEditor,
  textPos,
  typeText,
} from './helpers';

const DICTIONARY = 'dictionary.txt';

afterEach(() => {
  setSpellingConfig(null);
  vi.useRealTimers();
});

function words(text: string): string[] {
  return textWords(text).map((range) => range.word);
}

/** The words of all checked blocks of a Markdown text. */
function markdownWords(markdown: string): string[] {
  const editor = schemaEditor();
  const doc = docFromMarkdown(editor, markdown);
  const result: string[] = [];
  doc.descendants((node, pos) => {
    if (node.isTextblock) {
      if (isCheckedBlock(node)) result.push(...blockWords(node, pos).map((range) => range.word));
      return false;
    }
    return true;
  });
  editor.destroy();
  return result;
}

describe('words to check', () => {
  it('SP1: checks paragraphs, headings, list items, quotes, divs, notes and cells, not code blocks', () => {
    const markdown = [
      '# Headword',
      '',
      'Paraword here.',
      '',
      '- Listword',
      '',
      '> Quoteword',
      '',
      '::: {.box}',
      'Divword',
      ':::',
      '',
      '| Cellword |',
      '| --- |',
      '| Bodyword |',
      '',
      '```',
      'codeword',
      '```',
      '',
      '<div>rawword</div>',
      '',
      'Text[^1].',
      '',
      '[^1]: Noteword.',
      '',
    ].join('\n');
    const found = markdownWords(markdown);
    for (const word of [
      'Headword',
      'Paraword',
      'Listword',
      'Quoteword',
      'Divword',
      'Cellword',
      'Bodyword',
      'Noteword',
    ]) {
      expect(found).toContain(word);
    }
    expect(found).not.toContain('codeword');
    expect(found).not.toContain('rawword');
  });

  it('SP2 and SP3: code spans and atoms are not text, and an atom ends a word', () => {
    const editor = schemaEditor();
    const doc = docFromMarkdown(editor, 'One `codeword` two$x$three [@key] four.\n');
    const block = doc.firstChild;
    expect(block).not.toBeNull();
    const text = blockCheckText(block as never);
    expect(text).toContain(OBJECT);
    expect(text).not.toContain('codeword');
    expect(text.length).toBe(block?.content.size ?? 0);
    expect(words(text)).toEqual(['One', 'two', 'three', 'four']);
    editor.destroy();
  });

  it('SP4: attribute values, labels and IDs are not checked', () => {
    const found = markdownWords(
      '# Head {#sec:labelword .classword}\n\n[span]{#spanid keyword=valueword}\n',
    );
    expect(found).toEqual(['Head', 'span']);
  });

  it('SP5: masks addresses, e-mail addresses and file names', () => {
    expect(
      words(
        'See https://example.org/pathword and www.siteword.org, mail name@hostword.org, open data_file.csvx or figure.tiff now.',
      ),
    ).toEqual(['See', 'and', 'mail', 'open', 'or', 'now']);
  });

  it('SP6: a word goes over a mark boundary', () => {
    expect(markdownWords('Un**der**line it.\n')).toEqual(['Underline', 'it']);
  });

  it('SP7: skips digits, one letter, capital letters, inner capitals, underscores and long words', () => {
    expect(words(`the DNA and siRNA in qPCR x2 a snake_case ${'b'.repeat(41)} cell`)).toEqual([
      'the',
      'and',
      'in',
      'cell',
    ]);
    expect(skipWord('a', true)).toBe(true);
    expect(skipWord('ab', true)).toBe(false);
  });

  it('SP7b: skips a capital first letter that is not the first word of a sentence', () => {
    expect(words('Cells with Gapdh grew. Kaplan curves! "Matrigel" was used? (Myc) up')).toEqual([
      'Cells',
      'with',
      'grew',
      'Kaplan',
      'curves',
      'Matrigel',
      'was',
      'used',
      'Myc',
      'up',
    ]);
    expect(words('The Kruskal test')).toEqual(['The', 'test']);
  });

  it('SP8: a typographic apostrophe becomes an apostrophe', () => {
    expect(words('it don’t work')).toEqual(['it', "don't", 'work']);
  });

  it('gives document positions of the words', () => {
    const editor = schemaEditor();
    const doc = docFromMarkdown(editor, 'Alpha *beta* gamma.\n');
    const ranges = blockWords(doc.firstChild as never, 0);
    expect(ranges.map((range) => doc.textBetween(range.start, range.end))).toEqual([
      'Alpha',
      'beta',
      'gamma',
    ]);
    editor.destroy();
  });

  it('removes the accents of a word', () => {
    expect(withoutAccents('naïve café')).toBe('naive cafe');
  });
});

/** A spelling backend with a list of known words. */
class FakeSpelling {
  readonly calls: { language: SpellingLanguage; words: string[] }[] = [];
  readonly known = new Set<string>([
    'the',
    'cells',
    'grew',
    'fast',
    'naive',
    'colour',
    'and',
    'in',
    'it',
  ]);
  suggestDelayMs = 0;
  suggestions = ['one', 'two', 'three', 'four', 'five', 'six'];
  fail = false;

  check = (language: SpellingLanguage, list: readonly string[]): Promise<number[]> => {
    this.calls.push({ language, words: [...list] });
    if (this.fail) return Promise.reject(new Error('backend'));
    const unknown: number[] = [];
    list.forEach((word, index) => {
      if (!this.known.has(word.toLowerCase())) unknown.push(index);
    });
    return Promise.resolve(unknown);
  };

  suggest = (_language: SpellingLanguage, _word: string): Promise<string[]> =>
    new Promise((resolve) => setTimeout(() => resolve(this.suggestions), this.suggestDelayMs));
}

function makeService(project = new FakeProject(), backend = new FakeSpelling()) {
  const adapter = {
    ...project.adapter(),
    checkSpelling: backend.check,
    suggestSpelling: backend.suggest,
  } as unknown as DesktopAdapter;
  const service = new SpellingService(adapter, project.sessionId);
  return { service, project, backend };
}

describe('the service', () => {
  it('SP9: the project dictionary, the built-in list and the ignore set make words correct', async () => {
    const project = new FakeProject();
    project.files.set(DICTIONARY, 'Kras\nmyword\n');
    const { service, backend } = makeService(project);
    await service.loadDictionary();
    expect(isScienceWord('xenograft')).toBe(true);
    const unknown = await service.unknownWords('en-GB', [
      'myword',
      'Myword',
      'MYWORD',
      'Kras',
      'KRAS',
      'kras',
      'xenograft',
      'cells',
      'wrongword',
    ]);
    // A word with a capital first letter in the dictionary does not accept the form in small letters.
    expect([...unknown]).toEqual(['kras', 'wrongword']);
    expect(backend.calls.flatMap((call) => call.words)).not.toContain('myword');
    service.ignore('wrongword');
    expect([...(await service.unknownWords('en-GB', ['wrongword']))]).toEqual([]);
  });

  it('SP9: an unknown word with accents is correct if the backend knows its form with no accents', async () => {
    const { service } = makeService();
    const unknown = await service.unknownWords('en-US', ['naïve', 'fâke']);
    expect([...unknown]).toEqual(['fâke']);
  });

  it('keeps the answers in a cache for each language', async () => {
    const { service, backend } = makeService();
    await service.unknownWords('en-GB', ['cells', 'wrongword']);
    await service.unknownWords('en-GB', ['cells', 'wrongword']);
    expect(backend.calls).toHaveLength(1);
    expect(service.known('en-GB', 'wrongword')).toBe(false);
    expect(service.known('en-GB', 'cells')).toBe(true);
    expect(service.known('en-US', 'cells')).toBeNull();
    await service.unknownWords('en-US', ['cells']);
    expect(backend.calls).toHaveLength(2);
  });

  it(`sends a maximum of ${CHECK_LIMIT} unique words in one call`, async () => {
    const { service, backend } = makeService();
    const list = Array.from(
      { length: CHECK_LIMIT + 100 },
      (_, index) => `word${'x'.repeat(index % 7)}${index.toString(36)}`,
    );
    await service.unknownWords('en-GB', [...list, ...list]);
    expect(backend.calls.map((call) => call.words.length)).toEqual([CHECK_LIMIT, 100]);
  });

  it('stops the marks after an error of the backend', async () => {
    const { service, backend } = makeService();
    backend.fail = true;
    const unknown = await service.unknownWords('en-GB', ['wrongword']);
    expect(unknown.size).toBe(0);
    expect(service.available).toBe(false);
  });

  it('gives a maximum of 5 suggestions', async () => {
    const { service } = makeService();
    expect(await service.suggest('en-GB', 'wrod')).toEqual(['one', 'two', 'three', 'four', 'five']);
  });

  it('gives no suggestions after the time limit of 2 s', async () => {
    vi.useFakeTimers();
    const { service, backend } = makeService();
    backend.suggestDelayMs = SUGGEST_TIME_MS + 1000;
    const result = service.suggest('en-GB', 'wrod');
    await vi.advanceTimersByTimeAsync(SUGGEST_TIME_MS + 1);
    expect(await result).toEqual([]);
  });

  it('runs one suggestion request at a time', async () => {
    vi.useFakeTimers();
    const { service, backend } = makeService();
    backend.suggestDelayMs = 100;
    const order: string[] = [];
    const first = service.suggest('en-GB', 'one').then(() => order.push('first'));
    const second = service.suggest('en-GB', 'two').then(() => order.push('second'));
    await vi.advanceTimersByTimeAsync(150);
    expect(order).toEqual(['first']);
    await vi.advanceTimersByTimeAsync(100);
    await Promise.all([first, second]);
    expect(order).toEqual(['first', 'second']);
  });
});

describe('add to the project dictionary', () => {
  it('makes the file with the condition absent', async () => {
    const { service, project } = makeService();
    await service.loadDictionary();
    expect(await service.addToDictionary('Kras')).toBe(true);
    expect(project.writes[0]?.condition).toEqual({ kind: 'absent' });
    expect(project.files.get(DICTIONARY)).toContain('Kras');
    expect(service.known('en-GB', 'Kras')).toBe(true);
  });

  it('writes with the hash of the file and keeps the other lines', async () => {
    const project = new FakeProject();
    project.files.set(DICTIONARY, '# Words of the project\nalpha\nzeta\n');
    const { service } = makeService(project);
    expect(await service.addToDictionary('beta')).toBe(true);
    expect(project.writes[0]?.condition.kind).toBe('hash');
    expect(project.files.get(DICTIONARY)).toBe('# Words of the project\nalpha\nbeta\nzeta\n');
  });

  it('reads and writes again after a conflict, a maximum of 3 times', async () => {
    const project = new FakeProject();
    project.files.set(DICTIONARY, 'alpha\n');
    const { service } = makeService(project);
    project.failNext('writeProjectFile', 2, {
      code: 'file.conflict',
      messageKey: 'error.file_conflict',
    });
    expect(await service.addToDictionary('beta')).toBe(true);
    expect(project.calls.filter((call) => call.startsWith('writeProjectFile'))).toHaveLength(3);

    project.failNext('writeProjectFile', 3, {
      code: 'file.conflict',
      messageKey: 'error.file_conflict',
    });
    expect(await service.addToDictionary('gamma')).toBe(false);
    expect(project.calls.filter((call) => call.startsWith('writeProjectFile'))).toHaveLength(6);
  });
});

describe('the project dictionary of the session', () => {
  it('reads dictionary.txt again after a change, and the close of the session forgets the service', async () => {
    const project = new FakeProject();
    const adapter = {
      ...project.adapter(),
      checkSpelling: new FakeSpelling().check,
      suggestSpelling: () => Promise.resolve([]),
    } as unknown as DesktopAdapter;
    const sessions = getEditorSessions(adapter, project.sessionId, null, {
      workerFactory: new WorkerControl().factory,
      noWindowEvents: true,
    });
    const service = spellingService(adapter, project.sessionId);
    await service.loadDictionary();
    expect(service.known('en-GB', 'Kras')).toBeNull();
    project.externalWrite(DICTIONARY, 'Kras\n');
    await vi.waitFor(() => expect(service.known('en-GB', 'Kras')).toBe(true));
    sessions.dispose(project.sessionId);
    expect(findSpellingService(project.sessionId)).toBeNull();
  });
});

describe('the marks in the editor', () => {
  let editor: Editor | null = null;

  afterEach(() => {
    if (editor !== null) destroyEditor(editor);
    editor = null;
  });

  function marked(current: Editor): string[] {
    const set = spellingKey.getState(current.state)?.decorations;
    return (set?.find() ?? [])
      .sort((a, b) => a.from - b.from)
      .map((item) => current.state.doc.textBetween(item.from, item.to));
  }

  async function openWithService(markdown: string) {
    const made = makeService();
    const counts: number[] = [];
    setSpellingConfig({
      service: made.service,
      language: 'en-GB',
      onCount: (count) => counts.push(count),
    });
    editor = fullEditor(markdown);
    editor.setEditable(true, false);
    recheckSpelling(editor.view);
    return { ...made, counts, current: editor };
  }

  it('marks the unknown words with the class ps-spelling', async () => {
    const { current, counts } = await openWithService(
      'The cells grew wrongly fast.\n\nAnd badword.\n',
    );
    await vi.waitFor(() => expect(marked(current)).toEqual(['wrongly', 'badword']));
    expect(current.view.dom.querySelectorAll('.ps-spelling')).toHaveLength(2);
    expect(counts[counts.length - 1]).toBe(2);
    const pos = textPos(current.state.doc, 'wrongly') + 2;
    expect(markedWordAt(current.state, pos)?.word).toBe('wrongly');
    expect(nextMarkedWord(current.state, pos)?.word).toBe('badword');
    expect(nextMarkedWord(current.state, current.state.doc.content.size)?.word).toBe('wrongly');
  });

  it('checks the blocks in groups of 50 blocks', async () => {
    const markdown = Array.from(
      { length: 120 },
      (_, index) => `The cells${index % 2 === 0 ? ' badword' : ''}.`,
    ).join('\n\n');
    const { current, backend } = await openWithService(`${markdown}\n`);
    await vi.waitFor(() => expect(marked(current)).toHaveLength(60));
    // One backend call for each group with new words; the cache answers the later groups.
    expect(backend.calls.length).toBeLessThanOrEqual(3);
  });

  it('checks a changed block again after a change', async () => {
    const { current } = await openWithService('The cells grew.\n');
    await vi.waitFor(() => expect(spellingKey.getState(current.state)?.full).toBe(false));
    const view = current.view;
    view.dispatch(
      view.state.tr.setSelection(
        TextSelection.create(view.state.doc, textPos(view.state.doc, '.')),
      ),
    );
    typeText(current, ' badword');
    // SP10: no mark while the cursor is at the word.
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(marked(current)).toEqual([]);
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1)));
    await vi.waitFor(() => expect(marked(current)).toEqual(['badword']), { timeout: 3000 });
  });

  it('removes the mark of a corrected word', async () => {
    const { current } = await openWithService('The badword grew.\n');
    await vi.waitFor(() => expect(marked(current)).toEqual(['badword']));
    const view = current.view;
    const from = textPos(view.state.doc, 'badword');
    view.dispatch(view.state.tr.insertText('cells', from, from + 7));
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1)));
    await vi.waitFor(() => expect(marked(current)).toEqual([]), { timeout: 3000 });
  });
});

describe('the word files of fixtures/spelling (Section 10.3)', () => {
  const folder = join(REPO_ROOT, 'fixtures/spelling');
  // Part C adds the texts. Without the folder, the test has no input (as the Rust test of part B).
  const texts = existsSync(folder)
    ? readdirSync(folder).filter((name) => name.endsWith('.txt') && !name.endsWith('.words.txt'))
    : [];

  /** The words that the front end sends to the backend for a text, sorted, one on each line. */
  function backendWords(text: string): string {
    const list = [...new Set(markdownWords(text).filter((word) => !isScienceWord(word)))].sort();
    return `${list.join('\n')}\n`;
  }

  it('has a text for each word file', () => {
    const files = existsSync(folder) ? readdirSync(folder) : [];
    for (const name of files.filter((item) => item.endsWith('.words.txt'))) {
      expect(texts).toContain(name.replace(/\.words\.txt$/, '.txt'));
    }
  });

  it('gives a sorted list of unique words with no built-in word', () => {
    expect(backendWords('The cells grew. The xenograft and the zebra grew.')).toBe(
      'The\nand\ncells\ngrew\nthe\nzebra\n',
    );
  });

  it.each(texts)('%s: the word file has the words for the backend', (name) => {
    const content = backendWords(readFileSync(join(folder, name), 'utf8'));
    const path = join(folder, name.replace(/\.txt$/, '.words.txt'));
    // The first run writes the file. Each later run checks it.
    if (!existsSync(path)) writeFileSync(path, content);
    expect(readFileSync(path, 'utf8')).toBe(content);
  });
});
