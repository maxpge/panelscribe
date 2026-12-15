# M3 design: the section editor

This document gives the design of milestone M3. M3 adds the text editor for the section files and the Result text. M3 uses the Markdown mapper of M2 ([`M2-DESIGN.md`](M2-DESIGN.md) and [`M2B-DESIGN.md`](M2B-DESIGN.md)) and the project store of M1 ([`M1-DESIGN.md`](M1-DESIGN.md)). Their rules stay in effect.

Three parts build M3:

- **Part A** (editor core): the Tiptap extensions, the node views, the Web Worker and the save controller. Also the `@` picker component, the spell check in the editor and their unit tests. Part A owns `apps/desktop/src/editor/**`.
- **Part B** (screens and application): the section screen, the Result text pane, the outline, the context panel and the status bar. Also the palette commands, focus mode, dark mode and the last place. Also the new functions in `packages/core`, the backend and adapter changes, the catalog keys, `IPC.md` and `SECURITY.md`.
- **Part C** (later): the e2e tests, the integration and the demo.

Section 17 gives the files of each part and the interface between part A and part B in TypeScript.

**Key principle.** Text safety comes first. If the application cannot write a file again with no loss, it opens the file read-only. Then it tells the user why. The application never removes text.

**Evidence.** The experiments of Section 4 ran in the scratch folder `m3/design/` of this work. They used Tiptap 3.35.2, KaTeX 0.19.1, the core build of the commit `f71ab2c`, Chromium of Playwright 1.63.0 and spellbook 0.4.2. The numbers come from one Linux container with no GPU. A different computer gives different numbers. The budgets of Section 14 have margins for this reason.

**Review.** A design review ran the experiments R1 to R11 of Section 4.10 in the scratch folder `m3/design-review/`. The review corrected the design where an experiment gave a different result. Section 4.10 lists each correction and the section that it changed.

## 1. Scope

M3 contains these items:

- A text editor for each section file `sections/<id>.md` of `panelscribe.yaml`, and for the text of each Result file `results/<id>.md`.
- An outline with word counts, and a context panel "In this section".
- Autosave through the M1 store, with the recovery log, conflict handling and snapshots.
- The `@` picker frame: references to figures, panels, tables, sections and other labels, and citations from the reference lock file.
- Spell check in English (US and UK) with a project dictionary.
- Focus mode, dark mode, the command palette commands and the keyboard shortcuts of the editor.
- The editor opens each file at the last place of the cursor.
- The security rules of Section 13.

These items are not in M3:

- The figure legends and the Figure Workspace (M4). The Result text pane is a component that M4 can put in a pane of the workspace.
- The resolver of references, the label numbers and the chips with numbers (M5). M3 shows the key of a reference, for example `fig:growth.a`.
- The Zotero connection and the literature search (M5 and M6). M3 shows only the keys of `references/references.lock.json`.
- A three-way merge of two versions of a file.
- Find and replace (open issue O8 of Section 18).
- Comments and tracked changes (M10 and M11). M3 shows the comment anchors as read-only marks.

## 2. Acceptance

| ID | Criterion | Test |
|---|---|---|
| A1 | The editor schema is equal to the core schema: names, order, attributes, content, groups, mark order, `excludes` and `inclusive`. | Unit test of Section 6.5 |
| A2 | Each Markdown fixture of M2 loads in the editor schema with the core loader. The editor schema gives the same JSON and the same written text as the core schema. | Unit test (E1 gives 644 of 644) |
| A3 | Type, insert each atom, undo and redo, then load the file again: the text on the disk is the expected canonical text. The editor loses no text. | e2e |
| A4 | The text is on the disk less than 2 s after the last key press in the document test of `M2-DESIGN.md` Section 12.5. | e2e with the mock adapter |
| A5 | A file opens editable only if the check of Section 7.1 gives no problem. Else the file opens read-only and the editor shows the reason. | Unit and e2e |
| A6 | Before the first save of a file that is not in canonical form, the application takes a snapshot. The status bar tells the user about the canonical form. | Unit and e2e |
| A7 | A change from a different program to an open file with no unsaved edits loads the new text. The cursor stays near its place. | e2e |
| A8 | A change from a different program to an open file with unsaved edits never overwrites a text. The conflict message gives "Load the new version" and "Keep my version". The history keeps both texts. | e2e |
| A9 | The `@` picker opens at `@` and with the two shortcuts. Each item inserts the correct atom. The picker does not open in an e-mail address, in code, in math or in a raw node. | e2e and unit |
| A10 | The spell check marks unknown words. It ignores atoms, code, math, raw nodes, attribute values, URLs and the words of the project dictionary. "Add to the project dictionary" writes `dictionary.txt`. | e2e and unit |
| A11 | The word counts agree with the rules of Section 8 for each fixture of the word count test. | Unit |
| A12 | The editor opens each file at the last place of the cursor, also after a restart. | e2e |
| A13 | Focus mode and dark mode start and stop with their commands and shortcuts. Esc stops focus mode. | e2e |
| A14 | Each editor function is a palette command. Each shortcut operates with Cmd on macOS and with Ctrl on Windows and Linux. | Unit and e2e |
| A15 | The script injection test of Section 13.3 passes. No script from a file or from the clipboard runs. | e2e |
| A16 | The document test opens in less than 1 s in the production build. The key press to the next frame is less than 16 ms (median) and less than 50 ms (95th percentile). | e2e speed test (Section 14) |
| A17 | The editor is in a separate chunk. The main chunk grows by less than 20 KB. | Build report |
| A18 | All new text is in the catalog and passes `npm run check:text`. The `@` picker is a listbox with `aria-activedescendant`. | Unit tests, ARIA checks in e2e |
| A19 | Copy, cut and paste in the editor keep each node, each mark and each attribute, also raw nodes and anchors (Section 6.4). A paste from a different program never makes a raw node, an anchor or an invalid node. A paste that the parse rules cannot read gives its plain text. | Unit (R3 to R6) and e2e |
| A20 | A restore of a snapshot, a kept recovered edit, a restore from the trash and a delete to the trash change an open file. The editor then follows the rules of Section 7.4. It loses no text. | e2e |

## 3. Lead decisions and results

| ID | Decision | Result in this design |
|---|---|---|
| LD1 | Tiptap 3.35.2 with only MIT packages. KaTeX 0.19.1 with `trust: false`, strict mode and limits. The editor schema must be equal to the core schema. A unit test compares the two schemas. | The Tiptap option `schemaSpec` takes the core spec without a change (Section 6.2). E1 and R1 found no difference. Each local attribute needs `rendered: false` (R2). The packages are in Section 6.1. KaTeX options: Section 6.3, E5 and R7. |
| LD2 | Never remove text. Raw nodes are read-only text. A file opens editable only if the check is good. A snapshot comes before the first save of a file that changes form. A warning for the cases of `M2-DESIGN.md` O12. | Section 7.1, 7.6 and 5.6. The open also checks the ProseMirror mapping (OP7b). The snapshot contains the exact text that the save replaces (`take_snapshot_with_text`). The detection is a set of rules with a measured test (E8). |
| LD3 | Parse and write in a Web Worker with a measured time limit. After the limit, the file opens read-only as plain text. Load ProseMirror JSON with the core loader. | The worker protocol and the limits are in Section 7.9. The limit is 2,000 ms (E3). The depth limit is 100 (E2). Two workers: one for the open files, one for the label index. |
| LD4 | Autosave only through the M1 store with the hash condition. `record_edit` at most one time in 500 ms. Text on the disk less than 2 s after the last key. Conflict rules with no overwrite. | Section 7.2 to 7.5. One new backend command keeps an exact text in the history with the new snapshot kinds `before-save` and `before-load` (Section 15.1). |
| LD5 | The frame of the `@` picker. | Section 5.8. |
| LD6 | An offline spell check that ignores atoms and that operates in the Playwright browser build. Compare spellbook with the spell check of the WebView. | spellbook 0.4.2 in the backend (Section 10). The WebView spell check is off. E6, E7 and R8 give the evidence. The dictionaries alone mark 20% of the words of a Methods text. Thus the built-in word list and rule SP7b are necessary. |
| LD7 | Open each file at the last place. Keep the state on the computer, not in the project. | The new file `editor-state.json` in the application data folder (Section 11). |
| LD8 | Focus mode and dark mode. Commands and shortcuts with Cmd and Ctrl. | Section 5.7 and Section 12. |
| LD9 | The editor edits all sections of `panelscribe.yaml` and the Result text. | Section 5.1 and 5.2. The navigator shows the sections of the project file (Section 5.11). |
| LD10 | Strict CSP, no live HTML from files, links do not navigate, safe paste, no network images, KaTeX `trust: false`, a script injection test. Examine `freezePrototype` again. | Section 13. `freezePrototype` becomes `true` (E9). |
| LD11 | Open the document test in less than 1 s. Key to next paint less than 16 ms (median) and less than 50 ms (95th percentile). Autosave serialization in the worker. | Section 14. The budget needs `content-visibility: auto` on the top-level blocks (E4). |
| LD12 | The editor in a separate chunk. Report the chunk sizes. | Three lazy chunks: the editor, KaTeX and the worker (Section 14.3). |

## 4. Experiments

### 4.1 E1: the editor schema

The script `tiptap/schema-spec.mjs` makes a Tiptap schema with the option `schemaSpec: proseMirrorSchemaSpec` and the local extensions. The script `tiptap/compare.mjs` compares each node type and each mark type with the core schema.

- The node order and the mark order are the same as in the core schema.
- The script compared all structural fields, the attribute names, the defaults and the `validate` functions. It also compared the mark ranks and `excludes` for each pair of marks. It found no difference.
- The editor schema adds only the fields `parseDOM`, `toDOM` and `toText`. These fields do not change the documents that the schema accepts.
- The script `tiptap/load-fixtures.mjs` loads the ProseMirror JSON of each of the 644 Markdown fixtures with the editor schema and with the core schema. The core loader (`nodeFromJson`, `checkNode`) accepted all 644 documents. `toJSON()` gave the same JSON for each fixture, and the writer gave the same text.

How `schemaSpec` operates (Tiptap 3.35.2, function `getSchemaByResolvedExtensions`): the external spec gives the structure. The local extensions give the parse rules, the render rules, the commands and the plugins. The structure is `content`, `marks`, `group`, `inline`, `atom`, `selectable`, `draggable`, `code`, `whitespace`, `defining`, `isolating` and `attrs` for a node. For a mark, it is `inclusive`, `excludes`, `group`, `spanning` and `code`. The node order and the mark order follow the external spec. Tiptap stops with an error if a node or a mark has no local extension. It also stops if a local extension has no node or mark in the spec.

### 4.2 E2: open and save in Chromium

The scratch page `tiptap/page/` has the editor, the worker and the production CSP. The page opens the document test of `M2-DESIGN.md` Section 12.5 (117,243 characters). Five runs:

| Step | Time (ms) |
|---|---|
| Worker: read the file (parse) | 34 to 70 |
| Worker: write with the check | 60 to 103 |
| Worker: map to ProseMirror JSON | 1 to 8 |
| Main thread: `nodeFromJson` and `checkNode` with the editor schema | 0.8 to 4.8 |
| Main thread: new editor state in the view | 1.6 to 165 (165 is the first run) |
| From the request to the next frame | 373 (first run), then 106 to 153 |

The view has 5,019 DOM elements. The save of the same document took 54 to 104 ms. Of this time, `toJSON` took 0.2 to 0.6 ms on the main thread. The worker did the rest.

Deep documents (nested block quotes, each with a paragraph):

| Depth | `EditorView` | `toJSON` | `structuredClone` | `textContent` |
|---|---|---|---|---|
| 1,000 | good | good | good | good |
| 2,000 | stack overflow | good | good | good |
| 3,000 | stack overflow | stack overflow | stack overflow | good |
| 5,000 | stack overflow | stack overflow | stack overflow | stack overflow |

In the worker, `postMessage` of the JSON of 10,000 nested block quotes (`> ` repeated) stopped with a stack overflow. Thus the worker must check the depth before it sends the JSON (Section 7.9).

### 4.3 E3: parse time in the worker

| Input (characters) | Parse (ms), 3 runs | Full open in the worker (ms) |
|---|---|---|
| Document test (117,243) | 92, 37, 35 | 116 |
| `=` and LF (20,000) | 1,574, 1,455, 1,407 | 1,643 |
| `*a` (20,000) | 2,228, 1,436, 1,415 | 2,911 |
| `*_` (20,000) | 2,434, 3,992, 3,118 | 2,066 |
| `[x](` (20,000) | 93, 90, 78 | 672 |
| `> ` (20,000) | 102, 120, 126 | stopped: stack overflow in `postMessage` |
| `[a]{` (20,000) | 70, 768, 70 | 181 |
| `=` and LF (40,000) | 5,705, 5,724, 6,019 | 6,291 |

The M2b pathological inputs take 400 ms or less (M2B-DESIGN.md Section 12.4). The slow inputs of `M2-DESIGN.md` O13 take 1.4 s to 6 s. They are not manuscript text.

Two problems came from the worker experiment:

- The browser build of the package `decode-named-character-reference` (a dependency of micromark) runs `document.createElement('i')` when the module loads, and decodes with `innerHTML`. A worker has no `document`. Thus the worker stopped with `document is not defined`. The package has a `worker` export condition that uses a table (`character-entities`, 37,342 bytes of source). The fix is an alias in `vite.config.ts` (rule S12 of Section 13.1). The alias also removes the `innerHTML` call from the main thread.
- Tiptap adds a `<style>` element when the option `injectCSS` is `true` (the default). The production CSP blocks it (`style-src-elem`). The editor sets `injectCSS: false` and puts the ProseMirror base styles in its own CSS file.

### 4.4 E4: key latency

The page measures the time from the `timeStamp` of each `keydown` event to the first `requestAnimationFrame` callback after it, plus one `MessageChannel` message. This is the time to the next frame. Playwright types 300 characters with 25 ms between keys.

| Case | Median (ms) | 95th percentile (ms) | Main thread work for each key (ms) |
|---|---|---|---|
| `<textarea>` | 2.5 | 17.7 | not measured |
| Editor, empty text | 3.7 | 17.6 | 3.4 |
| Editor, document test, cursor in the middle | 13.0 | 23.8 | 15.5 |
| Editor, document test, cursor at the start | 13.0 | 25.2 | 15.5 |
| As above, with `content-visibility: auto` on each top-level block | 5.3 | 18.9 | 4.9 |
| As above, cursor at the start | 5.7 | 19.0 | 4.9 |

A Chromium trace of the document test showed the cost of the browser for each key: `TypingCommand::InsertText` 6.2 ms and `Paint` 6.5 ms. The JavaScript of ProseMirror and Tiptap took 1.3 ms. With `content-visibility: auto`, the browser skips the layout and the paint of the blocks outside the screen. The work for each key fell from 15.5 ms to 4.9 ms.

The Event Timing API gave a duration of 16 ms (median) in all cases, also for the `<textarea>`. The API rounds to 8 ms and includes the wait for the frame. Thus it cannot measure the cost of the editor. Section 14 uses the measurement of this experiment.

### 4.5 E5: KaTeX 0.19.1 under the production CSP

| Input | Result with `trust: false` |
|---|---|
| `\href{javascript:...}{x}`, `\href{https://...}{x}`, `\url{...}` | Text. No `href` in the output. |
| `\includegraphics{https://...}` | Text. No `<img>` in the output. No request. |
| `\htmlClass`, `\htmlStyle`, `\htmlId`, `\htmlData` | Error in strict mode. Text with `strict: 'ignore'`. |
| `\rule{1000em}{1000em}` | The size stops at `maxSize`. |
| `\def\a{\a}\a` and a macro with 1,000 expansions | Error "Too many expansions" with `maxExpand: 200`. |
| `\text{é ü}`, `é` in math | Good. In strict mode, `é` in math is an error (`unicodeTextInMathMode`). |
| `\frac{a` | Parse error. |

- KaTeX sets the inline styles with the CSSOM (`element.style`). The CSP permits this. The production CSP reported no violation for good input.
- With `throwOnError: false`, KaTeX shows an error with `setAttribute('style', ...)`. The CSP blocked it 3 times (`style-src-attr`). Thus the editor uses `throwOnError: true`, catches the error and shows its own error view.
- 70 formulas took 29 ms (0.4 ms each).
- No request went outside the page.
- (correction) R7 (Section 4.10) found that `maxExpand: 200` refuses real formulas. Section 6.3 uses 1,000.

### 4.6 E6: the spell check of the WebView

- Headless Chromium of Playwright shows no spelling marks for "Teh cells recieve".
- Chromium with a window (Xvfb) showed no marks. It tried to download dictionaries from Google servers (`redirector.gvt1.com` and `www.google.com`). The network of the container blocked the requests.
- JavaScript cannot read the result of the spell check of a WebView. A test cannot see the marks, except in a screenshot.
- The WebViews of Tauri use different spell checkers: WKWebView uses the macOS spell checker, WebView2 uses the Windows spell checker, and WebKitGTK uses Enchant. "Add to dictionary" adds the word to the dictionary of the operating system, not to the project. PLAN.md Section 8 says that the WKWebView spell check possibly does not operate (UNVERIFIED).

### 4.7 E7: spellbook 0.4.2

A scratch Rust program (`spell/`) used spellbook 0.4.2 with the dictionaries of the npm packages `dictionary-en` 4.0.0 (`en_US`) and `dictionary-en-gb` 3.0.0 (`en_GB-ise`). Release build:

| Step | en_US | en_GB |
|---|---|---|
| Load the dictionary | 10.0 ms | 8.1 ms |
| 20,000 checks of known words | 1.1 ms | 0.9 ms |
| 1,000 checks of unknown words | 0.24 ms | 0.24 ms |
| Suggestions for one word | 6.5 to 32.5 ms | 6.8 to 33.2 ms |

- Good suggestions: "teh" gives "the", "recieve" gives "receive", "occured" gives "occurred", "neccessary" gives "necessary", "phosphorilation" gives "phosphorylation", "mitochondira" gives "mitochondria".
- en_US marks "tumour", "colour", "organisation" and "analyse". en_GB marks "tumor", "color", "organization" and "analyze". en_GB is the "-ise" variant.
- Both dictionaries mark these correct words: immunohistochemistry, CRISPR, Cas9, qPCR, xenograft, vivo, vitro, et, al and Kaplan. They also mark covariates, heterozygous, homozygous, siRNA, upregulated, downregulated, naïve, café and COVID-19. The dictionaries have no accents ("--accents=strip").
- `Dictionary::add` adds a word for the session.
- The crate has two dependencies: `hashbrown` 0.17.2 (MIT OR Apache-2.0) and `foldhash` 0.2.0 (Zlib). Both are in `Cargo.lock` already. spellbook is MPL-2.0. The licence check permits all three.

The licence of the dictionaries: the file `license` of both packages is the SCOWL notice set. It contains the permission notices of Kevin Atkinson and the Ispell licence of Geoff Kuenning. The Ispell licence is a BSD licence with a clause about modified versions. The file also contains the WordNet 1.6 licence and the UKACD notice. The UKACD notice asks for a visible copyright notice and a verbatim copy of its text.

The npm field `license` is `(MIT AND BSD)`. This is not a valid SPDX expression, and the file contains no MIT text. Section 10.6 gives the rules. This is not legal advice.

### 4.8 E8: detection of the cases of `M2-DESIGN.md` O12

The script `o12/o12.mjs` compares the canonical text with the source text of each fixture. Of 644 fixtures, 39 have the tag `pandoc-changes`, and the canonical text of all 39 is different from the source. 264 fixtures change at the first save.

| Detector | Found | False | Missed |
|---|---|---|---|
| The canonical text has a new escape of any punctuation character | 22 | 64 | 17 |
| The canonical text has a new escape of `*` or `_` | 10 | 1 | 29 |

A text comparison is not sufficient. Section 5.6 gives a set of rules, one for each row of `M2-DESIGN.md` Section 8.2 and `M2B-DESIGN.md` Section 7.8 with "Yes".

### 4.9 E9 and E10: frozen prototype and paste

E9 ran the scratch page with `Object.freeze(Object.prototype)` before all other modules. This is the script of the Tauri option `freezePrototype` (`tauri` 2.13.1, `scripts/freeze_prototype.js`). The open, the typing, undo, the save, KaTeX and the paste operated with no error.

E10 pasted HTML into the editor with a synthetic `paste` event:

| Pasted HTML | Result |
|---|---|
| `<img src=x onerror=...>`, `<svg onload=...>` | No handler ran. The image did not go into the document. Chromium reported a `script-src-attr` violation. |
| `<script>` | Removed. No violation. |
| `<a href="javascript:...">link</a>` | The text "link" with no link. |
| `<iframe src=...>` | Removed. |
| `<p style="color:red">` | The paragraph with no style. Chromium reported a `style-src-attr` violation. |

ProseMirror parses pasted HTML in a separate document (`document.implementation.createHTMLDocument`). Such a document runs no scripts and loads no images. Chromium checks the CSP when it parses the attributes, and reports the violations. These reports are not a risk. Section 13.3 gives the rule for the test.

### 4.10 Review experiments R1 to R11

The design review used the extension set of Section 6.3 (`schema/extensions.mjs`), not StarterKit. The page `page/` has this set and the production CSP. The page `perf/` is the page of E4 with spelling marks.

| ID | Experiment | Result | Correction |
|---|---|---|---|
| R1 | Compare the schema of the extension set of Section 6.3 with the core schema (`schema/compare.mjs`). | No difference in the structure, the attributes or the order. | None. E1 used StarterKit and Link, not this set. R1 confirms E1. |
| R2 | Render the documents of R1 in a view. | 24 core attributes have no local declaration. Tiptap gives such an attribute `rendered: true`. The DOM got `<h1 attributes="[object Object]">` and `<span href="https://example.org" title="T" class="ps-link">`. | Rule of Section 6.2: each local attribute has `rendered: false`. |
| R3 | Copy and cut a selection that contains a raw node, an anchor or a comment anchor. | `TypeError: this.nodes[e.type.name] is not a function` in `DOMSerializer`. The copy was empty. The cut removed nothing. With render rules, the plain text had no formulas and no raw text. | Each node has a render rule and a `renderText` function. An internal clipboard keeps all nodes (Section 6.4). |
| R4 | Paste the plain text ``a *b* c **d** `e` ``. | Italic, bold and code. The paste rules of Bold, Italic and Code operate because `enablePasteRules` is `true` by default. Each line end gave a new paragraph. | `enablePasteRules: false`. A plain text parser (Section 6.4). |
| R5 | Paste `<ol start="abc">`, `<ol start="-3">` and `<h2 attributes="x">`. | An uncaught `RangeError` from the attribute check of the schema. Nothing went into the document. | Each parse rule checks its attributes. A paste that stops with an error gives the plain text (Section 6.4). |
| R6 | Paste a table with `colspan="2"` and a table with rows of different lengths (`schema/table.mjs`). | The node was valid. The save stopped with `ProseMirrorMapError` ("A pipe table cell cannot span"). Rows of different lengths stopped the writer with `MarkdownTreeError`. | Guard G10 (Section 6.7). SV10 includes `ProseMirrorMapError`. |
| R7 | KaTeX with real formulas (`katex/expand.mjs`). | `maxExpand: 200` refused 60 relations with `\le` and `\ne` and 120 `\dots`. `maxExpand: 1000` rendered them in 20 ms and 4 ms. `\def\a{\a}\a` stopped at both limits in 1 ms. 5,000 nested braces gave a `RangeError`. A formula of 16,889 characters took 155 ms. | `maxExpand: 1000`, a length limit of 4,000 characters, and a catch of all errors (Section 6.3). |
| R8 | spellbook on a Methods text of 347 words (`spell/text.txt`). | Of 225 words to check, en_US marked 48 and en_GB marked 46 (20%). Section 10.1 gives the words. | Rule SP7b, single words in the list, and a list size with a measured target (Section 10). |
| R9 | The 33 M1 e2e tests with `Object.freeze(Object.prototype)` before all modules (`freeze/`). | 33 passed in 11.9 s. | None. The tests confirm Section 13.2. |
| R10 | Key latency of E4 with 1,643 spelling marks as decorations (`perf/e4.cjs`). | Median 5.9 ms, 95th percentile 19.2 ms, main thread work 6.1 ms for each key. With no marks: 5.9 ms, 18.2 ms and 5.9 ms. | None. The numbers confirm E4 and the budgets. |
| R11 | Read the source of `@tiptap/core` 3.35.2 (`createNodeFromContent`). | `setContent` and `insertContent` with invalid JSON write a warning and give an empty document. | Rule S16 (Section 13.1). |

The review also found errors in the data flow with no experiment. Section 7 gives the corrections. Each correction has the mark "(correction)".

## 5. User interface

### 5.1 Section screen

The section screen has three columns in the work area: the outline, the text column and the context panel "In this section". The navigator and the Inspector stay as in M1.

```
+- Methods -------------------------------- 2,100 w . Saved . Ctrl+K -+
| OUTLINE           |                                  | IN THIS SECTION |
| Methods    2,100  |  ## Flow cytometry               | Cited: 2        |
|   Mice       310  |                                  |  smith2020      |
|   Treatment  280  |  We stained the cells with the   |  lee2021        |
| > Flow cyt.  640  |  antibodies in @tab:cohort and   | Figures:        |
|   Statistics 190  |  gated them as in @fig:growth.a. |  fig:growth.a   |
|                   |  (one centred column, 70 chars)  | Tables:         |
|                   |                                  |  tab:cohort     |
+-------------------+----------------------------------+-----------------+
| Saved . 2,100 words . English (US) . Problems: 0                       |
+------------------------------------------------------------------------+
```

- **Title.** The `h1` of the screen is the section name: the navigator label for a known ID (`nav.abstract` and the others), else the ID.
- **Outline** (left, 13rem). The first row is the section with its total word count. Each heading of the text is a row, with an indentation for its level. Each row shows the words of its part (Section 8.3). `>` marks the part that contains the cursor. A click on a row, or Enter, moves the cursor to the heading and scrolls it to the top. The outline is a `nav` element with a list of links.
- **Text column** (centre). The column has a maximum width of 70 characters (`max-width: 70ch`) and is in the centre of the free space. The editor element is a `div` with `role="textbox"`, `aria-multiline="true"` and `aria-label` from `editor.label` (ProseMirror sets `contenteditable`). The label has the name of the section, for example "Text of Introduction".
- **Context panel** (right, 16rem). Section 9 gives the content.
- **Narrow window.** If the work area is narrower than 60rem, the context panel closes. The command "Show or hide the context panel" opens it over the text. If the work area is narrower than 45rem, the outline also closes. The command "Show or hide the outline" opens it.
- **Empty file.** A file with no text shows the placeholder `editor.placeholder` ("Type the text of this section.") in the text column. The placeholder is not text of the file.
- **Missing file.** A section of `panelscribe.yaml` with no file shows `editor.file_missing` and the button "Make the file". The button writes an empty file with the condition `absent`.

### 5.2 Result text pane

The Result screen (`ResultView`) keeps the front matter data of M1 at the top. Under it, the pane "Text" shows the editor for the body of `results/<id>.md`. The pane has the outline and the context panel in a smaller form. The outline is a list over the text. The context panel is under the text.

- The editor of the pane edits only the body. The content of the front matter does not change (Section 7.2, rule SV6).
- The same component (`SectionEditor`) edits a section and a Result text. The prop `layout` is `'screen'` or `'pane'`. M4 can put the component with `layout: 'pane'` in a pane of the Figure Workspace.
- The context panel of a Result shows the to-do list of the front matter (`todo`), read-only. The legends are not in M3.

### 5.3 Status bar

The status bar of M1 gets new items on the left side, in this order:

| Item | Text (examples) | Notes |
|---|---|---|
| Save state | "Saved", "Not saved", "Saving", "Cannot save", "Conflict" | `aria-live="polite"`. It replaces `statusbar.save_placeholder`. A click on "Cannot save" or "Conflict" moves the focus to the message of the editor. |
| Words | "2,100 words" | The word count of the open file (Section 8). |
| Spelling language | "English (US)" | A click opens the command "Change the spelling language". |
| Form note | "Panelscribe will save this file in its standard form." | Only for a file that is not in canonical form, before its first save (Section 7.6). |
| Read-only | "Read-only: {reason}" | Only for a read-only file (Section 5.4). |

The status bar does not show a message for each save. "Saved" stays until the next change. This keeps the interface calm.

### 5.4 Read-only state

A read-only file shows a bar over the text. The bar has the reason and, if possible, one action. The text column shows the text in the editor with `editable: false`, or as plain text in a `pre` element.

| Reason | Bar text (summary) | View | Action |
|---|---|---|---|
| `session` | The project is open read-only. The M1 reason follows. | Editor | none |
| `check` | Panelscribe cannot write this file again with no change of meaning. The problems are in the Problems tab. This reason also applies when the editor form of the file does not give the same text again (OP7b). | Plain text | "Show the problems" |
| `timeLimit` | The text is too complex. Panelscribe stopped the read after 2 seconds. | Plain text | none |
| `tooDeep` | The text has more than 100 levels of lists, quotes or divs. | Plain text | none |
| `tooLarge` | The file is larger than 5 MB. | Plain text | none |
| `worker` | Panelscribe cannot read the file. The error follows. | Plain text | "Try again" |
| `frontMatter` | The front matter of the Result has no closing line. | Plain text | none |
| `exportChange` | The first save changes how Pandoc reads this file (Section 5.6). | Editor | "Edit the file", "Show the places" |
| `missing` | The file is not on the disk. | none | "Make the file" |
| `readFailed` | Panelscribe cannot read the file from the disk. The error follows. | none | "Try again" |

The plain text view uses `textContent`. It never uses `innerHTML`. The problem list gets one problem for each reason, with the code `editor.<reason>` and the file path. For `check`, it also gets the problems of `checkMarkdownTree` with their positions.

### 5.5 Conflict message

A conflict occurs when a different program changes an open file that has unsaved edits (Section 7.5). The editor shows a message over the text. The message is a `role="alert"` region:

```
+--------------------------------------------------------------------------+
| A different program changed this file. Panelscribe did not save your    |
| changes. The recovery log keeps your changes. Each action keeps the two  |
| versions in the history.                                                 |
|  [ Load the new version ]   [ Keep my version ]   [ Compare ]            |
+--------------------------------------------------------------------------+
```

- **Load the new version.** The history keeps the text of the user (new command `take_snapshot_with_text`). Then the editor loads the text on the disk. The cursor stays near its place.
- **Keep my version.** The history keeps the text on the disk (`take_snapshot_with_text` with the kind `before-save`, the disk text and its hash). Then the editor writes the text of the user with the same hash as the condition. (correction) The first design used `take_snapshot` with the kind `auto`. That command can skip the file (`skippedFiles`), and it reads the disk again. Thus it can keep a different version from the version that the save replaces.
- **Compare.** A read-only dialog shows the two texts side by side as plain text, with the changed paragraphs marked. The dialog has the same two buttons. The compare uses a line comparison of the two canonical texts in the worker.
- Until the user decides, the editor stays editable, the autosave stops, and `record_edit` continues. The status bar shows "Conflict".
- If the file on the disk changes again, the message stays. The next decision uses the newest hash.
- If the file is removed, the message says "A different program removed this file". The actions are "Make the file again with my version" and "Close the file". The history keeps the text of the user before the close (`take_snapshot_with_text` with the kind `before-load`). Then the file has the state `missing`.
- (correction) A different program can make the removed file again while the message shows. Then the editor compares the new file with the text of the user. The same text makes the file clean. A different text gives the conflict message of a changed file, with the new hash.

### 5.6 The export change warning (`M2-DESIGN.md` O12)

Some files change their Pandoc reading at the first save (`M2-DESIGN.md` Section 8.2 and `M2B-DESIGN.md` Section 7.8, rows with "Yes"). The export of such a file changes after the first save. The editor finds these files with the function `findExportChanges` (Section 15.5) when it opens a file that is not in canonical form.

If the function gives one or more places, the file opens with the reason `exportChange`. The editor shows the text, but no edit is possible. The bar says: "The first save changes how Pandoc reads this file in 3 places. Panelscribe takes a snapshot first." The bar has two actions:

- **Show the places.** The problem list gets one warning for each place, with the rule and the position. A click on a warning selects the place in the text.
- **Edit the file.** The file becomes editable. The decision is for this file in this session.

The rules of `findExportChanges` are in Section 15.5. Limits of the detection:

- The rules find the known cases of the two tables. They cannot find a difference that nobody knows.
- The test of Section 16.1 needs a place for each of the 39 fixtures with the tag `pandoc-changes`. The other fixtures can give a maximum of 10 false places.
- M7 can add an exact check: Pandoc reads the old text and the canonical text, and the export check compares the results (open issue O1).

### 5.7 Focus mode and dark mode

**Focus mode** hides the navigator, the outline, the context panel, the Inspector, the top bar and the status bar. The text column stays in the centre. (correction) Each paragraph that does not contain the cursor has the muted text colour (`--text-muted`). The current paragraph has the normal text colour. The first design used an opacity of 0.45, which gave a contrast under 4.5:1. A paragraph is a top-level block, or a list item or table cell that contains the cursor.

- The command "Start or stop focus mode" and its shortcut (Section 12) start and stop focus mode. Esc stops focus mode if no popup is open.
- A hidden live region says "Focus mode is on. Push Esc to stop." when focus mode starts.
- The `@` picker, the spelling menu and the conflict message also show in focus mode. A conflict or an error stops focus mode.
- Focus mode uses the class `focus-mode` on the `.shell` element. The dim effect uses one CSS rule with `:not(.is-current)`. A small ProseMirror plugin sets the class `is-current` with a decoration.
- `prefers-reduced-motion` stops the colour transition.

**Dark mode** uses `apps/desktop/src/theme/colour-mode.ts` with no change to the mode logic. The editor colours, the atom colours, the spelling mark and the KaTeX colour use CSS custom properties. The two modes give them values. KaTeX uses `currentColor`. A contrast test checks 4.5:1 for text and 3:1 for the atom borders and the spelling mark in both modes.

### 5.8 The `@` picker

```
 ... as in @gro|
            +--------------------------------------------------+
            | FIGURES AND PANELS                               |
            | > fig:growth        Figure  Tumour growth         |
            |   fig:growth.a      Panel a of fig:growth         |
            |   fig:growth-model2 Figure  Growth model          |
            | TABLES                                           |
            |   tab:cohort        Table  Cohort data            |
            | LITERATURE                                       |
            |   growth2020        Smith 2020. Tumour growth...  |
            | Enter: insert   Shift+Enter: insert and add more  |
            +--------------------------------------------------+
```

**Open.** These actions open the picker at the cursor:

- The user types `@` in text after a space, at the start of a paragraph, or after one of `([{"'` and the opening quotation marks. The picker does not open after a letter, a digit, `.`, `_` or `-`, thus not in an e-mail address.
- The shortcut of "Insert a figure reference" (Ctrl+Shift+F, Cmd+Shift+F on macOS). The picker shows only the group "Figures and panels".
- The shortcut of "Insert a citation" (Ctrl+Shift+C, Cmd+Shift+C on macOS). The picker shows only the group "Literature".
- The picker never opens in a code span, a code block, math, a raw node, a link, an attribute value or in a read-only file.

**Typed text.** After `@`, the typed characters are the filter. They are normal text in the document until the user selects an item. Then the editor replaces `@` and the filter text with the atom in one transaction. Thus one undo step removes the atom and gives back `@` and the text. Esc closes the picker and keeps the typed text. A space as the first character, or a filter longer than 64 characters, closes the picker.

**Groups.** The groups are in this order:

| Group | Items | Data source |
|---|---|---|
| Figures and panels | `fig:<id>` for each figure, then `fig:<id>.<panel>` for each panel | The figures of the project model (`figure.yaml`), in story order, then Extended Data, then Supplementary |
| Tables | `tab:<id>` | The tables of the project model |
| Sections | Labels with the prefix `sec:` | `listLabels` of each Markdown file of the project |
| Other labels | Labels with the prefixes `eq:`, `box:`, `note:` and `vid:` | `listLabels` of each Markdown file |
| Literature | The citation keys | `references/references.lock.json` |

- **Order rule.** In the Introduction and in the Discussion, the group "Literature" comes first. In all other files, the order of the table applies.
- **Filter.** The filter ignores case. An item matches if its key, its title or (for literature) its first author or year contains the filter. Items whose key starts with the filter come first. In each group, the items keep their order. Each group shows a maximum of 50 items, then the row "Type more to see more items".
- **Labels in unused footnotes** (`inUnusedFootnote`) are not in the list. A label with an unknown prefix is not in the list.
- **Data.** The label index of the project updates when a Markdown file changes. The open file updates its labels at each save. A label that the user typed in the open file in the last second can be missing until the next save.

**Insert.**

- A reference (prefix `fig:`, `tab:` and the others) becomes a citation atom with one item, the kind `reference` and the mode `textual`. The written text is `@fig:growth.a`.
- A citation (literature) becomes a citation atom with one item, the kind `citation` and the mode `bracketed`. The written text is `[@smith2020]`.
- If the cursor is directly after a citation atom of the same kind and mode `bracketed`, the editor adds the item to that atom. The written text is then `[@a; @b]`.
- **Shift+Enter** inserts the item and keeps the picker open with an empty filter. The next item goes into the same atom. Use it to add more panels of one figure (`[@fig:growth.a; @fig:growth.b]`). For a textual reference, Shift+Enter changes the atom to the mode `bracketed` when the second item comes.

**Keyboard.** Up and Down move the active item, also over group boundaries. Home and End go to the first and the last item. Page Up and Page Down move by 10 items. Enter inserts. Shift+Enter inserts and keeps the picker open. Tab inserts like Enter. Esc closes. The text cursor stays in the editor all the time.

**ARIA.** The editor element gets `aria-controls` with the ID of the listbox, `aria-autocomplete="list"` and `aria-activedescendant` with the ID of the active option. (correction) ARIA 1.2 does not permit `aria-expanded` on the role `textbox`, thus the editor does not set it. Each editor has its own listbox ID (`ps-picker-listbox-<number>`), and each option ID starts with the listbox ID. Thus two editors on one screen (M4) do not refer to the list of the other editor. The popup is `role="listbox"` with `aria-label` from `picker.label`. Each group is `role="group"` with `aria-labelledby` on its heading. Each item is `role="option"` with `aria-selected` on the active item. A hidden live region says the number of items after each filter change ("12 items").

**Position.** The popup is under the cursor. If the space under the cursor is too small, it goes over the cursor. The popup is a child of the editor container, with no portal. Its maximum height is 20rem, with a scroll bar. (correction) The position uses the visible part of the window (`placePopup`). The popup stays in the window at the last visible line and at the right side of a narrow window. The work area does not scroll to the side.

### 5.9 Atoms and marks

Atoms are inline nodes that the user cannot edit character by character. The editor shows each atom as a chip with a border. Arrow keys move over an atom as one character. Backspace and Delete remove an atom as one character. Undo gives it back.

| Node or mark | Display | Edit |
|---|---|---|
| `citation` (kind `reference`) | Chip with the keys: `fig:growth.a`. M5 shows the label ("Fig. 1a"). | Enter or a double click on the selected chip opens the citation editor. It has one row for each item (key, prefix, suffix, `-@`), and the mode. |
| `citation` (kind `citation`) | Chip with the keys: `[smith2020; lee2021]`. An unknown key has a wavy underline and a problem. | As above. |
| `inlineMath` | KaTeX output in a chip. A KaTeX error shows the TeX source in the error colour with a warning icon. | Enter or a double click opens a one-line TeX field over the chip with a live KaTeX preview. Enter applies, Esc cancels. |
| `displayMath` | KaTeX output in display mode, in a block-like chip, and the label (`eq:model`) at the right. | As for `inlineMath`, with a multi-line field. The label field edits `attributes.id`. |
| `footnoteReference` | A superscript number chip. M3 numbers the notes in order of the first reference. (correction) ARIA 1.2 does not permit a name on the role of `<sup>`. Thus the accessible name ("Footnote 1") is on an inner element with the role `doc-noteref`. | A click moves the cursor to the definition. The command "Insert a footnote" adds a reference and a definition. |
| `footnoteDefinition` | A block at the end of the text with the number and a left border. | Normal text editing. |
| `rawInline`, `rawBlock` | The raw text in a monospace chip with the label "Raw" and the reason as a tooltip. (correction) The tooltip is a catalog text for each reason code (`atom.raw_kind.*`, for example "The text is an HTML block."). The user never sees the code. A code that the catalog does not know gives the general text "Raw text. Panelscribe keeps it with no change. Panelscribe cannot edit this type of text." | Read-only. Delete removes the whole node. Undo gives it back. |
| `spanAnchor` | A small anchor icon with the ID as the accessible name. | Read-only. Delete removes it. |
| `commentStart`, `commentEnd` | A small bracket icon. The comment text is in the tooltip and the accessible name. | Read-only. (correction) Backspace and Delete next to an anchor move the cursor over the anchor and remove no anchor. A selection that contains the two anchors removes the comment. Guard G5 stops the removal of one anchor only (Section 6.7). |
| `div` | A block with a left border and a label with the classes and the ID (`box:terms`, `.panel`). | The content is normal text. The command "Edit the attributes" edits the attributes. |
| `heading` with `attributes` | The heading text, then the ID as a small grey label (`sec:imaging`). | "Edit the attributes" edits the ID, the classes and `unnumbered`. |
| `codeBlock` | Monospace block with the language as a label. | Normal text editing. Tab inserts two spaces. |
| `table` | A table with borders. The header row is bold. | Cell text is normal text. Commands add and delete rows and columns (Section 12). |
| Mark `link` | Underlined text. (correction) The URL is in the status bar when the cursor is in the link, and in the dialog of "Open the link". The link has no `title` tooltip: the status bar and the dialog show the full URL (rule S3). | "Edit the link" opens a field for the URL. "Open the link" opens it in the browser (Section 13.1, S3). |
| Mark `span` | Classes `underline`, `ul` and `smallcaps` show as underline and small capitals. Other spans show a thin dotted underline. | "Edit the attributes" edits the attributes. A span with an ID cannot split (Section 6.7). |
| Mark `bold`, `italic`, `code` | Bold, italic and monospace. | Shortcuts and input rules (Section 6.3). |

The text of each chip comes from the attributes with `textContent`. Attribute values never go into `innerHTML`.

### 5.10 Toolbar

M3 has no toolbar. Each format function is a palette command with a shortcut. The input rules give the Markdown forms (`**`, `*`, `` ` ``, `#`, `-`, `1.`, `>`). A small toolbar uses space and makes the screen less calm. PLAN.md Section 3.3 shows no toolbar. A later milestone can add a selection menu if the users ask for one.

### 5.11 Navigator

The navigator shows the entries of the list `sections` of `panelscribe.yaml` in their order, between "Board" and "Extended Data". The entry `results` stays the Results item with the story. A known ID uses its navigator label (`nav.abstract` and the others). An unknown ID, for example `statements`, shows the ID. A section with no file shows a warning dot. The fixed items (Overview, Board, Extended Data, Supplementary, Tables, References, Export) stay. The type `SectionView` gets the kind `{ kind: 'section'; id: string }` for a section of the project file.

## 6. Editor schema

### 6.1 Packages

| Package | Version | Licence | Use |
|---|---|---|---|
| `@tiptap/core` | 3.35.2 | MIT | Editor, extensions, commands, input rules |
| `@tiptap/pm` | 3.35.2 | MIT | ProseMirror packages (one copy of `prosemirror-model` with the core) |
| `@tiptap/react` | 3.35.2 | MIT | `useEditor`, `EditorContent` |
| `@tiptap/extension-document`, `-text`, `-paragraph`, `-heading`, `-blockquote`, `-bold`, `-italic`, `-code`, `-code-block`, `-hard-break`, `-horizontal-rule` | 3.35.2 | MIT | Commands, shortcuts and input rules of the standard nodes and marks |
| `@tiptap/extension-list` | 3.35.2 | MIT | Bullet list, ordered list, list item, list keymap |
| `@tiptap/extension-table` | 3.35.2 | MIT | Table, row, header cell, cell and their commands |
| `@tiptap/extensions` | 3.35.2 | MIT | `UndoRedo`, `Gapcursor`, `Dropcursor`, `Placeholder` |
| `katex` | 0.19.1 | MIT | Math display |

These packages are not in M3:

- `@tiptap/starter-kit`: it adds strike, underline, link and the trailing node. The core schema has no strike and no underline mark. The trailing node changes the document at the open.
- `@tiptap/extension-link`: it adds `linkifyjs` and attributes that the core schema does not have. Part A writes the link mark.
- `@tiptap/extension-mathematics`: its peer dependency is `katex` `^0.16.4 || ^0.17 || ^0.18`. KaTeX 0.19.1 is outside this range.
- `@tiptap/suggestion`: it needs `@floating-ui/dom`. Part A writes a small plugin for the `@` trigger.
- Tiptap Pro and cloud packages.

`@tiptap/react` has the optional dependencies `@tiptap/extension-bubble-menu` and `@tiptap/extension-floating-menu`, which bring `@floating-ui/dom` (MIT). npm installs them, but the editor does not import them. The build does not include them.

### 6.2 The schema rule

- The editor uses the Tiptap option `schemaSpec: proseMirrorSchemaSpec` from `@panelscribe/core`, with no change. Thus the editor schema has the structure of the core schema.
- Each node type and each mark type of the core schema has exactly one local extension with the same name. Tiptap gives an error for a missing or an extra extension.
- The function `addAttributes()` of each local extension declares each attribute of the core spec, also when a Tiptap extension does not have it. The `default` and `validate` values come from the core spec.
- Each local attribute has `rendered: false`. (correction) Tiptap gives `rendered: true` to an attribute with no local declaration (R2). Then the DOM gets the attribute value as text, for example `href` on a span, or `attributes="[object Object]"`. The `renderHTML` function of each node and each mark writes the DOM attributes itself. Data for the clipboard goes only into `data-ps-*` attributes (Section 6.4).
- Each `parseHTML` function of an attribute gives a valid value or the default. It never gives a value that the `validate` function of the core refuses (R5).
- The local extensions do not set `group`, `content`, `marks`, `inline`, `atom`, `code`, `defining`, `isolating`, `excludes` or `inclusive`. `schemaSpec` replaces these fields. Thus the code shows no wrong values.
- The core spec of `span` and of `code` has no `inclusive` field. Thus both marks are inclusive: text typed at the end of a span or a code span gets the mark. (correction) `M2B-DESIGN.md` Section 11.3 gave this decision to M3. M3 keeps the ProseMirror default. The right arrow at the end of a code span moves out of the mark (the Tiptap `Code` extension has this function). A change needs a change of the core spec and of the schema test.
- The editor options are `injectCSS: false`, `enableContentCheck: false`, `emitContentError: false`, `enablePasteRules: false`, `content: null` and `editable` from the state of the file. The editor does not load content through the option `content`. It loads documents with the core loader (Section 7.1).
- (correction) `enablePasteRules: false` stops the paste rules of `Bold`, `Italic` and `Code`. With the default `true`, a paste of the plain text `a *b*` made italic text (R4). The input rules stay on.

### 6.3 Extensions

| Node or mark | Extension | Parse rules (paste) | Render | Node view | Shortcuts and input rules |
|---|---|---|---|---|---|
| `doc`, `text` | `Document`, `Text` | none | none | none | none |
| `paragraph` | `Paragraph` | `p` | `p` | none | `Mod-Alt-0` |
| `heading` | `Heading` (levels 1 to 6) | `h1` to `h6` | `h<level>`, the ID label as a decoration | none | `Mod-Alt-1` to `Mod-Alt-3`; `# ` to `###### ` |
| `blockquote` | `Blockquote` | `blockquote` | `blockquote` | none | `Mod-Shift-b`; `> ` |
| `div` | own | none | `div` with the class `ps-div` and a label decoration | none | none |
| `bulletList`, `orderedList`, `listItem` | `@tiptap/extension-list` | `ul`, `ol` (attribute `start`), `li` | `ul`, `ol`, `li` | none | `Mod-Shift-8`, `Mod-Shift-7`, Tab, Shift+Tab; `- `, `1. ` |
| `codeBlock` | `CodeBlock` | `pre` (text only, language from the class `language-*`) | `pre` and `code` | none | `Mod-Alt-c`; three backticks |
| `horizontalRule` | `HorizontalRule` | `hr` | `hr` | none | `***` and `---` at the start of an empty paragraph |
| `table`, `tableRow`, `tableHeader`, `tableCell` | `@tiptap/extension-table` with `resizable: false` | `table`, `tr`, `th`, `td` (text only, `colspan` and `rowspan` 1) | `table` with `tbody` | none | Tab and Shift+Tab move between cells |
| `footnoteDefinition` | own | none | `section` with the class `ps-note` | none | none |
| `rawBlock` | own | `pre[data-ps-clip]` with a valid token only (Section 6.4) | `pre` with the class `ps-raw` and the text | DOM node view: `pre` with `textContent` | none |
| `hardBreak` | `HardBreak` | `br` | `br` | none | Shift+Enter and Mod-Enter (the Tiptap default binds both). While the `@` picker is open, the picker takes Shift+Enter first. |
| `citation` | own | `span[data-ps-citation]` with a JSON value (Section 6.4) | `span` with `data-ps-citation` | DOM node view (chip) | none; the `@` picker |
| `inlineMath` | own | `span[data-ps-math]` | `span` | DOM node view with KaTeX | `$x$` input rule (Section 6.7) |
| `displayMath` | own | `span[data-ps-display-math]` | `span` | DOM node view with KaTeX | none |
| `footnoteReference` | own | none | `sup` | DOM node view | none |
| `rawInline` | own | `code[data-ps-clip]` with a valid token only | `code` with the class `ps-raw` and the text | DOM node view with `textContent` | none |
| `spanAnchor`, `commentStart`, `commentEnd` | own | `span[data-ps-clip]` with a valid token only | an empty `span` with the class `ps-anchor` | DOM node view | none |
| `link` | own | `a[href]` with an `http:`, `https:` or `mailto:` URL | `span` with the class `ps-link` and no `href` | none | none |
| `bold` | `Bold` | `strong`, `b`, `font-weight` 600 or more | `strong` | none | `Mod-b`; `**x**` |
| `code` | `Code` | `code` | `code` | none | `Mod-e`; `` `x` `` |
| `italic` | `Italic` | `em`, `i`, `font-style: italic` | `em` | none | `Mod-i`; `*x*` |
| `span` | own | none | `span` with the class `ps-span` and a safe class list (Section 13.1, S5) | none | none |

(correction) Each node type has a render rule, and each atom has a `renderText` function. A node type with no render rule stops the copy and the cut with a `TypeError` (R3). The render rules give no `href`, no `src` and no `style` attribute.

The node views are plain DOM node views, not React node views. The document test has 380 atoms: 300 citation groups, 70 math nodes and 10 footnote references. React node views would make the open and the typing slower. Each node view sets `contenteditable="false"` and `spellcheck="false"` on its root, and builds its content with `textContent` and `createElement`.

**KaTeX options.** `throwOnError: true`, `trust: false`, `maxSize: 20`, `maxExpand: 1000`, `output: 'htmlAndMathml'`, `displayMode` from the node. `strict` is a function: it gives `'error'` for the code `htmlExtension` and `'ignore'` for all other codes. Thus `\htmlClass` and the other HTML commands give an error, and Unicode text in math (`é`) operates as in Pandoc. The node view catches each error (not only `ParseError`) and shows the TeX source as text. A TeX source of more than 4,000 characters shows as text with no KaTeX call. KaTeX loads in its own chunk. A math node shows its TeX source until KaTeX is ready.

(correction) Results of R7 for these options:

- The first design had `maxExpand: 200`. KaTeX refused real formulas with this limit. With 1,000, `\def\a{\a}\a` and large expansions still stop in less than 6 ms.
- Nested braces stop with a `RangeError`, not a `ParseError`.
- A formula of 16,889 characters took 155 ms. The length limit keeps one formula below approximately 50 ms (a linear estimate).
- With `trust: false`, `\href`, `\url` and `\includegraphics` give no error. KaTeX shows the command name in red and makes no link and no image.

### 6.4 Copy and paste

**Copy.** The clipboard gets two forms:

- `text/html`: the render rules of the slice (ProseMirror `DOMSerializer`). Atoms carry their attributes as JSON in a `data-ps-*` attribute.
- `text/plain`: the text with the Markdown source of each atom (`renderText`): `@fig:growth.a`, `[@smith2020]`, `$x$`, and the value of a raw node. Anchors give no text. Marks are not in the plain text.

**Internal clipboard (correction).** A cut and a paste in Panelscribe must keep raw nodes, anchors and all attributes (R3).

- At each copy and each cut, the editor keeps the slice as ProseMirror JSON in memory with a random token (`crypto.randomUUID()`).
- The `text/html` form gets the token in the attribute `data-ps-clip` on each element of a raw node or an anchor.
- A paste that has the token of the last copy uses the kept slice. The editor loads it with `nodeFromJson` and `checkNode`, as in OP8.
- A paste with no valid token never makes a raw node, an anchor or a comment anchor.
- The token is not a secret. It only connects a paste to the last copy of the same session.

**Paste of HTML.** ProseMirror parses the HTML in a separate document with the parse rules of Section 6.3. Only these rules make nodes and marks. All other elements give only their text. Then the plugin `transformPasted` checks each node of the slice with `checkNode` and the validate functions. It also checks the JSON of each `data-ps-*` attribute. A node that does not agree becomes its text. Images, scripts, styles, frames, forms and event attributes never go into the document.

- ProseMirror reads the attribute `data-pm-slice` of pasted HTML. This attribute can name each node type of the schema as the context of the slice. Thus `transformPasted` checks the open start and the open end of the slice, not only its nodes.
- The parse rules check each attribute value in `getAttrs`. An attribute value that the core `validate` function refuses stops the parse with a `RangeError` (R5). The editor catches each error of the HTML paste and then pastes the `text/plain` form.
- A pasted table must be rectangular, and each cell must have `colspan` and `rowspan` 1. Else the table becomes paragraphs with the text of its cells (guard G10).
- (correction) Before the parse, the prop `transformPastedHTML` (`cleanPastedHtml`) reads the HTML in a `DOMParser` document. Under the production CSP, Chromium does not apply the style attributes of pasted HTML. Also, the parse in a detached document gives a CSP error for each style attribute. A `DOMParser` document gives no CSP error. The function removes the elements `style`, `link`, `script`, `meta`, `object`, `embed`, `iframe` and `template`. It reads each style attribute as text. A bold `font-weight` gives `strong`, and an italic `font-style` gives `em`. `font-weight: normal` on `b` (Google Docs) gives no mark. Then it removes the style attribute. The parse rules of `bold` and `italic` also read the style text, not `element.style`.
- (correction) Word writes a list as paragraphs with the style `mso-list`. The marker of each item is text in a span with the style `mso-list:Ignore`. `cleanPastedHtml` removes the markers and makes `ul` and `ol` elements. The level in `mso-list` gives the nesting. A marker with a number or a letter and `.` or `)` gives an ordered list, and a number other than 1 gives its start.
- (correction) The schema has no image, subscript and superscript. HTML can have an image, a media element, a subscript or a superscript. A paste of such HTML shows the status text `editor.paste.dropped`: "The pasted text had images, subscript or superscript. The editor does not keep them. Panelscribe pasted only the text."
- (correction) A table cell has one paragraph. A paste or a drop into a cell inserts only the inline content. The text blocks of the slice join with a space, and a line break becomes a space.

**Paste of plain text.** The editor pastes plain text as text with the function `clipboardTextParser`. A blank line starts a new paragraph. One line end becomes a space. (correction) The ProseMirror default makes a new paragraph for each line end (R4). The editor does not read Markdown syntax in pasted text. The command "Paste as Markdown" reads the clipboard text with the worker (`parseMarkdown`, then the mapper). The main thread loads the result with `nodeFromJson` and `checkNode`, and checks the depth (G9). Then it inserts the result at the place of the cursor at the time of the command. A clipboard text larger than 1 MB is pasted as plain text only.

**Drop.** A drop of HTML or text follows the paste rules. A drop in the same editor moves the slice with its JSON (the ProseMirror default). A drop of files does nothing in M3. M4 adds a drop handler for figure files (Section 17.3). (correction) The window configuration has no `dragDropEnabled` key, thus Tauri uses the value `true`. On Windows, Tauri then replaces the drop handler of WebView2, and a drop from a different program does not get to the page. The decision is open issue O18.

### 6.5 The schema test

The unit test `apps/desktop/test/editor/schema.test.ts` (part A) makes the editor schema with all extensions, as the editor does. Then it compares it with `createProseMirrorSchema()`:

1. The names and the order of the node types and of the mark types.
2. For each node type: `content`, `marks`, `group`, `inline`, `atom`, `selectable`, `draggable`, `code`, `whitespace`, `definingAsContext`, `definingForContent`, `defining`, `isolating`, `linebreakReplacement`, `tableRole` and `leafText` of the spec. The flags `isInline`, `isLeaf`, `isTextblock`, `isAtom` and the default type of the content match.
3. For each node type and each mark type: the attribute names, the defaults, and the same `validate` function object.
4. For each mark type: the rank, `inclusive`, `spanning`, `code`, `group` and `excludes`. For each pair of marks, `MarkType.excludes()` gives the same result.
5. The names of the attributes of each local extension (`editor.extensionManager.attributes`) are the names of the core spec. Each local attribute has `rendered: false` (correction, R2).
6. Each node type has a render rule. A test copies a selection of each node type with the ProseMirror `DOMSerializer` and parses the result again (correction, R3).

The test gives one failure message for each difference, with the type name and the field. A second test loads the ProseMirror JSON of each Markdown fixture with the editor schema (requirement A2).

### 6.6 Rules from the M2 designs

| Rule | Source | How M3 applies it |
|---|---|---|
| The editor does not make a tree that the writer cannot write. | `M2-DESIGN.md` 11.6, O5 | The guards of Section 6.7. The save checks each tree (Section 7.2). If a check finds a problem, the save stops and the editor shows the place. |
| The span mark is last in the mark order and excludes nothing. | `M2B-DESIGN.md` 11.3 | `schemaSpec` (E1). |
| The code mark must not exclude the span mark. | `M2B-DESIGN.md` 11.3 | The core spec of `code` has no `excludes`. Thus it excludes only itself. The schema test checks each pair. |
| Show `underline`, `ul` and `smallcaps`. | `M2B-DESIGN.md` 11.3 | The span render of Section 5.9. |
| A span with an ID does not split (`M2B-DESIGN.md` O23). | `M2B-DESIGN.md` 11.3 | Guard G3. |
| No text directly after a label (W32). | `M2B-DESIGN.md` 11.3 | Guard G4. |
| The `content` of `commentStart` | `M2B-DESIGN.md` 11.3 | The node is read-only in M3. The schema test makes sure that the validate function is the core function. |
| Three nested lists with an empty item (O15) | `M2-DESIGN.md` O15 | Guard G2. |
| Load JSON with the core loader (`M2-DESIGN.md` O8). | `M2-DESIGN.md` O8 | Section 7.1. |
| Slow micromark inputs (O13) | `M2-DESIGN.md` O13 | The time limit of Section 7.9. |

### 6.7 Guards

A guard is an `appendTransaction` or a `filterTransaction` plugin. Each guard has a unit test with the input that it prevents.

| ID | Guard |
|---|---|
| G1 | Input rules do not run in a code span, a code block, math or a raw node. The core `code` mark has no `code: true`, thus Tiptap does not stop the rules itself. The guard checks the marks at the cursor. |
| G2 | A list item that contains only an empty list (`- - -`) gets an empty paragraph as its first child (`M2-DESIGN.md` O15). |
| G3 | A split of a paragraph inside a span with an ID keeps the ID only on the first part. The second part gets the attributes with no ID. Each span ID is unique in the document. A paste that duplicates an ID removes the ID from the copy. (correction) The same rule applies to the IDs of headings and divs. Of the blocks with the same ID, the block that does not start in the changed range keeps the ID. After Enter in a heading with attributes, only one block has the ID. The same applies to a split div and to a pasted copy of a heading. |
| G4 | After a label of display math or a span anchor, text that starts with a letter or a digit gets a space before it (W32). |
| G5 | `commentStart` and `commentEnd` stay pairs. (correction) The guard stops a transaction that removes only one anchor of a pair. The status text is "Panelscribe does not remove one part of a comment. Select all of the comment to remove it." Backspace and Delete next to an anchor move the cursor over the anchor. The guard lets a transaction that removes the two anchors through. The first design removed the other anchor of the pair too. Thus one Backspace removed a comment and its range markers with no warning. |
| G6 | Empty inline math and empty inline code become nothing (N11). The math editor does not apply an empty TeX text. It removes the node. |
| G7 | The input rule for inline math (`$x$`) runs only if a character that is not a space comes before the closing `$`. Also, no digit can follow it (Pandoc rule). |
| G8 | The editor never changes `rawInline` and `rawBlock` nodes. A transaction that changes their attributes is stopped. (correction) A drag, a join of blocks or a lift of a list item can move a raw node with no change. Such a step is not a change of the raw node. The guard also lets the undo of such a step through. |
| G9 | A transaction that makes the document deeper than 100 levels is stopped (Section 7.9). The status text is "The pasted text has too many levels." |
| G10 | (correction) Each table stays rectangular, and each cell has `colspan` 1 and `rowspan` 1. A paste of a table that does not agree gives paragraphs. The editor does not add the commands `mergeCells` and `splitCell` to the menus or to the shortcuts. A row with too few cells gets empty cells. The writer refuses other tables (R6). |
| G11 | (correction) A list can follow a paragraph line in a tight list item. Markdown has no form for an empty first item of such a list: the empty item becomes a setext underline or a paragraph line. The editor keeps such an item, but the save and the recovery log write the list with no empty first item. When the user types text in the item, the file gets the item. An empty first item of a loose list stays in the file. |
| G12 | (correction) A heading and a table cell have no line break: the writer writes a hard break there as a space (rule N12). A hard break in a heading or a cell becomes a space at once, with the marks that the text on the two sides has. With a space next to the break, the break goes away. Thus the editor shows what the file keeps. |
| Keys | (correction) Backspace at the start of the block after a table moves the cursor into the table. Delete at the end of the block before a table does the same. The ProseMirror default selects all cells, and the next typed character removes their text. Ctrl+Home and Ctrl+End (Section 12.2) put the cursor at the real start and end of the document. |

Guards G5 and G8 stop the changes of M3. M11 adds commands that change comment anchors. Such a command sets the transaction meta `panelscribe:allowAnchors`, and the guards let it through.

### 6.8 Undo

The undo history is `UndoRedo` with `newGroupDelay: 500`. These actions close a history group: Enter, the insertion of an atom, a paste, a format command and the save. (correction) The first build closed no group at Enter and at the save. Now the command "Save now" and the key Enter send `closeHistory` before their change. Thus one undo after "AAA", Enter, "BBB" removes only the new block and "BBB". A load of the file from the disk (Section 7.4) makes a new editor state, and the undo history starts again. The editor tells the user with the status text "Loaded the new version. Undo starts again here." for 3 s.

## 7. Data flow

### 7.1 Open

The save controller of part A (`apps/desktop/src/editor/sessions/save/`) owns the open, the save and the state of each open file. It runs outside React. Thus a save continues after the editor component unmounts.

| Step | Where | Action | Result if the step fails |
|---|---|---|---|
| OP1 | Main | `adapter.readProjectText(sessionId, path)` gives the text and the hash. | `path.not_found`: the state `missing`. Other error: read-only with the reason `readFailed` and the error. |
| OP2 | Main | If the text is larger than 5 MiB in UTF-8, stop. | Read-only with `tooLarge`, plain text. |
| OP3 | Worker | `readMarkdownFile(text)`. For a Result file, the front matter must exist and must close. | Read-only with `frontMatter`, plain text. |
| OP4 | Worker | Count the depth of the tree with an explicit stack. The depth counts each block container and each inline container. | Depth more than 100: read-only with `tooDeep`, plain text. |
| OP5 | Worker | `writeMarkdownFile({ frontMatter, tree })`. This writes the canonical text, parses it again and compares the semantic trees (`M2-DESIGN.md` 10.11). | `MarkdownTreeError`: read-only with `check`, plain text, and the problems. |
| OP6 | Worker | `canonical = (written === text)`. If not canonical, run `findExportChanges` (Section 15.5). | none |
| OP7 | Worker | `mdastToProseMirror(tree)`, `listLabels(tree)`, `listCitations(tree)`, `countManuscriptWords(tree)`. Send the result. | Error: read-only with `worker`. |
| OP7b | Worker | (correction) `writeMarkdownFile({ frontMatter, tree: proseMirrorToMdast(json) })` must give `written`. This step finds a mapping that changes the text. The write check of SV4 cannot find such a change, because it compares the text with the mapped tree. | Different text or `ProseMirrorMapError`: read-only with `check` and the problem `editor.mappingChange`. |
| OP8 | Main | `nodeFromJson(editor.schema, json)`, then `checkNode(doc)` (the core loader, `M2-DESIGN.md` O8). | Error: read-only with `worker` and the message. |
| OP9 | Main | Make a new `EditorState` with the document, the plugins and the selection of the last place (Section 11). Call `view.updateState`. | none |
| OP10 | Main | Set the base: `{ hash, diskText: text, savedText: written, frontMatter, canonical }`. The file is editable if the session can write, and if OP6 found no export change. | none |

Steps OP3 to OP7b are one worker request with the time limit of Section 7.9. After the time limit: read-only with `timeLimit`, plain text. OP7b adds one write to the open (60 to 103 ms for the document test, E2).

Project events (`filesChanged`, `fileConflict`) that come during OP1 to OP9 go into a queue. After OP10, the editor compares the hash of each event for this file with the base hash and applies Section 7.4. (correction) The first design had no rule for these events.

The editor keeps the editor states of the last 5 files of the session in memory, with their undo history. When the user opens one of these files again, the editor reads the hash on the disk. If the hash is the same as the base hash, the editor uses the kept state. Else the editor applies the rules of Section 7.4 to the kept state, as for a change during the edit. (correction) The first design opened the file again. For a kept state with unsaved edits, this removed the edits.

- A kept state with the state `dirty`, `saving`, `conflict` or `cannotSave` stays in memory. The limit of 5 does not remove it. The save controller continues its saves while the file is not on the screen.
- Only clean states count for the limit of 5. The editor removes the clean state that the user opened first.
- One editor view shows a file at a time. M4 shows a legend in the Result pane. If the same file is open in the section screen, the Result pane shows it read-only with the action "Edit in the section".

### 7.2 Edit and save

| ID | Rule |
|---|---|
| SV1 | A transaction with `docChanged` makes the file dirty. |
| SV2 | The autosave starts 1,000 ms after the last change. During continuous typing, a save starts 10 s after the first unsaved change at the latest. The save also starts when the window loses the focus (`blur`, `visibilitychange`), when the user opens a different file, and with the command "Save now". |
| SV3 | One save runs at a time for each file. If the document changes during a save, the file stays dirty, and a new save follows. |
| SV4 | The main thread makes the JSON (`state.doc.toJSON()`, 0.2 to 0.6 ms for the document test). The worker maps the JSON to a tree (`proseMirrorToMdast`) and writes it with the check (`writeMarkdownFile`). The worker request also gives the labels, the citations and the word count. |
| SV5 | If the written text is the same as `savedText`, the file is clean. No write occurs. This is the case after an undo to the saved text. |
| SV6 | The text of the file is the front matter of the base as `readMarkdownFile` gives it, then the body. The editor never changes the content of the front matter. (correction) The first design said "byte for byte". `readMarkdownFile` removes a byte order mark and changes CRLF to LF. Such a file is not canonical, and Section 7.6 applies. |
| SV7 | Before the first save of a file that is not canonical, the snapshot of Section 7.6 must be complete. |
| SV8 | `adapter.writeProjectFile(sessionId, path, text, { kind: 'hash', hash: base.hash })`. A new file uses `{ kind: 'absent' }`. The result gives the new hash. The base gets the new hash and the new text. |
| SV8b | (correction) One adapter call runs at a time for each file: `record_edit`, `take_snapshot_with_text` and `write_project_file` go into one queue. Thus a recovery record never comes after the `saved` frame of a newer write. |
| SV8c | (correction) The save controller is the only writer of an open Markdown file. M4 (front matter of a Result) and M5 (a change of an ID in many files) use the methods of the save controller (Section 17.3). They do not call `writeProjectFile` for an open file. |
| SV9 | `file.conflict`: go to Section 7.5. Other errors: the save state is "Cannot save" with the error text. The editor tries again after 2 s, 5 s, 10 s and then each 30 s. `record_edit` continues. |
| SV10 | If the map or the check of SV4 finds a problem (`ProseMirrorMapError` or `MarkdownTreeError`), the save stops. The save state is "Cannot save", and the problem list shows the problem. If the editor can find the top-level block of the problem, it selects it. The editor keeps the text and continues `record_edit` with the unchecked text (Section 7.3). (correction) R6 found a valid ProseMirror table that `proseMirrorToMdast` refuses. A worker error or a time limit gives the cause `worker` (Section 17.2). |
| SV11 | The status bar shows "Saving" only if a save takes more than 500 ms. Else it changes from "Not saved" to "Saved". |

Typical time from the last key to the text on the disk: 1,000 ms (pause) + 54 to 104 ms (E2) + the write. This is less than 2 s (A4).

### 7.3 Recovery log

- While a file is dirty, the editor calls `adapter.recordEdit(sessionId, path, text, base.hash)` at most one time in 500 ms, and only after a change.
- The text comes from a `serialize` request of the editor worker. A save request gives a text for the record too. (correction) The first design took the text only from the save request. During continuous typing, a save starts only after 10 s (SV2). Thus the log had no record for up to 10 s. Now the record has its own `serialize` request when no save request runs.
- If the check of SV4 finds a problem, the text comes from `writeMarkdownFileUnchecked` (Section 15.5). A recovery text that is not perfect is better than no text.
- After the last change, one more record follows in 500 ms or less. Thus the log has the last text also when the user stops typing.
- (correction) A worker request can go over the time limit, or the worker can stop. Then the editor sends a `serializeUnchecked` request (writer only, no check) to the new worker. If this request also fails, the main thread records a plain text of the document. This text has the text of each block, with a blank line between blocks. The first design wrote no record in this case.
- After a successful save, M1 adds a `saved` record. The editor sends no record until the next change.
- The recovery dialog of M1 shows the recovered edits at the next open of the project. M3 does not change it.
- (correction) A reload of the page stops the record timer and the worker request. R1 measured a loss of 12 characters with a reload 100 ms after the last key. The application stops the reload keys (Section 12.3). The editor does not start a record at `pagehide`. The text comes from an async worker request, and the request cannot complete before the page unloads. A close of the window goes through `flushAll` (Section 7.7).

### 7.4 Changes from a different program

The editor reacts to `filesChanged` and `rescan` (IPC.md Section 8) for each open file and for `dictionary.txt`.

| Case | Action |
|---|---|
| The new hash is the base hash. | Nothing. |
| `modified` or `created`, and the file is clean. | Read the text and open it (OP1 to OP10). The old view stays editable during the read. If the user changes the document before OP9, the editor drops the new document. Then the file is dirty with a different disk hash, and the row "other cases" applies (conflict). (correction) Else the cursor goes to the same top-level block and offset (Section 11). The scroll position stays. The status bar shows "Loaded the new version" for 3 s. The undo history starts again (Section 6.8). |
| `modified`, the file is dirty, and the disk text is the same as the current text of the user (both made the same change). | The base gets the new hash. The file is clean. |
| `modified`, the file is dirty, it is a Result file, and only the front matter changed. The new body is the same as `base.diskText` after its front matter. | The base gets the new front matter and the new hash. The next save writes the new front matter and the body of the user. No conflict. |
| `modified`, the file is dirty, other cases. | Conflict (Section 7.5). |
| `removed`, the file is clean. | The state `missing`. The editor shows the last text read-only with the action "Make the file again". |
| `removed`, the file is dirty. | Conflict with the removed-file message (Section 5.5). |
| `rescan` | Read the hash of each open file. Continue as for `modified` if it changed. |

A save in progress waits for its result before the editor handles the event. The event of the own write does not come (`IPC.md` Section 8).

**Writes of M1 commands (correction).** The backend sends no `filesChanged` event for the writes of `restore_snapshot`, `keep_recovered_edits`, `restore_from_trash` and `delete_to_trash`. These are own writes (`M1-DESIGN.md` Section 5.3, step 8, and Section 8). Thus the editor does not see these changes. The rules:

- The application (part B) calls `sessions.flushAll()` before each of these commands.
- After the command, it calls `sessions.recheck(paths)`, or `sessions.recheck('all')` after a restore.
- `recheck` reads the hash of each open file and applies the table above. A file that is dirty at this time goes into a conflict.
- Thus the editor never writes a restored file with the condition of an old hash. The editor loses no text.

### 7.5 Conflicts

| Action | Steps | If a step fails |
|---|---|---|
| Load the new version | 1. The worker writes the current text of the user (as for a save, or unchecked). 2. `adapter.takeSnapshotWithText(sessionId, path, userText, 'before-load')`. 3. Open the disk text (OP1 to OP10). | Step 2 fails: the editor does not load. It shows the error. The text of the user stays. |
| Keep my version | 1. `adapter.readProjectText(sessionId, path)` gives the disk text and its hash. 2. `adapter.takeSnapshotWithText(sessionId, path, diskText, 'before-save')`. 3. Write the text of the user with the condition `hash` from step 1. A removed file has no step 2, and step 3 uses the condition `absent`. | Step 1 or 2 fails: no write, the error shows. Step 3 gives `file.conflict` again: the message stays with the newest hash. |
| Compare | The worker compares the two canonical texts by paragraph. A dialog shows them. | The dialog shows the error. |

The history keeps both texts in both cases.

(correction) Step 3 uses the hash of step 1 as its condition. Thus the snapshot has the exact text that the write replaces. If the file changes between step 1 and step 3, the write gives `file.conflict`, and the editor loses no text.

The kinds `before-save` and `before-load` start with `before-`. Thus the M1 retention keeps them for 7 days (`M1-DESIGN.md` Section 6.2) with no change of the retention code. This closes open issue O2 if the lead agrees.

### 7.6 First save of a file that is not canonical

- OP6 sets `canonical: false`. The status bar shows the form note (Section 5.3).
- At the first change, the editor starts `adapter.takeSnapshotWithText(sessionId, path, base.diskText, 'before-save')` in the background. The save waits for it (SV7). The snapshot contains `base.diskText`, which is the text with the hash `base.hash`. The save uses this hash as its condition. Thus the snapshot has exactly the text that the save replaces.
- (correction) The first design used `take_snapshot` with the kind `auto`. That snapshot reads the disk again, it skips a file that it cannot read (`skippedFiles`), and the retention thins it after one day. A snapshot of a large project can take more than the 2 s of A4. One cause is the quiet period of 500 ms in M1. The first save of a file that is not canonical can take more than 2 s. This is a known limit.
- If the snapshot fails, or the session has no history store, the save does not start. The save state is "Cannot save" with the text "Panelscribe cannot make a snapshot before the first save." The command "Save without a snapshot" saves the file one time. `record_edit` continues.
- After the first save, the file is canonical. The form note goes away.
- A file that loads again from the disk (Section 7.4) and is not canonical needs a new snapshot before its next save.

### 7.7 Close and quit

- **Change of file.** The editor component unmounts. The save controller saves a dirty file at once (SV2). The save continues in the background.
- **Close of the project, open of a different project.** The application calls `flushAll()` of the save controller before `closeProject`. `flushAll()` saves each dirty file and waits for a maximum of 5 s. If a file has a conflict or cannot save, a dialog says: "2 files have changes that are not saved. The recovery log keeps them." The actions are "Go to the file" and "Close the project".
- **Quit.** The backend receives `CloseRequested` for the main window. If a front end subscribed to the app events (Section 15.1), the backend stops the close and sends `{ "type": "closeRequested" }`. The front end calls `flushAll()`, then `confirm_close` with `{ "close": true }`. If a file has a conflict or cannot save, the front end shows the dialog of the project close first. It calls `confirm_close` with `{ "close": false }` if the user selects "Go to the file". If the front end does not call `confirm_close` in 10 s, the backend closes the window. With no subscriber, the window closes at once, as in M1. A second close request during the wait closes the window at once. (correction) The first design had no way to cancel the quit. The recovery log keeps the text in all cases.
- **Crash.** The recovery log has all edits except the edits of the last 500 ms and of the running `serialize` request (Section 7.3).

### 7.8 States of an open file

| State | Meaning | Save state in the status bar | Edit possible | Next states |
|---|---|---|---|---|
| `loading` | Steps OP1 to OP10 run for a file that has no view. A file in the view that loads again (Section 7.4) stays in its state until OP9. | none | no | `clean`, `readOnly`, `missing` |
| `clean` | The editor text is the saved text. | Saved | yes | `dirty`, `loading` (change on the disk) |
| `dirty` | Changes are not saved. | Not saved | yes | `saving`, `conflict`, `cannotSave` |
| `saving` | A save runs. | Saving (after 500 ms) | yes | `clean`, `dirty`, `conflict`, `cannotSave` |
| `conflict` | A different program changed the file (Section 7.5). | Conflict | yes, no autosave | `loading`, `saving` |
| `cannotSave` | The check, the worker, the snapshot or the write failed. | Cannot save | yes | `saving`, `dirty`, `conflict` |
| `readOnly` | Section 5.4. | Read-only | no | `loading` (change on the disk), `clean` ("Edit the file") |
| `missing` | The file is not on the disk. | none | no | `loading` ("Make the file") |

Each state has these values: the base (`hash`, `diskText`, `savedText`, `frontMatter`, `canonical`) and `snapshotDone` (Section 7.6). It also has the time of the last record, the read-only reason and the newest worker result (labels, citations, word count).

### 7.9 The worker

**Location.** `apps/desktop/src/editor/worker/markdown-worker.ts`. The client `apps/desktop/src/editor/worker/client.ts` makes it with `new Worker(new URL('./markdown-worker.ts', import.meta.url), { type: 'module' })`. Vite makes a separate chunk. `apps/desktop/vite.config.ts` sets `worker: { format: 'es' }`, as in E2 and E3. The default of Vite is `iife`. The worker loads from the origin of the application. The CSP gives `script-src 'self'`, and the worker inherits it. No `blob:` worker.

**Two workers (correction).** The client makes two workers from the same module. The editor worker does `open`, `serialize`, `serializeUnchecked` and `pasteMarkdown`. The index worker does `labels` and `compare`. Each worker has its own queue and its own time limit. A worker is idle when no request runs.

The first design had one worker with one queue. A request in progress cannot stop for a request with a higher priority. Thus a `labels` request of up to 2 s could delay a save or a recovery record by 2 s (A4, Section 7.3).

**Protocol.** The messages are structured-clone data. `apps/desktop/src/editor/worker/protocol.ts` gives the types:

```ts
export type WorkerRequest =
  | { id: number; type: 'open'; path: string; text: string; kind: 'section' | 'result' }
  | { id: number; type: 'serialize'; path: string; doc: unknown; frontMatter: string | null }
  | { id: number; type: 'serializeUnchecked'; path: string; doc: unknown; frontMatter: string | null }
  | { id: number; type: 'labels'; path: string; text: string }
  | { id: number; type: 'pasteMarkdown'; text: string }
  | { id: number; type: 'compare'; mine: string; theirs: string };

export interface FileFacts {
  labels: LabelOccurrence[];
  citations: CitationOccurrence[];
  words: ManuscriptWordCount;
}

export type WorkerResult =
  | { type: 'open'; doc: unknown; frontMatter: string | null; savedText: string; canonical: boolean;
      exportChanges: ExportChangePlace[]; facts: FileFacts }
  | { type: 'openReadOnly'; reason: 'check' | 'tooDeep' | 'frontMatter'; problems: MarkdownTreeProblem[];
      depth: number | null }
  | { type: 'serialize'; text: string; checked: true; facts: FileFacts }
  | { type: 'serializeUnchecked'; text: string; checked: false; problems: MarkdownTreeProblem[] }
  | { type: 'labels'; labels: LabelOccurrence[]; words: ManuscriptWordCount }
  | { type: 'pasteMarkdown'; slice: unknown }
  | { type: 'compare'; blocks: CompareBlock[] };

export type WorkerResponse =
  | { id: number; ok: true; result: WorkerResult; ms: number }
  | { id: number; ok: false; error: { kind: 'exception'; message: string } };

export interface CompareBlock {
  kind: 'same' | 'mine' | 'theirs';
  text: string;
}
```

**Limits.**

| Limit | Value | Reason |
|---|---|---|
| Time for each request | 2,000 ms | 17 times the open of the document test (116 ms, E3), and 5 times the slowest M2b pathological input (400 ms). The `M2-DESIGN.md` O13 inputs of 20,000 characters take 1.6 to 4 s. They open read-only. |
| Text size | 5 MiB | 45 times the document test. The plain text view stays usable. |
| Depth | 100 | `EditorView` fails at 2,000 levels, `toJSON` and `structuredClone` at 3,000 (E2). Real manuscripts have less than 10 levels. 100 gives a margin of 20 for the stack of a different WebView (open issue O4). |
| Paste as Markdown | 1 MB of text | A paste must not block the worker for long. |

The worker checks the depth before it sends the JSON. Guard G9 stops a transaction that makes the document deeper than 100 levels, for example a paste. The editor then shows "The pasted text has too many levels".

**Time limit and crash.** After the time limit, the client calls `worker.terminate()` and makes a new worker of the same kind. The request fails with `timeLimit`. The client sends the other requests in the queue again. An `error` or `messageerror` event of the worker has the same effect, but each pending request fails with `worker`. An open that fails gives a read-only file (Section 5.4). A save that fails tries one time again with the new worker, then gives "Cannot save".

**Label index.** `apps/desktop/src/editor/sessions/label-index.ts` (part A) keeps the labels and the full word count (`ManuscriptWordCount`) of each Markdown file. The `@` picker, the navigator and the dashboard of M8 use them. (correction) The first design kept only a number of words. M8 needs the counts by part (Section 17.3). At the open of the project, the label index reads each file of `sections/` and `results/` with `readProjectText` and sends a `labels` request. A `filesChanged` event for a Markdown file updates that file. The open file updates from its save results. A file over the time limit has no labels, and the problem list shows one warning.

**The Vite alias.** `apps/desktop/vite.config.ts` gets the alias of rule S12 (Section 13.1). Without it, the worker stops at the first `import` (E3).

## 8. Word counts

### 8.1 Function

`countManuscriptWords(tree: MdRoot): ManuscriptWordCount` is a new pure function in `packages/core/src/markdown/word-count.ts` (part B). It uses an explicit stack. It runs in the worker after each open and each save.

```ts
export interface ManuscriptWordCount {
  /** The words of the text: paragraphs, headings, lists, quotes and divs. No footnotes, no tables. */
  text: number;
  /** The words in footnote definitions. */
  footnotes: number;
  /** The words in table cells. */
  tables: number;
  /** The words before the first heading. */
  beforeFirstHeading: number;
  /** One part for each heading, in source order, also for headings in divs. */
  parts: WordCountPart[];
}

export interface WordCountPart {
  /** The index of the heading in source order, from 0. The editor uses it to find the heading. */
  headingIndex: number;
  level: 1 | 2 | 3 | 4 | 5 | 6;
  /** The plain text of the heading. */
  title: string;
  /** The words from this heading to the next heading of any level, the heading included. */
  own: number;
  /** `own` and the `own` of the parts with a higher level number that follow, up to the next heading of this level or a lower level number. */
  total: number;
}
```

`text` is `beforeFirstHeading` plus the `own` value of each part.

### 8.2 Rules

| ID | Rule |
|---|---|
| WC1 | A word is a group of characters between white space that contains a letter or a digit (Unicode `\p{L}` or `\p{N}`). This is the rule of the text check (`text-standard.md` Section 4). "well-known" is 1 word, "3.5" is 1 word, "e.g." is 1 word, and "–" alone is 0 words. |
| WC2 | The function joins the text of adjacent text nodes before it counts. Thus `**bold**text` is 1 word. A soft line end and a hard break are white space. |
| WC3 | A citation group with only `citation` items counts 0 words. Numbered styles show a superscript number with no space before it. The words of the prefixes and the suffixes count (WC1), because the reader sees them. |
| WC4 | A group with one or more `reference` items counts 2 words ("Fig. 1a", "Table 2"). M5 replaces this with the words of the label. |
| WC5 | Inline math counts 1 word. Display math counts 0 words. |
| WC6 | Inline code counts by WC1. A code block counts 0 words. |
| WC7 | Footnote definitions count in `footnotes`, not in `text`. A footnote reference counts 0 words. |
| WC8 | Table cells count in `tables`, not in `text`. |
| WC9 | Raw nodes, span anchors and comment anchors count 0 words. The text of a comment does not count. |
| WC10 | The text of a link counts (WC1). Its URL does not count. |
| WC11 | Headings count in `text` and in their part. |
| WC12 | The front matter of a Result file does not count. |

### 8.3 Display

- The outline shows `own` for each heading and the section total in the first row. A collapsed heading shows `total`.
- The status bar shows `text` of the open file.
- The navigator shows `text` of each section from the label index. M3 shows no main text total and no limit. The rules of a journal for the main text come with the export check (open issue O5 of Section 18).

### 8.4 Comparison with the journals

The journals ask for a word count from Microsoft Word (UNVERIFIED for each journal). The document for the count has no figure legends, no references and no tables. Word counts a group of characters between spaces as one word.

| Item | Panelscribe M3 | Microsoft Word (UNVERIFIED) | Nature (UNVERIFIED) | Cell (UNVERIFIED) |
|---|---|---|---|---|
| Text with `-` and `.` in a word | 1 word | 1 word | as Word | as Word |
| A dash alone ("a – b") | 0 words | 1 word | as Word | as Word |
| Numbered citation (superscript) | 0 words | 0 words if no space before it | Not in the limit | Author-year: Cell shows "(Smith et al., 2020)", 4 words |
| Figure reference | 2 words | "Fig. 1a" is 2 words | Counts | Counts |
| Footnotes | separate | Counted with the option "Include footnotes" | The journal has no footnotes in the main text | The journal has no footnotes in the main text |
| Tables | separate | Counted | Not in the main text | Not in the main text |
| Display math | 0 words | An equation object counts as 1 or more words | Not known | Not known |

The difference from Word is small for manuscript text: a dash with spaces, and author-year citations. M5 and M6 make the counts of references and citations exact with the resolver and the citation style.

### 8.5 Tests

`packages/core/test/word-count.test.ts` (part B) has one test for each rule WC1 to WC12. Other tests: the part tree for nested headings (levels 1, 2, 3, 2, 1), a heading in a div, and a file with no heading. A test with the document test of `M2-DESIGN.md` 12.5 checks the totals against a separate count of the generator. The time for the document test must be less than 50 ms.

## 9. Outline and context panel

### 9.1 Outline

- The editor calculates the list of headings from the ProseMirror document 200 ms after a change that adds, removes or changes a heading. The list has the position, the level and the text of each heading.
- The word counts come from the newest worker result. The editor matches the parts and the headings by their index. Between two saves, the words of a changed part can be up to 1 s old.
- A click on a row puts the cursor at the start of the heading and scrolls it to the top third of the view.
- The outline shows the headings of the levels 1 to 4. Deeper headings count in the part of their parent.

### 9.2 Context panel "In this section"

The context panel uses the citations of the newest worker result (`listCitations`).

| Row | Content | Action |
|---|---|---|
| Cited | The number of different citation keys, then each key in the order of the first citation. Each key shows the first author, the year and the start of the title from `references.lock.json`. A key that is not in the lock file has a warning icon and the text "Not in the reference list". | A click selects the first citation of the key in the text. |
| Figures | Each figure and panel key in the order of the first reference: `fig:growth`, `fig:growth.a`. An unknown figure has a warning icon. | A click selects the first reference. |
| Tables | Each table key in the order of the first reference. | As above. |
| Other references | Each `sec:`, `eq:`, `box:`, `note:` and `vid:` key. | As above. |
| To-dos | Only in the Result pane: the `todo` list of the front matter, read-only. | none |

The section screen has no To-dos row in M3. The project has no source for the to-dos of a section before the comments of M11. The labels "Fig. 1" and the "(Z)" button of PLAN.md Section 3.3 come with M5 and M6.

## 10. Spell check

### 10.1 Decision

The spell check uses spellbook 0.4.2 with Hunspell dictionaries in the backend. The spell check of the WebView is off.

| Point | spellbook in the backend | The spell check of the WebView |
|---|---|---|
| Same result on all systems | Yes: one engine and one dictionary | No: three engines (E6) |
| Project dictionary in the project | Yes | No: "Add to dictionary" changes the dictionary of the operating system |
| Ignore atoms, code and URLs exactly | Yes: the editor selects the words | Only with `spellcheck="false"` on elements. URLs and code spans in a text node cannot be excluded. |
| Test in the Playwright browser build | Yes, with the mock adapter | No: JavaScript cannot read the marks, and headless Chromium shows none (E6) |
| Offline | Yes | Chromium downloads dictionaries from Google (E6) |
| Silent changes to the text | None | WKWebView can correct words automatically in editable text |
| Speed | Check: 0.05 µs for each known word. 225 words of a Methods text: 0.1 ms. Load: 9 to 14 ms. Suggestions: 5 to 33 ms for each word (E7, R8). | Not measurable |
| Size | About 1.1 MB of dictionary text in the backend binary | none |

The editor element sets `spellcheck="false"`, `autocorrect="off"`, `autocapitalize="off"` and `autocomplete="off"` (rule S13).

**Quality on scientific text (correction, R8).** The review made a Methods text of 347 words (`spell/text.txt`) with gene names, units, statistics and laboratory words. After the rules SP5 to SP8, 225 different words go to the check. en_US marks 48 of them, and en_GB marks 46 (20%). The 46 words of en_GB follow.

```text
Kras et al intraperitoneally lysed protease phosphatase µg phospho caspase actin
immunohistochemistry µm deparaffinized citrate haematoxylin eosin normalized Gapdh Myc
vitro vivo Kruskal Kaplan covariates Organoids Matrigel spondin Lentiviral
ultracentrifugation Transduced puromycin cytometry Heterozygous homozygous Upregulated
downregulated glycolysis hypoxia mesenchymal xenografts trametinib Glo annexin propidium
Immunoblots
```

All are correct words. ("normalized" is correct in British English with "-ize". The dictionary is the "-ise" variant.) A user does not use a spell check that marks one word in five.

The decision for spellbook stays, because the other points of the table do not change. But the built-in list (Section 10.3) and rule SP7b are necessary, and the list needs a measured target. The suggestions for gene names are not useful ("Kras" gives "Eras" and "Kris"). For a spelling error, they are good ("phosphorilation" gives "phosphorylation").

### 10.2 Backend

- The dictionaries are in `crates/backend/dictionaries/`: `en_US.aff`, `en_US.dic`, `en_GB.aff`, `en_GB.dic`, `LICENSE-SCOWL.txt` and `README.md`. The `.aff` and `.dic` files are the files `index.aff` and `index.dic` of `dictionary-en` 4.0.0 and `dictionary-en-gb` 3.0.0, with no change. `LICENSE-SCOWL.txt` is the file `license` of the packages, with no change. `README.md` gives the source, the versions and the SHA-256 of each file.
- The module `crates/backend/src/spelling.rs` includes the files with `include_str!`. It makes each `spellbook::Dictionary` at the first use (about 10 ms) and keeps it in a `OnceLock`.
- Commands: `check_spelling` and `suggest_spelling` (Section 15.1). `suggest_spelling` runs on a blocking thread (`tauri::async_runtime::spawn_blocking`).
- The backend does not know the project dictionary. The front end applies it.

### 10.3 Built-in word list

`packages/core/src/spelling/science-words.ts` (part B) has an own list of scientific words that the dictionaries do not have. The list is our own work. It is not a copy of a different word list. The front end accepts these words in both languages.

(correction) Rules for the list:

- Each entry is one word as `Intl.Segmenter` makes it (SP6). "in vivo" and "et al." are not entries. The entries are "vivo", "vitro", "et" and "al".
- The list has each form that a text uses: "covariate" and "covariates", "xenograft" and "xenografts", "lyse" and "lysed". The dictionaries add forms only to their own words.
- The list has the British and the American forms ("haematoxylin" and "hematoxylin", "deparaffinised" and "deparaffinized"). It also has the "-ize" forms of British English, because the en_GB dictionary is the "-ise" variant.
- The list has unit symbols with the micro sign: "µg", "µm", "µl" (U+00B5 and U+03BC).
- The list has a minimum of 2,000 words. The first design had approximately 300 words. The Methods text of R8 alone needs 40 entries after rule SP7b.
- Measured target: `fixtures/spelling/` (part C) has 4 texts of a minimum of 300 words each. The texts are a Methods text, a Results text, a figure legend and an Abstract. The text of R8 is the first. Each text has 3 misspelled words on purpose.
- For each text, the unit test `spelling.test.ts` (part A) writes the words for the backend into `fixtures/spelling/<name>.words.txt`. Each run checks this file. A Rust test of `spelling.rs` (part B) checks these words with the two dictionaries. Only the misspelled words can be unknown.
- The source of the words is open issue O15.

### 10.4 Project dictionary

- The file is `dictionary.txt` in the project root ([`FORMAT.md`](FORMAT.md) Section 4.8). Co-authors share it with the project.
- At the open of the project, the spell check module reads the file. `path.not_found` gives an empty dictionary. `parseProjectDictionary(text)` (core, part B) gives the words and the problems of the file.
- **Add to the project dictionary.** The module reads the file again, adds the word with `addToProjectDictionary(text, word)` (core, part B) and writes the file. The condition is `hash`, or `absent` for a new file. On `file.conflict`, the module reads, adds and writes again, a maximum of 3 times. The function inserts the word at its place in the sort order. It does not move or remove other lines ([`FORMAT.md`](FORMAT.md) Section 4.8).
- **Ignore.** The word goes into a set in memory for the project. The set is empty again at the next open of the project.
- A `filesChanged` event for `dictionary.txt` reads the file again. The marks update.

### 10.5 Words to check

| ID | Rule |
|---|---|
| SP1 | Only text nodes in paragraphs, headings, list items, quotes, divs, footnote definitions and table cells. Not code blocks and not raw blocks. |
| SP2 | Not text with the `code` mark. |
| SP3 | Atoms are not text. The module puts the character U+FFFC at the place of each atom. Thus an atom also ends a word. |
| SP4 | Attribute values, labels and IDs are not text nodes. The module never checks them. |
| SP5 | The module masks URLs (`https://`, `http://`, `www.`), e-mail addresses and file names with an extension of 1 to 5 letters before it makes words. |
| SP6 | `Intl.Segmenter` with the locale `en` and `granularity: 'word'` makes the words. Only segments with `isWordLike` count. A word can go over a mark boundary (`un**der**line`). |
| SP7 | The module skips these words: a word with a digit, a word with one letter, and a word of capital letters only (`DNA`). It also skips a word with a capital letter after the first character (`siRNA`, `qPCR`). Words with `_` and words longer than 40 characters are also not checked. |
| SP7b | (correction) The module skips a word with a capital first letter that is not the first word of a sentence. Such a word is usually a gene, a protein, a reagent or a name. Examples: "Gapdh", "Myc", "Kruskal", "Kaplan" and "Matrigel" (6 of the 46 words of R8). A sentence starts at the start of a block and after `.`, `?` or `!` and a space. The cost: the module does not find a spelling error in such a word. |
| SP8 | U+2019 becomes an apostrophe before the check. |
| SP9 | A word is correct if it is in the project dictionary or in the built-in list. This rule also applies to the word with a capital first letter, or in capital letters. A word is also correct if it is in the ignore set, or if the backend knows it. An unknown word with accents is correct if the backend knows its form without accents (the dictionaries have no accents, E7). |
| SP10 | The module does not mark the word at the cursor while the user types it. The mark comes when the cursor leaves the word or after 1 s. |

### 10.6 Licence rules

- The dictionary files stay unchanged. The Ispell licence asks for a mark on modified versions. A change needs a decision of the lead.
- `THIRD_PARTY_NOTICES.md` gets a section "Data files" with the source, the versions and the full text of `LICENSE-SCOWL.txt`. Part B changes `scripts/check-licences.mjs` for this section, as for the sidecars. The About screen shows the copyright notice of the dictionaries (UKACD notice).
- The licence check does not see the dictionaries, because they are not an npm package and not a crate. The README of the folder records the decision. This is not legal advice.

### 10.7 Speed rules

- After a change, the module checks only the changed text blocks (from the step maps of the transaction), 300 ms after the last change.
- At the open, the module checks the blocks in the view first. Then it checks the other blocks in groups of 50 blocks in idle time (`requestIdleCallback`, else `setTimeout`). One group takes a maximum of 4 ms on the main thread.
- A cache maps each word to "known" or "unknown" for each language, with a maximum of 50,000 words for the session.
- The module sends the words that are not in the cache in one `check_spelling` call for each group (unique words, maximum 5,000).
- Suggestions come only from the spelling menu, with a time limit of 2 s. One request runs at a time.
- The marks are ProseMirror inline decorations with the class `ps-spelling`. The decoration set maps through each transaction.

### 10.8 Spelling menu and language

- The spelling menu opens with the shortcut of "Show the spelling suggestions" at the marked word at the cursor. A right click on a marked word also opens it. "Go to the next spelling problem" moves the cursor to the next marked word and opens the menu.
- The menu is `role="menu"` with up to 5 suggestions, "Add to the project dictionary" and "Ignore". Up and Down move, Enter selects, Esc closes and gives the focus back to the text.
- A suggestion replaces the word in one transaction. Undo gives the old word back.
- The spelling language is English (US) or English (UK). The command "Change the spelling language" changes it. The value is in `editor-state.json` (Section 11) for the project on this computer. The default comes from `navigator.language`: `en-GB` gives English (UK), else English (US). A project setting for the language is open issue O6.
- The mock adapter (`apps/desktop/src/platform/mock-spelling.ts`, part B) knows the words of the fixture project and a small word list. It gives fixed suggestions for the words of the e2e tests ("teh" gives "the").

## 11. Open at the last place

- The last place of each file is in `<appdata>/projects/<project_id>/editor-state.json` ([`FORMAT.md`](FORMAT.md) Section 13.6). The file is on the computer. It is never in the project folder.
- The commands `read_editor_state` and `write_editor_state` read and write the file (Section 15.1). The mock adapter keeps the state in memory and in `sessionStorage`. Thus a reload of the page in the e2e test keeps it.
- **Place.** `{ block, offset, blockHash, at }`. These are the index of the top-level block, the text offset in the block, a hash of the text of the block and the time. The hash is FNV-1a with 32 bits of the UTF-8 bytes of the first 200 UTF-16 code units, as 8 hexadecimal digits ([`FORMAT.md`](FORMAT.md) Section 13.6). The file contains no text of the manuscript.
- **Write.** 2 s after the selection stops changing, and when the user opens a different file, closes the project or quits. A maximum of one write in 2 s.
- **Restore.** The editor finds the block with the index. If the hash is different, it looks for a block with the same hash in the 50 blocks before and after. Else it uses the index (or the last block). The offset stops at the end of the block. The view scrolls the block to the top third.
- **Limits.** A maximum of 500 files. The oldest entries go first. A maximum file size of 256 KiB. An invalid file gives an empty state, and the backend replaces it at the next write.
- The same file keeps the spelling language of the project on this computer (Section 10.8).

## 12. Commands and shortcuts

### 12.1 Rules

- Each command is in the command palette. The palette label has the catalog key `palette.<name>`. A command with a shortcut has the keys `shortcut.<name>_mac` and `shortcut.<name>_other`, as in M1. The palette shows the shortcut of the system.
- "Mod" is Cmd on macOS and Ctrl on Windows and Linux. The editor shortcuts use the Tiptap name `Mod`. The shortcuts of the application (the palette, Save milestone) accept Cmd and Ctrl on all systems, as in M1.
- The application shortcuts compare `event.code` (`KeyF`, `Semicolon`) when Alt (Option) is down. On macOS, Option changes `event.key` (Option+F gives "ƒ"). ProseMirror finds the base key itself.
- On Windows, Ctrl+Alt is AltGr on many keyboard layouts. ProseMirror ignores Ctrl+Alt shortcuts that give a character on Windows. Thus a `Mod-Alt` shortcut does not operate on these layouts. The palette has each command.
- A command that is not available is not in the palette. Its shortcut does nothing.
- Each command has a WAI-ARIA name. The status bar does not show shortcuts.

### 12.2 Table

"Editor" in the column "Available" means: the section screen or the Result text pane has the focus, and the file is editable.

| Command (`palette.<name>`) | macOS | Windows and Linux | Available | Owner |
|---|---|---|---|---|
| `bold` | Cmd+B | Ctrl+B | Editor | A |
| `italic` | Cmd+I | Ctrl+I | Editor | A |
| `code` | Cmd+E | Ctrl+E | Editor | A |
| `link` (add or change a link) | Cmd+Option+K | Ctrl+Alt+K | Editor | A |
| `open_link` | none | none | The cursor is in a link | A |
| `remove_link` | none | none | Editor, the cursor is in a link | A |
| `paragraph` | Cmd+Option+0 | Ctrl+Alt+0 | Editor | A |
| `heading_1`, `heading_2`, `heading_3` | Cmd+Option+1 to 3 (4 to 6 also operate) | Ctrl+Alt+1 to 3 (4 to 6 also operate) | Editor | A |
| `bullet_list` | Cmd+Shift+8 | Ctrl+Shift+8 | Editor | A |
| `ordered_list` | Cmd+Shift+7 | Ctrl+Shift+7 | Editor | A |
| `quote` | Cmd+Shift+B | Ctrl+Shift+B | Editor | A |
| `code_block` | Cmd+Option+C | Ctrl+Alt+C | Editor | A |
| `horizontal_rule` | none | none | Editor | A |
| Line break (no palette entry) | Shift+Enter | Shift+Enter | Editor | A |
| Start and end of the document, with Shift also the selection (no palette entry, correction) | Cmd+Up, Cmd+Down, Cmd+Home, Cmd+End | Ctrl+Home, Ctrl+End | Editor | A |
| `insert_reference` (the `@` picker) | `@` | `@` | Editor | A |
| `insert_figure_reference` | Cmd+Shift+F | Ctrl+Shift+F | Editor | A |
| `insert_citation` | Cmd+Shift+C | Ctrl+Shift+C | Editor | A |
| `inline_math` | Cmd+Shift+M | Ctrl+Shift+M | Editor | A |
| `display_math` | none | none | Editor | A |
| `footnote` | Cmd+Option+F | Ctrl+Alt+F | Editor | A |
| `edit_item` (atom at the cursor) | Enter on a selected atom | Enter on a selected atom | Editor, an atom is selected | A |
| `edit_attributes` | none | none | Editor, the cursor is in a heading, a div or a span | A |
| `table_add_row`, `table_add_column`, `table_delete_row`, `table_delete_column` | none | none | Editor, the cursor is in a table | A |
| `undo` | Cmd+Z | Ctrl+Z | Editor | A |
| `redo` | Cmd+Shift+Z | Ctrl+Shift+Z or Ctrl+Y | Editor | A |
| `paste_markdown` | Cmd+Option+Shift+V | Ctrl+Alt+Shift+V | Editor | A |
| `save_now` | Cmd+S | Ctrl+S | A file is open and dirty | A |
| `save_without_snapshot` | none | none | The state `cannotSave` from a snapshot failure | A |
| `next_spelling_problem` | Cmd+; | F7 | Editor | A |
| `spelling_suggestions` | Cmd+Shift+; | Shift+F10 on a marked word | Editor, the cursor is in a marked word | A |
| `spelling_language` | none | none | A project is open | B |
| `toggle_focus_mode` | Cmd+Shift+Enter | Ctrl+Shift+Enter | A section screen or a Result screen is open | B |
| `toggle_colour_mode` (M0) | none | none | Always | B |
| `toggle_outline` | Cmd+Option+O | Ctrl+Alt+O | A section screen is open | B |
| `toggle_context_panel` | Cmd+Option+P | Ctrl+Alt+P | A section screen is open | B |
| Next region, previous region (no palette entry) | F6, Shift+F6 | F6, Shift+F6 | Always | B |
| `load_new_version`, `keep_my_version`, `compare_versions` | none | none | The state `conflict` | A |
| `edit_file` | none | none | Read-only with `exportChange` | A |
| `show_export_changes` | none | none | Read-only with `exportChange` | A |
| `make_file` | none | none | The state `missing` | B |
| `go_to_section` (one entry for each section) | none | none | A project is open | B |

- Esc leaves focus mode when the focus is in the text and no popup is open. Esc first closes an open popup (the `@` picker, the spelling menu, the atom editor).
- F6 moves the focus to the next region: the navigator, the outline, the text, the context panel, the Inspector, the status bar. Hidden regions are not in the cycle.
- Shortcuts with no palette entry are in the About screen list "Keyboard shortcuts" (part B).

### 12.3 Shortcuts that the system uses

| Shortcut | Conflict | Decision |
|---|---|---|
| Cmd+Shift+C, Ctrl+Shift+C | Opens the developer tools of WebView2 and Chromium. The release build has no developer tools. | Keep (LD5). |
| Cmd+; | macOS "Check spelling" | The same function. |
| Cmd+Option+F | Some macOS programs use it for find | No find in M3. Keep. |
| Shift+F10 | The context menu on Windows and Linux | The spelling menu only on a marked word. Else the WebView menu (empty in the release build). |
| Cmd+Shift+Enter | none known | Keep. |
| F5, Ctrl+R, Cmd+R, with or without Shift | Reload of the page in WebView2 and in the browser build. A reload stops the async record and the async save, and loses the last changes. | (correction) The application stops these keys in the capture phase of the window (`isReloadShortcut`). |

## 13. Security

### 13.1 Rules

| ID | Rule | Owner | Test |
|---|---|---|---|
| S1 | The CSP of `SECURITY.md` Section 2.1 does not change. No `'unsafe-inline'`, no `'unsafe-eval'`, no `'wasm-unsafe-eval'`, no `blob:` script. The KaTeX CSS and fonts load from the application (`'self'`). | B | `security.test.ts`, e2e |
| S2 | No HTML text from a file or from a paste becomes live DOM. The code of `apps/desktop/src` does not use `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `createContextualFragment` or `dangerouslySetInnerHTML`. An ESLint rule (`no-restricted-properties` and `no-restricted-syntax`) stops them in `apps/desktop/src`. ProseMirror parses pasted HTML in a separate document with no script (E10). KaTeX makes its DOM with `createElement` (`katex.render`). | B (rule), A (code) | lint, e2e |
| S3 | A link never opens by a click. The `link` mark has no `href` in the DOM (the attributes `href` and `title` have `rendered: false`, R2). The command "Open the link" shows the full URL in a dialog. The dialog shows `new URL(href).href`, thus a host with Unicode characters shows in its `xn--` form. The button "Open" calls `open_external_link`. The backend accepts only `http`, `https` and `mailto` URLs of 2,048 characters or less. It parses each URL with the `url` crate and opens the parsed URL (`url.as_str()`) with the `open` crate (`open::that_detached`). | A (front end), B (backend) | Rust unit tests, unit test of the DOM of the mark, e2e |
| S4 | The backend stops each navigation of the main window to an address outside the application. A small internal Tauri plugin gives the `on_navigation` hook. | B | Rust unit test of the URL rule, native smoke test (C) |
| S5 | A file never sets a DOM `id`, `name`, `style` or event attribute. Each local attribute has `rendered: false` (Section 6.2). Only the render rules write DOM attributes. A unit test renders each node type and each mark type with values in all attributes, and checks the names of the DOM attributes. A heading ID shows as text in a decoration. A span class becomes `md-<class>` only if it agrees with `^[A-Za-z][A-Za-z0-9_-]{0,63}$`. Thus a file cannot use the classes of the application (`ps-*`) and cannot change a global name (DOM clobbering). Other attributes show only in the attribute editor, as text. | A | unit test of `toDOM`, e2e |
| S6 | A paste of HTML uses only the parse rules of Section 6.3. Tags and attributes that have no rule go away. A `data-ps-*` value is parsed with `JSON.parse` and goes through `checkNode` (`transformPasted`). An HTML paste of more than 1 MB pastes only the plain text. | A | unit test, e2e |
| S7 | The schema has no image node. M3 shows no image from a file. A file cannot give a CSS `url()`. | A | e2e (no request) |
| S8 | KaTeX options of Section 6.3. With `trust: false`, `\href`, `\url` and `\includegraphics` give the command name in red, with no link and no image (R7). `\htmlClass` and the other HTML commands give an error. A KaTeX error shows as text. | A | unit test with each command: the DOM has no `a`, no `img`, no `href` and no `src` |
| S9 | `app.security.freezePrototype` is `true` (Section 13.2). | B | e2e, native smoke test |
| S10 | The worker gets and gives only plain data. The client ignores a message with an unknown `type`. The document JSON from the worker goes through `nodeFromJson` and `checkNode`. | A | unit test |
| S11 | Size limits: text file 5 MiB, Markdown paste 1 MB, depth 100, URL length 2,048. Spelling: 10,000 words in one call, word length 64. Files: `editor-state.json` 256 KiB, `dictionary.txt` 512 KiB. | A, B | unit tests |
| S12 | The Vite alias makes the app and the worker use `decode-named-character-reference/index.js`. The browser file of that package sets `innerHTML` of an element and stops in a worker (E3). | B (Vite configuration) | unit test of the Vite configuration, e2e |
| S13 | The editor element has `spellcheck="false"`, `autocorrect="off"`, `autocapitalize="off"`. No text goes to a spelling service of the system or of the WebView. (correction) The first build set only `spellcheck`. Now the editor element also has `data-gramm="false"`, and the text fields of the atom editors have `spellCheck={false}`, `autoCorrect="off"` and `autoCapitalize="off"`. | A | unit test |
| S14 | `injectCSS: false`. The editor styles are in CSS files of the application. ProseMirror and KaTeX set styles only through the CSSOM (`style.cssText` and `element.style`), which the CSP permits. The review rendered a table with column widths under the production CSP and found no violation. No code calls `setAttribute('style', ...)` (KaTeX `throwOnError: true`). | A | e2e (no CSP violation at the open) |
| S15 | Problem messages and error texts from files show as React text. They are never HTML. | A, B | unit test |
| S16 | (correction) The code never calls `setContent`, `insertContent` or `insertContentAt` with JSON or HTML, and never uses the editor option `content`. For invalid JSON, Tiptap writes a warning and gives an empty document (R11). A save of this document would write an empty file. All documents and slices come from `nodeFromJson` and `checkNode` (OP8, Section 6.4). An ESLint rule (`no-restricted-syntax`) stops these calls in `apps/desktop/src/editor`. | A (code), B (rule) | lint, unit test |
| S17 | (correction) Only the internal clipboard with the token of the last copy can paste a raw node, an anchor or a comment anchor (Section 6.4). | A | unit test, e2e |

### 13.2 freezePrototype

**Decision:** `true`. This changes the M0 decision of `SECURITY.md` Section 2.3.

- **Advantage.** A key `__proto__` or `constructor` in a JSON or YAML file cannot change `Object.prototype` (prototype pollution). The application reads many files from co-authors.
- **Risk.** A library that writes a property of a plain object that `Object.prototype` also has (for example `toString`) stops with a `TypeError` in strict code.
- **Evidence.** E9: the editor with Tiptap 3.35.2, ProseMirror, KaTeX 0.19.1 and the core parser operates with a frozen `Object.prototype`. Open, typing, undo, save, KaTeX and paste had no error. R9: the 33 e2e tests of M1 passed with a frozen `Object.prototype` (React 19, the M1 screens and the mock adapter).
- **Condition.** The browser build also freezes `Object.prototype`. `apps/desktop/src/freeze.ts` (part B) is the first import of `main.tsx`. It calls `Object.freeze(Object.prototype)`. A second freeze in Tauri does no harm. Thus each e2e test runs with the freeze. If a test fails because of the freeze, part B tells the lead. The lead then decides.
- Part B changes `tauri.conf.json`, the row of `SECURITY.md` Section 2.3 and the test of the configuration.

### 13.3 The hostile project (e2e)

Part C makes the fixture project `fixtures/projects/hostile/`. Part B adds the mock scenario `hostile`, which uses the files of this fixture. The project is valid (`panelscribe check` gives no error). Its files contain these inputs:

| File | Content |
|---|---|
| `sections/introduction.md` | `<script>window.__pwned = 1</script>` as raw block. `<img src=x onerror="window.__pwned=2">` and `<svg onload="window.__pwned=3">` as raw inline. `<iframe src="javascript:window.__pwned=4">`. |
| `sections/introduction.md` | Links `[a](javascript:window.__pwned=5)`, `[b](data:text/html,<script>...</script>)`, `<javascript:alert(1)>` and `[c](vbscript:x)`. |
| `sections/introduction.md` | Math `$\href{javascript:window.__pwned=6}{x}$`, `$\url{javascript:x}$`, `$\htmlClass{ps-shell}{x}$`, `$\includegraphics{https://example.org/x.png}$`. |
| `sections/discussion.md` | Spans and divs with `{onclick="window.__pwned=7" style="background:url(https://example.org/x)"}`. A span with `{#__proto__}` and `{.ps-shell .x}`. A heading `# Title {#pwned}`. |
| `sections/discussion.md` | `<meta http-equiv="refresh" content="0;url=https://example.org">`, `<base href="https://example.org/">`, `<object>`, `<embed>`, `<form action="https://example.org">`, `<link rel="stylesheet" href="https://example.org/x.css">`, `<style>body{display:none}</style>`. |
| `sections/discussion.md` | Comment anchors with HTML in the author and in the comment text (M2b form). |
| `results/<id>.md` | A front matter with `title: "<img src=x onerror=window.__pwned=8>"` and the inputs of the first row in the body. |
| `figures/<id>/<id>.svg` | An SVG with `<script>` and `onload`. M3 does not show it. The test makes sure that nothing loads it. |
| `figures/<id>/figure.yaml`, `tables/<id>/table.csv`, `references/references.lock.json`, `panelscribe.yaml` | Text with HTML elements and `__proto__` keys. |

The e2e test (part C) opens each section and the Result text, types text, saves, and pastes an HTML clipboard with the same inputs. The test makes sure that:

- `window.__pwned` is `undefined` after each step.
- No dialog opens (`page.on('dialog')`), and no new page opens.
- No request leaves the origin of the application (`page.on('request')`).
- `securitypolicyviolation` events: none at the open of a file. A paste can give `script-src-attr` and `style-src-attr` events, because ProseMirror parses the HTML in a separate document (E10). The test accepts only these two directives during a paste.
- After a save, each raw node is in the file, byte for byte.
- `Object.isFrozen(Object.prototype)` is `true`.
- The DOM has no element with the `id` `pwned` and no class `ps-shell` from the file.
- (correction) Pasted HTML makes no raw node, no anchor and no invalid table. The test pastes HTML with `data-ps-clip` and a wrong token, and with a `data-pm-slice` context that names `rawBlock`. It also pastes invalid attributes (`<ol start="abc">`, `<th colspan="2">`). The next save succeeds (R3, R5, R6).

## 14. Speed

### 14.1 Budgets

| ID | Item | Budget | Measured in the scratch build (E2, E4) | How |
|---|---|---|---|---|
| P1 | Open of the document test (117,243 characters), from the click to the first paint of the text | < 1,000 ms | 106 to 373 ms | marks `ps-editor-open-start` and `ps-editor-ready` |
| P2 | Key press to the next frame, median | < 16 ms | 5.3 ms (E4), 5.9 ms (R10, with 1,643 spelling marks) | an init script: `keydown` time, then `requestAnimationFrame` and `MessageChannel` |
| P3 | Key press to the next frame, 95th percentile | < 50 ms | 18.9 ms (E4), 19.2 ms (R10) | as P2 |
| P4 | Main-thread time for each key | < 8 ms | 4.9 ms (E4), 6.1 ms (R10) | CDP `Performance.getMetrics` (`TaskDuration`) |
| P5 | Save of the document test in the worker | < 300 ms | 54 to 104 ms | the `ms` field of the worker result |
| P6 | Last key to the text on the disk | < 2,000 ms | about 1,150 ms | mock adapter write time. Not for the first save of a file that is not canonical (Section 7.6). |
| P7 | Worker time limit | 2,000 ms | Section 7.9 | unit test with a slow input |
| P8 | `@` picker with 1,000 items: key to the update of the list | < 50 ms | see Section 14.4 | e2e with a generated label index |
| P9 | Spell check of the document test: all marks complete | < 2,000 ms, no main-thread task longer than 50 ms | see Section 14.4 | e2e with the mock spelling |
| P10 | Main chunk growth | < 20 KB | see Section 14.4 | build output |
| P11 | Editor chunk (without KaTeX) | ≤ 450 KB | see Section 14.4 | build output |
| P12 | KaTeX chunk | ≈ 260 KB | 259 KB | build output |
| P13 | Worker chunk | ≤ 300 KB | see Section 14.4 | build output |

The scratch build ran in headless Chromium on the development computer.

(correction) R10 measured the budgets again on the same computer with a different page build. The open took 331 ms (first run), then 113 and 101 ms. With no `content-visibility`, the median was 13.5 ms, the 95th percentile 24.2 ms and the main thread work 13.8 ms for each key. Thus P4 needs `content-visibility`.

CI computers are slower. The e2e tests use P1 to P3 as limits. If CI is slower, part C records the CI numbers and asks the lead (open issue O9). Test limits change only with a measured reason.

### 14.2 Rules for speed

- The section screen uses `content-visibility: auto` with `contain-intrinsic-size: auto 120px` on each top-level block (E4). This decreases the work for each key from 15.5 ms to 4.9 ms. Part A checks the scroll to a position (outline, last place) with this rule.
- The outline, the context panel and the status bar update from the save results or 200 ms after a change. They do not update for each key.
- The editor component does not render React for each transaction. `useEditorState` selectors give only the values that change the toolbar state of the screen (no toolbar in M3) or the status.
- The node views are plain DOM node views (Section 6.3).

### 14.3 Chunks

| Chunk | Load | Owner |
|---|---|---|
| Main | At the start | B |
| Editor (Tiptap, ProseMirror, extensions, node views, picker) | `React.lazy(() => import('./editor/SectionEditor'))` when the first section screen opens. The navigator starts the load on hover. | B (lazy import), A (module) |
| KaTeX (JavaScript and CSS) | `import('katex')` at the first math node view. Math shows as TeX text until KaTeX is loaded. | A |
| Sessions (`apps/desktop/src/editor/sessions/`: save controller, label index, worker client) | (correction) `import('./editor/sessions')` at the open of a project, because B calls `flushAll`, `recheck` and `wordsByPath` before a section screen opens. The module has no static import of `@tiptap/*`, `katex` or the editor chunk. It gets the editor states and the loader from the editor chunk when a file opens in a view. | B (dynamic import), A (module) |
| Workers (editor worker and index worker, one chunk) | At the open of a project (index worker) and at the first open of a file (editor worker) | A |

(correction) The code of part B imports only types from `apps/desktop/src/editor/`, except the two dynamic imports of this table. An ESLint rule (`@typescript-eslint/no-restricted-imports` with `allowTypeImports: true`) stops other imports. Thus Tiptap and ProseMirror do not go into the main chunk (P10).

The KaTeX fonts are 1,072,948 bytes in 59 files. The build copies only the `woff2` files (256,168 bytes, open issue O11).

### 14.4 Build results (M3)

The production build of `apps/desktop` (`npm run build`, Vite 7) gives these chunks. The numbers come from one Linux container. A different computer gives different numbers.

| Chunk | Size | Gzip | Budget |
|---|---|---|---|
| `index` (main) | 531.91 kB | 147.94 kB | P10: growth under 20 KB |
| `SectionEditor` (editor, no KaTeX) | 497.57 kB | 151.49 kB | P11: ≤ 450 KB |
| `katex` (JavaScript) | 259.30 kB | 77.74 kB | P12: ≈ 260 KB |
| `markdown-worker` | 299.46 kB | — | P13: ≤ 300 KB |
| `sessions` | 96.76 kB | 27.84 kB | — |
| `index` CSS | 18.76 kB | 4.17 kB | — |
| `SectionEditor` CSS | 7.90 kB | 2.06 kB | — |

The editor code is in a separate chunk (A17, LD12). The worker chunk (P13) and the KaTeX chunk (P12) are inside the budget. The editor chunk (P11) is 498 kB, over the 450 kB budget (open issue for the lead). The worker chunk is near its budget. The main chunk grew more than the 20 KB of P10 (open issue for the lead). Before M3, the main chunk was 491,504 bytes. Now it is 531,912 bytes, thus the growth is 40,408 bytes. This growth is the screen code of part B and the catalogs. It is not the editor chunk: the ESLint import rule keeps the editor chunk out of the main chunk. The mock adapter is a separate chunk of the browser build only. It is not in the desktop (Tauri) build.

The e2e speed test (`apps/desktop/e2e/editor/speed.spec.ts`) measured the budgets of Section 14.1 in the production build. The Playwright web server runs `vite build` and `vite preview`. The test uses three scenarios. `large` is the document test. `manylabels` adds a references lock of 1,000 items, for P8. `spellcheck` adds a block of misspelled words to the document test, for P9. The measurements on one Linux container:

| Budget | Item | Limit | Measured |
|---|---|---|---|
| P1 | Open of the document test | < 1,000 ms | about 390 to 460 ms |
| P2 | Key to the next frame, median | < 16 ms | about 8 ms |
| P3 | Key to the next frame, 95th percentile | < 50 ms | about 20 ms |
| P8 | `@` picker with 1,000 items, key to the list | < 50 ms | about 10 ms |
| P9 | Spell check of the document test, all marks | < 2,000 ms, no task over 50 ms | about 250 ms; longest main-thread task 0 to 63 ms |

The spell check marks all 500 words well inside the time budget. One decoration transaction of the block of misspelled words can reach 50 to 80 ms. The browser counts such a task as long. Section 14.1 keeps P1 to P3 as the hard e2e limits and records P8 and P9. A long task over the 50 ms budget is an open issue O9 for the lead. The e2e prints the real number and fails only on a task over 150 ms, which is a UI freeze.

A fix for the lead and part A: dispatch the marks of one group in smaller batches, so no main-thread task renders many marks.

The e2e suite of `apps/desktop` has 129 tests: 88 tests in 14 editor spec files (`apps/desktop/e2e/editor/`) and 41 tests in the M1 suites. The script injection test (`security.spec.ts`, A15 and LD10) proves that no script from a file or from the clipboard runs. The global flag stays undefined. The paste raises only the CSP directives `script-src-attr`, `style-src-attr` and `style-src-elem`. These directives show that the policy blocked the inline code. (correction) The paste test also pastes style elements with `@import`, style sheet links, network images, objects, and `javascript:` and `data:` links. It fails on each request to a server that is not the preview server. It also fails on a new raw node, and on a new link with a `javascript:` or `data:` address.

## 15. Backend and IPC changes

### 15.1 New commands

| Command | Arguments (JSON) | Result (JSON) | Errors |
|---|---|---|---|
| `take_snapshot_with_text` | `{ "sessionId", "relativePath", "text": string, "kind": "before-save" or "before-load" }` | `SnapshotResult` | `path.*`, `session.not_found`, `history.*`, `input.invalid` (text larger than 64 MiB, other kind) |
| `check_spelling` | `{ "language": "en-US" or "en-GB", "words": string[] }` | `{ "unknown": number[] }` (the indexes of the unknown words) | `input.invalid` (more than 10,000 words, a word longer than 64 characters, an unknown language) |
| `suggest_spelling` | `{ "language", "word": string }` | `{ "suggestions": string[] }` (6 or fewer) | `input.invalid` |
| `read_editor_state` | `{ "sessionId" }` | `EditorState` | `session.not_found`, `io.failed` |
| `write_editor_state` | `{ "sessionId", "state": EditorState }` | `null` | `session.not_found`, `input.invalid` (larger than 256 KiB after the oldest entries go; with more than 500 files, the oldest entries go first), `io.failed` |
| `open_external_link` | `{ "url": string }` | `null` | `link.invalid`, `io.failed` (key `error.link_open_failed`) |
| `subscribe_app_events` | `{ "onEvent": Channel }` | `{ "subscriptionId": string }` | none |
| `confirm_close` | `{ "close": boolean }` | `null` | none |

- `take_snapshot_with_text` makes a snapshot of the given kind with no dedupe. The snapshot has the files of the project, but `relativePath` has the given text. The file on the disk does not change. The path must be a Markdown file in `sections/` or `results/`. The path can be absent on the disk (a removed file, Section 5.5). Then the snapshot has the path with the given text. `SnapshotInput` gets a new field `replace: Option<ReplacedFile>` (path and bytes). `collect.rs` uses these bytes for the path and never reads the path from the disk.
- (correction) The kinds `before-save` and `before-load` are new values of `SnapshotKind`. They go into `crates/backend/src/types.rs`, the core type (`packages/core/src/platform/adapter.ts`) and `IPC.md` (part B). [`FORMAT.md`](FORMAT.md) Section 12.1 has them already. `SnapshotKind::is_before()` gives `true` for them, thus the retention keeps them for 7 days. `ManualSnapshotKind` of `take_snapshot` does not change. The catalog gets `history.kind.before_save` ("Before save") and `history.kind.before_load` ("Before load of a new version"). The first design used the kind `auto`. The retention thins `auto` snapshots after one day, and the history list does not show why the snapshot exists.
- `confirm_close` with `close: false` stops the close. The window stays open, and the backend stops its timer of 10 s (Section 7.7).
- `EditorState` is the JSON of [`FORMAT.md`](FORMAT.md) Section 13.6. `read_editor_state` gives the empty state if the file does not exist or is invalid.
- The app event of `subscribe_app_events` is `{ "type": "closeRequested" }`. Section 7.7 gives the rules.
- `check_spelling` and `suggest_spelling` need no session. They do not read project files.
- `IPC.md` gets a new Section "Editor commands" with these rows and rules, and the new codes in Section 9.1 and 9.2 (part B).

### 15.2 New error codes and keys

| Code | Message key | `params` | Meaning |
|---|---|---|---|
| `input.invalid` | `error.input_invalid` | `field` | An argument is not in its limits. |
| `link.invalid` | `error.link_invalid` | `url` (the first 200 characters) | The URL is not `http`, `https` or `mailto`, or it is too long. |
| `io.failed` | `error.link_open_failed` | `url` | The system cannot open the URL. |

### 15.3 Capabilities

`apps/desktop/src-tauri/capabilities/default.json` gets `allow-take-snapshot-with-text`, `allow-check-spelling`, `allow-suggest-spelling`, `allow-read-editor-state`, `allow-write-editor-state`, `allow-open-external-link`, `allow-subscribe-app-events`, `allow-unsubscribe-app-events` and `allow-confirm-close`. (correction) The first list did not have `allow-unsubscribe-app-events`: the command stops the app events of a window (Section 7.7). The test `each_command_has_exactly_one_permission` finds a missing row. No plugin permission is added.

### 15.4 Rust modules

| Module | Content | Tests |
|---|---|---|
| `crates/backend/src/spelling.rs` | Dictionaries with `include_str!`, `OnceLock`, `check(language, words)`, `suggest(language, word)`, limits | Known and unknown words in both languages, U+2019, limits, the time for 20,000 words < 50 ms (release) |
| `crates/backend/src/links.rs` | `check_external_url(text) -> Result<Url, AdapterError>` | Each scheme, `javascript:`, `data:`, `file:`, spaces, length, user name and password in the URL (refused), IDN host |
| `crates/backend/src/editor_state.rs` | Read and write of `editor-state.json` with the atomic write, the limits and the LRU rule | Invalid JSON, a large file, 501 entries |
| `crates/backend/src/history/` | `ReplacedFile` in `SnapshotInput`, `take_snapshot_with_text` in `session.rs`, the kinds `before-save` and `before-load` | The snapshot has the new text. The disk file does not change. A path that is not on the disk. A path that the snapshot would skip (`skippedFiles`). Path rules. The retention of the new kinds. |
| `apps/desktop/src-tauri/src/commands.rs` | The 8 commands, `open::that_detached`, the close rule of Section 7.7, the navigation plugin of S4 | `ipc_tests.rs`: each command with the camel case arguments, the refusals |

New crates:

| Crate | Version | Licence | Where | Reason |
|---|---|---|---|---|
| `spellbook` | 0.4.2 | MPL-2.0 | `crates/backend` | Spell check (Section 10). Dependencies `hashbrown` 0.17.2 and `foldhash` 0.2.0 are in `Cargo.lock`. |
| `open` | 5.4.5 | MIT | `apps/desktop/src-tauri` | Open a URL with the system browser. |
| `url` | 2.5.9 (now in `Cargo.lock`) | MIT OR Apache-2.0 | `crates/backend` (direct dependency) | URL parse for S3. |

`tauri-plugin-opener` (Apache-2.0 OR MIT) is not used. It adds a plugin with its own permissions. The front end needs only one fixed command.

### 15.5 Core changes (additive)

| Export | File | Owner |
|---|---|---|
| `nodeFromJson`, `checkNode` (the core loader, now internal) | `packages/core/src/markdown/prosemirror/index.ts` | B |
| `countManuscriptWords`, `ManuscriptWordCount`, `WordCountPart` | `packages/core/src/markdown/word-count.ts` | B |
| `findExportChanges(text: string, canonicalBody: string): ExportChangePlace[]`, `ExportChangePlace` (`line`, `column`, `rule`, `excerpt`) | `packages/core/src/markdown/export-changes.ts` | B |
| `parseProjectDictionary`, `addToProjectDictionary`, `ProjectDictionary` | `packages/core/src/spelling/project-dictionary.ts` | B |
| `SCIENCE_WORDS` | `packages/core/src/spelling/science-words.ts` | B |
| `writeMarkdownFileUnchecked` (the writer with no round trip check, only for the recovery log) | `packages/core/src/markdown/write.ts` | B |
| Check code `dictionary.invalid_entry` | the project check | B |
| `SnapshotKind` gets `'before-save'` and `'before-load'` (correction) | `packages/core/src/platform/adapter.ts` | B |

No M2 type, field or function changes. `nodeFromJson` and `checkNode` keep their signatures and their behaviour. `packages/core/test/api.test.ts` gets the new exports.

### 15.6 Platform adapter

`DesktopAdapter` (`apps/desktop/src/platform/types.ts`) gets the methods of Section 17.2 as required members. The core `PlatformAdapter` does not change. The Tauri adapter and the mock adapter have each method (part B).

## 16. Tests

### 16.1 Unit tests

| File | Content | Owner |
|---|---|---|
| `apps/desktop/test/editor/schema.test.ts` | LD1: the Tiptap schema and the core schema are equal (Section 6.5). Each fixture of `fixtures/markdown` loads with `nodeFromJson` and `checkNode`. Each local attribute has `rendered: false`. | A |
| `apps/desktop/test/editor/extensions.test.ts` | The parse rules of each node and mark. `toDOM` gives no `id`, `name`, `style` or event attribute (S5), with values in all attributes. Span classes. Links have no `href` and no `title`. `renderText` of each atom and of each raw node. A copy and a cut of a selection with each node type give no error (R3). | A |
| `apps/desktop/test/editor/guards.test.ts` | G1 to G10, each with the input that it prevents and a save of the result. The meta `panelscribe:allowAnchors`. | A |
| `apps/desktop/test/editor/input-rules.test.ts` | Each input rule, also in code, math and raw (no change). G7 cases. | A |
| `apps/desktop/test/editor/worker.test.ts` | The protocol. A slow input stops at the time limit and gives `timeLimit`. A crash gives `worker`. The next request uses a new worker. The depth limit. | A |
| `apps/desktop/test/editor/save-controller.test.ts` | With a fake adapter and fake timers: SV1 to SV11 (also SV8b and SV8c) and each row of Section 7.4 and 7.5. Also OP7b, the first-save snapshot with its exact text (Section 7.6), the retries, `flushAll` and `recheck`. Also the events during `loading`, the kept states with unsaved edits, a change during a load again, and the states of Section 7.8. | A |
| `apps/desktop/test/editor/recovery.test.ts` | `record_edit` at most one time in 500 ms, also during continuous typing for 10 s. The last record 500 ms or less after the last change. The unchecked text. The fallbacks after a time limit (Section 7.3). No record after a save. | A |
| `apps/desktop/test/editor/picker.test.ts` | The open rules of Section 5.8 (not in an e-mail address, code, math or raw). The filter, the group order, the insertion, Shift+Enter, the ARIA attributes. | A |
| `apps/desktop/test/editor/paste.test.ts` | S6, S17, the HTML of Word, Google Docs and LibreOffice (open issue O12), plain text, Paste as Markdown, the 1 MB limit. The cases of R3 to R6: no paste rules, line ends in plain text, invalid attribute values, a `data-pm-slice` context and tables with `colspan`. The internal clipboard with the right token and with a wrong token. | A |
| `apps/desktop/test/editor/spelling.test.ts` | SP1 to SP10 (also SP7b), the cache, the groups of 50 blocks, the project dictionary match rules. The word files of `fixtures/spelling/` (Section 10.3). | A |
| `apps/desktop/test/editor/katex.test.ts` | S8: `\href`, `\url` and `\includegraphics` give no `a`, no `img`, no `href` and no `src`. `\htmlClass` gives the error view. The formulas of R7 render with `maxExpand: 1000`. `\def\a{\a}\a`, 5,000 nested braces and a text of more than 4,000 characters give the error view or the text. No `style` attribute in the error view. | A |
| `apps/desktop/test/editor/last-place.test.ts` | The restore rules of Section 11. | A |
| `packages/core/test/word-count.test.ts` | Section 8.5. | B |
| `packages/core/test/export-changes.test.ts` | Each rule of `findExportChanges`. All 39 fixtures with the tag `pandoc-changes` give one or more places. All canonical fixtures give no place. The other fixtures give a maximum of 10 places with no Pandoc change, and the test lists them. | B |
| `packages/core/test/project-dictionary.test.ts` | The format of `FORMAT.md` Section 4.8, the sort order, comments, limits, the check code. | B |
| `packages/core/test/api.test.ts` | The new exports. | B |
| `apps/desktop/test/section-screen.test.tsx` | The layout, the narrow window rules, the outline, the context panel, the status bar items, focus mode, the palette commands. | B |
| `apps/desktop/test/adapters.test.ts`, `mock-adapter.test.ts` | The new adapter methods: argument names, results, errors. | B |
| `apps/desktop/test/security.test.ts` | `freezePrototype` is `true`. The CSP copies agree. The Vite alias and `worker.format: 'es'` exist. The ESLint rules of S2, S16 and Section 14.3 exist. | B |
| `crates/backend` and `ipc_tests.rs` | Section 15.4. | B |

### 16.2 End-to-end tests (part C)

All in `apps/desktop/e2e/editor/`. Playwright with `--trace off`. Screenshots with `deviceScaleFactor: 2`.

| File | Content |
|---|---|
| `open-save.spec.ts` | Open each section and the Result text. Type, wait, and read the mock file: the text is on the disk in less than 2 s. Reload the page: the cursor is at the last place. |
| `external-change.spec.ts` | Each row of Section 7.4. The conflict message and both actions. The history has both texts with the kinds `before-save` and `before-load`. A restore of a snapshot, "Keep the recovered edits" and a restore from the trash while a file is open and dirty (A20). |
| `clipboard.spec.ts` | (correction) A19. The test copies, cuts and pastes a selection with a raw node, a span anchor, a citation and math in the same editor. Then it saves. The file keeps each raw value. A paste from a different page makes no raw node. |
| `read-only.spec.ts` | Each reason of Section 5.4 with the scenario `limits`. The bar text and the action. No edit is possible. |
| `first-save.spec.ts` | A file that is not canonical: the form note, the snapshot before the save, "Save without a snapshot" after a snapshot failure. The export change warning. |
| `picker.spec.ts` | The `@` picker with the keyboard only. The group order in the Result pane and in the Introduction. Shift+Enter. Ctrl+Shift+F and Ctrl+Shift+C. Esc. The ARIA roles and `aria-activedescendant`. |
| `spelling.spec.ts` | The marks with the mock spelling. "Add to the project dictionary" writes `dictionary.txt`. "Ignore". No mark in a citation, a code span or a URL. |
| `focus-dark.spec.ts` | Focus mode on and off (Esc and the command). Dark mode. The contrast of the text, the atoms and the marks (4.5:1 for text, 3:1 for marks). |
| `security.spec.ts` | Section 13.3. |
| `speed.spec.ts` | P1 to P3 with the scenario `large`, P8 and P9. The test writes the numbers to the test output. |
| `screenshots.spec.ts` | The screenshots for `docs/demo/M3.md`. |

### 16.3 Fixture changes

| Change | Owner |
|---|---|
| `fixtures/projects/hostile/` (Section 13.3), and its row in `fixtures/projects/expected.json` | C |
| `fixtures/projects/minimal/dictionary.txt` with 2 words. If a test counts the files of `minimal`, C updates the count and gives the reason. | C |
| `fixtures/spelling/<name>.txt`: 4 texts for the measured target of Section 10.3 (correction). The first is `spell/text.txt` of R8 with 3 misspelled words added. Part A makes the `<name>.words.txt` files with its unit test. | C (texts), A (word files) |
| The mock scenarios `hostile`, `large` (the document test of `M2-DESIGN.md` 12.5 as `sections/discussion.md`) and `limits` (one file for each read-only reason) | B |

## 17. Work split

### 17.1 Files

Each file has one owner. A request for a change to a file of a different part goes into the notes file.

| Part | Files |
|---|---|
| A | `apps/desktop/src/editor/**`: the editor component, the extensions, the node views, the workers and their protocol, and the sessions module (save controller, label index, worker client). Also the `@` picker, the spell check front end, `editor.css` and the KaTeX CSS. Also `packages/core/src/ui-text/en/editor.json`, `apps/desktop/test/editor/**` and `fixtures/spelling/*.words.txt`. |
| B | Front end: `apps/desktop/src/components/**`, `App.tsx`, `views.ts`, `styles.css`, `main.tsx`, `freeze.ts`. Also `apps/desktop/src/theme/**`, `apps/desktop/src/project/**`, `apps/desktop/src/text/**`, `apps/desktop/vite.config.ts`, the root `eslint.config.js`, `packages/core/src/**` (except `en/editor.json`), `packages/core/test/**`, `packages/cli/src/text.ts`, `crates/backend/**`, `apps/desktop/src-tauri/**`, `docs/IPC.md`, `docs/SECURITY.md`, `scripts/check-licences.mjs`, `THIRD_PARTY_NOTICES.md`, `apps/desktop/test/*.test.ts(x)` |
| C | `apps/desktop/e2e/**`, `fixtures/projects/hostile/**`, `fixtures/projects/minimal/dictionary.txt`, `fixtures/projects/expected.json`, `fixtures/spelling/*.txt` (not `*.words.txt`), `docs/demo/M3.md` |
| Design (lead after this step) | `docs/M3-DESIGN.md`, `docs/FORMAT.md`, the root `package.json`, the dependencies in `apps/desktop/package.json` |

(correction) The first table gave no owner to `apps/desktop/src/text/**`, `packages/cli/src/text.ts` and `THIRD_PARTY_NOTICES.md`. It also named an ESLint file that does not exist. The catalog file `en/editor.json` is new. Part B adds it to the loaders first (`catalog.ts`, `apps/desktop/src/text/index.ts`, `packages/cli/src/text.ts`) with an empty object. Part A then adds the keys of the editor: the rows of Section 12.2 with owner A, and the keys `editor.*`, `picker.*`, `spelling.*` and `atom.*`. Part B owns all other new keys in `en/app.json`.

Order: part B first gives the core exports of Section 15.5 (`nodeFromJson` and `checkNode` first) and the empty catalog file. Part B also gives the adapter types of Section 17.2 with the mock methods. Part A can then start. The Tauri methods and the Rust commands follow.

### 17.2 Interface between A and B

```ts
// apps/desktop/src/platform/types.ts (part B)
import type { MigrationStep, PlatformAdapter, SnapshotResult, Unsubscribe } from '@panelscribe/core';

export type SpellingLanguage = 'en-US' | 'en-GB';

/** The last place of the cursor in a file (FORMAT.md, Section 13.6). */
export interface EditorPlace {
  /** The index of the top-level block, from 0. */
  block: number;
  /** The text offset in the block. */
  offset: number;
  /** FNV-1a (32 bits) of the UTF-8 bytes of the first 200 UTF-16 code units of the block (FORMAT.md 13.6). */
  blockHash: string;
  /** ISO 8601 time in UTC. */
  at: string;
}

/** The content of editor-state.json (FORMAT.md, Section 13.6). */
export interface EditorStateFile {
  formatVersion: 1;
  spellingLanguage: SpellingLanguage | null;
  /** The key is the path relative to the project root. */
  files: Record<string, EditorPlace>;
}

export type AppEvent = { type: 'closeRequested' };

export interface DesktopAdapter extends PlatformAdapter {
  readonly migrationSteps?: readonly MigrationStep[];
  /** A snapshot of the given kind in which relativePath has the given text. The disk does not change. */
  takeSnapshotWithText(
    sessionId: string,
    relativePath: string,
    text: string,
    kind: 'before-save' | 'before-load',
  ): Promise<SnapshotResult>;
  /** Give the indexes of the unknown words. A maximum of 10,000 words. */
  checkSpelling(language: SpellingLanguage, words: readonly string[]): Promise<number[]>;
  /** Give 6 suggestions or fewer. */
  suggestSpelling(language: SpellingLanguage, word: string): Promise<string[]>;
  readEditorState(sessionId: string): Promise<EditorStateFile>;
  writeEditorState(sessionId: string, state: EditorStateFile): Promise<void>;
  /** Open an http, https or mailto URL with the system. */
  openExternalLink(url: string): Promise<void>;
  subscribeAppEvents(onEvent: (event: AppEvent) => void): Promise<Unsubscribe>;
  /** Answer a "closeRequested" event. close: false keeps the window open (Section 7.7). */
  confirmClose(close: boolean): Promise<void>;
}
```

```ts
// apps/desktop/src/editor/types.ts (part A)
import type { AdapterError, ManuscriptWordCount, ValidationIssue } from '@panelscribe/core';
import type { TextKey } from '../text';
import type { DesktopAdapter, EditorPlace, SpellingLanguage } from '../platform/types';

export interface EditorFileRef {
  sessionId: string;
  /** For example "sections/introduction.md" or "results/growth.md". */
  relativePath: string;
  kind: 'section' | 'result';
}

export type ReadOnlyReason =
  | 'session'
  | 'check'
  | 'timeLimit'
  | 'tooDeep'
  | 'tooLarge'
  | 'worker'
  | 'frontMatter'
  | 'exportChange'
  | 'missing'
  | 'readFailed';

export type SaveState =
  | { kind: 'loading' }
  | { kind: 'clean' }
  | { kind: 'dirty' }
  | { kind: 'saving' }
  | { kind: 'conflict'; removed: boolean }
  | { kind: 'cannotSave'; cause: 'check' | 'worker' | 'snapshot' | 'write'; error: AdapterError | null }
  | { kind: 'readOnly'; reason: ReadOnlyReason; error: AdapterError | null }
  | { kind: 'missing' };

export interface EditorStatus {
  file: EditorFileRef;
  save: SaveState;
  /** ManuscriptWordCount.text. Null before the first worker result. */
  words: number | null;
  /** False if the file on the disk is not in the canonical form and no save occurred after the open. */
  canonical: boolean;
  spellingLanguage: SpellingLanguage;
  /** The number of marked words. Null while the first spell check runs. */
  spellingProblems: number | null;
}

export interface OutlineEntry {
  /** WordCountPart.headingIndex. */
  headingIndex: number;
  level: 1 | 2 | 3 | 4 | 5 | 6;
  title: string;
  ownWords: number | null;
  totalWords: number | null;
  /** True if the cursor is in this part. */
  current: boolean;
}

export interface Outline {
  /** ManuscriptWordCount.text. */
  totalWords: number | null;
  entries: OutlineEntry[];
}

export interface ContextItem {
  /** A citation key or a label, for example "smith2020" or "fig:growth.a". */
  key: string;
  /** For a citation: the first author, the year and the start of the title. Else null. */
  detail: string | null;
  /** False for a key that is not in references.lock.json or not in the project. */
  known: boolean;
}

export interface SectionContext {
  cited: ContextItem[];
  figures: ContextItem[];
  tables: ContextItem[];
  otherReferences: ContextItem[];
}

export interface PickerItem {
  /** The key that the atom gets, for example "fig:growth.a" or "smith2020". */
  key: string;
  /** The first line in the list. */
  label: string;
  /** The second line, for example the title. */
  detail: string | null;
}

/** The data of the "@" picker that comes from the project model (part B). */
export interface PickerSource {
  /** The figures and their panels, in story order. Keys "fig:<id>" and "fig:<id>.<panel>". */
  figures(): readonly PickerItem[];
  /** Keys "tab:<id>". */
  tables(): readonly PickerItem[];
  /**
   * The citation keys of references/references.lock.json. In M3 the result is an array.
   * M6 can give a Promise (a search in Zotero). The picker shows the other groups first.
   */
  literature(query: string): readonly PickerItem[] | Promise<readonly PickerItem[]>;
}

export type EditorCommandId =
  | 'bold' | 'italic' | 'code' | 'link' | 'open_link' | 'remove_link'
  | 'paragraph' | 'heading_1' | 'heading_2' | 'heading_3'
  | 'bullet_list' | 'ordered_list' | 'quote' | 'code_block' | 'horizontal_rule'
  | 'insert_reference' | 'insert_figure_reference' | 'insert_citation'
  | 'inline_math' | 'display_math' | 'footnote' | 'edit_item' | 'edit_attributes'
  | 'table_add_row' | 'table_add_column' | 'table_delete_row' | 'table_delete_column'
  | 'undo' | 'redo' | 'paste_markdown' | 'save_now' | 'save_without_snapshot'
  | 'next_spelling_problem' | 'spelling_suggestions'
  | 'load_new_version' | 'keep_my_version' | 'compare_versions'
  | 'edit_file' | 'show_export_changes';

export interface EditorCommand {
  id: EditorCommandId;
  labelKey: TextKey;
  /** Null for a command with no shortcut. The key gives the text for this system. */
  shortcutKey: TextKey | null;
}

export interface SectionEditorProps {
  adapter: DesktopAdapter;
  file: EditorFileRef;
  /** False if the session is read-only. */
  canWrite: boolean;
  /** 'screen': the section screen. 'pane': the Result text pane (Section 5.2). */
  layout: 'screen' | 'pane';
  /** The group order of the "@" picker (Section 5.8). */
  pickerOrder: 'figuresFirst' | 'literatureFirst';
  pickerSource: PickerSource;
  focusMode: boolean;
  spellingLanguage: SpellingLanguage;
  /** The place from editor-state.json. Null: the start of the file. */
  initialPlace: EditorPlace | null;
  onStatus(status: EditorStatus): void;
  onOutline(outline: Outline): void;
  onContext(context: SectionContext): void;
  /** At most one time in 2 s (Section 11). */
  onPlace(place: EditorPlace): void;
  /** The problems of this file. They replace the earlier problems of the file. */
  onProblems(relativePath: string, issues: readonly ValidationIssue[]): void;
  /** Esc in the text with no open popup, while focus mode is on. */
  onLeaveFocusMode(): void;
  /** The commands of this editor changed. The palette reads them again with commands(). */
  onCommandsChange(): void;
}

export interface SectionEditorHandle {
  focus(): void;
  scrollToHeading(headingIndex: number): void;
  /** Select the first citation or reference with this key. */
  selectFirstOccurrence(key: string): void;
  /** The commands that are available now. */
  commands(): readonly EditorCommand[];
  runCommand(id: EditorCommandId): void;
}

// apps/desktop/src/editor/SectionEditor.tsx (part A): the default export, for React.lazy.
// export default forwardRef<SectionEditorHandle, SectionEditorProps>(...)

// apps/desktop/src/editor/sessions/index.ts (part A). Part B loads it with import() (Section 14.3).
export interface EditorSessions {
  /** Save each dirty file. Wait a maximum of timeoutMs. Give the paths that still have unsaved changes. */
  flushAll(timeoutMs: number): Promise<{ unsaved: string[] }>;
  /**
   * Read the hash of these open files again and apply Section 7.4. Part B calls it after
   * restore_snapshot ('all'), keep_recovered_edits, restore_from_trash and delete_to_trash.
   */
  recheck(paths: readonly string[] | 'all'): Promise<void>;
  /** Stop all work of the session. Part B calls it after flushAll and before closeProject. */
  dispose(sessionId: string): void;
  /** The word count of each Markdown file (label index), for the navigator and for M8. */
  wordsByPath(): ReadonlyMap<string, ManuscriptWordCount>;
  /** The save state of each open file, for the navigator and the close dialog. */
  saveStateByPath(): ReadonlyMap<string, SaveState>;
  /** Called when wordsByPath or the save state of a file changes. */
  subscribe(listener: () => void): () => void;
  /** True if one or more files have unsaved changes. */
  hasUnsaved(): boolean;
}
// export function getEditorSessions(adapter: DesktopAdapter, sessionId: string): EditorSessions;
// The sessions module lists sections/ and results/ with listProjectDir, and subscribes to the
// project events itself (subscribeProjectEvents accepts more than one subscriber).
```

Part B renders `SectionEditor` in the section screen and in the Result pane, and gives the props. Part B shows the outline, the context panel and the status bar from the events. It adds the commands of `commands()` to the palette. Part B calls `flushAll` before each close (Section 7.7), and `flushAll` and `recheck` around the M1 commands of Section 7.4. Part A does not import from `components/`. Part B imports only types from `apps/desktop/src/editor/`, except the dynamic imports of Section 14.3.

(correction) The review changed the first interface in these items:

- The kind argument of `takeSnapshotWithText` and the argument of `confirmClose`.
- The cause `worker` of `cannotSave`.
- `recheck`, `saveStateByPath`, `ManuscriptWordCount` in `wordsByPath`, and the module path `sessions/`.
- The `query` argument and the Promise of `literature`.

### 17.3 Needs of later milestones

The review checked the design against the plans of M4, M5, M6, M8 and M11. M3 does not build these functions. The table gives what M3 must not block, and the hook that M3 gives.

| Milestone | Need | What M3 gives |
|---|---|---|
| M4 (Result pane, legend editor with panels) | An editor for a legend in the Figure Workspace, with panel references. | `layout: 'pane'`. A new `EditorFileRef.kind` `'legend'` is an additive change. One view for each file (Section 7.1): the Result pane shows a file that is open in the section screen as read-only. Front matter changes go through the save controller (SV8c) with a new method `writeFrontMatter(path, frontMatter)`, which uses the same queue and hash rules. A drop handler for figure files (Section 6.4). |
| M5 (references filled by the resolver; "N references changed" with Undo) | The chips show "Fig. 1a". A change of an ID changes many files, also open files, and one Undo reverts all. | Node views get their text from a label source (`label(kind, key): string or null` and `subscribe`). M3 gives no source, and the chip shows the key. A change of the label updates the DOM of the node view with no transaction. The change of many files goes through the save controller (SV8c): for an open file, one transaction in its editor with its own history group. For a closed file, a write with the hash condition. The "Undo" of M5 makes the reverse change in the same way. The kept states (Section 7.1) make this possible for files that are not on the screen. |
| M6 (citation chips with Zotero data) | The chip shows "Smith 2020". The picker searches Zotero. | The same label source as M5. `PickerSource.literature` can give a Promise. |
| M8 (dashboard values from word counts) | Words by section and by part, for all files, also closed files. | `wordsByPath()` gives `ManuscriptWordCount` for each Markdown file from the index worker. The values of open files come from their save results, thus they include unsaved edits. |
| M11 (comments and suggestion mode on the same schema) | New marks or nodes for suggestions, and commands that change comment anchors. | A new mark or node goes into the core schema first. The schema test then finds the missing local extension (Section 6.5). Guards G5 and G8 let a transaction with the meta `panelscribe:allowAnchors` through (Section 6.7). The internal clipboard keeps comment anchors (Section 6.4). |

## 18. Open issues

The numbers O1 to O21 in this section are the open issues of M3. A reference to an open issue of a different design names that design, for example `M2-DESIGN.md` O12.

| ID | Issue | Owner |
|---|---|---|
| O1 | An exact check of export changes: Pandoc reads the old text and the canonical text, and M7 compares the results. M3 uses the rules of `findExportChanges` (Section 5.6). | Lead, M7 |
| O2 | (correction) Proposal: the new kinds `before-save` and `before-load` (Section 15.1). The retention keeps them for 7 days with no change of its code (`is_before`). `FORMAT.md` Section 12.1 has the kinds now. The lead confirms the decision, or the design goes back to the kind `auto`. | Lead |
| O3 | The module worker with `new URL(..., import.meta.url)` in WKWebView (macOS) and WebKitGTK (Linux) is UNVERIFIED. The native smoke test opens a file. If it fails, Vite can build the worker as a classic script (`worker.format: 'iife'`). Then the worker module must have no dynamic `import()`, because Vite cannot split an `iife` worker. | C |
| O4 | The depth limit of 100 comes from Chromium measurements (E2). The stack of WebKit can be smaller. The native smoke test opens a file with 100 levels. | C |
| O5 | The main text total, and the sections that it contains, for each journal profile (`main_text_words`). The word count rules of Nature and Cell are UNVERIFIED (Section 8.4). | Lead, M5, M8 |
| O6 | A project setting for the spelling language in `panelscribe.yaml`. M3 keeps the language for each computer. | Lead |
| O7 | The UK dictionary has the `-ise` forms. Some journals use the `-ize` forms (Oxford spelling). A third dictionary is possible. | Lead |
| O8 | Find and replace in a file and in the project. | Lead |
| O9 | The speed numbers on the CI computers (P1 to P4). The limits change only with a measured reason. | C |
| O10 | The licence check does not see data files. Part B adds the section "Data files" to `THIRD_PARTY_NOTICES.md` through `scripts/check-licences.mjs` (Section 10.6). | B |
| O11 | The KaTeX CSS refers to `woff2`, `woff` and `ttf` files. Vite copies all of them (1,072,948 bytes). An own copy of the CSS with only `woff2` decreases this to 256,168 bytes. | A, B |
| O12 | The HTML of Word, Google Docs and LibreOffice on the clipboard is UNVERIFIED. Part C records real clipboard HTML of each program as test data. | C, A |
| O13 | The forms of the atom editors (Section 5.9) are sketches. A test with 2 or 3 users can change them. | Lead |
| O14 | New glossary terms: "project dictionary", "focus mode", "context panel", "atom", "canonical form" (if not there). | Lead |
| O15 | (correction) The source of the built-in word list of a minimum of 2,000 words (Section 10.3). Possible sources: our own list from open-access Methods texts, or a larger SCOWL list (size 70 or 80) with the same licence notices. Panelscribe cannot use a medical word list with a GPL or an unknown licence. | Lead, B |
| O16 | (correction) The internal clipboard is in memory and keeps only the last copy. A paste after a restart of the application uses the HTML rules. Raw nodes and anchors then become text. | Lead |
| O17 | (correction) Rule SP7b does not check words with a capital first letter in a sentence. The module does not find a spelling error in a proper name or a gene name. A test with users can change the rule. | Lead |
| O18 | (correction) Drop on Windows. The window has no `dragDropEnabled` key, thus Tauri uses `true` and replaces the drop handler of WebView2. Then a drop of HTML or text from a different program does not get to the page (Section 6.4). The lead selects one of two fixes before M4. Fix 1: `"dragDropEnabled": false`, and window listeners that stop a drop outside the editor. Fix 2: keep `true` and use `onDragDropEvent` of Tauri for the figure files. Nobody tested this on Windows. | Lead, M4 |
| O19 | (correction) No test of M3 ran the native parts of the security design. These are the navigation plugin (S4), `freezePrototype` in the Tauri WebView (S9) and the CSP of the Tauri build. The browser build proves only the CSP of `vite preview` and the freeze of `freeze.ts`. A native smoke test (Xvfb and the Linux bundle, as in M1) opens the hostile project. It runs "Open the link" and "Cancel", and tries a navigation of the main window. Then it checks the URL of the window and `Object.isFrozen(Object.prototype)`. | Lead, C |
| O20 | (correction) A reload can also come from the developer tools or from a crash of the WebView. Such a reload can lose the changes of the last 500 ms and of one worker request (Section 7.3). A record at `pagehide` needs the writer on the main thread. | Lead |
| O21 | (lead) On macOS, Cmd+Q gives the event `ExitRequested`. The close rule (Section 7.7) stops only `CloseRequested`. Thus Cmd+Q does not wait for the last save. The recovery log has the text of the last `record_edit`. Thus the loss is the changes of the last 500 ms and of one worker request. The fix needs a native test on macOS. | Lead, M10 |

### 18.1 Decisions of the lead

These decisions apply to M3. Each decision gives the open issue or the request that it closes.

- **O2:** The lead confirms the snapshot kinds `before-save` and `before-load`.
- **O6:** M3 keeps the spelling language for each computer. A project setting is a later change.
- **O7:** M3 has no third dictionary for the `-ize` forms. The lead examines this again after M9.
- **O8:** Find and replace is not in M3. The lead adds it to the plan after M9.
- **O13:** The forms of the atom editors stay as they are. A test with users comes after M9.
- **O14:** The new glossary terms go into the glossary in M4.
- **O3, O4 and O19:** The lead ran a native smoke test of the Linux debug build with `tauri-driver` and WebKitGTK 2.52.6 under Xvfb. All 10 checks pass:
  - The page origin is `tauri://localhost/`, and `Object.prototype` is frozen (S9).
  - The Methods file opens editable, and the autosave writes the typed text to the disk. Thus the module worker operates in WebKitGTK (O3).
  - A file with 95 levels of block quotes opens editable, with no crash (O4).
  - The CSP stops `eval` and an inline script.
  - The hostile project runs no script (LD10).
  - A navigation of the main window to `https://example.org/` does not occur (S4).
- **Native tests that did not run:** M3 has no native test in WKWebView (macOS) or WebView2 (Windows). The smoke test is not in CI. The lead adds it to CI in a later milestone.
- **O16, O17 and O20:** These are known limits of M3. No change.
- **O18:** The lead selects the fix for the drop on Windows at the start of M4.
- **O21:** This is a known limit of M3. The recovery log keeps the loss small. M10 adds the fix and a native test on macOS.
- **P10, P11 and P13:** The lead accepts the sizes of Section 14.4 for M3. The new limits are a main chunk growth of less than 45 KB and an editor chunk of 500 KB or less. The worker limit stays at 300 KB. The lead examines the sizes again after M9.
- **P9 and O9:** The test records the long tasks of the spell check. A task of more than 150 ms makes the test fail. A later change sends the marks of one group in smaller parts.
- **Spell check order (request of part A):** The module checks the blocks in the order of the document. No change in M3.
- **Editor state (request of part B):** The behaviour of part B is correct. With more than 500 files, the oldest entries go first. The table of Section 15 now agrees.
- **`.gitattributes` (request of part B):** The lead accepts the line `crates/backend/dictionaries/** -text`.
- **Label of `statements` (note of part B):** The navigator shows the ID. A later milestone adds the key `nav.statements`.
