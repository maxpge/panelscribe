# Text standard: ASD-STE100

All text that Panelscribe shows or writes uses ASD-STE100 Simplified Technical English. This document gives the rules for this project, the automatic text check and examples.

## 1. Scope

These texts use ASD-STE100:

- Menus, buttons, labels, tooltips, status text and empty-screen text.
- Messages, warnings, errors, problem descriptions and quick-fix names.
- Onboarding, in-app help, the user guide and release notes.
- CLI output and CLI help.
- Text that the application writes into documents, for example the export check report.
- Code comments, commit messages, test names and repository documentation.

Your manuscript text is not in the scope. The application does not change it.

## 2. Rules

1. A procedural sentence (an instruction) has a maximum of 20 words.
2. A descriptive sentence has a maximum of 25 words.
3. Write one instruction in each sentence. Use the imperative: "Start Zotero."
4. Use the active voice: "The application saves the file." Not: "The file is saved."
5. Use one word for one meaning. [`glossary.md`](glossary.md) gives the approved project terms.
6. Use simple, common words. You can use technical names, for example Zotero, DOCX, CSL, Tauri and Better BibTeX.
7. Do not use marketing words, jokes, filler words or exclamation marks.
8. Do not use contractions. Write "do not" and "it is".
9. An error message has two parts: what occurred, then what to do. "Zotero did not answer. Start Zotero."
10. Do not ask "Are you sure?". Ask a direct question and give the effect: "Delete Figure 2? 4 references use it."

## 3. The text catalog

All text that the application shows is in the catalog in `packages/core/src/ui-text/`:

| File | Content | Owner |
|---|---|---|
| `en/common.json` | Application name, shared messages, errors, problem messages and text check messages | core |
| `en/app.json` | Desktop user interface | desktop application |
| `en/cli.json` | CLI output and CLI help | CLI |

- Each file is a flat JSON object. Each key maps to one text.
- Keys use dotted lowercase names, for example `nav.overview`.
- Placeholders use braces, for example `{path}`. A placeholder counts as one word.
- A key exists in one file only. `loadCatalog()` reports a key that is in two files.
- Components use keys. They do not contain literal text.
- `createTranslator()` gives a function `t(key, params)`. An unknown key gives `[[key]]`.

## 4. The automatic text check

`checkText()` in `@panelscribe/core` (`packages/core/src/ste/`) checks a list of texts. The unit tests run it on the full catalog and expect no errors. The CLI command `panelscribe check-text` also uses it.

CI checks the text catalog (`npm run check:text`) and the repository documentation (`npm run check:text:docs`). To check a different document, run `panelscribe check-text <file>`.

The check is a set of simple rules. It finds many problems, but it cannot find all problems. A human review at each milestone demo is also necessary.

| Rule | Severity | What the check does |
|---|---|---|
| `sentence-length` | error | Counts the words in each sentence. A sentence that starts with a verb from the imperative verb list is procedural (maximum 20 words). A sentence that starts with a condition ("If ...,") and then such a verb is also procedural. All other sentences are descriptive (maximum 25 words). |
| `word-list` | error or warning | Finds words and phrases from the word list, and gives a replacement if one exists. |
| `exclamation` | error | Finds exclamation marks. |
| `contraction` | error | Finds contractions such as `don't`, `it's` and `you're`. The rule ignores a possessive such as "Zotero's". |
| `passive-voice` | warning | Finds a form of "be" before a past participle, for example "is used" or "was not saved". The check uses the ending "-ed" and a list of irregular participles. |
| `sentence-count` | warning | Finds texts with more than 6 sentences. Divide such a text. |

**Instructions.** Some verbs are also nouns, for example "Export" and "Type". A sentence that starts with such a word is procedural only if an object follows. An object starts with a word such as "the", "a" or "each", a placeholder, a quotation mark, inline code, a number or a name.

**Sentences and words.**
- A full stop, a question mark or an exclamation mark ends a sentence if a space or the end of the line follows.
- A line break always ends a sentence.
- These full stops do not end a sentence:
  - A full stop after an abbreviation such as "Fig.", "Figs." and "et al.", and after `e.g.`.
  - A full stop after a word such as "No.", "p." or "Tab." if a number follows, for example "No. 3".
  - A full stop after an initial: one uppercase letter after a space, for example "J. Smith".
  - A full stop in a number ("3.5") or in a file name ("panelscribe.yaml").
- A full stop before a lowercase word ends a sentence, for example before "pandoc" or "npm".
- A word is a group of characters between spaces that contains a letter or a digit. Symbols such as "–" are not words.
- The check ignores text in inline code (`` `code` ``).
- The word-list rule, the contraction rule and the passive-voice rule ignore text in quotation marks. Use quotation marks for the names of settings and buttons in other applications, for example 'Allow other applications'.

**Known limits.**
- The check does not know the grammar of a sentence. It uses word lists.
- A sentence that starts with a noun such as Export or Type can count as an instruction. This occurs if a word such as "the" follows the noun.
- A full stop after a single uppercase letter, for example "option A.", does not end a sentence. The check reads the letter as an initial.
- The passive-voice rule finds only a form of "be" before a participle. It does not find all passive forms.

## 5. Word list summary

The full list is in [`packages/core/src/ste/word-lists.ts`](../packages/core/src/ste/word-lists.ts). It is our own list. It is not a copy of the ASD-STE100 dictionary.

The table puts each word in inline code. The check ignores inline code. Thus this document can pass the check.

| Group | Severity | Words and replacements |
|---|---|---|
| Not approved | error | `utilize` → use, `via` → through, `leverage` → use, `ensure` → make sure, `might` → can, `in order to` → to, `prior to` → before |
| Not approved | error | `subsequently` → then, `commence` → start, `terminate` → stop, `initiate` → start, `assist` → help, `numerous` → many, `a lot of` → many, `unable to` → cannot |
| Not approved | warning | `allow` → let, `abort` → stop, `require` → need, `obtain` → get, `per` → for each, `failed to` → did not |
| Filler | error | `simply`, `just`, `easily`, `obviously`, `oops`, `whoops`, `please note`, `kindly`, `go ahead and`, `feel free to` |
| Filler | error | `due to the fact that` → because, `it is worth noting`, `in summary`, `delve`, `moreover`, `furthermore`, `unfortunately`, `hopefully` |
| Filler | warning | `basically`, `actually`, `really`, `clearly`, `please`, `note that`, `successfully`, `sorry`, `easy`, `quick`, `quickly` |
| Filler | warning | `comprehensive`, `crucial`, `vital`, `pivotal`, `essential`, `additionally` → also, `notably`, `may want to`, `harness` → use, `boost` |
| Vague | error | `something went wrong`, `it looks like`, `are you sure` |
| Marketing | error | `seamless`, `seamlessly`, `awesome`, `amazing`, `powerful`, `robust`, `effortless`, `blazing`, `revolutionary`, `cutting-edge`, `cutting edge`, `state-of-the-art` |
| Marketing | error | `state of the art`, `best-in-class`, `world-class`, `stunning`, `incredible`, `fantastic`, `magical`, `delightful`, `intuitive`, `beautiful`, `beautifully`, `innovative` |
| Marketing | error | `game-changing`, `next-generation`, `hassle-free`, `unlock`, `empower`, `supercharge`, `elevate`, `streamline` |
| Marketing | warning | `great`, `cool`, `super` |
| Abbreviations | error | `e.g.` → for example, `i.e.` → that is, `etc.` (give the full list) |

**Decisions.**
- `allow` is a warning, not an error. ASD-STE100 uses "let" for this meaning. But the names of settings in other applications often contain "Allow". Put such a name in quotation marks.
- `ensure` is an error. Use "make sure".
- `just` is an error. It is filler, or it means "only". Use "only" if that is the meaning.
- `might` is an error. Use "can", or give the condition.
- `require` is a warning. Use "need" or "necessary".

## 6. Examples

The texts in the column "Not permitted" are in inline code. Thus the check ignores them.

| Not permitted | ASD-STE100 | Rules |
|---|---|---|
| `Oops! Something went wrong while talking to Zotero.` | "Zotero did not answer. Start Zotero." | exclamation, word list |
| `Seamlessly sync your references with one click!` | "Get the references from Zotero." | exclamation, word list |
| `Are you sure you want to delete this figure?` | "Delete Figure 2? 4 references use it." | word list |
| `It looks like the local API might be disabled.` | "The Zotero local API is off. Open Zotero Settings, then Advanced. Select 'Allow other applications'." | word list, passive voice |
| `The file couldn't be saved.` | "The application cannot save the file. Check the file permissions." | contraction, passive voice |
| `Please utilize the export dialog to generate a DOCX file, e.g. for co-authors.` | "Use the export dialog to make a DOCX file, for example for co-authors." | word list |

## 7. How to add text

1. Add the key and the text to the catalog file of your part.
2. Run the unit tests: `npm test`. The catalog test shows each error with the key and the text.
3. Correct each error. Examine each warning. A warning can be correct text, for example a passive form in a technical name.
