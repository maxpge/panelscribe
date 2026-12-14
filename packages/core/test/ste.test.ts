import { describe, expect, it } from 'vitest';
import {
  checkText,
  countWords,
  isProcedural,
  loadCatalog,
  splitSentences,
  type TextIssue,
} from '../src/index.js';

const check = (text: string): TextIssue[] => checkText([{ id: 'x', text }]);
const errors = (text: string): TextIssue[] =>
  check(text).filter((item) => item.severity === 'error');
const rules = (text: string): string[] => check(text).map((item) => `${item.rule}:${item.excerpt}`);

describe('ASD-STE100 examples from the plan (Section 9)', () => {
  it('finds errors in the examples that the standard does not permit', () => {
    expect(rules('Oops! Something went wrong while talking to Zotero.')).toEqual([
      'exclamation:Oops!',
      'word-list:Something went wrong',
      'word-list:Oops',
    ]);
    expect(rules('Seamlessly sync your references with one click!')).toEqual([
      'exclamation:Seamlessly sync your references with one click!',
      'word-list:Seamlessly',
    ]);
    expect(rules('Are you sure you want to delete this figure?')).toEqual([
      'word-list:Are you sure',
    ]);
    expect(rules('It looks like the local API might be disabled.')).toEqual([
      'passive-voice:be disabled',
      'word-list:It looks like',
      'word-list:might',
    ]);
  });

  it('finds no problems in the ASD-STE100 examples', () => {
    for (const text of [
      'Zotero did not answer. Start Zotero.',
      'Get the references from Zotero.',
      'Delete Figure 2? 4 references use it.',
      "The Zotero local API is off. Open Zotero Settings, then Advanced. Select 'Allow other applications'.",
    ]) {
      expect(check(text), text).toEqual([]);
    }
  });
});

describe('sentence split', () => {
  const texts = (text: string): string[] => splitSentences(text).map((sentence) => sentence.text);

  it('does not split at "Fig.", "No.", "e.g." or in decimal numbers', () => {
    expect(
      texts('See Fig. 2 and Extended Data Fig. 3 for the data. Then open item No. 4.'),
    ).toEqual(['See Fig. 2 and Extended Data Fig. 3 for the data.', 'Then open item No. 4.']);
    expect(texts('Use a value, e.g. 3.5 mm. Then save the file.')).toEqual([
      'Use a value, e.g. 3.5 mm.',
      'Then save the file.',
    ]);
    expect(texts('The value is 3.14 today. The version is 1.2.3.')).toEqual([
      'The value is 3.14 today.',
      'The version is 1.2.3.',
    ]);
  });

  it('splits at question marks, exclamation marks and line breaks', () => {
    expect(texts('Delete Figure 2? 4 references use it.')).toEqual([
      'Delete Figure 2?',
      '4 references use it.',
    ]);
    expect(texts('Usage: panelscribe validate <folder>\nCheck a project folder.')).toEqual([
      'Usage: panelscribe validate <folder>',
      'Check a project folder.',
    ]);
    expect(texts('Open {file}. {count} figures changed.')).toEqual([
      'Open {file}.',
      '{count} figures changed.',
    ]);
  });

  it('does not split after a file name or an initial', () => {
    expect(texts('Open panelscribe.yaml in an editor.')).toEqual([
      'Open panelscribe.yaml in an editor.',
    ]);
    expect(texts('J. Smith wrote the text.')).toEqual(['J. Smith wrote the text.']);
  });
});

describe('word count and sentence type', () => {
  it('counts a placeholder as one word and ignores symbols', () => {
    expect(countWords('Open {file} – then {count} items.')).toBe(5);
    expect(countWords('Fig. 2b–d')).toBe(2);
  });

  it('finds procedural sentences', () => {
    expect(isProcedural('Start Zotero.')).toBe(true);
    expect(isProcedural('Then start Zotero.')).toBe(true);
    expect(isProcedural('Do not close the window.')).toBe(true);
    expect(isProcedural('If Zotero is closed, start Zotero.')).toBe(true);
    expect(isProcedural('1. Open the project.')).toBe(true);
    expect(isProcedural('Zotero did not answer.')).toBe(false);
    expect(isProcedural('If Zotero is closed, the list is empty.')).toBe(false);
  });
});

describe('rules', () => {
  const words = (count: number, first: string): string =>
    [first, ...Array.from({ length: count - 1 }, () => 'item')].join(' ') + '.';

  it('limits procedural sentences to 20 words', () => {
    expect(errors(words(20, 'Open'))).toEqual([]);
    expect(errors(words(21, 'Open'))).toMatchObject([
      {
        rule: 'sentence-length',
        messageKey: 'ste.procedural_too_long',
        params: { count: 21, max: 20 },
      },
    ]);
  });

  it('limits descriptive sentences to 25 words', () => {
    expect(errors(words(25, 'The'))).toEqual([]);
    expect(errors(words(26, 'The'))).toMatchObject([
      {
        rule: 'sentence-length',
        messageKey: 'ste.descriptive_too_long',
        params: { count: 26, max: 25 },
      },
    ]);
  });

  it('counts a placeholder as one word for the length limit', () => {
    const text = `Open ${Array.from({ length: 19 }, (_, index) => `{p${index}}`).join(' ')}.`;
    expect(errors(text)).toEqual([]);
  });

  it('finds not-permitted words with suggestions', () => {
    expect(check('Utilize the menu via the toolbar to ensure a match.')).toMatchObject([
      { rule: 'word-list', severity: 'error', excerpt: 'Utilize', params: { suggestion: 'use' } },
      {
        rule: 'word-list',
        severity: 'error',
        excerpt: 'ensure',
        params: { suggestion: 'make sure' },
      },
      { rule: 'word-list', severity: 'error', excerpt: 'via', params: { suggestion: 'through' } },
    ]);
    expect(rules('Use a style, e.g. Nature, i.e. a numeric style, etc.')).toEqual([
      'word-list:e.g.',
      'word-list:i.e.',
      'word-list:etc.',
    ]);
    expect(rules('Simply click Save. Just wait. A robust, powerful and awesome tool.')).toEqual([
      'word-list:powerful',
      'word-list:awesome',
      'word-list:Simply',
      'word-list:robust',
      'word-list:Just',
    ]);
  });

  it('gives a warning, not an error, for "allow"', () => {
    expect(check('The setting allows a second window.')).toMatchObject([
      { rule: 'word-list', severity: 'warning', params: { suggestion: 'lets' } },
    ]);
  });

  it('ignores words in quotation marks and in code', () => {
    expect(check('Select "Allow other applications". Type `utilize` in the box.')).toEqual([]);
  });

  it('reports a longer phrase only one time', () => {
    expect(rules('Please note the limit.')).toEqual(['word-list:Please note']);
  });

  it('does not match parts of words', () => {
    expect(check('Adjust the viaduct and the supervisor.')).toEqual([]);
  });

  it('finds exclamation marks and contractions', () => {
    expect(rules("Don't close the window! It's open.")).toEqual([
      "exclamation:Don't close the window!",
      "contraction:Don't",
      "contraction:It's",
    ]);
    expect(rules('You’re done.')).toEqual(['contraction:You’re']);
    expect(check("Open Zotero's settings.")).toEqual([]);
  });

  it('gives a warning for the passive voice', () => {
    expect(check('The file was deleted.')).toMatchObject([
      { rule: 'passive-voice', severity: 'warning', excerpt: 'was deleted' },
    ]);
    expect(rules('The figure is not shown.')).toEqual(['passive-voice:is not shown']);
    expect(rules('The citation was automatically changed.')).toEqual([
      'passive-voice:was automatically changed',
    ]);
    expect(rules('The chip is red. Zotero is not running. The file is open.')).toEqual([]);
  });

  it('gives a warning for more than 6 sentences', () => {
    expect(rules('Open it. Save it. Close it. Open it. Save it. Close it.')).toEqual([]);
    expect(check('Open it. Save it. Close it. Open it. Save it. Close it. Stop.')).toMatchObject([
      { rule: 'sentence-count', severity: 'warning', params: { count: 7, max: 6 } },
    ]);
  });

  it('gives a message from the catalog', () => {
    const [issue] = check('The text is great!');
    expect(issue?.message).toBe('The text contains an exclamation mark. Use a full stop.');
  });
});

describe('review probes: sentence type', () => {
  it('finds instructions that start with the added verbs', () => {
    const extract =
      'Extract the archive into the binaries folder of the desktop application and then set the executable bit on each extracted program file.';
    expect(isProcedural(extract)).toBe(true);
    expect(errors(extract)).toMatchObject([
      { messageKey: 'ste.procedural_too_long', params: { count: 22, max: 20 } },
    ]);
    const enable =
      'Enable the option in the settings dialog and then restart the application so that the new value of the option can take effect.';
    expect(isProcedural(enable)).toBe(true);
    expect(errors(enable)).toMatchObject([
      { messageKey: 'ste.procedural_too_long', params: { count: 23, max: 20 } },
    ]);
    for (const verb of ['Calculate', 'List', 'Disable', 'Configure', 'Upload', 'Verify', 'Unzip']) {
      expect(isProcedural(`${verb} the values.`), verb).toBe(true);
    }
  });

  it('does not count a sentence that starts with a noun as an instruction', () => {
    const exportCheck =
      'Export check errors stop the export, and the application shows each error with its file name, its line and its column.';
    expect(isProcedural(exportCheck)).toBe(false);
    expect(errors(exportCheck)).toEqual([]);
    const typeChecks =
      'Type checks run in CI on each push, and the job also runs the unit tests and the lint rules for each workspace.';
    expect(isProcedural(typeChecks)).toBe(false);
    expect(errors(typeChecks)).toEqual([]);
  });

  it('counts a verb that is also a noun as an instruction if an object follows', () => {
    expect(isProcedural('Export the file.')).toBe(true);
    expect(isProcedural('Type a command.')).toBe(true);
    expect(isProcedural('Use {name} for the label.')).toBe(true);
    expect(isProcedural('Run "panelscribe --help".')).toBe(true);
    expect(isProcedural('Run `npm ci` in the root folder.')).toBe(true);
    expect(isProcedural('Start Zotero.')).toBe(true);
    expect(isProcedural('If Zotero is closed, start Zotero.')).toBe(true);
    expect(isProcedural('If the file is open, export check errors stop the export.')).toBe(false);
  });
});

describe('review probes: sentence split', () => {
  const texts = (text: string): string[] => splitSentences(text).map((sentence) => sentence.text);

  it('ends a sentence after a key name', () => {
    expect(texts('Push Ctrl+K. Then type a command.')).toEqual([
      'Push Ctrl+K.',
      'Then type a command.',
    ]);
    const text =
      'Close the dialog with Ctrl+W. Then type the name of the command and push Enter to run the command in the open project.';
    expect(errors(text)).toEqual([]);
  });

  it('ends a sentence after a word that is also an abbreviation', () => {
    const text =
      'The field has the value no. Use yes or no as the value of the field in each file of the project folder for this check.';
    expect(texts(text)).toHaveLength(2);
    expect(errors(text)).toEqual([]);
    expect(texts('Open the new tab. Then save.')).toEqual(['Open the new tab.', 'Then save.']);
    expect(texts('See No. 3 and p. 12 in vol. 2.')).toEqual(['See No. 3 and p. 12 in vol. 2.']);
  });

  it('ends a sentence before a lowercase word', () => {
    expect(
      texts(
        'The application program is 7.5 MiB. pandoc (162.0 MiB) and Typst (53.2 MiB) are the largest parts.',
      ),
    ).toEqual([
      'The application program is 7.5 MiB.',
      'pandoc (162.0 MiB) and Typst (53.2 MiB) are the largest parts.',
    ]);
    expect(texts('Install Node.js. npm comes with it.')).toEqual([
      'Install Node.js.',
      'npm comes with it.',
    ]);
    expect(texts('Smith et al. reported the value.')).toEqual(['Smith et al. reported the value.']);
  });
});

describe('review probes: contractions and passive voice', () => {
  it('ignores a contraction in a quoted name', () => {
    expect(check("Click 'Don't save' in the Zotero dialog.")).toEqual([]);
    expect(check('Click "Don\'t save" in the Zotero dialog.')).toEqual([]);
    expect(rules("Don't click 'Save'.")).toEqual(["contraction:Don't"]);
  });

  it('finds more passive forms', () => {
    expect(rules('The value is overridden by the profile.')).toEqual([
      'passive-voice:is overridden',
    ]);
    expect(rules('The file is not yet saved.')).toEqual(['passive-voice:is not yet saved']);
    expect(rules('The file is being written.')).toEqual(['passive-voice:is being written']);
  });
});

describe('review probes: marketing and filler words', () => {
  it('finds marketing words', () => {
    expect(
      rules('This intuitive and easy tool helps you quickly create beautiful manuscripts.'),
    ).toEqual([
      'word-list:intuitive',
      'word-list:beautiful',
      'word-list:quickly',
      'word-list:easy',
    ]);
    expect(rules('Panelscribe uses cutting edge, state of the art technology.')).toEqual([
      'word-list:state of the art',
      'word-list:cutting edge',
    ]);
    expect(errors('Feel free to unlock the full potential of your figures.')).toMatchObject([
      { excerpt: 'Feel free to' },
      { excerpt: 'unlock' },
    ]);
  });

  it('finds filler words', () => {
    const text =
      'Moreover, it is crucial to note that this comprehensive feature lets you delve into your data.';
    expect(errors(text).map((issue) => issue.excerpt)).toEqual(['Moreover', 'delve']);
    expect(
      check(text)
        .filter((issue) => issue.severity === 'warning')
        .map((issue) => issue.excerpt),
    ).toEqual(['comprehensive', 'note that', 'crucial']);
    expect(rules('Unfortunately, the export did not work.')).toEqual(['word-list:Unfortunately']);
    expect(errors('Due to the fact that Zotero is off, the list is empty.')).toMatchObject([
      { excerpt: 'Due to the fact that', params: { suggestion: 'because' } },
    ]);
    expect(check('You may want to restart the application.')).toMatchObject([
      { severity: 'warning', excerpt: 'may want to' },
    ]);
  });

  it('does not find a word in a compound name', () => {
    expect(check('Show the quick-fix names.')).toEqual([]);
  });
});

describe('the full ui-text catalog', () => {
  // This test protects the text of all parts of the application.
  it('has no ASD-STE100 errors', () => {
    const catalog = loadCatalog();
    const entries = Object.entries(catalog.messages).map(([id, text]) => ({ id, text }));
    const found = checkText(entries).filter((item) => item.severity === 'error');
    expect(found.map((item) => `${item.id}: ${item.message} (${item.excerpt})`)).toEqual([]);
  });

  it('has no ASD-STE100 warnings in en/common.json', () => {
    const catalog = loadCatalog();
    const entries = Object.entries(catalog.messages)
      .filter(([id]) => catalog.sources[id] === 'common')
      .map(([id, text]) => ({ id, text }));
    expect(checkText(entries).map((item) => `${item.id}: ${item.message}`)).toEqual([]);
  });
});
