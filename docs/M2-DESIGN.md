# M2a design: the Markdown mapper

This document gives the design of milestone M2a. Three parts build M2a at the same time:

- **Part A**: the syntax extensions, the parser and the canonical writer.
- **Part B**: the ProseMirror schema, the mapper between the tree and ProseMirror JSON, and the CLI command.
- **Part C**: the fixtures, the Pandoc oracle, the round-trip tests, the property tests and the performance tests.

Section 15 gives the files of each part. `packages/core/src/markdown/types.ts` and `packages/core/src/markdown/index.ts` give the types and the signatures. [`FORMAT.md`](FORMAT.md) Sections 7 and 8 give the rules for authors.

**Key principle.** Panelscribe reads Markdown as Pandoc 3.14 reads it. Where CommonMark and Pandoc do not agree, Panelscribe follows Pandoc. Section 8 lists the cases. A few differences stay. Section 8.2 lists them, with the reason.

## 1. Scope

M2a reads and writes this syntax:

- The CommonMark blocks of FORMAT.md Section 7: paragraphs, ATX headings, thematic breaks, block quotes, bullet lists, ordered lists, fenced and indented code blocks.
- The CommonMark inlines: emphasis, strong emphasis, inline code, inline links, autolinks and hard line breaks.
- Citations and references: `[@a]`, `[see @a, p. 3; -@b]`, `@a`, `@a [p. 3]`.
- Inline math `$...$` and display math `$$...$$`.
- Footnotes: `[^1]` and `[^1]: text`.
- Pipe tables.
- Raw nodes for all other syntax (Section 7.7).

These items are not in M2a:

- **M2b**: fenced divs, bracketed spans, heading attributes, math attributes `{#eq:id}` and comment anchors. In M2a, each of these is a raw node. Section 6.3 gives the extension points. M2b adds node types and optional fields. It does not change or remove a type or a field.
- **M3**: the Tiptap editor. M2a gives the ProseMirror schema and the JSON. The node names and mark names are the Tiptap v3 names. Section 11.6 gives the rules for M3.
- **M5**: the resolver. M2a gives the list of citations and references in source order (`listCitations`).

## 2. Acceptance

The tests use these terms:

- `parse` is `parseMarkdown`. `write` is `writeMarkdown`.
- `sem` is `semanticTree`. It removes positions and source details (Section 9.2).
- `pm(t)` is `proseMirrorToMdast(mdastToProseMirror(t))`.

The M2a acceptance criteria:

| ID | Criterion | Test |
|---|---|---|
| A1 | Semantic round trip: `sem(parse(write(parse(x)))) = sem(parse(x))` | Each fixture, and the property tests |
| A2 | Canonical form: `write(parse(c)) === c` for each canonical file `c` | Each fixture output file |
| A3 | Idempotent writer: `write(parse(write(parse(x)))) === write(parse(x))` | Each fixture, and the property tests |
| A4 | A1, A2 and A3 also pass through the ProseMirror path: replace `parse(x)` with `pm(parse(x))` | Each fixture, and the property tests |
| A5 | Raw nodes keep their bytes: each line of the value of a raw node is a substring of the input | Each fixture, and the property tests |
| A6 | No text loss: each word of the input is in the output (Section 12.4, property P3) | Property tests |
| A7 | Pandoc agreement: the normalized Pandoc JSON of `x` agrees with the tree of `x` (Section 12.2) | The oracle files of each fixture |
| A8 | `parse` never throws for a string input | Property tests |
| A9 | Speed: Section 12.5 | Performance test |
| A10 | Pandoc stability: the normalized Pandoc JSON of `write(parse(x))` is equal to the normalized Pandoc JSON of `x` (Section 12.2). Thus the first save does not change the export. | The two oracle files of each fixture |

There are at least 100 fixtures (Section 12.1). A fixture with the tag `pandoc-changes` is a documented exception to A10 (Section 8.2).

## 3. Differences from PLAN.md

| PLAN.md | M2a | Reason |
|---|---|---|
| remark-parse 11 | micromark 4.0.3 and mdast-util-from-markdown 2.1.0, with no unified | remark-parse is a thin unified wrapper around these two packages. The wrapper adds no function that M2a needs. |
| remark-stringify 11 | Own canonical writer | The canonical form (FORMAT.md Section 8) and the Pandoc escape rules need full control. mdast-util-to-markdown escapes for CommonMark, not for Pandoc. |
| remark-math 6 | Own math tokenizer | remark-math does not follow the Pandoc rules. Examples: `$5 and $6`, `US$5`, `$ x$`, inline `$$x$$`. Section 7.5 gives the rules. |
| Display math is a block | Display math is an inline node | Pandoc reads `$$...$$` as inline content in a paragraph. |
| Remark for the mapper | Own micromark extensions for citations, math and pipe tables | GFM tables split cells at each `\|`. Pandoc does not split in code, math, raw HTML and TeX. |

## 4. Experiments

All experiments are in the scratch folder of the design step. They are not in the repository. Part C makes the permanent fixtures from them.

### 4.1 Pandoc compared with CommonMark

The experiments ran the Pandoc sidecar (`-f markdown-smart -t json`) and micromark with the GFM table, GFM footnote and math extensions on the same inputs. A script made a short summary of each tree.

| Area | Inputs | Same result | Different result |
|---|---|---|---|
| Blocks | 112 | 35 | 77 |
| Lists | 59 | 23 | 36 |
| Citations | 108 | 13 | 95 (CommonMark has no citations) |
| Math | 48 | 20 | 28 |
| Inline syntax | 83 | 41 | 42 |
| Pipe tables | 60 | 25 | 35 |
| Footnotes, headings and escapes | 70 | 16 | 54 |

The comparison ignores the difference between Pandoc `Plain` and `Para`, and the automatic heading IDs of Pandoc.

Section 8 lists the differences and the Panelscribe rule for each.

### 4.2 Prototype of the citation and math extensions

A prototype micromark extension parsed citation groups, textual citations, inline math and display math. It used the Pandoc grammar of Section 7.4 and Section 7.5. The comparison with Pandoc gave these results:

| Input set | Inputs | Same as Pandoc | Different |
|---|---|---|---|
| Citations, set 1 | 64 | 60 | 4 |
| Citations, set 2 | 44 | 39 | 5 |
| Math | 48 | 46 | 2 |

Each difference has a cause that the design handles:

- `[@a]{.c}`, `[@a]^1^` and `(@a)` are M2b syntax or raw syntax (Section 7.7).
- The prototype had no footnote extension and no reference definitions.
- `@a [b]` with a definition `[b]: url` is a link in Pandoc. Rule C9 in Section 7.4 handles it.
- `$` followed by a tab: micromark gives a tab as the code -2, not 9. Rule M3 in Section 7.10 handles it.
- `\begin{align}` in a paragraph is raw TeX (Section 7.7).

The prototype found two micromark problems. Section 7.10 gives the rules that prevent them:

1. **A loop with no end.** A text construct that contains a line end, and that ends at the end of the paragraph, made micromark loop. The cause: the last chunk had only one exit event. Then `subtokenize` made a jump from an index to the same index. The fix: put all characters in child data tokens, as `codeText` does.
2. **Quadratic time.** 20,000 `[` characters took 3.6 s (14 s with the development build of micromark). Each `[` scanned to the end of the paragraph. The fix: a memo of the bracket search (rule M6).

### 4.3 Speed of the prototype

A file with 20,000 words and 300 citation groups (170,000 characters) took 110 ms to parse (120 ms with the development build). The first parse took 190 ms.

### 4.4 Decision on remark-math

remark-math 6 (micromark-extension-math 3.1.0) gives a different tree from Pandoc for 28 of 48 math inputs. The own tokenizer of the prototype gives the same tree as Pandoc for 46 of 48 inputs. Thus M2a uses an own tokenizer.

### 4.5 Design review experiments

The design review ran 857 new inputs through the Pandoc sidecar. Most inputs are manuscript text. Examples are citations next to punctuation, text in brackets, dollar amounts, e-mail addresses, years at a line start, HTML comments and `p < 0.05`. Two more scans tested 128 HTML tag names and 40 TeX environment names in a paragraph. The results changed these rules:

| Area | Finding | Rules |
|---|---|---|
| Footnotes | `[^1]: a` and `[^2]: b` on two adjacent lines are two definitions. The first design made one definition and lost the second note. | F3 |
| Code fences | A fence with no closing fence is paragraph text, and the lines after it are normal blocks. The first design made a raw block to the end of the file. | B12 |
| Lists | `@smith2020. We found` and `@key)` at a paragraph start are example lists. `IV. x` and `II. Results` are lists with one space. `p. 5` is text. | B8, C12 |
| Lists | In a list item, each Pandoc list marker ends a paragraph, also `2.`, `a.` and `(1)`. | B6 |
| Math | `$5%$` is text: a `%` comment needs a line end. `$$$$` is text. | X3, X6 |
| HTML | An HTML comment, `<?x?>` and `<!X>` do not end a paragraph. The Pandoc block tags (Section 7.12) end a paragraph, also in the middle of a line. | B1, B14, P12 |
| TeX | `\begin{figure}` ends a paragraph, also in the middle of a line. Math environments stay inline. `\x {a}` and `\é` are raw TeX. | B1, B20, P12, Section 7.7 |
| Headings | Pandoc removes a closing `#` run also with no space before it: `# C#` is the heading `C`. | B2 |
| Tables | `[x\|y](u)` in a cell splits the cell. `` `x\|y` `` keeps the backslash. | T5, Section 10.7 |
| Writer | Text that ends with `!` before a link gives an image. In `**a**_b_`, Pandoc does not read `_b_` as emphasis. `*a***b**` is correct in both parsers. | Sections 10.2 and 10.3 |
| Emphasis | `**Terms.**Tumour` is strong text in Pandoc and plain text in CommonMark. The first save then escapes the `*` characters. | Section 8.2 |
| Oracle | Pandoc changes tabs to spaces, and it removes the spaces at the ends of inline code. | Section 12.2 |

## 5. Dependencies

### 5.1 New dependencies

Part A and part B install the packages from the repository root:

```sh
flock /tmp/panelscribe-npm.lock npm install --save-exact -w packages/core <package>@<version>
```

| Package | Version | Kind | Part | Reason |
|---|---|---|---|---|
| `micromark` | 4.0.3 | dependency | A | The CommonMark tokenizer with an extension API. |
| `micromark-core-commonmark` | 2.0.4 | dependency | A | Part A wraps the CommonMark constructs (Section 7.3). The citation scanner uses `codeText` and `characterEscape`. |
| `micromark-util-character` | 2.1.1 | dependency | A | Character classes: `markdownLineEnding`, `markdownSpace`, `asciiAlphanumeric`, `unicodePunctuation`. |
| `micromark-util-types` | 2.0.3 | dependency | A | The types of constructs and tokenizers. |
| `micromark-extension-gfm-footnote` | 2.1.0 | dependency | A | The syntax of footnote calls and definitions. Part A wraps it (Section 7.6). |
| `mdast-util-from-markdown` | 2.1.0 | dependency | A | Makes a tree from micromark events. Part A gives own handlers. |
| `micromark-factory-space` | 2.1.0 | dependency | A | `factorySpace` for the wrapped CommonMark constructs (`syntax/wrap.ts`). |
| `micromark-util-normalize-identifier` | 2.0.1 | dependency | A | The citation scanner compares a bracket with the labels of the reference definitions (rule C11), as CommonMark does. |
| `prosemirror-model` | 1.25.13 | dependency | B | The schema and the JSON check (Section 11.1). |
| `fast-check` | 4.11.0 | devDependency | C | Property tests (Section 12.4). |

All packages and their dependencies have the MIT licence. Each part runs `node scripts/check-licences.mjs` after the install.

Part A uses no other package from the micromark family directly. These packages come in as dependencies, for example: `micromark-util-symbol` 2.0.1, `decode-named-character-reference` 1.3.0, `devlop` 1.1.0, `debug` 4.4.3, `@types/mdast` 4.0.4 and `orderedmap` 2.1.1. `THIRD_PARTY_NOTICES.md` lists all of them.

### 5.2 Packages that M2a does not use

| Package | Reason |
|---|---|
| `remark-parse`, `unified` | Not necessary (Section 3). |
| `remark-stringify`, `mdast-util-to-markdown`, `mdast-util-gfm-footnote` | The writer is own code. `mdast-util-gfm-footnote` needs `mdast-util-to-markdown`. Part A writes the footnote handlers. |
| `remark-math`, `micromark-extension-math`, `mdast-util-math` | Wrong rules (Section 4.4). |
| `micromark-extension-gfm-table`, `mdast-util-gfm-table` | Wrong cell rules (Section 7.8). |
| `@tiptap/*` | M3 installs Tiptap in the desktop application. The core package does not need it. |

### 5.3 Browser safety

`packages/core` stays browser-safe. The micromark packages have no Node imports in the production build. The `development` export condition of `micromark` loads `debug`, which has a browser build. `prosemirror-model` uses the DOM only in `DOMParser` and `DOMSerializer`. M2a does not call them. The test `packages/core/test/browser-safety.test.ts` stays as it is.

### 5.4 Version agreement with Tiptap

`@tiptap/pm` 3.35.2 needs `prosemirror-model` `^1.25.12`. Version 1.25.13 agrees. Thus npm keeps one copy in the root `node_modules` when M3 installs Tiptap. M2a and M3 exchange JSON only. Thus two copies would also work.

## 6. Modules and public API

### 6.1 Files

```text
packages/core/src/markdown/
  types.ts                 # Types (design step)
  index.ts                 # Public API (design step; part A fills in the bodies of its functions)
  errors.ts                # The error classes (design step; no part changes it)
  runs.ts                  # A: inline content to runs and back (Section 9.3); the design step gives the signatures
  text.ts                  # A: normalizeMarkdownText, display width
  file.ts                  # A: readMarkdownFile, writeMarkdownFile
  parse.ts                 # A: parseMarkdown, the post-pass
  syntax/                  # A: micromark extensions
    index.ts               #    pandocSyntax(state), pandocFromMarkdown(), the wrapped GFM footnote constructs
    state.ts               #    per-parse state and memo (rule M6)
    wrap.ts                #    wrapped CommonMark constructs (Section 7.3)
    chars.ts, stream.ts    #    character classes (rule M3) and helpers for constructs (Section 7.10)
    brackets.ts            #    the bracket scanner (rules C6, M6 and M7)
    citation.ts            #    citation group and textual citation
    citation-grammar.ts    #    the pure Pandoc citation grammar
    math.ts                #    inline and display math
    math-grammar.ts        #    the pure Pandoc math grammar
    pipe-table.ts          #    pipe table flow construct
    raw-block.ts           #    raw block flow constructs
    raw-inline.ts          #    raw inline text constructs
    raw.ts                 #    the block tags, math environments and URI schemes of Pandoc (Section 7.12)
    attributes.ts          #    the Pandoc attribute block recognizer
  normalize.ts             # A: normalizeMarkdownTree
  semantic.ts              # A: semanticTree
  check.ts                 # A: checkMarkdownTree
  path.ts                  # A: tree paths as linked lists (Section 12.5)
  write/                   # A: the canonical writer
    index.ts               #    writeMarkdown
    escape.ts              #    escape rules (Section 10.3)
    blocks.ts, inlines.ts, table.ts, footnotes.ts
  lists.ts                 # A: listCitations, listRawNodes
  prosemirror/             # B
    index.ts               #    the part B API: the design step gives the signatures, part B fills in the bodies
    schema.ts              #    proseMirrorSchemaSpec, createProseMirrorSchema
    to-prosemirror.ts      #    mdastToProseMirror
    from-prosemirror.ts    #    proseMirrorToMdast
    path.ts                #    paths of child indexes for error messages
```

The lead adds one line to `packages/core/src/index.ts`: `export * from './markdown/index.js';`.

`packages/core/package.json` sets `"sideEffects": false`. Thus the desktop build does not contain the mapper until M3 uses it. A module of the core must not have an import for side effects only. The test `browser-safety.test.ts` finds such an import. Section 12.6 gives the size of the desktop build.

### 6.2 Functions

`index.ts` gives the exact signatures. This table gives the contract.

| Function | Part | Contract |
|---|---|---|
| `normalizeMarkdownText(text)` | A | Remove a byte order mark (U+FEFF) at the start. Change each CRLF and each CR to LF. Report the two changes. |
| `parseMarkdown(body)` | A | Call `normalizeMarkdownText`, then parse. Positions refer to the normalized text. Never throw for a string. |
| `writeMarkdown(tree)` | A | Call `checkMarkdownTree`. If there are problems, throw `MarkdownTreeError`. Else call `normalizeMarkdownTree` and write the canonical body text. |
| `checkMarkdownTree(tree)` | A | Find the problems that stop a correct write (Section 10.11). A tree from `parseMarkdown` has no problems. |
| `normalizeMarkdownTree(tree)` | A | Make the canonical tree (Section 9.1). Do not change the input. |
| `semanticTree(tree)` | A | Make the tree that the tests compare (Section 9.2). |
| `readMarkdownFile(text)` | A | Normalize the text. Split the front matter with `splitFrontMatter`. Parse the body. |
| `writeMarkdownFile(file)` | A | Write the front matter text, then one blank line, then the canonical body (Section 10.10). |
| `isCanonicalMarkdown(body)` | A | `writeMarkdown(parseMarkdown(body)) === body`. False if the writer throws `MarkdownTreeError`. The CLI command does not use it: the command compares the full file with front matter (Section 14). |
| `listCitations(tree)` | A | Each citation item in source order, with its group (Section 6.4). |
| `listRawNodes(tree)` | A | Each raw node in source order. |
| `inlineToRuns(children)`, `runsToInline(runs)` | A | In `runs.ts`. Not public. Section 9.3. `normalizeMarkdownTree` and the ProseMirror mapper use them. |
| `mdastToProseMirror(tree)` | B | Map the tree to ProseMirror JSON (Section 11.4). The result agrees with the schema. |
| `proseMirrorToMdast(doc)` | B | Check the JSON against the schema. If it does not agree, throw `ProseMirrorMapError`. Else map it to a tree with no positions (Section 11.5). |
| `createProseMirrorSchema()` | B | Make a `Schema` of `prosemirror-model` from `proseMirrorSchemaSpec`. |

`markdown/index.ts` exports `./prosemirror/index.js`. Thus part B adds its exports in its own file, and only part A changes `markdown/index.ts`.

### 6.3 Node types and M2b extension points

`types.ts` gives each node type and each field. The tree is a subset of mdast. These types are new:

| Type | Kind | Fields |
|---|---|---|
| `citationGroup` | inline | `mode` (`bracketed` or `textual`), `items` |
| `inlineMath` | inline | `value` |
| `displayMath` | inline | `value`, `attributes` (M2b) |
| `rawInline` | inline | `value`, `reason` |
| `rawBlock` | block | `value`, `reason` |

These mdast types have changes:

| Type | Change | Reason |
|---|---|---|
| `list` | New field `delimiter`. No `spread` on `listItem`. | Pandoc keeps the delimiter. Section 10.4 uses one `spread` value for each list. |
| `table` | New field `columnWidths`. No `tableCell` header flag. | Pandoc gives relative widths for wide tables (Section 10.7). The first row is the header row. |
| `code` | No `meta` field. | A fenced code block with more than one info word is not a code block in Pandoc (rule B11). |
| `link` | Reference links are raw nodes. | Section 7.7. |
| `heading` | Optional field `attributes` (M2b). | Heading attributes. |

The M2b extension points:

- `types.ts` declares `MdAttributes` now. `MdHeading.attributes` and `MdDisplayMath.attributes` are optional fields. M2a never sets them.
- `types.ts` declares `MdDiv` and `MdSpan` now. M2b adds them to the unions `MdBlock` and `MdInline`.
- The ProseMirror schema reserves the attribute `attributes` (default `null`) on `heading` and `displayMath`. M2b adds a `div` node. M2b adds a bracketed span with text as the mark `span` with the attribute `attributes`, not as a node. A mark keeps the text in the span editable, as the comment marks of Tiptap do. M2b adds the mark at the end of the mark order. Thus the rank of the M2a marks does not change.
- The `span` mark has `excludes: ''`. Nested spans need two marks of the same type on one text. With the default `excludes`, ProseMirror keeps only one of them.
- In step 2 of Section 9.3 and in N5, a `span` mark matches only a `span` mark with equal attributes. A `link` mark has the same rule for `url` and `title`. If not, two adjacent spans with different attributes become one span.
- ProseMirror cannot put a mark on empty text. Thus an empty span becomes an inline atom node, for example `spanAnchor` with the attribute `attributes`. Pandoc 3.14 writes the end of a Word comment as an empty span: `[]{.comment-end comment-id="0"}`. The attribute is `comment-id`, not `id`.
- A span with the class `comment-start` contains the text of the comment, not the text that the comment marks. Thus M2b does not map the content of this span to a mark on the document text. M2b keeps the comment text in a node that is not part of the document text.
- M2b removes no raw reason. For valid M2b syntax, M2b makes the new nodes in place of raw nodes with the reasons `fenced-div`, `bracketed-span`, `heading-attributes` and `math-attributes`.
- Code that reads a tree has a default branch for a node type that it does not know.

### 6.4 Citations and references in source order

`listCitations` walks the tree in document order: depth first, children in order. Pandoc puts a note at the place of its reference. Thus the walk visits a footnote definition at its first reference (rules F2 and F6). It visits a definition with no reference at its place in the source. Each item of each group gives one `CitationOccurrence`. The field `kind` is `reference` if `findReservedPrefix(key)` (from `ids.ts`) finds a reserved prefix.

The M5 resolver uses `groupIndex`, `itemIndex` and `groupSize` to divide a mixed group into runs (FORMAT.md Section 6.1). It uses `prefix` and `suffix` to find a page locator on a reference (PLAN.md Section 5).

Citations can be in the prefix or the suffix of a citation item, for example `[see @a, p. 3 and @b]`. Pandoc reads `@b` as a textual citation in the suffix of `a`. `listCitations` also gives these citations, with the field `inAffix` set to `true`. They come after the items of their group, in source order.

A footnote definition with no reference is not in the Pandoc result. `listCitations` gives the citations of such a definition with the field `inUnusedFootnote` set to `true`. M5 can show a problem for them, or ignore them.

`listCitations` does not find citations in raw nodes. Section 16, O9 gives the raw nodes that can contain citations.

### 6.5 Files with front matter

`readMarkdownFile(text)`:

1. Call `normalizeMarkdownText(text)`.
2. Call `splitFrontMatter` on the normalized text.
3. If the result is `ok`, `frontMatter` is the normalized text up to the start of the body. Else `frontMatter` is null and the body is the full text.
4. Parse the body. Positions refer to the body. The blank line after the front matter is part of the body. The parser ignores it.

The result has `frontMatterUnclosed: true` if `splitFrontMatter` gives `unclosed`. The M1 validation reports this problem. `readMarkdownFile` parses the full text as body in this case.

## 7. Parser

### 7.1 Pipeline

`parseMarkdown(body)` does these steps:

1. Call `normalizeMarkdownText(body)`.
2. Make a new parse state (`syntax/state.ts`). It contains the memo of rule M6, the list counter of rule M5 and the footnote labels. Each parse has its own state. Do not use module-level state.
3. Call `fromMarkdown(text, { extensions: [pandocSyntax(state)], mdastExtensions: [pandocFromMarkdown(state)] })`.
4. Run the post-pass of Section 7.11. The post-pass changes the mdast tree into the types of `types.ts`.

The micromark extension `pandocSyntax(state)` contains:

- The wrapped CommonMark constructs of Section 7.3. The extension disables the original constructs by name (`disable.null`).
- The text constructs: citation group, textual citation, inline math, display math, raw inline constructs and the wrapped character escape.
- The flow constructs: pipe table and the raw block constructs.
- The wrapped GFM footnote constructs (Section 7.6).

### 7.2 Input text

- `normalizeMarkdownText` removes U+FEFF at offset 0 only. It changes CRLF to LF, then each remaining CR to LF. Pandoc 3.14 removes a CR that is not before LF. Thus `a`, CR, `b` is `a b` in Panelscribe and `ab` in Pandoc. A CR alone is rare.
- micromark also removes U+FEFF at the start of its input. Then its positions do not agree with the text. Pandoc reads a second U+FEFF as text. Thus the parser reads a placeholder for a second U+FEFF and puts U+FEFF back in the tree.
- micromark changes U+0000 to U+FFFD. The writer writes U+FFFD. Thus a file with U+0000 changes at the first save. This is the CommonMark rule. Pandoc 3.14 keeps U+0000.
- Tabs stay in the text. micromark gives a tab as the codes -2 and -1 (rule M3).
- Positions count UTF-16 code units, as JavaScript strings do.

### 7.3 Blocks

At the start of a block, Pandoc tries the block parsers in a fixed order (pandoc 3.14, `Readers/Markdown.hs`, function `block`):

1. Fenced code, YAML block, bullet list.
2. HTML div, fenced div, heading, HTML block.
3. Table, indented code, TeX block, line block.
4. Block quote, thematic break, ordered list, definition list.
5. Footnote definition, reference definition, paragraph.

Part A uses `add: 'before'` and wrapped constructs to get the same result.

**Interrupt rule (B1).** In Pandoc, a paragraph continues to the next blank line. Only these lines end a paragraph with no blank line:

- A backtick fence that has a closing fence (rules B10 and B12).
- An HTML start tag or end tag whose name is a Pandoc block tag (Section 7.12). For `script`, only the start tag. An HTML comment, `<?`, `<!` and CDATA do not end a paragraph. Thus `<style>` and `<span>` do not end a paragraph, but `<pre>` and `</div>` do.
- `\begin{name}` with a matching `\end{name}`, if `name` is not a math environment (Section 7.12).
- Inside a list item only: a list item marker (rules B6 and B9). This includes a Pandoc marker (`a.`, `(1)`, `#.`, `@label.`) and a marker at the start of a lazy line.

Each other block construct gives `nok` if `this.interrupt` is true. This includes ATX headings, block quotes, thematic breaks, tilde fences, pipe tables, footnote definitions and all raw block constructs. A wrapped construct is a copy of the CommonMark construct with a new name and a guard in `tokenize`. The copy keeps the fields `continuation`, `exit`, `resolve`, `resolveAll`, `resolveTo` and `concrete`.

**Open inline (B1a).** A line of rule B1 does not end the paragraph if it is in math or in a code span of the paragraph. Pandoc reads the inline content first. A citation key and an autolink are one item: a `$` or a backtick in them does not start math or a code span.

In a list item, a code span cannot have a line that starts with a list item marker (Pandoc). Thus the marker starts a list, and the backticks are text. Math can have such a line.

**Block tags in a line (P12).** A Pandoc block tag or a `\begin{name}` of rule B1 in the middle of a line also ends the paragraph in Pandoc. Pandoc then reads the tag or the environment as a block. Panelscribe keeps such a paragraph as one raw block (post-pass step P12).

| Rule | Syntax | Panelscribe rule |
|---|---|---|
| B2 | ATX heading | `#` to `######`, then a space, a tab or the line end. Seven or more `#` give a raw block `atx-heading-level` (one line). Pandoc gives a level-7 heading, but Tiptap has levels 1 to 6 only. Section 7.3.1 gives the closing `#` run. |
| B3 | Setext heading | Only after a paragraph of one line. The post-pass changes a setext heading with a line end in its content into a paragraph (rule P6). |
| B4 | Thematic break | CommonMark rule. It does not interrupt a paragraph. |
| B5 | Block quote | CommonMark rule. It does not interrupt a paragraph. A lazy line continues the paragraph. |
| B6 | List item | Markers `-`, `+`, `*`, and `1.` or `1)` with 1 to 9 digits. Outside a list item, a marker does not interrupt a paragraph. Section 7.3.1 gives the rule inside a list item. |
| B7 | Bullet characters | A change of the bullet character does not start a new list. The post-pass joins the lists (rule P4). |
| B8 | Pandoc list markers | A marker that CommonMark does not know gives a raw block `list-marker` (Section 7.7). Section 7.3.1 gives the markers. |
| B9 | Nested ordered list | Inside a list item, an ordered list must start at 1 (`1.`, `01.`). A marker with a different number ends the paragraph, and the line is paragraph text (rule P5). Section 7.3.1 gives the details. |
| B10 | Fenced code | A backtick fence interrupts a paragraph. A tilde fence does not. |
| B11 | Fence info | The info text after the fence is empty or one word with no white space, no backtick, no `{` and no `}`. Then the block is a code block and `lang` is the word. A word with an attribute block, or an attribute block only, gives a raw block `fenced-code-attributes`. Other info text: the construct gives `nok`, and the lines are paragraph text (Pandoc reads them as inline code). |
| B12 | Unclosed fence | A fence with no closing fence in its container gives `nok`. The fence line is paragraph text, and the next lines are normal blocks (Pandoc). The search for the closing fence uses the memo of rule M6. |
| B13 | Indented code | CommonMark rule. |
| B14 | HTML block | CommonMark rule (types 1 to 7) at a block start, or as an interrupt of rule B1. The value has no white space before the tag. A comment, `<?`, `<!X` or CDATA is a block only with white space after its end, or with its end on a later line. Else step P13 divides the paragraph, but after spaces the markup is inline. |
| B15 | Pipe table | Section 7.8. |
| B16 | Other Pandoc tables | Raw block `pandoc-table` (Section 7.7). A grid table needs a last separator line, and each line starts with `+` or `|`. Else the lines are paragraph text (Pandoc). |
| B17 | Line block | Raw block `line-block` (Section 7.7). |
| B18 | Definition list | Raw block `definition-list` (Section 7.7). |
| B19 | YAML block | Raw block `yaml-block` (Section 7.7). |
| B20 | TeX environment | Raw block `tex-block` (Section 7.7). It interrupts a paragraph as rule B1 gives. A math environment (Section 7.12) is never a raw block. At a block start and in a paragraph, it is a raw inline `tex-inline` in a paragraph (Pandoc). |
| B21 | Title block | Raw block `title-block` (Section 7.7). |
| B22 | Reference definition | Raw block `reference-definition`. A label that is a citation group (`[@a]: x`) gives `nok` and a paragraph, as in Pandoc. The construct `pandocLenientDefinition` reads two more Pandoc forms: spaces in the destination (`[a]: my figure`) and an attribute block (`[a]: a {width=50%}`). It adds the label to the defined labels, and a reference to the label is a raw node `reference-link`. |
| B23 | Footnote definition | Section 7.6. |
| B24 | Fenced div | Raw block `fenced-div` (Section 7.7). M2b changes this: a valid fenced div is a `div` node (M2B-DESIGN.md Section 7.1). The raw block `fenced-div` stays for rule AT10 only. |

#### 7.3.1 Details of the block rules

**Closing `#` run (B2).** A run of `#` at the end of a heading line is not part of the content (Pandoc). This is also true with no space before the run: `# C#` is the heading `C`. An escaped `\#` stays in the content. A closing run can come before an attribute block: `## a ## {#b}` is a heading with the text `a` and the ID `b`. After an attribute block, the closing run goes away. The attribute block is then text: `## a {#b} ##` is a heading with the text `a {#b}` (Section 16.1 and M2B-DESIGN.md rule H3).

**Setext headings (B3).** An attribute block at the end of the text line of a setext heading gives a raw node `heading-attributes`, as for an ATX heading. The underline must start at the start of the container content. An underline with spaces before it is paragraph text (Pandoc).

**Markers in a list item (B6 and B9).** In a list item, a line with less indentation than the item content can start a new item or a new list. Each CommonMark marker can do this (micromark already does). A paragraph that starts in a list item ends at each line that starts with a list marker (Pandoc). The marker can have 0 to 3 spaces after the content indentation:

- A bullet marker, `1.`, `1)` or `01.` starts a nested list.
- Another number (`2.`, `10)`) ends the paragraph. The line is the start of a new paragraph (construct `pandocListParagraphEnd`).
- A Pandoc marker (`a.`, `i.`, `(1)`, `#.`, `@label.`) ends the paragraph. The line starts a raw block `list-marker` (rule B8). Pandoc reads a nested list if the number of the marker is 1, else a paragraph. The raw block keeps the text for both cases.
- A marker at the start of a lazy line (`- a↵b. c`) ends the paragraph and the list. The line starts a block after the list.
- A marker in open math does not end the paragraph (rule B1a). A code span does not stop the marker: in a list, Pandoc ends the paragraph before the end of the code span.
- A line with 4 or more spaces after the content indentation continues the paragraph.

Outside a list item, a marker does not end a paragraph (`a↵b. c` and `> a↵> b. c` are one paragraph).

**Pandoc list markers (B8).**

- The example list markers are `@label.`, `@label)`, `(@label)`, `@.`, `@)` and `(@)`. A label is letters, digits, `_` and `-`, and it ends with a letter or a digit.
- Thus `@smith2020. We found` at a block start is an example list, not a citation (rule C12).
- `p.` before a space and a digit is not a marker.
- One uppercase letter with `.` (`A.`, `I.`) needs two spaces or the line end after it.
- A Roman numeral of two or more letters (`II.`, `IV.`) needs one space only.

### 7.4 Citations

The grammar is the Pandoc 3.14 grammar (`Parsing/Citations.hs` and `Readers/Markdown.hs`). `syntax/citation-grammar.ts` contains it as pure functions on strings. The micromark constructs find the extent. The grammar functions make the items.

| Rule | Item | Grammar |
|---|---|---|
| C1 | Key | The first character is a letter or digit, `_` or `*`, and each next character is a letter, a digit or `_`. A character of `:.#$%&-+?<>~/` is part of the key only before a letter, a digit or `_` (`:` and `/` also before `/`). "Letter or digit" is the Unicode categories L and N (Haskell `isAlphaNum`), and a combining mark (category M) ends the key. |
| C2 | Braced key | `@{` text `}`. The braces in the text must balance, and the text has no white space. The key is the text, and `@{}` gives a citation with an empty key (Pandoc). |
| C3 | Key start | `@`, or `-@` for SuppressAuthor. The source character before the `@` (or the `-`) is not a letter, not a digit and not `.` (thus `x²@b` is text). An escape is not text for this rule: `a\.@b` gives a citation. The `@` does not come directly after the closing delimiter of emphasis or strong emphasis (rule P11). |
| C4 | Bracketed group | `[`, optional white space, one or more items separated by `;`, optional white space, `]`. The group is not a citation group if `(`, `{` or `[` follows the `]`. |
| C5 | Item | Prefix, key, suffix. The prefix is the text before the first key at bracket depth 0. A prefix with `;` at depth 0 is not valid. The suffix is the text up to the next `;` or `]` at depth 0. |
| C6 | Opaque units | Escapes, code spans, math and balanced brackets are opaque in the bracket scanner. A `;`, `]` or `@` in an opaque unit has no effect. In a citation list, a key (C1 to C3) is also opaque: `[@{a$}; @b]` has no math. This scanner has its own memo. |
| C7 | Suffix space | In a bracketed group, the suffix starts with a space if there is white space after the key. Line ends in an affix become one space. A line end in inline math stays. |
| C8 | Failure | `[@a;]` and `[@a; and so on]` do not give bracketed groups. Then `@a` in them can be a textual citation. |
| C9 | Textual group | A key (C1 to C3), then optional white space with at most one line end, then an optional bracket (C11). A bracket with a citation list (`@a [@b; @c]`) adds items. A bracket with a suffix (`@a [p. 3]` or `@a [p. 3; @b]`) gives the suffix of the first item. |
| C11 | Bracket after a key | The bracket is not part of the group if it starts with `[^`, or if `[`, `(` or `{` follows it. It is also not part of the group if its label is a reference definition label (`this.parser.defined`). |
| C10 | Reference definition | A line `[@a]: x` is a paragraph with a citation group, not a reference definition (rule B22). |
| C12 | Example label | At a block start, `@a.` or `@a)` and a space or the line end is an example list marker (rule B8), not a citation. In a paragraph, Pandoc changes a textual citation whose key is the label of an example list into a number. Panelscribe keeps the citation. Section 8.2 lists this difference. |
| C13 | Emphasis in a group | Pandoc reads the text after an emphasis opener in the bracket content as emphasis, thus the opener can stop the group. An opener is a run of `*` or `_` with no white space after it, and no letter or digit before a `_` run. The group stops if no later delimiter of the same character follows, or if a citation key starts before it. The writer checks the normalized affix again (C7). |

**Kinds.** `kind` is `reference` if the key starts with a reserved prefix (`findReservedPrefix`). The parser does not check the ID after the prefix. M5 does this.

**Affix text.** An affix is Markdown source text. The parser takes it from the source with `sliceSerialize`. The writer writes it with no change. The editor (M3 and M6) changes an affix as text. `checkMarkdownTree` makes sure that a changed affix does not end the group (Section 10.11).

**Example.** `[see @a, p. 3; -@b]` gives:

```json
{ "type": "citationGroup", "mode": "bracketed", "items": [
  { "key": "a", "kind": "citation", "suppressAuthor": false, "prefix": "see", "suffix": ", p. 3" },
  { "key": "b", "kind": "citation", "suppressAuthor": true, "prefix": "", "suffix": "" } ] }
```

**Constructs.**

- `citationGroup`: a text construct at `[` (code 91) with `add: 'before'`. It runs before the GFM footnote call and the CommonMark label start.
- `textualCitation`: a text construct at `@` (code 64) and `-` (code 45). It uses `this.previous` for rule C3.
- Both use the bracket scanner with the memo of rule M6.

### 7.5 Math

The rules are the Pandoc 3.14 rules (`Parsing/Math.hs`, function `mathWith`). The prototype gave the Pandoc result for 46 of 48 inputs.

| Rule | Item | Rule |
|---|---|---|
| X1 | Inline open | `$`, with no white space and no line end after it. |
| X2 | Inline close | `$`, with no white space and no line end before it, and no digit `0` to `9` after it. |
| X3 | Display | `$$` opens, and the next `$$` closes. White space after `$$` can occur, and a blank line ends the search. The content has one or more characters and does not start with `$`. Thus `$$$$` is text, and `$$ $$` is display math with an empty value. |
| X4 | Escape | `\` and the next character are one unit. `\$` does not close. |
| X5 | Braces | `{` ... `}` is a group. A `$` in a group does not close: `$\text{a $ b}$` is one math node. |
| X6 | Comment | `%` starts a TeX comment to the line end. A `$` in a comment does not close. A comment needs a line end after it, with no blank line. Else the search fails and the text is not math: `$5%$` and `$\text{%}$` are text (Pandoc). |
| X7 | Value | The value is the text between the delimiters, with no white space at the start or the end. |
| X8 | Line ends | Inline math can contain line ends, but not a blank line. The value keeps the line ends. |
| X9 | Order | The parser tries `$$` before `$`. `$x$$y$` gives two inline math nodes. `$$$x$$$` gives display math `$x` and the text `$`. |
| X10 | Not math | `$5 and $6`, `US$5` and `$ x$` are text. |

`inlineMath` and `displayMath` are text constructs at `$` (code 36). Display math is inline content. A paragraph with only display math is the normal form of an equation.

### 7.6 Footnotes

Part A wraps the two constructs of `micromark-extension-gfm-footnote` and writes own `fromMarkdown` handlers. The GFM construct for `![^label]` runs only if the source before the `]` can be such a label (rule M6).

| Rule | Item | Rule |
|---|---|---|
| F1 | Label | One or more characters with no white space, no `^`, no `[` and no `]`. The post-pass changes a footnote call with a different label into a raw inline `reference-link`. It changes such a definition into a raw block `footnote-definition`. |
| F2 | Match | A call matches a definition with the same label. The match is case-sensitive (Pandoc). A call with no match is text. |
| F3 | Interrupt | A definition does not interrupt a paragraph (rule B1), but with one exception. In a footnote definition, a line that starts with `[^label]:` ends the definition and starts the next definition. Thus `[^1]: a` and `[^2]: b` on two adjacent lines give two definitions (Pandoc). The parse state counts the open definitions, as rule M5 does for lists. |
| F4 | Content | The first line after `[^label]:` and the lines with 4 or more spaces of indentation. Lazy lines continue a paragraph, but not a line of rule F3. A blank line followed by a line with less indentation ends the definition. Pandoc also ends the definition at a line that starts with `[^label]` and no `:` (a difference of Section 8.2). |
| F5 | Call in a note | A call in a footnote definition is text (Pandoc). |
| F6 | Duplicates | Two definitions with the same label stay in the tree. A call refers to the last definition (Pandoc). |
| F7 | Unused | A definition with no call stays in the tree. Pandoc drops it. Panelscribe keeps the text. |
| F8 | Inline note | `^[text]` is a raw inline `inline-note`. |

The definitions stay at their place in the tree. The writer puts them at the end (Section 10.6).

### 7.7 Raw nodes

A raw node keeps the exact source text. The application shows it as plain text and never as live HTML. The writer writes its value with no change.

**Raw blocks.**

| Reason | Syntax | Start | End |
|---|---|---|---|
| `atx-heading-level` | `####### x` | 7 or more `#` and a space or the line end, at a block start | The line end |
| `definition-list` | `Term` then `: def` or `~ def` | A line, then one optional blank line, then a definition line. A definition line starts with up to 3 spaces, `:` or `~`, and a space or a tab. | Before a blank line, if the next line has less than 4 spaces of indentation and is not a definition line |
| `fenced-code-attributes` | ```` ```{.r} ````, ```` ```py{.c} ````, ```` ```{=html} ```` | A fence with an attribute block in the info text | The closing fence |
| `fenced-div` | `::: {#box:terms .box}` | 3 or more `:` and a word or an attribute block, at a block start | The matching closing line of 3 or more `:`. Nested divs count. With no closing line, the construct gives `nok`. In M2b, this reason stays for rule AT10 only (M2B-DESIGN.md Section 7.7). |
| `footnote-definition` | `[^a^b]: x` | A footnote definition with a label that is not valid (F1) | The end of the definition |
| `html-block` | `<div>`, `<!-- x -->` | CommonMark HTML block start (rules B1 and B14). Also a paragraph with a Pandoc block tag (P12). | CommonMark HTML block end, or the end of the paragraph |
| `line-block` | `\| a` | `\|` and a space or the line end, at a block start, if no pipe table starts there | Before the first line that does not start with `\|` or a space, or the first blank line |
| `list-marker` | `a.`, `a)`, `(a)`, `i.`, `IV.`, `A.`, `(1)`, `#.`, `@.`, `@x.`, `@x)`, `(@)`, `(@x)`, 10 or more digits | A Pandoc ordered list marker that CommonMark does not know, at a block start (rule B8). One uppercase letter with `.` needs two spaces or the line end after the marker. `p.` before a space and a digit is not a marker. | As for `definition-list` |
| `pandoc-table` | Simple, multiline and grid tables | A grid line `+---+`; or text, then a line of two or more dash groups; or a dash line (not `---`), then text. | A blank line, or the closing dash line. With no closing dash line, the construct gives `nok`. |
| `pipe-table-shape` | A pipe table that Pandoc changes | Section 7.8 | The end of the table |
| `reference-definition` | `[x]: url` | CommonMark definition | CommonMark definition end |
| `table-caption` | `: Caption` or `Table: Caption` before or after a pipe table | The caption or the table | The end of the table or the caption |
| `tex-block` | `\begin{figure}` ... `\end{figure}` | `\begin{name}` at a block start or at a line of rule B1, if `name` is not a math environment, or a paragraph of step P12. | The end of the line with the matching `\end{name}` (nested environments with the same name count), or the end of the paragraph. With no matching `\end{name}`, the construct gives `nok`. |
| `title-block` | `% Title` | `%` at offset 0 of the body | The first blank line |
| `yaml-block` | `---`, `key: value`, `---` | A line `---` (and spaces) at a block start, followed by a line that is not blank | The next line `---` or `...`. With no closing line, the construct gives `nok`. |

**Raw inlines.**

| Reason | Syntax | Rule |
|---|---|---|
| `attributes` | `` `x`{.r} ``, `[a](u){.c}` | An attribute block directly after a code span or a link. The raw node contains the code span or the link and the attribute block. |
| `bracketed-span` | `[text]{.class}` | `[`, balanced brackets, `]`, then an attribute block directly after. M2b: a valid span is a span mark or a `span` node with no children (M2B-DESIGN.md Sections 7.2 and 7.7). |
| `heading-attributes` | `## Title {#sec:x}` | An attribute block at the end of a heading line, after white space. The heading stays a heading. The raw node is its last child. M2b: a valid block goes into `heading.attributes` (M2B-DESIGN.md Sections 7.3 and 7.7). |
| `html-inline` | `<span>`, `<br>`, `<!-- x -->`, `<foo:bar>` | CommonMark raw HTML, if the tag is not a Pandoc block tag (Section 7.12). A block tag in a paragraph gives step P12. Also an autolink with a scheme that Pandoc does not know (rule I4). |
| `image` | `![alt](src)`, `![alt][ref]` | A CommonMark image. |
| `inline-note` | `^[text]` | `^[`, balanced brackets, `]`. |
| `math-attributes` | `$$ x $$ {#eq:id}` | An attribute block after display math, after optional spaces. The display math stays. Pandoc reads the attribute block as text. pandoc-crossref (M7) uses it. M2b: an equation label goes into `displayMath.attributes` (M2B-DESIGN.md Sections 7.4 and 7.7). |
| `reference-link` | `[a][ref]`, `[a][]`, `[ref]` | A CommonMark reference link with a definition. Also a footnote call with a label that is not valid (F1). |
| `strikeout` | `~~x~~` | `~~`, content, `~~`. |
| `subscript` | `~x~` | `~`, content with no unescaped white space, `~`. |
| `superscript` | `^x^` | `^`, content with no unescaped white space, `^`. |
| `task-marker` | `[ ]`, `[x]`, `[X]` | At the start of the first paragraph of a list item, followed by a space or the line end. Pandoc changes it to a box character. |
| `tex-inline` | `\cite{x}`, `\textbf{a}`, `\x {a}`, `\é` | `\` and one or more Unicode letters, an optional `*`, then zero or more groups `[...]` or `{...}` with balanced brackets and no blank line. Also `\begin{name}` ... `\end{name}` in a paragraph. The next paragraph gives the details. |

**Details of `tex-inline`.**

- Spaces and tabs (no line end) can come before a group: `\x {a}` is one raw inline.
- For an environment that is not a math environment (Section 7.12), step P12 changes the paragraph into a raw block.
- A `\begin` or `\end` that is not part of a full environment in the paragraph is text (Pandoc).
- Pandoc also puts the spaces after a command with no group in the raw inline. Panelscribe keeps them as text. The export is the same.

An attribute block is `{`, then items separated by white space, then `}`. An item is `#id`, `.class`, `key=value`, `key="value"` or `-`. Raw attributes `{=format}` are also attribute blocks. `syntax/attributes.ts` gives the recognizer. M2b uses the same recognizer to make `MdAttributes`.

**General rules for raw nodes.**

- R1. The value of a raw block is the source of the block. It has no container prefix (`> ` or the list indentation) and no line end at the end. It keeps the indentation of 1 to 3 spaces of its first line. This indentation sets the columns of a simple table and the meaning of `::: Term` and `| a`. Get the value with `sliceSerialize` of the flow token. (`mdast-util-from-markdown` makes the value of `html` from the data tokens, with the same result.)
- R2. The value of a raw inline is `sliceSerialize` of the text token. A line end in the value is LF. The value keeps the leading white space of a continuation line of the paragraph. The `html` node of `mdast-util-from-markdown` does not keep this white space. Thus step P1 uses `sliceSerialize`, not the `value` of the `html` node.
- R3. A raw node never contains a part of a different node. A raw block ends at a line end. A raw inline is in one paragraph, heading or table cell.
- R4. The writer writes the value with no change (Section 10.9). A parse of the written value gives the same raw node again.
- R5. Each line of the value of a raw node is a substring of the normalized input. A container prefix is not in the value (acceptance A5).

### 7.8 Pipe tables

The rules are the Pandoc 3.14 rules (`Readers/Markdown.hs`, functions `pipeTable`, `pipeTableRow`, `pipeBreak`).

| Rule | Rule |
|---|---|
| T1 | A pipe table starts at a block start. It does not interrupt a paragraph. |
| T2 | The header row contains a `\|` outside code spans, math, raw HTML, TeX and escapes. |
| T3 | The delimiter row has cells of `:?-+:?`, separated by `\|` or `+`. The number of delimiter cells is the number of columns. |
| T4 | Each body row contains a `\|` (T2). A line with no `\|` ends the table. A blank line ends the table. |
| T5 | Cells split at a pipe character only outside code spans, inline math, raw HTML, TeX and escapes (`\|` gives a pipe character in the cell). Raw HTML is a comment or a tag with Pandoc names: a letter, and then letters, digits, `_`, `:` or `-`. Thus `<a; b \| c>` and `<a.b \| c>` are not tags. Autolinks, links and brackets are not opaque: `[x\|y](u)` and `[@a\|b]` in a cell give two cells. In a code span, `\|` stays as two characters: `` `x\|y` `` gives the code `x\|y`. |
| T6 | The parser trims the cell text. Then it parses the text as inline content. A `\` at the end of the trimmed text is text, not a hard break: Pandoc reads `\| a\ \|` as the text `a\`. |
| T7 | A header row with fewer cells than columns gets empty cells. A body row with fewer cells gets empty cells. |
| T8 | A header row or a body row with more cells than columns: Pandoc drops the cells. Empty cells at the end of a row do not count, for example the empty cell after a closing pipe. If a dropped cell has text, Panelscribe makes a raw block `pipe-table-shape` of the full table. |
| T9 | Alignment: `:--` left, `--:` right, `:-:` center, `---` null. |
| T10 | Column widths: Section 10.7. The parser calculates `columnWidths` as Pandoc does, with 72 columns (the Pandoc default of `--columns`). M7 must not change `--columns`. |
| T11 | A caption is `: x` (no punctuation after `:`) or `Table: x`. A caption before or after the table gives a raw block `table-caption` of the caption and the table. |

### 7.9 CommonMark inline syntax

| Rule | Syntax | Rule |
|---|---|---|
| I1 | Emphasis | The CommonMark algorithm (micromark attention). Section 8.2 lists the differences from Pandoc. |
| I2 | Code span | CommonMark rule, and line ends become spaces. Pandoc removes all white space at the start and the end of the value. CommonMark removes one space at each end, and only if both ends have a space. The oracle compares the values with no white space at the ends (Section 12.2). |
| I3 | Link | Inline links only. The parser decodes the destination and the title. |
| I4 | Autolink | `<scheme:...>` and `<name@host>`. The tree has a link with the URL as text, and an e-mail autolink gets the URL `mailto:` and the address. Pandoc reads only the schemes of its list (`PANDOC_URI_SCHEMES` in `syntax/raw.ts`; part A tested each scheme with the Pandoc sidecar). The match is not case-sensitive, and an autolink with a different scheme is a raw inline `html-inline` (step P1). |
| I5 | Hard break | `\` at the line end, or two or more spaces at the line end. Pandoc first expands each tab to the next tab stop of 4 columns. Thus white space with a tab is a hard break if its width is 2 or more. |
| I6 | Escape | `\` and an ASCII punctuation character. |
| I7 | Space escape | `\` and a space give U+00A0 (Pandoc). The wrapped character escape construct handles this. |
| I8 | Character reference | CommonMark rule (`&amp;`, `&#169;`). |
| I9 | Bare URL | `http://x` is text (Pandoc has no `autolink_bare_uris` by default). |
| I10 | Smart punctuation | Not parsed. The text keeps `"`, `'`, `--` and `...`. Section 16 lists the open issue for M7. |

### 7.10 Rules for micromark constructs

| Rule | Rule |
|---|---|
| M1 | A text construct that can contain a line end puts all other characters in child data tokens. The last chunk of a paragraph must never contain only an exit event. Else `subtokenize` loops with no end (Section 4.2). Use `codeText` as the model. |
| M2 | Each construct reads the per-parse state from a closure: `pandocSyntax(state)` makes the constructs. |
| M3 | Use `markdownSpace(code)` and `markdownLineEndingOrSpace(code)`. A tab is the code -2, followed by -1 codes. Never compare with 9 or 32 only. |
| M4 | A construct that refuses to interrupt a paragraph checks `this.interrupt`. |
| M5 | Rule B6 and rule B9 need to know if the line is in a list item. Part A keeps a count of open list containers in the parse state. The wrapped list construct increments the count when a list container starts (not in an `effects.check`), and its `exit` decrements it. Fixtures test each case of B6 and B9. If this method does not work, part A uses a post-pass and records the change here. |
| M6 | A scanner that looks for a closing delimiter records each failed search in a memo of the parse state, by start offset. The bracket scanner records the match of each `[` that it passes. A later search uses the memo, and thus the scanners read each character a limited number of times. This rule applies to brackets, braced keys, math groups, closing code fences, fenced divs, YAML blocks, TeX environments and Pandoc tables. A search back in the events keeps its last result, and reads only the new events. |
| M7 | Depth limit: a citation group candidate at bracket depth more than 32 is not a citation group. A brace group depth more than 64 in math ends the math search. A list item marker at a list depth more than 100 is text. The reason: the time of mdast-util-from-markdown 2.1.0 for lists is the list depth multiplied by the number of events. |
| M8 | `this.parser.defined` gives the reference definition labels of the document. Rule C9 uses it. |

### 7.11 Post-pass

The post-pass runs once on the tree from `fromMarkdown`. It changes the tree in place. Each step is linear in the size of the tree.

| Step | Change |
|---|---|
| P1 | `html` (flow) becomes a raw block `html-block`. `html` (text) becomes a raw inline `html-inline`. An autolink with a scheme that Pandoc does not know becomes a raw inline `html-inline` (rule I4). |
| P2 | `definition` becomes a raw block `reference-definition`. `linkReference` becomes a raw inline `reference-link`. `image` and `imageReference` become a raw inline `image`. |
| P3 | Footnotes: rules F1, F2, F5 and F6. |
| P4 | Two adjacent lists in one parent join if both are bullet lists. Two adjacent ordered lists with the same delimiter also join. The joined list is loose if a blank line was between them. |
| P5 | A nested ordered list with a start number that is not 1, in a list item, becomes paragraph text (rule B9). |
| P6 | A setext heading with a line end in its content becomes a paragraph. The underline becomes text after a soft line end. |
| P7 | A list item whose first paragraph starts with `[ ]`, `[x]` or `[X]` and a space gets a raw inline `task-marker` for these characters. A bracket can have a backslash escape, because Pandoc finds the marker in the inline content. A marker at the end of its line is text if the paragraph continues. The writer then writes the space after the marker as `&#32;`. |
| P8 | `list.spread` becomes true if a `listItem.spread` is true, or if a blank line is between two items. The post-pass does not use the `spread` of the mdast `list` node. The reason: mdast-util-from-markdown 2.1.0 also sets it for a blank line at the end of a list in a block quote. The post-pass removes the `listItem.spread` fields. |
| P9 | Adjacent text nodes join. The post-pass removes empty text nodes. |
| P10 | The post-pass removes the fields that `types.ts` does not have: `checked`, `meta`, `identifier`, `referenceType`, `data`. |
| P11 | A textual citation group directly after an emphasis node or a strong node becomes text (rule C3). |
| P12 | A paragraph that contains a raw inline `html-inline` with a Pandoc block tag, or a `\begin{name}` of rule B1, becomes one raw block. The reason is `html-block` or `tex-block`, for the first such raw inline. The value is `sliceSerialize` of the paragraph token. Pandoc splits such a paragraph into blocks. The raw block keeps all the text, and the export does not change. |
| P13 | Rule B14: Pandoc reads a comment or `<?...?>` at the start of a paragraph as a raw block. The rest of the line starts a new block. If the rest is a paragraph, each comment becomes a raw block `html-block`, and the paragraph keeps the rest. Else the full paragraph becomes one raw block, as in step P12. First, a paragraph on the next line joins an HTML block or a TeX block (B20) with text after its end. |
| P14 | Pandoc reads a backslash at the end of a paragraph or a heading as a hard break. The step changes the backslash into a hard break. Step N2 then removes it (Section 8.2). Without this step, the writer escapes the backslash, and Pandoc shows it as text. |

### 7.12 Block tags and environments

The review scans of Section 4.5 gave these lists.

**Pandoc block tags.** In a paragraph, Pandoc reads a start tag or an end tag with one of these names as a block. For `script`, only the start tag is a block tag. The match is not case-sensitive.

```text
address article aside blockquote body canvas caption center col colgroup dd details
dir div dl dt fieldset figcaption figure footer form frameset h1 h2 h3 h4 h5 h6 head
header hgroup hr html isindex li main menu meta nav noframes ol output p pre script
section summary table tbody td textarea tfoot th thead title tr ul
```

All other names are inline tags, for example `span`, `br`, `style`, `iframe`, `video`, `svg` and `math`.

**Math environments.** In a paragraph, these environments stay inline (a raw inline `tex-inline`). Each name in the first line can also have `*` at the end.

```text
equation align alignat gather multline eqnarray flalign
displaymath math subequations dmath
```

All other names end the paragraph (rule B1, step P12). Examples are `figure`, `table`, `tabular`, `itemize`, `cases`, `matrix`, `split`, `aligned` and unknown names.

Part A puts the two lists in `syntax/raw.ts` and tests each name with a fixture of the group `raw` or `manuscript`.

## 8. Pandoc and CommonMark

### 8.1 Differences and the Panelscribe rule

The table gives the most important differences from the experiments. "Para" includes Pandoc `Plain`. `↵` is a line end.

| Input | Pandoc 3.14 | CommonMark (micromark) | Panelscribe | Rule |
|---|---|---|---|---|
| `a↵# b` | Paragraph `a # b` | Paragraph, heading | Pandoc | B1 |
| `a↵> b` | Paragraph | Paragraph, block quote | Pandoc | B1 |
| `a↵- b` | Paragraph | Paragraph, list | Pandoc | B1, B6 |
| `- a↵  - b` | Nested list | Nested list | Same | B6 |
| `a↵***` | Paragraph `a ***` | Paragraph, thematic break | Pandoc | B1 |
| `a↵~~~↵x↵~~~` | Paragraph | Paragraph, code | Pandoc | B10 |
| `a↵```↵x↵```` | Paragraph, code | Paragraph, code | Same | B10 |
| `a↵[^1]: x` | Paragraph | Paragraph, definition | Pandoc | F3 |
| `[^1]: a↵[^2]: b` | Two definitions | Two definitions | Same | F3 |
| `a↵<!-- c -->↵b` | One paragraph | Paragraph, HTML block, paragraph | Pandoc | B1 |
| `a↵<style>` | One paragraph | Paragraph, HTML block | Pandoc | B1 |
| `a↵<pre>↵x↵</pre>` | Paragraph, raw HTML block | Paragraph, HTML block | Same | B1 |
| `a <div>x</div> b` | Paragraph, div, paragraph | Paragraph with raw HTML | Raw block | P12 |
| `a \begin{figure}x\end{figure} b` | Paragraph, raw TeX block, paragraph | Text | Raw block | P12 |
| `a↵\| a \| b \|↵\|---\|---\|` | Paragraph | Paragraph, table (GFM) | Pandoc | T1 |
| `Para↵::: note` | Paragraph | Paragraph | Same | B24 |
| `####### x` | Heading level 7 | Paragraph | Raw block | B2 |
| `#hashtag` | Paragraph | Paragraph | Same | B2 |
| `# C#` | Heading `C` | Heading `C#` | Pandoc | B2 |
| `a↵b↵---` | Paragraph `a b ---` | Setext heading | Pandoc | B3, P6 |
| `- a↵+ b` | One list | Two lists | Pandoc | B7, P4 |
| `1. a↵2) b` | Two lists | Two lists | Same | P4 |
| `1. a↵↵   2. b` | Item with paragraph `2. b` | Nested list from 2 | Pandoc | B9, P5 |
| `a. x`, `a) x`, `#. x`, `(1) x` | Ordered list | Paragraph | Raw block | B8 |
| `e. coli grew.` | Ordered list | Paragraph | Raw block | B8 |
| `A. Smith`, `I. Introduction` | Paragraph | Paragraph | Same | B8 |
| `II. Results`, `IV. x` | Ordered list | Paragraph | Raw block | B8 |
| `p. 5 shows` | Paragraph | Paragraph | Same | B8 |
| `@smith2020. We found` at a block start | Example list | Paragraph with a citation | Raw block | B8, C12 |
| `A.` (alone on a line) | Ordered list | Paragraph | Raw block | B8 |
| `10) x` | Ordered list from 10 | Ordered list from 10 | Same | B6 |
| `1234567890. x` | Ordered list | Paragraph | Raw block | B8 |
| `- [ ] task` | Text `☐ task` | Text `[ ] task` | Raw inline for `[ ]` | P7 |
| `` ```python extra `` \| Inline code \| Code block, info `python extra` | Pandoc | B11 |
| ```` ```{.r} ```` | Code block with attributes | Code block, info `{.r}` | Raw block | B11 |
| ```` ``` ```` with no closing fence | Paragraph, then normal blocks | Code block to the end | Pandoc | B12 |
| ```` ```c++ ```` | Language `cpp` | Info `c++` | `lang` is `c++` | Section 12.2 |
| `Term↵: def` | Definition list | Paragraph | Raw block | B18 |
| `\| a↵\| b` | Line block | Paragraph | Raw block | B17 |
| `---↵title: x↵---` (not at the start) | Metadata, no block | Thematic break, setext heading | Raw block | B19 |
| `% Title` (at the start) | Title block | Paragraph | Raw block | B21 |
| `\begin{x}↵a↵↵b↵\end{x}` | One raw TeX block | Two paragraphs | Raw block | B20 |
| `a \cite{x} b` | Raw TeX inline | Text | Raw inline | Section 7.7 |
| `<div>↵*a*↵</div>` | Div with emphasis | HTML block | Raw block | B14 |
| `-----  -----↵a      b↵-----  -----` | Table | Thematic breaks and text | Raw block | B16 |
| `a  b↵--  --↵1  2` | Simple table | Paragraph, setext | Raw block | B16 |
| `+---+↵\| a \|↵+---+` | Grid table | Paragraph | Raw block | B16 |
| A table cell with inline code that contains a pipe character | 2 cells | 3 cells (GFM) | Pandoc | T5 |
| `\| $a\|b$ \| c \|` (table) | 2 cells | 3 cells (GFM) | Pandoc | T5 |
| Header with 3 cells, delimiter with 2 | Table, 1 header cell dropped | Paragraph | Raw block | T8 |
| Body row with 3 cells in a 2-column table | Cell dropped | 3 cells | Raw block | T8 |
| `\|---+---\|` | Delimiter row | Paragraph | Pandoc | T3 |
| Table with a line longer than 72 columns | Relative widths | No widths | Pandoc | T10 |
| `: Caption` after a table | Table caption | Paragraph | Raw block | T11 |
| `\| 3 \| 4 \|` after a table and a blank line | Line block | Table (GFM) | Raw block | B17 |
| `$5 and $6` | Text | Math (remark-math) | Pandoc | X10 |
| `$x$5` | Text | Math (remark-math) | Pandoc | X2 |
| `$ x$` | Text | Math (remark-math) | Pandoc | X1 |
| `$$x$$` in a sentence | Display math | Inline math (remark-math) | Pandoc | X3 |
| `$\text{a $ b}$` | One math node | Math `\text{a ` | Pandoc | X5 |
| `$5%$`, `$\text{%}$` | Text | Math (remark-math) | Pandoc | X6 |
| `$$$$` | Text | Math (remark-math) | Pandoc | X3 |
| `[@a]` | Citation | Text | Citation | C4 |
| `[@a](x)` | Link | Link | Link | C4 |
| `[@a]{.c}` | Span with a citation | Text | Raw inline | Section 7.7 |
| `@a [p. 3]` | Citation with suffix | Text | Citation | C9 |
| `@a [b]` with `[b]: url` | Citation and link | Text and link | Citation and raw inline | C9 |
| `[@a]: http://x` | Paragraph with a citation | Definition | Pandoc | C10 |
| `end.@a`, `é@a`, `x²@b` | Text | Text | Text | C1, C3 |
| `a\.@b` | Citation | Text | Citation | C3 |
| `a-@b`, `a:@b`, `(@b)` in a sentence | Citation | Text | Citation | C3 |
| `*a*@b` | Text | Text | Text | C3, P11 |
| `(@a)` at the start of a paragraph | Example list | Text | Raw block | B8 |
| `[^a b]` with `[^a b]: x` | Link | Link reference | Raw inline and raw block | F1 |
| `[^X]` with `[^x]: n` | Text | Footnote | Text | F2 |
| Two definitions `[^1]` | The last definition | The first definition | Pandoc, and both stay | F6 |
| Call in a footnote | Text | Footnote | Text | F5 |
| `^[note]` | Inline note | Text | Raw inline | F8 |
| `~~a~~`, `~a~`, `^a^` | Strikeout, subscript, superscript | Text | Raw inline | Section 7.7 |
| `a\ b` | Non-breaking space | Text `a\ b` | Pandoc | I7 |
| `a\b` | Raw TeX `\b` | Text `a\b` | Pandoc | Section 7.7 |
| `<http://x>` | Link with class `uri` | Link | Link | I4 |
| `<foo:bar>` (a scheme that Pandoc does not know) | Raw HTML | Link | Raw inline | I4 |
| `[a](<b c>)` | URL `b%20c` | URL `b c` | URL `b c`. The oracle changes spaces to `%20`. | Section 12.2 |
| `http://x.org` | Text | Text | Same | I9 |
| `![a](b.png)` alone | Figure | Paragraph with an image | Raw inline | Section 7.7 |

### 8.2 Differences that stay

Panelscribe keeps the CommonMark result in these cases. Most cases are rare. The emphasis cases are not rare in manuscripts: a bold label with punctuation and no space after it (`**Note:**the`, `**(A)**Tumour`, `**Figure 1.**Growth`, `**95%**of`). Open issue O4 tracks them. A fixture with the tag `known-difference` covers each case. The oracle does not compare these fixtures with Pandoc.

In most cases, the first save does not change the Pandoc reading, because the writer writes the same text again (acceptance A10). In the cases with "Yes" in the column "Save changes Pandoc", the first save changes the Pandoc reading. The fixture also gets the tag `pandoc-changes`.

| Input | Pandoc | Panelscribe | Save changes Pandoc | Reason |
|---|---|---|---|---|
| `***a***` | Strong with emphasis inside | Emphasis with strong inside | No | The marks are the same. The semantic tree has marks as sets (Section 9.2). |
| `*foo**bar*` | Text | Emphasis | Yes | The Pandoc emphasis algorithm is different from CommonMark. A new algorithm is a large risk (open issue O4). |
| `*(a)*b`, `*a.*b` | Emphasis | Text | Yes | As above. |
| `**Terms.**Tumour`, `**Note:**the`, `**(A)**Tumour`, `**95%**of` | Strong | Text | Yes | As above. These patterns occur in manuscripts: a bold label, a punctuation character and no space. |
| `*a *b* c*` | Different nesting | CommonMark nesting | Yes | As above. |
| `-↵↵  a` | Item with the paragraph `a` | Empty item, then a paragraph | Yes | In CommonMark, an item with an empty first line ends at a blank line. |
| `[^1]: a↵[^2] b` | The note ends before `[^2]` | `[^2] b` is a lazy line of the note | Yes | Rule F4. Rare. |
| `(@a) x↵↵See @a.` | `See 1.` | Citation `@a` | No | Rule C12. An example label that is also a citation key is rare. |
| `a \begin{x}y↵↵z\end{x}` | One raw TeX block | Two paragraphs | Yes | A TeX environment in a paragraph with a blank line in it. Rare. |
| ```` x ````a```b ```` | Code `a` after one backtick | Text | Yes | Pandoc closes a code span with a part of a longer backtick run. Rare. |
| A math brace group more than 64 levels deep | Math | Text | Yes | Rule M7. The writer escapes the `$` and the braces. |
| A list more than 100 levels deep | Nested lists | The marker at level 101 is text | Yes | Rule M7. The writer escapes the marker. |
| `a\`, `# a\` (a backslash at the end of a paragraph or a heading) | A line break at the end | The normal form removes the hard break (N2) | Yes | The output has no line break at the end. Pandoc shows no visible change for most output formats. |
| `\`↵`a` (a hard break at the paragraph start) | A line break, then `a` | The normal form removes the hard break (N2) | Yes | The editor cannot show a line break before the first word. Rare. |
| `[^1]: # H` | Paragraph `# H` in the note | Heading in the note | Yes | Rare. |
| `[^1]: - a↵↵      b` (a list on the first line of a note, then a block with 6 spaces) | A list, then the paragraph `b` in the note | The paragraph `b` in the list item | Yes | Pandoc keeps the space after the colon on the first line of a note. Thus the item content has the indentation 3 in the note, and a block of the item needs 7 spaces. The writer starts a list on the second line of a note. A div in the item has the same problem: with `[^1]: - ::: note`, Pandoc does not read a closing fence with 6 spaces. With 7 spaces, Pandoc reads the closing fence, and Panelscribe does not. Rare. |
| `[^1]: \| a \| b \|↵    \|---\|---\|` (a pipe table on the first line of a note), `[^1]: \| a` | A table in the note. For `\| a`, a paragraph. | A raw line block, then a paragraph | Yes | Pandoc keeps the space after the colon on the first line of a note. Thus `\| a` is not a line block. The table is lost in the export. Rare. |
| `[a](u (t))` | Link with the destination `u (t)` | Link with the title `t` | Yes | CommonMark reads a title in parentheses. Rare. |
| `-↵foo`, `>↵foo` | An item or a quote with `foo` | An empty item or quote, then a paragraph | Yes | Pandoc reads a lazy line after an empty first line. Rare. |
| `> - x↵- the` | The second item is in the quote | A new list after the quote | Yes | In Pandoc, a list marker with no `>` continues the list in the quote. Rare. |
| `[^1]:↵  y` (less than 4 spaces) | `y` is in the note | An empty note, then a paragraph | Yes | Pandoc reads a lazy line after an empty first line. Rare. |
| `- ⇥<div>↵  </div>` (a tab after the marker) | The block is in the item | `</div>` is after the list | Yes | Pandoc and CommonMark calculate the content indentation after a tab differently. Rare. |
| `> $y↵: z$` (a lazy line in math) | A definition list in the quote | Inline math in the quote | No | Pandoc adds a lazy line to the quote and then reads the blocks. Rare. |
| `[x][l](u)` with no definition of `l` | Text | Text `[x]`, then a link | Yes | Pandoc reads a reference link with no definition as text. Rare. |
| `\| [@{a$b}] \| b \|` with a code span `` `x$` `` in the next row | Line block | Table with a citation | No | Pandoc reads `$` in the braced key as the start of math when it splits the cells. Rare. |

The writer must not make these cases from a tree. Section 10 gives the rules.

## 9. Normal form and semantic tree

### 9.1 `normalizeMarkdownTree`

The writer and `semanticTree` use the normal form. The steps run in this order. The function makes a copy. A tree from `parseMarkdown` is already in normal form for most steps.

| Step | Change |
|---|---|
| N1 | Each LF in a text node becomes a space (a soft line end). Adjacent text nodes join. N1 removes empty text nodes. |
| N2 | N2 removes spaces and tabs at the start and the end of the inline content of a paragraph, a heading and a table cell. It removes spaces and tabs directly before and after a hard break, and a hard break at the start or the end of the content. Exception: a hard break at the start of a paragraph stays before a raw inline comment or `<?` (rule B14). Else the comment is a raw block. A hard break in a heading becomes a space. |
| N3 | Inline content becomes a list of runs. A run is a text with a set of marks (`link`, `bold`, `italic`, `code`), or an inline atom with a set of marks. `inlineCode` is a text run with the mark `code`. |
| N4 | Spaces and tabs at the start and the end of a `bold` span or an `italic` span lose that mark. A span is a maximum sequence of runs with the mark. |
| N5 | Adjacent runs with the same text kind and the same marks join. |
| N6 | The runs become nodes again (Section 9.3). Thus nesting has one canonical form, and adjacent marks of the same kind are one node. |
| N7 | A footnote reference in a footnote definition becomes the text `[^label]` (F5). |
| N8 | Footnotes get new labels: `1`, `2` and so on, in the order of the first reference in the text. A label with two or more definitions keeps the last definition (F6). Each other definition gets the next free number, in source order. All definitions move to the end of the root, in number order. This includes a definition in a list item, in a block quote or in a different definition. |
| N9 | Lists: adjacent lists join as in P4. N9 removes a list with no items. A list becomes loose if an item needs a blank line between two children (Section 10.4). A list with one item that has zero or one child becomes tight, because the written form is the same. |
| N10 | N10 removes empty paragraphs. Empty headings stay. |
| N11 | Math values lose white space at the start and the end. N11 removes inline math and inline code with an empty value, because Markdown cannot show them. Display math with an empty value stays. The writer writes it as `$$ $$` (rule X3). Only the editor can make these empty nodes. |
| N12 | Tables: a row with fewer cells gets empty cells. A hard break in a cell becomes a space. `columnWidths` follows Section 10.7. |
| N13 | Each citation item gets `kind` again from its key. The end of each suffix loses white space. |

### 9.2 `semanticTree`

`semanticTree(tree)` calls `normalizeMarkdownTree(tree)`. Then it makes a `SemanticTree` (`types.ts`):

- Inline content is the run list of N3 to N5. The marks of a run are in schema order: `link`, `bold`, `code`, `italic`. Thus `***a***` and `**_a_**` give the same runs.
- A footnote reference becomes `{ kind: 'footnote', number }`.
- The footnote definitions go out of `blocks` and into `footnotes`, in number order.
- `columnWidths` gets the values divided by their greatest common divisor.
- There are no positions.

Two trees have the same meaning if their semantic trees are deeply equal (`expect(...).toEqual(...)`).

### 9.3 Runs to nodes

This algorithm makes inline nodes from runs. N6 and the ProseMirror mapper (Section 11.5) use it.

1. Keep a stack of open marks, outside first.
2. For each run, find the longest start of the stack whose marks are all in the run. A link mark matches only a link mark with the same `url` and `title`. Close the other open marks.
3. Open the marks of the run that are not open. A mark that continues over more of the next runs is outside. With the same length, the order is `link`, `bold`, `italic`. M2b: with the same length, a span mark is outside the other marks (M2B-DESIGN.md rule N19).
4. A `code` mark is not a stack mark. A text run with `code` becomes an `inlineCode` node in the open marks.
5. An atom run becomes its node in the open marks.

## 10. Canonical writer

The writer writes the normal form of the tree (Section 9.1). Its output agrees with FORMAT.md Section 8.

### 10.1 Blocks

| Rule | Rule |
|---|---|
| W1 | One blank line separates two blocks. The output ends with one LF. A tree with no blocks gives "". |
| W2 | No line ends with a space or a tab. The writer adds no tabs. Exception: the writer does not change the value of a code block, a math node or a raw node. Such a value can have a space or a tab at the end of a line. |
| W3 | Container prefixes: a block quote adds `> ` to each line, and `>` to an empty line. A list item adds its content indentation (Section 10.4) to each line after the first, and nothing to an empty line. |
| W4 | A paragraph is one line. A hard break is `\` and LF. Inline math and raw inlines keep their line ends. |
| W5 | A heading is `#` (1 to 6 times), one space, then the inline content. An empty heading is the `#` characters only. |
| W6 | A thematic break is `***`. The writer does not use `---`. At the start of a file, `---` starts front matter. After a paragraph line, it makes a setext heading. |
| W7 | A code block uses backtick fences (Section 10.5). |
| W8 | A raw block is its value (Section 10.9). |
| W9 | Footnote definitions are at the end (Section 10.6). |
| W10 | A raw block that starts with a definition line gets two blank lines before it. A definition line is up to 3 spaces, `:` or `~`, then white space or the line end. After one blank line, the block before it would become the term of a definition list. |
| W11 | If the content of an emphasis ends with a raw TeX command name, the delimiters are `_`. Pandoc reads a `*` after the name as a part of the command. |
| W12 | The spaces after a list marker are not content. If the first block of an item is a raw block that starts with white space, the marker is alone on its line. The raw block starts on the next line. The parser gives no raw value with white space at the start, and `checkMarkdownTree` gives `raw-value-invalid` for such a value. Thus this rule is only a guard. |
| W13 | A raw block can have a line that opens a code fence with no closing fence. The fence of a later code block must not close it. Thus that fence is shorter than the line, or it uses the other fence character. |
| W14 | A hard break can have an empty subscript `~~` before it and a raw node that starts with `~~` after it. Then the hard break is two spaces and a line end. After `\` and a line end, Pandoc reads a strikeout. |
| W15 | In display math, the first line of the TeX can change the line before it, for example as a setext underline. Then the first line stays on the line of `$$`. |
| W16 | An inline atom with a line end is math or a raw inline. Such an atom can make the first line of a paragraph the header of a setext heading or a pipe table. It can also make it the term of a definition list. Then the writer puts a line end in place of the last space before the atom. A space or a tab next to the new line end becomes a character reference. |
| W17 | In a container, some lines of a paragraph or of a raw block of step P12 are lazy lines, with no container prefix. With the prefix, such a line can start a different block. The function `lazyLines` in `write/blocks.ts` gives the cases. |
| W18 | A raw block that starts with `%` or U+FEFF at the start of the text comes after an empty line. At the start of the text, Pandoc reads `%` as a title block, and the parser removes U+FEFF. |

### 10.2 Inline content

| Node | Output |
|---|---|
| Text | The text with escapes (Section 10.3). U+00A0 is `\ ` (with a space). At the end of an output line, U+00A0 is `&nbsp;`, because no line ends with a space (W2). |
| Emphasis | `*` content `*` |
| Strong | `**` content `**` |
| Link | `[` content `](` destination, then a space and the title if there is a title, then `)`. |
| Autolink | `<url>` if the content is one text node equal to the URL, and the URL is a CommonMark absolute URI. The scheme must be in the Pandoc list (rule I4). `<address>` if the URL is `mailto:` and the content is the address. |
| Inline code | A backtick run of the smallest length that does not occur in the value. The writer adds one space at each end in two cases. First: the value starts or ends with a backtick. Second: the value starts and ends with a space, and has a character that is not a space. |
| Hard break | `\` and LF |
| Inline math | `$` value `$` |
| Display math | `$$ ` value ` $$` if the value has no LF. Else `$$`, LF, value, LF, `$$`. An empty value gives `$$ $$` (N11). |
| Citation group | Section 10.8 |
| Footnote reference | `[^` label `]` |
| Raw inline | The value |

**Link destination.** The writer writes the destination with no change if it has no white space, no control character, no `<` or `>`, and balanced parentheses. Else it writes `<`, the destination with `\` before each `<`, `>` and `\`, then `>`. An empty destination is `<>`. The title is in `"`, with `\` before each `"` and `\` in it.

**Delimiter runs.** The writer uses `*` for emphasis and `**` for strong emphasis. The review tested the cases where two runs touch. `*a***b**` (emphasis `a`, then strong `b`) and `**a***b*` are correct in micromark and in Pandoc. Two cases need a different form:

- Flanking. A closing run after punctuation and before a letter or a digit cannot close: `**Terms.**Tumour` is not strong text in CommonMark. An opening run after a letter or a digit and before punctuation cannot open. In these cases, the writer writes the outside character as a numeric character reference: `**Terms.**&#84;umour`. Both parsers read the strong text and the text `Tumour`.
- The writer never uses `_`. In Pandoc, `_` cannot open after a closing run: `**a**_b_` is not emphasis. Also, `_a_*b*` is one emphasis node in Pandoc and two in CommonMark. The review found no case of touching `*` runs that needs `_`: `*a**b***`, `***a*b**` and `*a*.*b*` are also correct in both parsers.

Generator G2 (Section 12.4) makes marks that touch, with punctuation and letters at the ends. The check of Section 10.11 (`inline-not-writable`) finds the cases that stay.

### 10.3 Escapes

The writer puts `\` before a character of a text node in these cases only (FORMAT.md Section 8, rule 13). "Line start" is the start of an output line after the container prefix. "Paragraph start" is the start of a paragraph and the line start after a hard break in a paragraph. It is not the start of a heading or a table cell, because Pandoc reads no block syntax there.

| Character | Context | Condition |
|---|---|---|
| `\` | Everywhere | Always. Pandoc reads `\` and a letter as TeX. |
| `` ` `` | Everywhere | Always. |
| `*` | Everywhere | Always. |
| `_` | Everywhere | Not if the characters before and after it are both letters or digits. |
| `[` `]` | Everywhere | Always. |
| `^` `~` | Everywhere | Always (superscript, subscript, strikeout, inline note). |
| `{` | Everywhere | Always (attribute blocks). |
| `$` | Everywhere | If the next output character is not white space and not the line end. |
| `@` | Everywhere | If the next character of the text (not of the output) can start a key (C1 or `{`). Not if the output character before is a letter, a digit (categories L and N) or `.`. |
| `-` | Everywhere | If the next output character is the `@` of a textual citation group. Else Pandoc reads SuppressAuthor (`-@a`). |
| `.` | Everywhere | If the next output character is the `@` or the `-` of a textual citation group. `.@a` and `.-@a` are text in Pandoc, but `\.@a` gives a citation (C3: an escape is not text). |
| `!` | Everywhere | If the next output character is `[` (an image). |
| `<` | Everywhere | If a letter, `/`, `!` or `?` follows (HTML and autolinks). |
| `&` | Everywhere | If a character reference follows: `#` and digits, `#x` and hex digits, or letters and digits, then `;`. |
| `(` | After a link or a bracketed citation group | Always. |
| `\|` | Table cell | Always in text. In a link destination and a link title in a cell, the writer also writes `\|`. In inline code and math in a cell, `\|` stays as is: these are opaque, and Pandoc keeps the backslash in code (T5). |
| `\|` | Line start | If a space or the line end follows (line block). |
| `#` | Line start | If a space, a tab or the line end follows the run of `#`. |
| `#` | End of a heading | The last `#` of a run of `#` at the end of the heading text. |
| `>` | Line start | Always. |
| `-` `+` `*` | Line start | If a space, a tab or the line end follows (list item). |
| `-` `*` `_` `=` | Line start | If the line is a thematic break or a setext underline. The writer escapes the first character. |
| `:` `~` | Paragraph start | If a space, a tab or the line end follows (definition list, caption). |
| `:` | Paragraph start | In `Table:` and `table:` (caption). |
| `:` | Paragraph start, next to a table | If a character that is not punctuation follows (caption `:x`). Pandoc reads `:x` as a caption only before or after a table. |
| `%` | The first character of the body | Always (title block). |
| `:` | Line start | If the line opens a fenced div: three or more `:`, then text. A paragraph line can open a fenced div in Pandoc. M2B-DESIGN.md rule E1 replaces this row. |
| `.` `)` | Paragraph start | After a Pandoc ordered list marker, if a space, a tab or the line end follows. A marker is digits, `#`, one letter, a Roman number, `@` or `@` and an example label (B8), with an optional `(` before. Not for one uppercase letter with `.` and one space after it. Not for `p.` before a space and a digit. |
| `(` | Paragraph start | Before `@`, an optional example label and `)` (example list). |

**Character references.** In some places, an escape cannot keep a character. Then the writer writes the character as a numeric character reference (`&#84;`):

- A letter or a digit before a textual citation group. Pandoc reads `x@a` as text. Thus the text `x` and the group `@a` give `&#120;@a`.
- A digit after inline math. Pandoc reads `$x$1` as text, because a digit must not follow the closing `$`.
- U+FEFF as the first character of the body. The parser removes U+FEFF at the start of the text (Section 7.2).
- The space after the text `[ ]`, `[x]` or `[X]` at the start of a list item. Pandoc reads this text as a task box, also with escapes (P7).

`escape.ts` contains this table as data. A unit test checks each row in two directions. The escaped text parses back to the same text. The text with no escape gives the syntax.

### 10.4 Lists

| Rule | Rule |
|---|---|
| L1 | A bullet item starts with `- `. |
| L2 | An ordered item starts with its number and the delimiter `.` or `)`, then a space. The first item has the number `start`. Each next item has the number plus 1. |
| L3 | The content indentation of an item is the width of its marker plus 1. Examples: 2 for `- `, 3 for `1. `, 4 for `10. `. Each item has its own width. |
| L4 | An empty item is the marker with no space after it: `-` or `1.`. |
| L5 | In a loose list (`spread: true`), a blank line separates the items and the blocks in an item. |
| L6 | In a tight list, no blank line separates the items. In an item, the writer puts no blank line between two children only for the pairs in the next table. For all other pairs, N9 makes the list loose. |
| L7 | Two adjacent lists cannot occur in the normal form (N9). |
| L8 | A list item that starts with a block that is not a paragraph has its first block on the marker line. |

Pairs with no blank line in a tight list item:

| First child | Second child |
|---|---|
| Paragraph, heading, code block | Bullet list, or ordered list that starts at 1 |
| Paragraph, heading, code block | Raw block with the reason `list-marker` (a nested list with a Pandoc marker, rule B6) |
| Paragraph, heading | Code block |
| Heading, code block | Paragraph |

An ordered list in a list item always starts at 1 in the normal form after a parse (B9). From ProseMirror, a nested ordered list can start at a different number. Pandoc and the parser read such a list as text (Section 8.1). Thus `checkMarkdownTree` gives `block-not-writable`, and M3 must prevent this state. Section 16 lists this as an open issue for M3.

### 10.5 Code blocks

- The fence is backticks. Its length is 3, or 1 more than the longest run of backticks at a line start (after up to 3 spaces) in the value.
- The language word follows the fence with no space.
- The value follows, then LF and the closing fence. An empty value gives the two fences on two lines.
- The value lines get the container prefix. The writer adds no other indentation.

### 10.6 Footnotes

- After N8, the definitions are at the end, with the labels `1`, `2` and so on.
- A definition starts with `[^n]: `. If the first block is a paragraph, it is on the same line. Else `[^n]:` is alone on its line and the first block follows on the next line.
- Each line after the first has 4 spaces of indentation. Empty lines have no spaces.
- One blank line separates the blocks of a definition and the definitions.
- An empty definition is `[^n]:`.

### 10.7 Tables

- Each row is `| `, then the cells separated by ` | `, then ` |`. An empty cell is two spaces between the pipes.
- The header row is the first row. The delimiter row follows it.
- Cell content is inline content on one line. Escapes follow Section 10.3.

**Column widths.** Pandoc calculates relative column widths only for a wide table.

Pandoc calculates the table width. This width is the maximum of the sum of the delimiter cell lengths and the sum of the cell lengths of each row. A table is wide if this width, plus the number of columns, plus 1, is more than 72. The cell length is the display width of the raw cell text between the pipes. A wide East Asian character counts 2. A combining character counts 0.

The parser calculates the same value from the source.

- If the source table is wide, `columnWidths` is the list of delimiter cell lengths, colons included. Else it is null.
- If `columnWidths` is null, the writer uses `---`, `:--`, `--:` and `:-:`. If the written table is wide, Pandoc gives equal widths. Then N12 sets `columnWidths` to 1 for each column. Thus the semantic tree agrees with a new parse. This is a change in the Pandoc output. It occurs only near the limit of 72 columns.
- If `columnWidths` is not null, the writer multiplies each width by the smallest integer k (1 or more) that makes the table wide. Each delimiter cell must also have enough characters for its alignment form. The ratios stay the same.

### 10.8 Citations and math

**Bracketed group.** `[`, the items separated by `; `, then `]`. An item is the prefix and one space (if the prefix is not empty), then `-` for SuppressAuthor, `@`, the key, then the suffix.

**Textual group.** `-` for SuppressAuthor, `@`, the key. A bracket follows if the first item has a suffix or the group has more items. The bracket is a space and `[`, the suffix, `; ` and the other items, then `]`. The writer omits the suffix and `; ` if they are not necessary.

**Key.** The writer writes `@{key}` if the bare key grammar (C1) does not read exactly the key from the key and the text after it. Example: a key `a` followed by the text `.5` gives `@{a}.5`. Else it writes `@key`.

**Example list.** A textual group at the paragraph start can look like an example list marker (B8): `@smith2020. We found`. The writer writes `@{key}` if the key is an example label and the next text starts with a marker end. A marker end is `.` or `)`, then a space or the line end. Pandoc reads `@{smith2020}. We found` as a citation.

**Adjacent groups.** A textual group, white space, then a bracketed group is one group in Pandoc and in the parser (C9). If the tree has two groups, the writer writes the white space as `&#32;`. Then both parsers read two groups.

**Math.** Section 10.2. The value has no change.

### 10.9 Raw nodes

- A raw block is its value. Each line of the value gets the container prefix. An empty line gets the prefix with no space at the end.
- A raw inline is its value in the paragraph. A line end in the value starts a new output line with the container prefix and the item indentation.
- The writer never escapes a raw value.

### 10.10 Files

`writeMarkdownFile({ frontMatter, tree })`:

- With front matter: the front matter text, then LF, then the body. If the body is "", the result is the front matter text only.
- With no front matter: the body.
- The front matter text must end with LF. Else the writer adds LF.

The front matter keeps its bytes. The YAML writer of M1 (not M2a) changes the YAML.

### 10.11 `checkMarkdownTree`

`writeMarkdown` throws `MarkdownTreeError` if this check finds a problem. A tree from `parseMarkdown` gives no problem. A tree from ProseMirror can give a problem. M3 prevents these states in the editor.

`checkMarkdownTree(tree)` does these steps:

1. Check the local rules: `citation-key-invalid`, `code-language-invalid`, `empty-group`, `table-shape` and `textual-prefix`. These problems have the path of the node.
2. If step 1 finds no problem, write the full tree with the internal writer (`write/index.ts`, with no check). Parse the result with `parseMarkdown`. Compare the semantic tree of the input with the semantic tree of the new parse.
3. If the two semantic trees are not equal, find the first block that is different. Give one problem for this block: `affix-breaks-group`, `math-tex-invalid` or `raw-value-invalid` if the difference is in such a node. Else give `inline-not-writable` if the difference is in the inline content, and `block-not-writable` for all other differences.

The check parses the full written text, not each block alone. The context changes the parse: a list item (B6), a footnote definition (F3) and the paragraph start (Section 10.3). The cost is one more write and one more parse for each save.

| Code | Problem |
|---|---|
| `affix-breaks-group` | A written group does not parse back to the same items. Example: a prefix with `;`, or a suffix with `]`. |
| `block-not-writable` | A written block that is not inline content does not parse back to the same block (step 3). Example: a nested ordered list that does not start at 1 (B9). |
| `citation-key-invalid` | A key that the grammar (C1, C2) cannot read, even in braces. Example: a key with a space. |
| `code-language-invalid` | A `lang` with white space, a backtick, `{` or `}`. |
| `empty-group` | A citation group with no items. |
| `inline-not-writable` | The written inline content of a paragraph, a heading or a cell does not parse back to the same runs (step 3). |
| `math-tex-invalid` | `$` value `$` or `$$` value `$$` does not parse back to one math node with the value. |
| `raw-value-invalid` | A raw block value does not parse back to one raw block with the same value and reason. |
| `table-shape` | A row with more cells than the alignment list, or a table with no columns. |
| `textual-prefix` | The first item of a textual group has a prefix. |

## 11. ProseMirror schema and mapping

### 11.1 Dependency

Part B adds `prosemirror-model` 1.25.13 to `packages/core`. Reasons:

- `proseMirrorToMdast` checks its input with `Node.fromJSON(schema, json).check()`. Thus an incorrect document gives a clear error.
- The tests check each JSON result against the schema.
- M3 imports `proseMirrorSchemaSpec` to compare the Tiptap schema with the core schema.

The package is pure JavaScript with one dependency (`orderedmap`). In the design step, a test made a schema with the node names of Section 11.2. Then it ran `Node.fromJSON` and `check` in Node with no DOM.

### 11.2 Nodes

`prosemirror/schema.ts` exports `proseMirrorSchemaSpec` (a `SchemaSpec`, with the nodes in this order) and `createProseMirrorSchema()`.

| Node | Group | Content | Attributes (default) | Other spec fields |
|---|---|---|---|---|
| `doc` | | `block+` | | |
| `paragraph` | `block` | `inline*` | | |
| `heading` | `block` | `inline*` | `level` (1), `attributes` (null) | `defining: true` |
| `blockquote` | `block` | `block+` | | `defining: true` |
| `bulletList` | `block list` | `listItem+` | `tight` (true) | |
| `orderedList` | `block list` | `listItem+` | `start` (1), `delimiter` (`'period'`), `tight` (true) | |
| `listItem` | | `paragraph block*` | | `defining: true` |
| `codeBlock` | `block` | `text*` | `language` (null) | `code: true`, `marks: ''`, `defining: true` |
| `horizontalRule` | `block` | | | |
| `table` | `block` | `tableRow+` | `columnWidths` (null) | `tableRole: 'table'`, `isolating: true` |
| `tableRow` | | `(tableCell \| tableHeader)*` | | `tableRole: 'row'` |
| `tableHeader` | | `paragraph` | `colspan` (1), `rowspan` (1), `colwidth` (null), `align` (null) | `tableRole: 'header_cell'`, `isolating: true` |
| `tableCell` | | `paragraph` | `colspan` (1), `rowspan` (1), `colwidth` (null), `align` (null) | `tableRole: 'cell'`, `isolating: true` |
| `footnoteDefinition` | `block` | `block*` | `label` (`''`) | `defining: true`, `isolating: true` |
| `rawBlock` | `block` | | `value` (`''`), `reason` (`'html-block'`) | `atom: true` |
| `text` | `inline` | | | |
| `hardBreak` | `inline` | | | `inline: true`, `selectable: false` |
| `citation` | `inline` | | `mode` (`'bracketed'`), `items` (`[]`) | `inline: true`, `atom: true` |
| `inlineMath` | `inline` | | `latex` (`''`) | `inline: true`, `atom: true` |
| `displayMath` | `inline` | | `latex` (`''`), `attributes` (null) | `inline: true`, `atom: true` |
| `footnoteReference` | `inline` | | `label` (`''`) | `inline: true`, `atom: true` |
| `rawInline` | `inline` | | `value` (`''`), `reason` (`'html-inline'`) | `inline: true`, `atom: true` |

Citation chips are `citation` atoms. A text edit cannot change a part of a chip. The `items` attribute is a JSON array of `MdCitationItem`.

Each attribute has a `validate` function. Thus `Node.fromJSON` and `check()` refuse an incorrect value. Examples: a heading level 7, an unknown raw reason, a citation item with no key. `schema.ts` also exports `PM_NODE_NAMES` and `PM_MARK_NAMES`, the names in schema order.

The math attribute is `latex`, as in the Mathematics extension of Tiptap v3 (`PmMathAttrs` in `types.ts`). Thus M3 can use the Tiptap `inlineMath` node with the attribute `latex`. Tiptap also has a `blockMath` node in the group `block`. M3 must not map `displayMath` to `blockMath`, because display math is inline content in Pandoc (Section 7.5).

### 11.3 Marks

| Mark | Attributes (default) | Spec fields |
|---|---|---|
| `link` | `href` (no default), `title` (null) | `inclusive: false` |
| `bold` | | |
| `code` | | `excludes` stays the default: a `code` mark excludes only `code`. |
| `italic` | | |

The order is the mark rank: `link`, `bold`, `code`, `italic`. It is the order of the Tiptap v3 StarterKit schema: the Link extension has the priority 1000, and StarterKit adds Bold, then Code, then Italic. The mapper writes the marks of a node in this order.

### 11.4 Tree to ProseMirror

`mdastToProseMirror(tree)` calls `normalizeMarkdownTree(tree)` first. Then:

| Tree | ProseMirror |
|---|---|
| `root` | `doc`. A root with no blocks gives one empty `paragraph`. |
| `paragraph` | `paragraph` |
| `heading` | `heading`, `level` = `depth` |
| `thematicBreak` | `horizontalRule` |
| `blockquote` | `blockquote` |
| `list` (bullet) | `bulletList`, `tight` = not `spread` |
| `list` (ordered) | `orderedList`, `start`, `delimiter`, `tight` |
| `listItem` | `listItem`. If the first child is not a paragraph, or there are no children, an empty `paragraph` comes first. |
| `blockquote` with no children | `blockquote` with one empty `paragraph`. The inverse map gives a block quote with no children again. |
| `code` | `codeBlock`, `language` = `lang`. One text node with the value, or no content for an empty value. |
| `table` | `table`, `columnWidths`. The first row has `tableHeader` cells, and the other rows have `tableCell` cells. Each cell has the `align` of its column and one `paragraph`. A table with no columns cannot occur after a parse. From a tree of other origin, it gives the problem `table-shape`. |
| `footnoteDefinition` | `footnoteDefinition`, `label` |
| `rawBlock` | `rawBlock`, `value`, `reason` |
| `text` | `text` with the marks of its run |
| `emphasis`, `strong`, `link` | The marks `italic`, `bold`, `link` (`href` = `url`) on the runs |
| `inlineCode` | `text` with the mark `code` and the outer marks |
| `break` | `hardBreak` with the outer marks |
| `inlineMath`, `displayMath` | `inlineMath`, `displayMath`, `latex` = `value` |
| `citationGroup` | `citation`, `mode`, `items` |
| `footnoteReference` | `footnoteReference`, `label` |
| `rawInline` | `rawInline`, `value`, `reason` |

The mapper writes all attributes of each node and each mark, also the attributes with the default value. `Node.toJSON()` of `prosemirror-model` 1.25.13 also writes all attributes (the review tested this). Thus the JSON is deeply equal to `Node.fromJSON(schema, json).toJSON()`.

A list with no items has no ProseMirror form. The mapper removes it (N9 also removes it). A node type that the schema does not know gives `ProseMirrorMapError`. The mapper uses an explicit stack for the blocks.

### 11.5 ProseMirror to tree

`proseMirrorToMdast(doc)`:

1. Make the schema once. A module-level constant is correct here, because the schema does not change. Call `Node.fromJSON(schema, doc)` and `check()`. Catch the error and throw `ProseMirrorMapError` with the path.
2. Map each node with the inverse of Section 11.4.
3. Inline content: make runs from the text nodes and atoms and their marks. Use the algorithm of Section 9.3.
4. A `listItem` whose first child is an empty paragraph loses that paragraph.
5. A `doc` with only one empty paragraph gives a root with no blocks. A `blockquote` with only one empty paragraph gives a block quote with no children.
6. Table: the first row is the header row. The `align` of a column is the `align` of its cell in the first row. A cell with `colspan` or `rowspan` that is not 1 gives `ProseMirrorMapError`.
7. Remove empty paragraphs (normal form N10).
8. Ignore the attributes that the schema does not know, for example the Tiptap attributes `target`, `rel` and `class` of `link`. `Node.fromJSON` removes them.
9. A code block with the language `""` gets `lang` null.
10. An atom loses the mark `code`, because only text can be inline code in Markdown.
11. Ignore `colwidth`, and the cell type of a cell that is not in the first row.

`prosemirror-model` uses recursion in `fromJSON` and `check`. In M2a, a document with more than approximately 1,000 nested blocks gave `ProseMirrorMapError` (O8). M2b replaces `fromJSON` and `check` in the mapper with a loader that uses no recursion (M2B-DESIGN.md Section 11.2). The mapper now maps 10,000 nested blocks. O8 stays for the editor.

### 11.6 Rules for M3

- The Tiptap editor schema must accept the core JSON with no loss. An M3 test does `Node.fromJSON(tiptapSchema, json).toJSON()` for each fixture. It compares the result with `json`. Before the compare, it removes the Tiptap-only attributes: `target`, `rel` and `class` on `link`, `type` on `orderedList`.
- M3 extends the StarterKit nodes with the attributes of Section 11.2: `tight` on the lists, `delimiter` on `orderedList`, `columnWidths` on `table`, `attributes` on `heading`.
- M3 sets the content of `tableCell` and `tableHeader` to `paragraph`. Tiptap uses `block+`. The Tiptap 3.35.2 cells already have the attribute `align`.
- The Tiptap Link extension sets `inclusive` from its option `autolink` (default true). M3 sets `inclusive: false` (Section 11.3).
- M3 configures the Tiptap `code` mark so that it does not exclude `bold`, `italic` and `link`. Tiptap sets `excludes: '_'`. M2b: the `code` mark also must not exclude the mark `span` (M2B-DESIGN.md Section 11.3).
- M3 keeps the mark rank `link`, `bold`, `code`, `italic`. Else `toJSON()` writes the marks in a different order. To replace the StarterKit Code extension, M3 disables Bold, Code and Italic in StarterKit. Then it adds Bold, Code and Italic in this order. A Code extension after StarterKit gives the rank `link`, `bold`, `italic`, `code` (tested with Tiptap 3.35.2).
- M3 disables Strike and Underline. They have no Markdown form in M2a.
- M3 adds the nodes `citation`, `inlineMath`, `displayMath`, `footnoteReference`, `footnoteDefinition`, `rawBlock` and `rawInline`.
- M3 shows a raw node as plain text. It never sets HTML from a raw value (Section 13).
- M3 prevents trees that `checkMarkdownTree` refuses (Section 10.11).

## 12. Tests

### 12.1 Fixtures

Layout:

```text
packages/core/test/fixtures/markdown/
  manifest.json                # one entry for each fixture
  <group>/<name>.md            # the input
  <group>/<name>.out.md        # the canonical output, if it is not the input
  <group>/<name>.pandoc.json   # the normalized Pandoc result of the input
  <group>/<name>.out.pandoc.json  # the normalized Pandoc result of the output
```

A manifest entry:

```json
{ "name": "cite-prefix-suffix", "group": "citations", "rules": ["C4", "C5", "C7"],
  "tags": [], "description": "A bracketed group with a prefix and a suffix." }
```

- Tags:
  - `known-difference`: a case of Section 8.2. The test does not compare the tree with Pandoc.
  - `pandoc-changes`: a case of Section 8.2 where the first save changes the Pandoc result. The test does not check A10.
  - `pandoc-error`: Pandoc stops with an error.
  - `not-canonical`: an `.out.md` file exists.
- A test checks that each file has a manifest entry, and each entry has its files.
- A test checks the rule IDs of Sections 7 to 10 (B, C, X, F, T, I, P, N, W, L). Each ID is in the `rules` of one or more fixtures. Each raw reason of Section 7.7 has one or more fixtures.
- Fixture text is UTF-8. A few fixtures test CRLF and the byte order mark. `.gitattributes` must keep their bytes (`-text` for these files).

Minimum counts for each group (total 204):

| Group | Minimum | Content |
|---|---|---|
| `blocks` | 18 | Paragraphs, headings, block quotes, thematic breaks, code blocks, interrupt rules (B1 to B5, B10 to B14, B20), the unclosed fence (B12) |
| `lists` | 18 | Markers, numbers, delimiters, tight and loose, nesting, empty items (B6, B7, B9, L1 to L8), example lists, Roman numerals, `p. 5` (B8) |
| `citations` | 22 | C1 to C12, references with reserved prefixes, the fixture project groups |
| `math` | 12 | X1 to X10, `$$$$` and `$5%$` |
| `footnotes` | 11 | F1 to F8, two adjacent definitions (F3), renumbering (N8) |
| `tables` | 14 | T1 to T11, column widths, a link with a pipe character in a cell, empty cells at the end of a row |
| `inline` | 12 | Emphasis, links, autolinks, code spans, hard breaks, escapes in the input |
| `raw` | 30 | Each raw block reason and each raw inline reason, and step P12 for HTML and TeX |
| `escapes` | 20 | Each row of the table in Section 10.3, as a tree that the test makes and writes. Also the forms of Sections 10.2 and 10.8: `&nbsp;`, `&#32;`, `@{key}` and the character reference for flanking. |
| `files` | 6 | Front matter, no front matter, unclosed front matter, CRLF, byte order mark, empty file |
| `known-differences` | 15 | Each row of Section 8.2 |
| `security` | 2 | Labels and keys such as `__proto__` and `constructor`, and `javascript:` links |
| `manuscript` | 24 | Real manuscript text (the next table) |

The group `manuscript` contains one fixture for each of these inputs, or more. The review of Section 4.5 tested each input with Pandoc 3.14.

| Input | Pandoc result |
|---|---|
| `@smith2020. We found` at a paragraph start | Example list |
| `II. Results` and `I. Introduction` | List, then paragraph |
| `p. 5 shows the data.` | Paragraph |
| `Growth was faster (p < 0.05; @smith2020).` | Paragraph with a textual citation |
| `It cost $5 and $6.` | Text, no math |
| `The rate was $5%$.` | Text, no math |
| `Contact a.b@example.org.` | Text, no citation |
| `**Terms.**Tumour volume` | Strong (tag `pandoc-changes`) |
| `[^1]: First.↵[^2]: Second.` with two calls | Two notes |
| `a <!-- TODO --> b` | One paragraph with raw HTML |
| `Text↵<!-- note -->↵more` | One paragraph |
| `See <div>x</div> here` | Paragraph, div, paragraph (P12) |
| `As shown \begin{figure}x\end{figure} here` | Paragraph, raw TeX block, paragraph (P12) |
| `\begin{equation}↵x↵\end{equation}` | Paragraph with raw TeX |
| ```` ```r ```` and two lines, with no closing fence | Paragraph |
| `- a↵  2. b` | Two paragraphs in the item (known difference) |
| `[see @a, pp. 3–5; @b]` | One citation group |
| `@a [p. 3]` | Textual citation with a suffix |
| `x²@b` | Text |
| `\cite{x} and \ref {fig}` | Two raw TeX inlines |
| A cell with `[x\|y](u)` | Two cells |
| `\| 1 \| 2 \| \|` in a table with 2 columns | Two cells |
| `# Results#` | Heading `Results` |
| `Mean ± SD was 3.2 ± 0.4 (n = 12).` | Text |

The files of `fixtures/projects/minimal` are also inputs of the round-trip test.

### 12.2 Pandoc oracle

`scripts/markdown-oracle.mjs` (part C) runs the Pandoc sidecar. Unit tests never run Pandoc. They use the committed `.pandoc.json` files.

- Pandoc: the file `apps/desktop/src-tauri/binaries/panelscribe-pandoc-<target>` for the host, or the path in `PANELSCRIBE_PANDOC`. The script refuses a Pandoc that is not version 3.14. It never uses the Pandoc on the `PATH`.
- Command: `pandoc --sandbox -f markdown-smart-auto_identifiers-native_divs-native_spans-implicit_header_references -t json`, with `execFileSync` and no shell. M2b changed the reader options (M2B-DESIGN.md Section 12.2). In M2a, the command was `pandoc --sandbox -f markdown-smart -t json`.
- `--write`: write the `.pandoc.json` files again.
- `--check`: run Pandoc and compare with the committed files. Exit 1 if a file is different or missing.
- `--fuzz <count> --seed <n>`: make random trees with the generator of property P6, write them, run Pandoc on the output and compare with the trees. Exit 1 at the first difference, and print the input.

**Normalization.** The script stores the normalized Pandoc result. The test normalizes the Panelscribe tree in the same way:

1. `Plain` is `Para`. `SoftBreak` and `Space` are one space. Runs of white space are one space.
2. Inline content is a list of runs with marks, as in Section 9.2. `Code` is a run with the mark `code`. Adjacent runs with the same marks join.
3. `Header` loses its attributes. `Link` loses the classes `uri` and `email`. Spaces in a Panelscribe link URL become `%20`. M2b replaces rules 3 and 4 (M2B-DESIGN.md Section 12.2, rules 12 to 20).
4. The content of `Div` and `Span` replaces them.
5. `Note` is a footnote atom with its blocks. On the Panelscribe side, each footnote reference gets the blocks of its definition. Then the test removes the definitions.
6. `Cite` is a citation atom with its items. The prefix and the suffix are runs. On the Panelscribe side, the test parses the affix text and makes runs. `AuthorInText` is the first item of a textual group.
7. `CodeBlock` gives `lang` = the first class. On the Panelscribe side, `lang` is lowercase, `c++` is `cpp` and `objective-c` is `objectivec` (the Pandoc function `toLanguageId`).
8. `Table` gives the alignments, the widths (null for `ColWidthDefault`), the header row and the body rows. The test divides the Panelscribe widths by their sum.
9. `RawBlock`, `RawInline`, `Figure`, `LineBlock`, `DefinitionList` and the metadata come only from raw syntax. They stay in the Pandoc result.
10. Pandoc changes each tab of the input to spaces (tab stop 4), because the oracle does not use `--preserve-tabs`. Thus the compare of the values of code, math and raw nodes counts each run of spaces and tabs as one space.
11. `Code` values have no white space at the start or the end (rule I2).

**Compare.** A Panelscribe raw node is a wildcard. It matches any sequence of Pandoc items, also an empty sequence, at its level, and white space next to it is optional. A paragraph that contains only raw inlines and white space is a raw block. The test uses a sequence match with wildcards (dynamic programming, not backtracking). Inline content compares character by character, with the marks.

**Pandoc stability (A10).** The test compares the `.pandoc.json` file and the `.out.pandoc.json` file of each fixture with each other. This check does not use the Panelscribe tree. Thus it finds each writer change that changes the export, also in raw nodes. A fixture with the tag `pandoc-changes` is an exception.

**CI.** The lead adds this step to `.github/workflows/ci.yml`, after the step "Get the sidecars for the host":

```yaml
      - name: Check the Pandoc oracle files
        run: |
          node scripts/markdown-oracle.mjs --check
          node scripts/markdown-oracle.mjs --fuzz 200 --seed 1
```

The script imports the oracle helper `packages/core/test/helpers/markdown-oracle.ts` directly. Thus it needs a Node 22 version that removes TypeScript types (22.18 or later). The fuzz run uses the `dist` folder of the core.

### 12.3 Round-trip tests

`packages/core/test/markdown-roundtrip.test.ts` (part C) runs for each fixture:

- A1, A2, A3, A4 and A5 of Section 2.
- A7 with the `.pandoc.json` file of the input, and with the `.out.pandoc.json` file of the output (writer safety).
- A10: the `.pandoc.json` file is equal to the `.out.pandoc.json` file, if the fixture has no tag `pandoc-changes`.
- For the project files: `readMarkdownFile`, then A1 to A4 on the tree, and `writeMarkdownFile` keeps the front matter bytes.

### 12.4 Property tests

`packages/core/test/markdown-properties.test.ts` (part C) uses `fast-check` 4.11.0. Each property runs 200 times in CI, with the seed 20261214. The environment variables `PANELSCRIBE_FC_RUNS` and `PANELSCRIBE_FC_SEED` set a different number and seed. A failure prints the seed and the shrunk input.

Generators:

- **G1 Markdown text.** Random strings with up to 400 characters. The characters come from a weighted list:
  - Syntax characters: `*_[]()@$^~{}<>|#-+.:;!\` and the backtick.
  - Letters, digits, `é`, `中`, spaces, tabs, LF and CR.
  - Inline syntax pieces: `[@a]`, `@b`, `$x$`, `$$y$$`, `$5%$`, `[^1]`, `\begin{x}`, `\begin{figure}`, `\end{figure}`, `<b>`, `<div>`, `<!-- c -->`, `{#id}`.
  - Block syntax pieces: `@a.`, `(@)`, `II. `, `[^1]: n`, a pipe table, a fence, `- `, `1. `, `> `, `# `.
- **G2 Trees.** Random trees in normal form, with keys that agree with rule C1. Affixes come from a safe grammar, and math from a safe alphabet. Text contains syntax characters, and marks start and end at word limits and at punctuation. Two marks can touch, for example emphasis directly after strong emphasis (Section 10.2). A textual citation can follow text that ends with `-` or `.`.

| Property | Generator | Check |
|---|---|---|
| P1 | G1 | `parseMarkdown` does not throw (A8). |
| P2 | G1 | A1 and A3. |
| P3 | G1 without `&` and `[^` | No text loss (A6): each word of letters in the input is in the output, as many times or more. |
| P4 | G1, G2 | A4. The JSON agrees with the schema. |
| P5 | G1 | A5: each line of each raw value is a substring of the input. |
| P6 | G2 | `checkMarkdownTree(t)` gives no problem, and `sem(parse(write(t))) = sem(t)`. |
| P7 | Text with all characters of Section 10.3 | A paragraph with the text parses back to the same text. |
| P8 | Citation groups | A group with random items parses back to the same items. |

### 12.5 Speed and pathological input

`packages/core/test/markdown-performance.test.ts` and `packages/core/test/markdown-performance-write.test.ts` (part C). The write tests are in a separate file, so that they run in parallel with the parse tests. The helper `test/helpers/markdown-performance.ts` has the inputs and the time checks.

- **Document test.** The test makes a document: 20,000 words, 300 citation groups, 50 inline math nodes, 20 display math nodes, 10 footnotes, 5 tables and 3 lists. The limits apply after one run for warm-up:
  - `parseMarkdown` takes less than 1000 ms.
  - `writeMarkdown` takes less than 500 ms.
  - `mdastToProseMirror` and `proseMirrorToMdast` together take less than 500 ms.

  The prototype parsed a similar document in 120 ms. The high limits prevent unstable results in CI.
- **Pathological inputs.** Each input has 20,000 characters. Each parse takes less than 1000 ms. A quadratic algorithm took more than 3,600 ms for the first input. Each input repeats one of these texts:
  - `[`, `]`, `[@a `, `@a [`, `{`, `^[`, `[^1]`.
  - `$`, `$a{`, `*`, `_`, the backtick, `<`, `|`, `\`.
  - `\begin{x}` and a blank line, `:::` and a blank line.
  - `---` and `a` and a blank line, a backtick fence and a line (unclosed fences, rule B12).
  - `> ` and `- ` (deep nesting).
- Deep nesting (`> ` and `- ` repeated) must not overflow the stack. Part A uses an explicit stack, not recursion, in the post-pass, `normalizeMarkdownTree`, `semanticTree` and the writer.
- **Linear growth.** The time for 20,000 characters must be less than 3 times the time for 10,000 characters. A quadratic algorithm gives a factor of 4. The check does not apply if the time for 20,000 characters is less than 50 ms. The test measures again, up to 3 times, before it fails.
- **Exception.** The parse of `[x](` has no growth check. micromark 4.0.3 is quadratic for this input (O13). Plain micromark does 5,007 calls of `events.splice` for 20,000 characters, and the calls move 100,040,004 array elements. The parser of Panelscribe does the same calls. The measured factor was 2.2 to 4.3, thus the check failed at random. The limit of 1000 ms still applies.
- The pathological tests also use these inputs:
  - `@`, `(@`, `[@a]{`, `[x](`, `![`, `~~`, `<a `.
  - A TeX command with an open group, and a tilde fence and a line.
  - One long line of words, and many short lines.
  - The deep lists `+ `, `1. ` and `> - `.
- The write tests use the tree of each input.

### 12.6 Results of the build

The integration step measured these values on a computer with 4 processors (Node 22.23.5):

| Item | Result |
|---|---|
| Fixtures | 430 in total. `blocks` 38, `lists` 51, `citations` 43, `math` 22, `footnotes` 21, `tables` 34, `inline` 27. `raw` 49, `escapes` 39, `files` 18, `known-differences` 26, `security` 10, `manuscript` 52. 163 have an `.out.md` file. 28 have the tag `pandoc-changes`. |
| Pandoc oracle | `--check` runs Pandoc on 593 files. `--fuzz 200 --seed 1` passes. `--fuzz 1000` with the seeds 2 and 3 also passes. |
| Unit tests | `npm test`: 38 files and 5,964 tests. The core has 5,673 tests, and 5,390 of them are in the 11 files `markdown-*.test.ts` (4,552 in the round-trip test). The CLI has 143 tests, and 21 of them test the command `markdown`. |
| Time of the core tests | `npx vitest run --project core`: 17 to 21 s. `npm test`: 24 to 30 s. |
| Property tests | 14 tests (P1 to P8) with 200 runs each: 2,800 runs. 2,000 runs each with the seeds 7 and 99 also pass. |
| Document test (Section 12.5), production build | 117,243 characters. Parse 21 ms, write 45 ms, ProseMirror in two directions 3 ms (the minimum of 5 runs). |
| Pathological inputs, development build in Vitest | The slowest parse of 20,000 characters is `[x](` with about 320 ms. The slowest write is about 210 ms. |
| Desktop build, main JavaScript chunk | Before M2a (commit 80a2315): 494,381 bytes (gzip 136.65 kB). With M2a: 491,504 bytes (gzip 135.50 kB). With no `sideEffects` field, M2a added 9,231 bytes. |

## 13. Security

| ID | Risk | Rule |
|---|---|---|
| S1 | A raw node with HTML or script | The tree keeps the raw value as text. M2a has no HTML output. M3 shows raw nodes as text and never uses `innerHTML` for them. |
| S2 | Slow input (denial of service) | Rule M6, rule M7 and the tests of Section 12.5. Regular expressions in part A have no nested quantifiers on input of unlimited length. A character scanner is the default. |
| S3 | `javascript:` and other link URLs | The tree keeps the URL as text. M3 opens only `http`, `https` and `mailto` URLs. M2a has a fixture with a `javascript:` URL. |
| S4 | Prototype pollution | Footnote labels, citation keys and definition labels are never keys of a plain object. Use `Map`. A fixture uses `__proto__` and `constructor`. |
| S5 | The oracle runs a program | `execFileSync` with no shell, the pinned sidecar, `--sandbox`, and only fixture files of the repository. |
| S6 | Browser safety | No Node imports, no DOM, no `eval` and no `new Function` in `packages/core` (`browser-safety.test.ts`). |
| S7 | Large files | Parse time and memory are linear (Section 12.5). The CLI reads the full file in memory. M2a does not change the M1 limits. |

## 14. CLI command

Part B adds the command `panelscribe markdown <file> [--check] [--json]` to `packages/cli` (`src/commands/markdown.ts` and an entry in `COMMANDS`).

| Use | Output | Exit code |
|---|---|---|
| `panelscribe markdown <file>` | The canonical form of the file (`writeMarkdownFile(readMarkdownFile(text))`) on the standard output. The file does not change. | 0 |
| `panelscribe markdown <file> --check` | The counts (`cli.markdown.summary`) and a message on the standard output. | 0 if the file is in canonical form, else 1 |
| `--json` | A JSON object: `file` (the full path), `canonical`, `hadByteOrderMark`, `hadCarriageReturns`, `frontMatterUnclosed`, `citations` (the `listCitations` result), `rawNodes` (the `listRawNodes` result) and `output` (the canonical form). M2b adds `labels` (the `listLabels` result) after `citations`. With `--check`, the object has no `output`. | As above |
| No file, a file that does not exist, or a file that is not UTF-8 | An error message on the standard error. | 2 |
| The writer cannot write the tree (`MarkdownTreeError`, open issue O15) | `cli.markdown.not_writable` on the standard error. | 1 |
| An unexpected error | `cli.error.unexpected` | 3 |

"Canonical" means `writeMarkdownFile(readMarkdownFile(text)) === text`, with the original text (so a byte order mark or CR makes the file not canonical).

New keys in `packages/core/src/ui-text/en/cli.json`:

```json
{
  "cli.command.markdown.syntax": "markdown <file>",
  "cli.command.markdown.summary": "Show the canonical form of a Markdown file.",
  "cli.markdown.usage": "Usage: panelscribe markdown <file> [--check] [--json]",
  "cli.markdown.description": "Read a Markdown file and write its canonical form to the standard output. The command does not change the file.",
  "cli.markdown.description_check": "With --check, the command compares the file with its canonical form. It does not write the canonical form.",
  "cli.markdown.exit.ok": "The command completed. With --check, the file is in canonical form.",
  "cli.markdown.exit.not_canonical": "With --check, the file is not in canonical form. Or the tool cannot write the canonical form.",
  "cli.markdown.not_writable": "The tool cannot write the canonical form of {path}. Number of problems: {count}.",
  "cli.markdown.exit.usage": "The command is not correct, or the tool cannot read the file.",
  "cli.markdown.result_canonical": "The file {path} is in canonical form.",
  "cli.markdown.result_not_canonical": "The file {path} is not in canonical form. Run \"panelscribe markdown {path}\" to see the canonical form.",
  "cli.markdown.summary": "Citations: {citations}. Labels: {labels}. Raw nodes: {raw}.",
  "cli.error.missing_file": "The command has no file. Give the path of a Markdown file.",
  "cli.option.check": "Compare the file with its canonical form. Do not write the canonical form."
}
```

The help of a command shows `--check` with the key `cli.option.check` if the command has this option.

The command reuses `cli.error.file_read`, `cli.error.file_not_utf8` and `cli.exit.unexpected`. Part B runs `npm run check:text` after the change.

## 15. Work split

Each part changes only its files. The lead commits. No part runs `git commit`, `git stash`, `git reset`, `git checkout`, `git switch` or `git clean`. Scratch work goes in `/tmp/claude-0/s/487598596126/scratchpad/m2a-<part>/`.

| Part | Files | Notes |
|---|---|---|
| A | Source: `text.ts`, `file.ts`, `parse.ts`, `runs.ts`, `syntax/**`, `normalize.ts`, `semantic.ts`, `check.ts`, `write/**`, `lists.ts` in `packages/core/src/markdown/`. The bodies of the functions in `markdown/index.ts` and `markdown/runs.ts`. The part A rows of Section 5.1 in `packages/core/package.json`. Tests: `markdown-parse.test.ts`, `markdown-parse-syntax.test.ts`, `markdown-write.test.ts`, `markdown-write-escape.test.ts` and the helpers `helpers/tree-build.ts` and `helpers/tree-text.ts` in `packages/core/test/`. | Each rule of Sections 7, 9 and 10 has a unit test with its rule ID in the test name. |
| B | Source: `packages/core/src/markdown/prosemirror/**`, with the bodies of the functions in `prosemirror/index.ts` and the schema exports, but not `markdown/index.ts`. `prosemirror-model` in `packages/core/package.json`. CLI: `packages/cli/src/commands/markdown.ts`, the `markdown` entry in `packages/cli/src/cli.ts`, and the keys of Section 14 in `packages/core/src/ui-text/en/cli.json`. Tests: `packages/core/test/markdown-prosemirror.test.ts`, `packages/cli/test/markdown.test.ts`. | B needs `normalizeMarkdownTree`, `inlineToRuns` and `runsToInline` from A. Until A delivers them, B tests with trees in normal form. |
| C | `packages/core/test/fixtures/markdown/**`; `scripts/markdown-oracle.mjs`; `packages/core/test/markdown-roundtrip.test.ts`, `markdown-properties.test.ts`, `markdown-performance.test.ts`, `markdown-performance-write.test.ts`, `markdown-fixtures.test.ts`; the helpers `markdown-*.ts` in `packages/core/test/helpers/`; `packages/core/package.json` (`fast-check` devDependency); `.gitattributes` lines for the CRLF and byte order mark fixtures | C can make all fixtures and the oracle files before A and B finish. The tests fail until A and B deliver. |
| Lead | `packages/core/src/index.ts` (one export line); `.github/workflows/ci.yml` (Section 12.2); the field `sideEffects` in `packages/core/package.json` (Section 6.1); `packages/core/test/markdown-api.test.ts`; `THIRD_PARTY_NOTICES.md`; `docs/demo/M2a.md` | The integration step does these changes. |
| Design | `docs/M2-DESIGN.md`, `docs/FORMAT.md` Sections 7 and 8, `markdown/types.ts`, `markdown/errors.ts`, the signatures in `markdown/index.ts`, `markdown/runs.ts` and `markdown/prosemirror/index.ts`, the root `package.json` script `check:text:docs` | |

Three parts add dependencies to `packages/core/package.json`. Each part changes this file and `package-lock.json` only with `flock /tmp/panelscribe-npm.lock npm install --save-exact -w packages/core <pkg>@<version>`, from the repository root. No part edits these files by hand. The lock puts the installs in a sequence, and each install reads the current files. Thus the install of one part does not remove the change of a different part.

A change to `types.ts` or to a signature in `index.ts` needs agreement of all parts. The part records the change in this document.

## 16. Open issues

| ID | Issue | Owner |
|---|---|---|
| O1 | M7 decides the Pandoc reader options of the export. The oracle uses `markdown-smart-auto_identifiers-native_divs-native_spans-implicit_header_references` (M2b, Section 12.2). With `smart`, Pandoc changes quotes, dashes and `...` into typographic characters, but not the structure. M2B-DESIGN.md O22 gives the decision on `implicit_header_references`. | M7 |
| O2 | No prototype tested rule M5 (list depth in a micromark construct) or the count of open footnote definitions (F3). Part A can use a post-pass in place of them. | A |
| O3 | The review confirmed rule B6 in list items and the HTML and TeX rules of rule B1 (Section 4.5). Other HTML tag forms (attributes over two lines, uppercase names) need more fixtures. | C |
| O4 | The emphasis cases of Section 8.2 change the Pandoc result at the first save (tag `pandoc-changes`). `**Terms.**Tumour` occurs in real manuscripts. The lead decides before M3 if part A implements the Pandoc emphasis algorithm. | Lead |
| O5 | A tree from the editor can contain a state that the writer cannot write (Section 10.11). M3 must prevent these states, or show a problem and keep the file. | M3 |
| O6 | An ordered list from the editor in a list item with a start number that is not 1 gives `block-not-writable` (B9). M3 must prevent this state. | M3 |
| O7 | Tables near the limit of 72 columns can change from default widths to equal widths at the first save (Section 10.7). | Lead |
| O8 | Deep nesting in `prosemirror-model` uses recursion. M3 decides a limit for the editor. M2b removed the limit from the mapper (Section 11.5). | M3 |
| O9 | `listCitations` does not find citations in raw nodes. M2b changes only fenced divs, bracketed spans, heading attributes and math attributes. Other raw nodes also hide citations: Pandoc list markers, pipe tables with a caption, other Pandoc tables, definition lists, images, inline notes and P12 paragraphs. M5 must find these keys or show a problem, and M7 must not export a key that the resolver did not see. | Lead, M2b, M5, M7 |
| O10 | M7 must use the reader options of the oracle: no `--preserve-tabs`, `--columns` at 72, and no `implicit_header_references` (M2B-DESIGN.md O22). Rules T10 and Section 12.2 depend on them. | M7 |
| O11 | Step P12 makes a full paragraph raw if it contains a Pandoc block tag or a TeX environment. M3 cannot change the text of this paragraph as formatted text. | M3 |
| O12 | The cases of Section 8.2 with the tag `pandoc-changes` change the export at the first save. M3 can show a warning for these files. | M3 |
| O13 | micromark 4.0.3 is slow for some inputs that Section 12.5 does not list. In the production build, 20,000 characters of `=` and LF take 3.4 s (setext headings), and `*a` takes 1.2 s (emphasis). `*_` and `_*` (2.8 s), `[x](` (260 ms) and deep block quotes (`> `, 120 ms) grow quadratically, also in plain micromark (Section 12.5). M3 parses the text after each change, thus a guard or an upstream change is necessary before M3. | Lead |
| O14 | Pandoc 3.14 is slow for unclosed `[` in one paragraph: the time doubles for each `[`. 16 brackets take 2.2 s, and 20 brackets take more than 30 s. The export (M7) must stop Pandoc after a time limit and show an error. | M7 |
| O15 | The tree of three nested bullet lists with an empty item (`- - -`) gives `block-not-writable`, because `- - -` is a thematic break. M3 must prevent this state (O5). | M3 |

### 16.1 Decisions of the lead for M2b

[`M2B-DESIGN.md`](M2B-DESIGN.md) Section 3 gives the decisions with the reasons. The M2b open issues are in M2B-DESIGN.md Section 16 (O16 to O30).

| Issue | Decision |
|---|---|
| O4 | The Pandoc emphasis algorithm is not in M2b. The cases stay known differences with the tag `pandoc-changes`. M3 shows a warning for such files (O12). The lead examines O4 again after M9. |
| O7 | Accepted as is. |
| O9 | M2b finds the citations in fenced divs, bracketed spans and comment text. The other raw nodes of O9 stay. |
| O13 | The owner is M3. M3 parses in a Web Worker with a time limit. After the time limit, M3 shows the file as read-only text and a problem. M2b adds no guard. Each new M2b construct must be linear on its own pathological inputs. |
| Lazy lines | The lazy-line container model (review finding R1-11, rule W17, the fixtures `known-differences/lazy-*`) stays a known difference. M2B-DESIGN.md Section 7.8 adds the lazy cases of fenced divs. |
| Unclosed fenced div | M2b follows Pandoc: the div ends at the end of its container. M2b removes the row `::: note↵a` of Section 8.2. |
| Raw nodes | M2b removes no raw reason. For valid M2b syntax, M2b makes the new nodes. Syntax that is not valid stays raw. |

**Correction to Section 7.3.1.** Pandoc reads `## a {#b} ##` as a heading with the text `a {#b}`. The closing run goes away, and the attribute block is text. The M2a parser already gives this result. M2B-DESIGN.md rule H3 gives the rule.
