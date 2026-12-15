# M2b design: fenced divs, spans, attributes and comment anchors

This document gives the design of milestone M2b. M2b extends the Markdown mapper of milestone M2a. [`M2-DESIGN.md`](M2-DESIGN.md) gives the M2a design. Its rules stay in effect, except where this document changes them (Section 3.2).

Three parts build M2b at the same time:

- **Part A**: the parser, the writer, the normal form, the semantic tree, the check, `listLabels`, `listCitations` and their unit tests.
- **Part B**: the ProseMirror schema and the mapper, the CLI command, CI and the demo.
- **Part C**: the fixtures, the Pandoc oracle files, the oracle normalizer, the generators, the property tests and the speed tests.

Section 15 gives the files of each part. `packages/core/src/markdown/types.ts` gives the types. [`FORMAT.md`](FORMAT.md) Sections 6.3, 7 and 8 give the rules for authors.

**Key principle.** Panelscribe reads Markdown as Pandoc 3.14 reads it. The experiments of Section 4 used the pinned sidecar `apps/desktop/src-tauri/binaries/panelscribe-pandoc-x86_64-unknown-linux-gnu` with `--sandbox -f markdown-smart`. Never use a Pandoc from the `PATH`.

The Pandoc 3.14 source confirmed each rule: `Readers/Markdown.hs` (functions `divFenced`, `divFenceEnd`, `attributes`, `bracketedSpan`, `wrapSpan`, `atxClosing`), `Writers/Markdown.hs`, `Writers/Docx.hs` and `Readers/Docx.hs`. Unit tests do not run Pandoc. They use committed oracle files.

## 1. Scope

M2b reads and writes this syntax:

- Fenced divs: `::: {#box:terms .box}` ... `:::`, `::: note` ... `:::`, nested divs and panel divs `::: {.panel ref="volume"}`.
- Bracketed spans: `[text]{.class}`, and empty spans such as `[]{#here}`.
- Heading attributes: `## Imaging {#sec:imaging}`, `# Summary {.unnumbered}` and `# Summary {-}`.
- Equation labels: `$$ V(t) = V_0 e^{kt} $$ {#eq:model}`.
- Comment anchors: `[comment text]{.comment-start comment-id="0" author="Ada Example"}` and `[]{.comment-end comment-id="0"}`.
- The new function `listLabels(tree)` and a change to `listCitations` (Section 9).

These items are not in M2b:

- Attributes on code spans, links, images and fenced code blocks. They stay raw nodes (`attributes`, `image`, `fenced-code-attributes`).
- The Pandoc emphasis algorithm (decision LD1).
- The lazy-line container model of Pandoc (decision LD4).
- Implicit header references: Pandoc reads `[Imaging]` as a link to the heading "Imaging". Panelscribe, the oracle and the export read text (decision O22).
- The import of Word comments and tracked changes (M10), and the comment user interface (M11).

## 2. Acceptance

The M2a criteria A1 to A10 (M2-DESIGN.md Section 2) apply to all fixtures, also to the new fixtures. M2b adds these criteria:

| ID | Criterion | Test |
|---|---|---|
| A11 | Each new rule ID of Sections 6 to 10 has one or more fixtures. | Fixture test |
| A12 | For valid M2b syntax, the parser makes the new node. It does not make a raw node `fenced-div`, `bracketed-span`, `heading-attributes` or `math-attributes` (Section 7.7). | Fixtures of Section 12.1 |
| A13 | The generators of properties P1 to P8 contain the new syntax (Section 12.3). Property P9 tests attribute blocks. | Property tests |
| A14 | The parse time of each new pathological input of Section 12.4 grows linearly. | Performance tests |
| A15 | `listLabels` gives each label in source order. `listCitations` finds the citations in divs, spans and comment text. | Unit tests |

## 3. Lead decisions and changes to M2a

### 3.1 Decisions

| ID | Decision |
|---|---|
| LD1 | Open issue O4 (Pandoc emphasis algorithm): not in M2b. The cases stay known differences with the tag `pandoc-changes`. M3 shows a warning for such files (O12). The lead examines O4 again after M9. |
| LD2 | Open issue O7 (table widths near 72 columns): accepted as is. |
| LD3 | Open issue O13 (slow micromark inputs): the owner is M3. M3 parses in a Web Worker with a time limit. After the time limit, M3 shows the file as read-only text and a problem. M2b adds no guard. Each new M2b construct must be linear on its own pathological inputs (Section 12.4). |
| LD4 | The lazy-line container model (M2a review finding R1-11, rule W17 and the fixtures `known-differences/lazy-*`) stays a known difference. Pandoc collects the lines of a container before it parses them. micromark decides each line in the open containers. The design found no bounded change. Section 7.8 gives the new lazy cases of fenced divs. |
| LD5 | An unclosed fenced div ends at the end of its container, as in Pandoc (rule D9). The fixture `known-differences/fenced-div-unclosed` changes (Section 12.1). |
| LD6 | Text that the tree cannot show stays a raw node byte for byte. M2b removes no raw reason. For valid M2b syntax, M2b makes the new nodes. Syntax that is not valid stays raw (Section 7.7). |

### 3.2 Changes to M2-DESIGN.md

M2b replaces these M2a rules. The lead updates M2-DESIGN.md, or keeps this table as the reference.

| M2a rule | M2b change |
|---|---|
| B24 and the raw block `fenced-div` of Section 7.7 | A valid fenced div is a `div` node (Section 7.1). The raw block `fenced-div` stays for rule AT10 only. |
| The raw inlines `bracketed-span`, `heading-attributes` and `math-attributes` of Section 7.7 | Sections 7.2 to 7.5. Section 7.7 gives the cases that stay raw. |
| Section 7.3.1: "`## a {#b} ##` is a heading with the text `a {#b} ##`" | Not correct. Pandoc removes the closing run. The heading text is `a {#b}` (rule H3). The M2a parser already does this. The M2a CLI writes `## a \{#b}`. |
| Section 8.2, row `::: note↵a` | Removed. Rule D9 gives the Pandoc result. |
| Section 9.3, step 3 | A span mark is outside the other marks of the same length (rule N19). |
| Section 10.3, row "`:` at the line start" | Rule E1 replaces it. |
| Section 12.2, the command and the normalization rules 3 and 4 | Section 12.2: `-f markdown-smart-auto_identifiers-native_divs-native_spans-implicit_header_references` and the rules 12 to 20. |
| Section 11.6, the Tiptap `code` mark | The `code` mark also must not exclude the mark `span` (Section 11.3). |

## 4. Experiments

All experiments are in the scratch folder `/tmp/claude-0/s/487598596126/scratchpad/m2b/design/`. They are not in the repository. Part C makes the permanent fixtures from them.

### 4.1 Method

The script `tools/run.mjs` runs each case of a case file through the sidecar (`--sandbox -f markdown-smart -t native`). It writes the input and the Pandoc result of each case, and a summary file.

| Area | Cases | Folders |
|---|---|---|
| Fenced divs | 133 | `a-divs`, `a2-divs`, `a3-divs`, `a4-divs`, `a5-divs` |
| Attribute blocks | 100 | `b-attrs`, `b2-attrs`, `b3-attrs` |
| Bracketed spans | 74 | `c-spans`, `c2-spans` |
| Headings and automatic IDs | 36 and one document | `d-headings`, `d2-autoid` |
| Equation labels | 22 | `e-math`, `crossref` |
| Comments in Word files | 7 comments, and one Word file made by hand | `f-comments` |
| The Pandoc Markdown writer | 2 documents | `g-writer` |
| M2a fixtures | 593 files | `survey` |

The folder `pandoc-src` contains the Pandoc 3.14 source files. The folder `crossref/repo` contains the pandoc-crossref source.

The design review did the experiments of Sections 4.2 to 4.7 again in the scratch folder `/tmp/claude-0/s/487598596126/scratchpad/m2b/design-review/`:

| Folder | Content |
|---|---|
| `r1` to `r8` | Divs, HTML blocks, attributes, spans, headings and math |
| `r9` | 40 manuscript cases: legends with panel divs, citations, math and footnotes, methods with boxes, and Supplementary Notes. Also headings and equations with labels, and Word comments. |
| `r10` | 37 canonical forms, also in list items, block quotes, footnotes and table cells |
| `f-comments` | A round trip Markdown, Word, Markdown |
| `oracle-flags` | The M2a fixtures with the new oracle command |

The review corrected the rows and the rules D8, K6, AT5, AT6, SP1, MA1, MA3, N17, W22, W27 and LB9. It also corrected the oracle command and the work split.

### 4.2 Fenced divs

| Input | Pandoc 3.14 | Rule |
|---|---|---|
| `::: note`, `::: {.note}`, `:::note`, `:::{.note}`, `:::: note ::::` | Div with the class `note` | D1 |
| `::: 1abc`, `::: :x`, `::: Übersicht`, `::: note:::` | Div. The name is the class, also with digits, colons and letters that are not ASCII. | D1 |
| `::`, `:::` alone, `::: note warning`, `::: {.a} x`, `::: note {.x}` | Text | D1 |
| 1 to 3 spaces before `:::` | Paragraph. 4 spaces give code. | D1 |
| `::: {#a↵.b}` | Div with the ID `a` and the class `b` | D3 |
| `::: {#a↵↵.b}` | Div with the class `{#a`. The attribute block fails, thus the name rule applies. | D13 |
| `Text↵::: note` | One paragraph. The opening fence does not interrupt a paragraph. | D2 |
| `[^1]: ::: note` | Footnote with the paragraph `::: note` | D4 |
| `- ::: note`, `> ::: note`, a div in a footnote | Div in the container | D11 |
| `:::`, `::::::`, `:::  ` after a paragraph line in a div | The fence closes the innermost div. The length does not matter. | D5 |
| `  :::` (indented) and `:::x` in a div | Text | D5 |
| `::: note↵a` (no closing fence) | Div to the end of the container: the document, a block quote, a list item or a footnote. Pandoc gives a warning. | D9 |
| `a↵:::` with no open div | Paragraph `a :::` | D7 |
| A closing line in a list item in a div, with no div in the item | The paragraph ends. The line is the start of a new paragraph. A lazy line can continue it: `::: b`. | D7 |
| `` `a↵:::↵b` ``, `$a↵:::↵b$`, `$$↵:::↵$$` in a div | Code or math. The closing line is in the open inline. | D8 |
| `<pre>`, `<!--`, `\begin{figure}` with a `:::` line in it, in a div | Raw block. The line is in the raw block. | D8 |
| A definition list, a Pandoc list, a line block, a simple table, a grid table, a table caption, or a closed HTML element (`<div>a</div>`, `<p>a</p>`, `</div>`, `<hr>`, `<!-- c -->`, `<figure>`...`</figure>`) before `:::` in a div | The block ends. The fence closes the div. | D8 |
| `::: note↵---↵a: b↵:::↵---↵c` (a YAML block with its closing line) | The YAML block contains the line `:::`. Pandoc reads the metadata keys `::` and `a`. The div contains the paragraph `c` and continues to the end of the file. | D8 |
| `::: note↵<section>↵a↵:::↵b`, also with `<div>` or `<iframe>` (an HTML block tag with no end tag) | The line `:::` is in the HTML element: the paragraph `a`, then the paragraph `::: b`. The div continues to the end of the file. With `</section>` later, the `:::` line before it is text. | K6 |
| `::: note↵:::` | Div with no blocks | D10 |
| `> ::: note↵Text.↵> :::` | Div in the block quote. Pandoc collects the lazy line `Text.` before it parses the div. | K1 |
| `> ::: note↵> a↵:::↵b` | Block quote with a div and the paragraph `b` | K2 |

The Pandoc writer writes `:::` and one more colon for each level of directly nested divs: `::::` for a div with one child div. Its function `computeDivNestingLevel` also counts the sibling divs in a div: a div with two child divs gets 5 colons, not 4. Rule W25 uses the nesting height. The length of a fence does not change the meaning.

The Pandoc writer writes the closing fence with the same length. It writes one class with no ID and no key-value pairs as a name (`::: note`), else an attribute block. It escapes `:::` at a paragraph start as `\:::`.

### 4.3 Attribute blocks

The Pandoc function `attributes` reads `{`, then items, then `}`. White space with one line end (`spnl`) can separate the items. Items need no white space between them: `{.a.b#c}` gives the class `a.b` and the ID `c`.

| Input | Pandoc 3.14 | Rule |
|---|---|---|
| `{#a}`, `{#1a}`, `{#_a}`, `{#a:b.c-d_e}` | ID | AT2 |
| `{#a/b}`, `{#}` | Not an attribute block | AT2 |
| `{.a}`, `{.a1-b:c.d}`, `{.Übersicht}` | Class. The first character is a letter. | AT3 |
| `{.1a}`, `{.-a}` | Not an attribute block | AT3 |
| `{-}` | Class `unnumbered` | AT3 |
| `{k=v}`, `{K=v}`, `{ключ=v}` | Key-value pair. The key is an identifier, as a class. | AT4 |
| `{k="a b"}`, `{k='a b'}`, `{k=""}`, `{k=}` | Values `a b`, `a b`, empty, empty | AT5 |
| `{k="a\"b"}`, `{k=a\}b}`, `{k=a\ b}` | Values `a"b`, `a}b`, `a b` | AT5 |
| `{k="&amp;&#65;"}` and `{k=&amp;}` | `&A` in quotes. `&amp;` with no quotes. | AT5 |
| `{k="a↵  b"}` | `a   b`: the line end becomes a space. The indentation stays. | AT5 |
| `{k="  a"}` | Not an attribute block: a quoted value must not start with white space. | AT5 |
| `[x]{k="␣a"}` with U+00A0, U+2009, U+3000 or a form feed as `␣` | Value `"␣a"` with the quotation marks: the quoted form fails (form 4). U+200B, U+2028 and U+0085 give `␣a`. `[x]{k="\␣a"}` gives `␣a`. | AT5, W22 |
| `[x]{class="a␣b"}` with U+00A0 as `␣`. `[x]{.a␣b}` | Classes `a` and `b`. Text. | AT6, AT3 |
| `{k="a}` | Value `"a`: the quoted form fails, thus the value has no quotes. | AT5 |
| `{#a #b}`, `{#a id=b}` | ID `b`. The last ID wins. | AT10 |
| `{id="a b"}`, `{id=""}` | ID `a b`. No ID. | AT6 |
| `{.a class="b c" .d}`, `{class=""}` | Classes `a`, `b`, `c`, `d`. No class. | AT6 |
| `{k=1 k=2}` | Two pairs with the key `k` | AT4 |
| `{}`, `{ }` | Empty attributes | AT1 |
| `{#a↵.b}` | ID `a` and class `b` | AT1 |
| `{#a↵↵.b}`, `{word}`, `{.c d}`, `{k = v}` | Not an attribute block | AT1 |
| `{=html}` after a span, a heading or display math | Not an attribute block | AT7 |
| `[x]{k="1\\|2"}` in a pipe table cell | Value `1\|2`. An unescaped `\|` in the value ends the cell: the cell text is `[x]{k="1`. | W22 |
| `$$x$$ {#eq:a}` in a pipe table cell | Display math, a space and the text `{#eq:a}`, as in a paragraph | MA3 |

**Pandoc writer.** `{#id .class key="value"}`: the ID, the classes, then the pairs, separated by one space. Each value is in double quotation marks, with `\` before `"` and `\`.

### 4.4 Bracketed spans

| Input | Pandoc 3.14 | Rule |
|---|---|---|
| `[a]{.c}`, `[a]{}`, `[]{.c}`, `[ ]{.c}` | Span. `[]{.c}` has no content. | SP1 |
| `[a] {.c}`, `[a]↵{.c}` | Text | SP1 |
| `[a]{.c}` and `[a][]{.c}`, with the definition `[a]: http://x` | Span (not a link). Link with the class `c`. | SP1 |
| `[*a*]{.c}`, `[[a](u)]{.c}`, `[$x$]{.c}`, `` [`x`]{.c} ``, `[a[^1]]{.c}`, `[a\↵b]{.c}` | Span with the inline content | SP3 |
| `[[a]{.c}](u)`, `[[a]{.b}]{.c}` | Span in a link. Nested spans. | SP3 |
| `[@a]{.c}`, `[see @a]{.c}`, `[[@a]]{.c}` | Span with a textual citation, span with text and a textual citation, span with a bracketed citation | SP2 |
| `@a [b]{.c}` | Textual citation, a space and a span. The span is not the suffix. | SP2 |
| `![a]{.c}` with no definition of `a` | `![a]`. Pandoc removes the attribute block. | SP4 |
| `^[a]{.c}` | `^` and a span | SP1 |
| `[a [b]{.c}` | Text `[a ` and a span | SP1 |
| `[a]{#x #y}` | Span with the ID `y` | AT10 |
| `[a]{=html}` | Text | AT7 |
| `[a]{.smallcaps}`, `[a]{.ul}`, `[a]{.underline}` | `SmallCaps`, `Underline`, `Underline` | SP5 |
| `[a]{.underline .x}`, `[a]{.ul .smallcaps}` | `Span` with the class `x` around `Underline`. `Underline` around `SmallCaps`. | SP5 |
| `[a]{style="font-variant: small-caps"}` | `SmallCaps`. The pair `style` goes away. | SP5 |
| `[a]{.SmallCaps}`, `[a]{.mark}`, `[a]{.strikeout}` | Span. The class names are case-sensitive. | SP5 |
| `[a↵:::↵b]{.c}` in a div | The closing fence ends the paragraph. The bracket is text. | D8 |

### 4.5 Headings

| Input | Pandoc 3.14 | Rule |
|---|---|---|
| `## Imaging {#sec:imaging}`, `## T{#a}`, `## *a*{#b}` | Heading attributes. White space before the block is optional. | H1 |
| `Title {#a}↵=====` | Heading attributes of a setext heading | H1 |
| `## a ## {#b}`, `## a #{#b}` | Text `a`, ID `b`. The closing run comes before the block. | H3 |
| `## a {#b} ##` | Text `a {#b}`. No attributes. | H3 |
| `## a {#b} {#c}` | Text `a {#b}`, ID `c` | H2 |
| `## {#a}`, `# Title {}` | Empty heading with the ID `a`. Heading with no attributes. | H1, N15 |
| `# a $x$ {#b}`, `# $$x$$ {#eq:a}` | Heading attributes, not a math label | H4 |
| `` # `x`{.c} `` and `# [x]{.c}` | Code attributes (raw node). Span. | H4 |
| `# \{#a}` | Text | H1 |
| `## a {#b↵.c}` | One heading with the ID `b` and the class `c` | K4 |
| `# Imaging` with no attribute block | Automatic ID `imaging`. With `-auto_identifiers`, no ID. | Section 12.2 |
| `[Imaging]` and a heading `Imaging` | Link to `#imaging`, also with `-auto_identifiers` (the link target is then `#`) | O22 |

### 4.6 Equation labels

Pandoc reads an equation label as text. The pandoc-crossref function `spanInlines` (`lib-internal/Text/Pandoc/CrossRef/References/Blocks.hs`) finds the label. It finds `Math DisplayMath`, then zero or more `Space` and `SoftBreak` items, then one `Str` that starts with `{#eq:` and ends with `}`.

| Input | Pandoc 3.14 | crossref label | Rule |
|---|---|---|---|
| `$$ x $$ {#eq:a}`, `$$ x $${#eq:a}`, `$$ x $$⇥{#eq:a}` | Math, optional `Space`, `Str "{#eq:a}"` | Yes | MA1 |
| `$$ x $$↵{#eq:a}`. Also with a space or a tab before the line end, or with indentation after it. Also in a list item and in a block quote. | Math, `SoftBreak`, `Str "{#eq:a}"` | Yes | MA1 |
| `$$ x $$` with two spaces before the line end, then `{#eq:a}`. `$$ x $$\↵{#eq:a}`. | Math, `LineBreak`, `Str "{#eq:a}"` | No | MA1 (text) |
| `$$ x $$ {#eq:a} and more.` | Math, `Space`, `Str "{#eq:a}"`, `Space`, ... | Yes | MA1 |
| `$$ x $$ {#eq:a}.` | `Str "{#eq:a}."` | No | MA2 |
| `$$ x $$ {#eq:a}**b**` | `Str "{#eq:a}"`, `Strong` | Yes | MA2 (raw) |
| `$$ x $$ {#eq:a .c}`, `{#eq:a tag="1.2"}`, `{.c}`, `{-}`, `{}` | Two or more `Str` items, or a `Str` that is not a label | No | MA2 |
| `$x$ {#eq:a}` | Inline math and `Str` | No | MA2 |
| `# $$ x $$ {#eq:a}` | Heading with the ID `eq:a` | No | H4 |
| `[$$ x $$]{#eq:a label="E"}` | Span with the ID `eq:a` | Yes (the crossref form for a custom label) | SP3 |

### 4.7 Comments in Word files

The experiment wrote 7 comments to a Word file with the Pandoc writer, and read the file again with `--track-changes=all`. It also read a Word file made by hand with replies and a done flag.

- The writer makes a Word comment from `Span (id, ["comment-start"], pairs)`. The classes must be exactly `comment-start`. The comment ID is the pair `comment-id`, else the ID of the span. The other pairs become attributes of `w:comment` (`author`, `date`, `initials`). The content of the span is the comment text.
- The writer makes the end of the range from `Span (_, ["comment-end"], pairs)`. If the span has content, the writer writes the content after the end.
- The reader gives `[text]{.comment-start comment-id="0" author="Ada Example" date="2026-12-01T10:00:00Z"}` and `[]{.comment-end comment-id="0"}`. The pairs are in this order. With no `--track-changes=all`, the reader removes the comments.
- These comments keep their meaning in the round trip Markdown, Word, Markdown: a comment over two paragraphs, nested and overlapping comments, a point comment. Formatted comment text also keeps its meaning.
- A comment text with two paragraphs comes back as one text with a hard break (`\` and a line end).
- The reader drops `w:initials`, the parent of a reply and the done flag (`commentsExtended.xml`). The end of a reply can come in the end of its parent: `[[]{.comment-end comment-id="8"}]{.comment-end comment-id="7"}`.
- A link in a comment text gives a relationship ID with no `comments.xml.rels` file (open issue O25).

### 4.8 Survey of the M2a fixtures

- The M2a parser gives these raw nodes in the 430 M2a fixtures: `fenced-div` 9 (6 files), `heading-attributes` 8 (6 files), `bracketed-span` 3 (2 files). It also gives `math-attributes` 2 (2 files). M2b changes them to the new nodes (Section 12.1).
- 10 fixture inputs have a line that starts with `:::` (Section 12.1).
- Pandoc with `-f markdown-smart-auto_identifiers` and Pandoc with `-f markdown-smart` give the same result for all 593 fixture files. The test ignores the heading IDs and the link targets that start with `#`. 36 files have a heading.
- No M2a fixture contains an implicit header reference (O22).

## 5. Tree types

`types.ts` declares the types. Section 15.2 gives the change of the unions.

| Type | Kind | Fields | Source |
|---|---|---|---|
| `MdAttributes` | value | `id` (string or null), `classes`, `keyValues` | An attribute block, or the name of a fenced div |
| `MdDiv` | block | `attributes`, `children` (blocks) | `::: {...}` ... `:::` |
| `MdSpan` | inline | `attributes`, `children` (inlines) | `[...]{...}` |
| `MdEmptySpan` | inline atom | an `MdSpan` with `children: []` | `[]{...}` |
| `MdCommentStart` | inline atom | `attributes`, `children` (the comment text) | `[...]{.comment-start ...}` |
| `MdCommentEnd` | inline atom | `attributes` | `[]{.comment-end ...}` |
| `MdHeading.attributes` | optional field | `MdAttributes` | `## Title {#sec:x}` |
| `MdDisplayMath.attributes` | optional field | `MdAttributes` with one ID that starts with `eq:` | `$$ x $$ {#eq:a}` |
| `LabelOccurrence` | result | `label`, `source`, `prefix`, `inFootnote`, `inUnusedFootnote`, `position` | `listLabels` |
| `CitationOccurrence.inComment` | optional field | boolean | `listCitations` |

- A span whose classes are exactly `['comment-start']` is an `MdCommentStart`, not an `MdSpan`. A span whose classes are exactly `['comment-end']` is an `MdCommentEnd`. The `attributes` of a comment anchor keep the class.
- `MdCommentStart.children` is the comment text. It is not document text. Thus a comment start is an atom in runs, also with content.
- An `MdSpan` with content is a mark in runs (Section 8.2). An `MdSpan` with no content is an atom.

## 6. Attribute blocks

`syntax/attributes.ts` is the recognizer for all M2b constructs. It reads the Pandoc grammar exactly. The M2a function `scanAttributes` stays for the raw node `attributes` (code and links).

| Rule | Rule |
|---|---|
| AT1 | An attribute block is `{`, then white space, then zero or more items, then `}`. White space is spaces, tabs and one line end. A blank line in the block makes it not valid. Items need no white space between them. `{}` is valid and empty. An item that is not valid makes the block not valid: `{word}`, `{.c d}`, `{k = v}`. |
| AT2 | ID item: `#`, then one or more characters. Each character is a letter or a digit (Unicode categories L and N), `-`, `_`, `:` or `.`. |
| AT3 | Class item: `.`, then an identifier. An identifier is a letter (category L), then zero or more letters, digits, `-`, `_`, `:` or `.`. The item `-` gives the class `unnumbered`. |
| AT4 | Key-value item: an identifier (AT3), `=`, then a value. A key can occur two or more times. The pairs keep their order. |
| AT5 | Value. Four forms, in this order. (1) `"` and the quoted text and `"`. (2) `'` and the quoted text and `'`. (3) `""` or `''`, which give an empty value. (4) Zero or more characters that are not a space, a tab, a line end or `}`. In a quoted text, the first character must not be white space. Here white space is each character for which the Haskell function `isSpace` is true. These characters are U+0009 to U+000D, U+0020, and the Unicode category Zs (for example U+00A0, U+2009 and U+3000). U+0085, U+200B and U+2028 are not white space. In the quoted text, `\` and a character that is not a letter, a digit or a line end gives that character. A character reference (`&amp;`, `&#65;`, `&#x41;`) gives its character. An unknown reference stays as it is. A line end gives a space, if no blank line follows. In form (4), the escape gives the character, but a character reference stays as it is. If form (1) or (2) fails, form (4) applies: `{k="a}` gives the value `"a`. |
| AT6 | The key `id` sets the ID. The value "" gives no ID. The key `class` adds the words of the value as classes, at its place in the order. The words are separated by the white space of rule AT5 (`isSpace`): `class="a␣b"` with U+00A0 as `␣` gives the classes `a` and `b`. The value "" adds no class. |
| AT7 | A raw attribute `{=format}` is not an attribute block for divs, spans, headings and display math. |
| AT8 | Result: `id` is the ID or null. `classes` and `keyValues` are in source order. |
| AT9 | The recognizer reads each character one time. A failed scan records its start offset in the memo of the parse state (rule M6). |
| AT10 | An attribute block with two or more ID items (`#a #b`, `#a id=b`) cannot be shown without the loss of an ID. Pandoc keeps the last ID. The construct keeps its M2a raw node (Section 7.7). |

Pandoc changes each tab of the input to spaces before it reads the text (M2-DESIGN.md Section 12.2, rule 10). Thus a tab in a value stays a tab in the tree. The oracle compares values with white space collapsed (Section 12.2, rule 18).

## 7. Parser

### 7.1 Fenced divs

The parser uses two one-line flow constructs: the opening fence and the closing fence. Step P15 puts the blocks between them into a `div` node. Thus the content of a div is normal flow content, and the containers of micromark stay as in M2a.

| Rule | Rule |
|---|---|
| D1 | Opening fence: at a block start, with no indentation in its container. First three or more `:`, then spaces or tabs, then an attribute block or a name. Then spaces or tabs, zero or more `:`, spaces or tabs, and the line end. A name is one or more characters that are not a space, a tab or a line end. It gives one class. No space is necessary after the colons: `:::note`. `::`, `:::` alone, two names and text after the attribute block are not an opening fence. With 1 to 3 spaces of indentation, the line is paragraph text. |
| D2 | The opening fence does not interrupt a paragraph. In a paragraph, the line is text. |
| D3 | The attribute block of the opening fence can contain one line end (AT1). The next line must not be a lazy line. Else the construct gives `nok` (K3). |
| D4 | On the first line of a footnote definition (`[^1]: ::: note`), the construct gives `nok`. The line is paragraph text. |
| D5 | Closing fence: three or more `:`, then spaces or tabs, then the line end, with no indentation in its container. The length does not need to agree with the opening fence. The fence closes the innermost open div. `  :::` and `:::x` are not closing fences. |
| D6 | The parse state keeps a stack of open divs. Each entry has the container depth of the div: the number of open containers (block quotes, list items, footnote definitions) at its opening fence. When a container closes, its divs close (D9). For each line, the continued depth is the number of containers that continue on the line. A line is lazy if the continued depth is less than the number of open containers. |
| D7 | A line of the form of D5 has three cases. (1) It is text, if no div is open. (2) It is a closing fence, if the container depth of the innermost open div is equal to or more than the continued depth. (3) Else it is a paragraph start. Case 3 occurs in a container inside the div. The line ends the paragraph before it, and starts a new paragraph with the text `:::`. The next lines can continue this paragraph (Pandoc). |
| D8 | The closing fence and case 3 of D7 interrupt a paragraph (rule B1). They do not interrupt open math or an open code span (rule B1a). A bracket does not stop them. They also end these raw blocks: `definition-list`, `list-marker`, `line-block`, `pandoc-table`, `table-caption`, and `html-block` of the CommonMark types 6 and 7. They do not end a fenced code block or a YAML block (`yaml-block`) before its closing line. They do not end an HTML block of the types 1 to 5 before its end, or a TeX environment before its `\end`. Pandoc reads the line `:::` in a YAML block as YAML text, as the M2a construct does. A YAML block with no closing line is not a YAML block in Pandoc and in M2a. Pandoc reads a `:::` line in an HTML element that is open (an HTML block tag with no end tag before the line) as text. For the HTML blocks of the types 6 and 7, rule D8 does not do this (K6). |
| D9 | An unclosed div ends at the end of its container: the document, a block quote, a list item or a footnote definition. Step P15 makes the `div` node to the end of the block list. |
| D10 | Blank lines after the opening fence and before the closing fence are not content. A div can have no blocks (`::: note↵:::`). |
| D11 | A div can be in a list item (also on the marker line: `- ::: note`), in a block quote and in a footnote definition. A div can contain all blocks, also divs and footnote definitions. |
| D12 | A name gives `{ id: null, classes: [name], keyValues: [] }`. |
| D13 | If the text after the colons starts with `{` but is not a valid attribute block, the name rule applies. Example: `::: {#a` with a blank line after it gives the class `{#a`. |
| D14 | The search for a closing fence does not look ahead. The constructs and step P15 read each line one time. |

### 7.2 Bracketed spans

| Rule | Rule |
|---|---|
| SP1 | A span is `[`, inline content with balanced brackets, `]`, then directly an attribute block (no white space and no line end). The attribute block must be valid (Section 6). `[^` starts a footnote reference, not a span. An unbalanced `[` before a span is text: `[a [b]{.c}`. A span comes before a shortcut reference link: `[a]{.c}` is a span, also if `[a]` has a definition. `[a][]{.c}` and `[a][b]{.c}` are links with attributes: they keep the M2a raw nodes `reference-link` and `attributes`. With no definition, rule SP7 applies. |
| SP2 | At `[`, a footnote reference comes first. A bracketed citation group directly followed by an attribute block is not a group (Pandoc function `normalCite`). Then the span construct applies: `[@a]{.c}` is a span with a textual citation group, and `[[@a]]{.c}` is a span with a bracketed group. `[@a]{word}` is a group and text, because `{word}` is not an attribute block. A textual citation group does not take a span as its suffix: `@a [b]{.c}` is a group, a space and a span. |
| SP3 | The content can contain line ends, emphasis, links, inline code, math, citation groups, footnote references, hard breaks, raw inlines and other spans. A span can be in a link. |
| SP4 | `!` directly before a span gives a raw inline `image`. The value is `!`, the brackets and the attribute block. Pandoc reads a reference image and removes the attribute block when the label has no definition. The raw node keeps the text. Rule SP4 also applies to an attribute block of rule AT10: `![a]{#m #b}`. The value has no container prefix: in a block quote, `> ![a]{#m↵> .c}` gives the value `![a]{#m↵.c}`. |
| SP5 | The tree keeps the attributes as written. The classes `smallcaps`, `ul` and `underline`, and the pair `style` with `font-variant: small-caps`, are normal attributes in the tree. Pandoc changes them to `SmallCaps` and `Underline` (function `wrapSpan`). The oracle applies the same function to the Panelscribe tree (Section 12.2, rule 15). |
| SP6 | A span with classes that are exactly `comment-start` or `comment-end` is a comment anchor (Section 7.5). |
| SP7 | A reference link form with no definition, then directly an attribute block, is one raw inline. `[a][b]{.c}`, `[a][]{#d}` and `[*a*][b]{.c}` give `reference-link`. `![a][b]{.c}` gives `image`. The value is the form and the attribute block. Pandoc reads the text of the form and removes the attribute block (function `referenceLink`). The rule also applies to a block of rule AT10 and to a block on two lines. Pandoc pairs the brackets from the left: in `[a][b][c]{.d}`, `[a][b]` is the form, and `[c]{.d}` is a span. A raw attribute `{=format}` after the form is text. |

### 7.3 Heading attributes

| Rule | Rule |
|---|---|
| H1 | An attribute block at the end of the text line of an ATX heading or a setext heading is the heading attributes. White space before the block is optional: `## T{#a}`. A heading can have only attributes: `## {#a}` is an empty heading with the ID `a`. `\{#a}` is text. |
| H2 | Only the last attribute block at the end of the line is the heading attributes: `## a {#b} {#c}` has the text `a {#b}`. |
| H3 | ATX heading: a closing run of `#` can come before the attribute block (`## a ## {#b}`). After the attribute block, a closing run makes the block text: `## a {#b} ##` has the text `a {#b}` and no attributes. |
| H4 | At the end of a heading, heading attributes win over math labels and over the raw node `attributes`. `# $$x$$ {#eq:a}` has the ID `eq:a`, and `` # `x` {.c} `` has the class `c`. With no space, `` # `x`{.c} `` is a raw node `attributes`, and `# [x]{.c}` is a span. |
| H5 | An empty attribute block `{}` gives no attributes (N15). |
| H6 | The heading attributes are not a child node. The parser removes the attribute block and the white space before it from the content. |

### 7.4 Equation labels

| Rule | Rule |
|---|---|
| MA1 | A label is display math, then white space, then exactly `{#eq:ID}`. The white space is zero or more spaces or tabs, with at most one line end that is not a hard break. After the label comes a space, a tab, a line end, or `\` and a line end. Or the inline content of the parent node ends after the label, also after a `\` at the end of a paragraph (`$$x$${#eq:a}\`). The normal form removes that hard break (N2). ID is one or more characters of rule AT2. The result is `MdDisplayMath.attributes = { id: 'eq:ID', classes: [], keyValues: [] }`. The white space before the label is not text. A hard break (two or more spaces, or `\`, before the line end) is a Pandoc `LineBreak`. pandoc-crossref does not skip it. Thus `{#eq:ID}` after a hard break is text. |
| MA2 | Each other attribute block after display math keeps the M2a raw node `math-attributes`. Examples: `{#eq:a .c}`, `{.c}`, `{}`, `{-}`, `{#a}` (no `eq:` prefix) and `{#EQ:a}`. Also a label that a character other than white space follows (`{#eq:a}.`). |
| MA3 | Step P16 applies MA1 on the tree: a raw inline `math-attributes` with the value `{#eq:ID}` becomes the label of the display math before it. Only a text node of white space can be between them. The M2a construct makes the raw inline only for spaces and tabs before the block. Thus `$$ x $$↵{#eq:a}` is text in M2a, and the M2a CLI writes `$$ x $$ \{#eq:a}`. Part A extends the construct to white space with one soft line end (MA1), also in list items and block quotes. A hard break before the block gives no raw inline. The next sibling must be none, a hard break, or a text node that starts with a space, a tab or a line end. Thus the rule is the same in a paragraph, a link, an emphasis node, a span and a table cell. |
| MA4 | In a heading, rule H4 applies first. |
| MA5 | Pandoc reads `$$ x $$ \{#eq:a}` and `$$ x $$ {#eq:a&#125;` as display math and `Str "{#eq:a}"`. pandoc-crossref reads the label. A post-pass step after P9 applies MA1 to such a text. The text must decode to `{#eq:ID}` (with escapes and character references). It must have the white space of MA1 before it and after it in the source. The result is the label, and the writer writes `$$ x $$ {#eq:a}`. If a character reference gives the white space (`$$x$$&#32;\{#eq:a}`), Pandoc reads text. Then the source from the math to the label (and a reference after the label) becomes a raw inline `math-attributes`. |

### 7.5 Comment anchors

| Rule | Rule |
|---|---|
| CA1 | A span whose classes are exactly `comment-start` becomes `MdCommentStart`. Its children are the comment text. Other classes make it a normal span: `{.comment-start .x}` is a span, as in the Pandoc Word writer. |
| CA2 | A span whose classes are exactly `comment-end` becomes `MdCommentEnd`. |
| CA3 | Step P17 moves the content of a comment end out of it, directly after it. The Pandoc Word writer gives the same file. Example: `[[]{.comment-end comment-id="8"}]{.comment-end comment-id="7"}` gives the end 7, then the end 8. Exception: the content can end with a citation group, and a citation group can come after the comment end (`[@a]{.comment-end}[@a]`). The move then joins the two groups. Thus the comment end stays a raw inline `bracketed-span`. |
| CA4 | The comment ID is the value of the pair `comment-id`, else the ID of the span. The parser does not check the IDs. A start with no end and an end with no start are valid. |
| CA5 | The attributes keep all pairs in their order: `comment-id`, `author`, `date` and others. |
| CA6 | A comment anchor can be in all inline content: paragraphs, headings, table cells, spans, links, emphasis and footnotes. |

### 7.6 Post-pass

These steps run after the M2a steps P1 to P14, in this order. Each step is linear and uses an explicit stack.

| Step | Change |
|---|---|
| P15 | Fenced divs. In each block list, from the start to the end: an opening fence goes on a stack. A closing fence takes the innermost opening fence of the same list, and the blocks between them become the children of a `div`. At the end of the list, each opening fence on the stack makes a `div` to the end of the list (D9). If an inner unclosed div is a raw block `fenced-div` (rule AT10), the outer unclosed divs are also raw blocks `fenced-div`: `:::x↵:::{#a #b}`. A closing fence with no opening fence in its list becomes a paragraph with the text of the fence line (K2). |
| P16 | Attributes. The M2a step `attributes()` gives the attribute block to its node. The node is the heading (H1 to H4), the display math (MA3), or the raw node of M2a. A span and a fenced div get their attributes from their construct. |
| P17 | Comment anchors: rules CA1 to CA3. |
| P18 | Raw fall-back: a construct with an attribute block of rule AT10 keeps its M2a raw node. |

### 7.7 Raw reasons in M2b

M2b removes no raw reason. These cases keep the M2a raw node:

| Reason | Cases in M2b |
|---|---|
| `fenced-div` | An opening fence with an attribute block of rule AT10. The raw block goes from the opening fence to the matching closing fence, or to the end of the container. An unclosed div that contains such an unclosed raw div (P15). |
| `bracketed-span` | A span with an attribute block of rule AT10. A span with a raw attribute `{=format}` (AT7), also `[@a]{=html}`. Pandoc reads text or a citation group and text. The raw node is a wildcard in the oracle compare. A comment end of the exception of rule CA3. |
| `heading-attributes` | An attribute block of rule AT10 at the end of a heading. A raw attribute `{=format}` at the end of a heading. |
| `math-attributes` | Each attribute block of rule MA2. |
| `attributes` | Code and link attributes, as in M2a. Not in M2b scope. |
| `image` | Also rules SP4 and SP7. |
| `reference-link` | Also rule SP7. |

### 7.8 Differences that stay

The cases K1 to K5 follow the micromark container model (decision LD4). K6 follows from the HTML block rules. K7 and K8 follow from the scan of Pandoc. K9 follows from the order of the Pandoc block rules. K10 and K11 follow from the bracket scan of Pandoc. A fixture with the tag `known-difference` covers each case. The writer never makes the cases K1 to K5. In K6, the writer writes the raw block again byte for byte, thus the case stays in the written file. In K7 and K8, the written text is the same as the input. In K10 and K11, the writer escapes the bracket (W22, W35), and Pandoc then reads the file as Panelscribe does.

| ID | Input | Pandoc | Panelscribe | Save changes Pandoc |
|---|---|---|---|---|
| K1 | `> ::: note↵Text.↵> :::` | Div in the block quote | A block quote with an empty div. Then one paragraph with the text `Text.` and `> :::`, with a soft line end between them. A block quote does not interrupt a paragraph (Pandoc extension `blank_before_blockquote`, as in M2a). | Yes |
| K2 | `> ::: note↵> a↵:::↵b` | Block quote with the div and the paragraph `b` | Block quote with the div. Then the paragraphs `:::` and `b`. | Yes |
| K3 | `> ::: {#a↵.b}` (the second line of the attribute block is lazy) | Div in the block quote | Block quote with the paragraph `::: {#a .b}` | Yes |
| K4 | `## a {#b↵.c}` (an attribute block over two lines in a heading) | One heading with attributes | A heading with the text `a {#b` and a paragraph | Yes |
| K5 | `- ::: note↵  a↵:::` (a lazy closing line in a list item) | List item with the div | List item with the div, then a paragraph `:::` | Yes |
| K6 | `::: note↵<section>↵a↵:::↵b` (a `:::` line in an open HTML element in a div, also `<div>` and `<iframe>`) | Div to the end of the file: the raw `<section>`, the paragraph `a` and the paragraph `::: b` (Pandoc function `rawHtmlBlocks`) | Div with the raw block `<section>↵a`, then the paragraph `b` (D8) | Yes |
| K7 | `[@{x$y}]{.note} and [$z$](u)` (a `$` in a braced citation key in a span, in link text or in comment text) | Pandoc finds the closing bracket with a scan that reads math. The `$` starts inline math to the next `$`. Thus Pandoc reads one link with the text `@x$y]{.note} and [` and the math `z`. No escape helps: `@{x\$y}` gives the key `x\$y`. | A span with the citation `x$y`, then a link | No |
| K8 | `[is]{.mark} [**@smith2020**]{.mark}` (a citation key in a span that starts at the column where the letters or digits of an earlier span end) | Pandoc reads the content of a span with new positions. Its rule `notAfterString` compares the column of the key with the end of the last text. Thus the key is text: `Strong [Str "@smith2020"]`. Punctuation, inline code and link text do not move this position. | A span with a citation | No |
| K9 | `1. a   b↵-----  ---↵x      y` (the first line of an ordered list, then a line of only dashes and spaces) | Pandoc tries a simple table before an ordered list. Thus it reads a table with the header `1. a` and `b`. | A list item with one paragraph. The writer writes `1. a   b -----  --- x      y` on one line, and Pandoc reads a list. For a code block or a raw block in the item, rule W34 gives the content indentation 4, and Pandoc reads the item. | Yes |
| K10 | `[[x](https://example.org/a]b)]{.c}` (a bracket in a link destination, a link title or an autolink, in a span or in a comment text) | Pandoc finds the closing bracket of a span with a scan that skips escapes, code, math and raw HTML. The scan counts each other `[` and `]`, also in a URL. Thus the `]` in the URL closes the span, and Pandoc reads text. | A span with a link. The writer writes `\]` in the URL (W35). | Yes |
| K11 | `[[a]{k="x]y"}]{.c}` (a `[` or `]` in a quoted value of a span in a span) | Pandoc finds the end of the outer span with the bracket scan. The scan counts the `]` in the value. Thus Pandoc reads text. | Two spans. The writer writes `\]` in the value (W22). | Yes |

K6 does not come from the container model. Pandoc parses the blocks in an open HTML block tag until its end tag, and a `:::` line in them is text. The design review found no bounded change: the HTML block rules of Pandoc and CommonMark are different. Authors close each HTML element in a div ([`FORMAT.md`](FORMAT.md) Section 7). Rule W27 does not help for an open element.

Part C confirmed the Panelscribe column of each row with the parser. The fixtures are `known-differences/div-quote-lazy-*` (K1 to K3), `heading-attributes-two-lines` (K4), `div-item-lazy-close` (K5), `div-open-html-element` (K6), `span-key-dollar` (K7), `citation-in-span-column` (K8), `ordered-item-code-dashes` (K9), `span-link-bracket-destination` (K10) and `span-value-bracket-nested` (K11). The G2 generator does not make the cases K7 and K8. The oracle fuzz found K8 and K9.

K11 also has a reverse case. In `[![]{k="}]{e=}`, the attribute scan of Panelscribe reads the quoted value over the `]` of the outer span. Pandoc reads the content of the outer span alone. `checkMarkdownTree` gives the problem `raw-value-invalid` for the tree, thus the writer does not write it. A fix needs an attribute scan that stops at the end of the outer span. The case is rare.

These differences are in the tree, but the oracle does not see them:

- Two span marks with equal attributes on one run are one mark (N17). Pandoc keeps two `Span` nodes for `[[a]{.b}]{.b}` and for `[a]{.b}[c]{.b}`, and its writer writes them again in these forms. The Panelscribe writer writes `[a]{.b}` and `[ac]{.b}`. Normalization rule 19 hides this. The first save changes the Pandoc result, but not the text or the attributes of a run.

## 8. Normal form and semantic tree

### 8.1 `normalizeMarkdownTree`

These steps come after N13, in this order.

| Step | Change |
|---|---|
| N14 | Attributes: an ID "" becomes null. Empty classes go away. Each CRLF, CR and LF in a value becomes one space. The order of the classes and the pairs does not change. Two equal classes stay. |
| N15 | A heading and display math with empty attributes (no ID, no class, no pair) lose the field `attributes`. A div and a span keep empty attributes. |
| N16 | In runs (N3), a span with content is a mark `{ type: 'span', attributes }` on each run of its content. A span with no content is an atom run. A comment start and a comment end are atom runs. The children of a comment start are normalized as inline content (N1, N3 to N6), but N2 does not apply to them. |
| N17 | Two span marks with equal attributes on one run are one mark. ProseMirror cannot keep two equal marks on one node (Section 11.1). Pandoc keeps two spans (Section 7.8). Two adjacent runs with equal marks join (N5). Attributes are equal if the ID, the classes in order and the pairs in order are equal. |
| N18 | N4 does not apply to span marks. Pandoc keeps white space at the start and the end of a span. |
| N19 | Runs to nodes (M2-DESIGN.md Section 9.3): span marks come after the other marks in a run, from the outside to the inside. With the same length, a span mark is outside the other marks. Two span marks with the same length keep their order. |
| N20 | N2 does not change the content of a span. Pandoc keeps white space and hard breaks at the start and the end of a span: `[ a]{.c}` is `Span [Space, Str "a"]`. |

### 8.2 Runs

- The run marks are in this order: `link`, `bold`, `code`, `italic`, then the span marks from the outside to the inside.
- The atoms of a run are the M2a atoms, the empty span, the comment start and the comment end.
- A span mark matches only a span mark with equal attributes in step 2 of M2-DESIGN.md Section 9.3. A link mark has the same rule for `url` and `title`.
- Example: `[[a]{.x} b]{.y}` gives the runs `a` with the marks span `y` and span `x`, and ` b` with the mark span `y`.

### 8.3 `semanticTree`

- A div is `{ kind: 'div', attributes, children }`.
- A heading with attributes has the field `attributes`. A heading with no attributes has no such field.
- Display math with a label has the field `attributes`.
- A run with span marks has `{ type: 'span', attributes }` marks (`SemanticSpanMark`), after the other marks.
- An empty span is `{ kind: 'spanAnchor', attributes, marks }`.
- A comment start is `{ kind: 'commentStart', attributes, content, marks }`. `content` is the semantic inline content of the comment text.
- A comment end is `{ kind: 'commentEnd', attributes, marks }`.
- `attributes` in the semantic tree is the normalized value (N14).

## 9. Labels and citations

### 9.1 `listLabels(tree)`

```ts
export function listLabels(tree: MdRoot): LabelOccurrence[];
```

Part A adds the function to `lists.ts` and exports it from `markdown/index.ts`. `LabelOccurrence` is in `types.ts`.

| Rule | Rule |
|---|---|
| LB1 | The walk is the walk of `listCitations` (M2-DESIGN.md Section 6.4): depth first, children in order. A footnote definition comes at its first reference. A definition with no reference comes at its place in the source, with `inUnusedFootnote: true`. |
| LB2 | `heading`: a heading with an ID gives one label. Headings with no ID give no label. Panelscribe does not make the automatic IDs of Pandoc. |
| LB3 | `equation`: display math with a label gives one label (`eq:...`). |
| LB4 | `div`: a div with an ID gives one label. `panel`: a div with the class `panel` and the pair `ref` gives one label with the value of the first `ref` pair. A panel with an ID gives two labels: first the `div` label, then the `panel` label. |
| LB5 | `span`: a span with an ID, and an empty span with an ID, give one label. |
| LB6 | Comment anchors and the text of a comment start give no labels. |
| LB7 | `prefix` is `findReservedPrefix(label)` of `ids.ts` (not case-sensitive), for all sources except `panel`. A panel has `prefix: null`. |
| LB8 | The function does not check for duplicate labels. M5 reports them. |
| LB9 | Raw nodes give no labels. A raw node of rule AT10 can contain an ID (O9). A span in the prefix or the suffix of a citation item gives no label. The tree keeps the affix as source text (M2-DESIGN.md Section 7.4, "Affix text"). Pandoc reads `[see [x]{#fig:a} @b]` as a citation with a `Span` with the ID `fig:a` in the prefix (open issue O27). |

### 9.2 `listCitations(tree)`

- The walk now enters divs, spans and the text of comment starts. Thus citations in divs and spans are found (open issue O9 for M2b).
- A citation in the text of a comment start has `inComment: true`. It comes at the place of the comment start. M2b sets `inComment` for each occurrence (`false` outside a comment).
- Pandoc citeproc also numbers the citations in a comment text. M5 and M7 decide how to count them (open issue O24).

## 10. Canonical writer

### 10.1 Attribute blocks

| Rule | Rule |
|---|---|
| W19 | An attribute block is `{`, then the items separated by one space, then `}`. The order is the ID, then the classes, then the pairs. `{}` for empty attributes. |
| W20 | The ID is `#id` if each character agrees with rule AT2. Else it is `id="..."`, as the first item. |
| W21 | A class is `.class` if it is an identifier (AT3). Else it is `class="..."` at its place in the order. The class `unnumbered` is `.unnumbered`, not `-`. |
| W22 | A pair is `key="value"`. In the value, `\` is `\\` and `"` is `\"`. The characters `[`, `]`, `$`, `<` and the backtick get `\` before them. The bracket scan of Pandoc skips escapes. It counts a bracket in a value, and it reads code, math and raw HTML (K7, K11). A white space character of rule AT5 (`isSpace`, also U+00A0 and U+3000) at the start of the value gets `\` before it: `k="\ a"`. `&` gets `\` before it if a character reference follows (`&`, then one or more characters that are not white space, then `;`). In a table cell, `\|` in a value is `\\|`, as in a link destination (M2-DESIGN.md Section 10.3). Rule AT5 reads `\\|` as `\|`. |
| W23 | The writer puts the attribute block on one line. The normal form has no line end in a value (N14). |

### 10.2 Fenced divs

| Rule | Rule |
|---|---|
| W24 | A div is the opening fence, a line end, the blocks, a line end and the closing fence. No blank line comes after the opening fence. One blank line separates the blocks (W1). |
| W25 | The fence has 3 colons plus the nesting height of the div, with a maximum of 32 colons (a maximum height of 29). Without a maximum, the text of deep divs grows with the square of the depth (Section 12.4). The length does not change the meaning (D5). The nesting height is 0 for a div with no div children. Else it is 1 plus the maximum height of the div children. Only divs that are direct children count. A div in a list item or a block quote does not count. The closing fence has the same number of colons as the opening fence. |
| W26 | The opening fence is the colons, one space, then the name or the attribute block. The name form is used if the attributes are one class with no ID and no pair, and the class is an identifier (AT3). The writer also uses the name form for a class with a white space character of rule AT5 (for example U+00A0). The class must not contain a space, a tab or a line end. It must not start with a valid attribute block (D1, D13). Pandoc keeps such a character in the name. An attribute block cannot contain it (`attributes-invalid`). Examples: `::: note`, `::: {#box:terms .box}`, `::: {.panel ref="volume"}`, `::: {}`. |
| W27 | If the last block of a div is a raw block, a blank line comes before the closing fence. The blank line ends an HTML block of the CommonMark types 6 and 7 and the other raw blocks of rule D8. Pandoc reads the closing fence after an open HTML element as text also after the blank line (K6). |
| W28 | A div with no blocks is the opening fence, a line end and the closing fence. |

Example of W25:

```markdown
:::: {#box:terms .box}
::: note
**Terms.** Tumour volume is in mm³.
:::
::::
```

### 10.3 Spans, comment anchors, headings and labels

| Rule | Rule |
|---|---|
| W29 | A span is `[`, the content, `]`, then the attribute block. An empty span is `[]` and the attribute block. A comment start is `[`, the comment text, `]`, then its attribute block. A comment end is `[]` and its attribute block. |
| W30 | Heading attributes follow the heading content after one space: `## Imaging {#sec:imaging}`. An empty heading with attributes is the `#` characters, one space and the attribute block. |
| W31 | The content of a heading can end with display math with a label. If the heading has no attributes, the writer then writes ` {}` after the label. Else Pandoc reads the label as the heading attributes (H4). Pandoc reads `{}` as no attributes. The same applies if the content ends with a raw inline `math-attributes`: `# $$ x $$ {#a} {}`. |
| W32 | A label follows the closing `$$` after one space: `$$ x $$ {#eq:model}`. If the next inline content starts with a character that is not white space, the check gives a problem (Section 10.5). |
| W33 | With the same length, a span is outside the other marks (N19): `[*a*]{.c}`, `[[a](u)]{.c}`. |
| W34 | Pandoc tries a simple table before an ordered list. Look at the second line of the first item of an ordered list, after the item indentation of 3. If it starts with `-` and has only `-` and spaces, Pandoc reads the marker line as a table header (example: the code line `---`). Then the content indentation of the item is 4: `1.␣␣` and 4 spaces. A marker of 3 characters (`10.`) has the indentation 4 already (also in M2a). |
| W35 | This rule applies in a span and in the text of a comment start. In a link destination and in a link title, the writer writes `\[` for `[` and `\]` for `]`. Pandoc and CommonMark read `\[` and `\]` there as `[` and `]`. The bracket scan of Pandoc skips them (K10). An autolink with a bracket gets the link form, because an autolink has no escapes. |

### 10.4 Escapes

| Rule | Character | Context | Condition |
|---|---|---|---|
| E1 | `:` | Line start | If three or more `:` start the line. This rule replaces the M2a row of M2-DESIGN.md Section 10.3. A paragraph that starts with `:::` gives `\:::` also outside a div, because the editor can move it into a div. |
| E2 | `{` | Everywhere | Always, as in M2a. Text after a span, a heading or display math never starts an attribute block. |
| E3 | `[` `]` | Everywhere | Always, as in M2a. Text never makes a span. |
| E4 | `!` | Before a span | As in M2a: `!` before `[` gets `\`. Thus text that ends with `!` before a span does not make an image (rule SP4). |

The M2a rules for the end of a heading (`#`) also apply before heading attributes: `## C\# {#a}`.

### 10.5 `checkMarkdownTree`

New local checks (step 1 of M2-DESIGN.md Section 10.11):

| Code | Problem |
|---|---|
| `attributes-invalid` | An attribute block that the writer cannot write. Examples: a class with white space of rule AT5 (also U+00A0), and a key that is not an identifier (AT3). Also the key `id` or `class` in `keyValues`, and a value that is not a string. Also a comment start whose classes are not `['comment-start']`, and a comment end whose classes are not `['comment-end']`. Also a span whose classes are exactly `['comment-start']` or `['comment-end']` (SP6): the parser reads it as a comment anchor. |
| `math-label-invalid` | Display math attributes that are not one ID with the prefix `eq:` and the characters of AT2, with no class and no pair. Also a label that a text with a character other than white space follows (W32). Also display math with no label before a text of rule MA5: white space, `{#eq:ID}`, then white space, a hard break or the end. Pandoc reads a label in the written text. |

Step 3 of the M2a check (write, parse, compare) also covers the new nodes. A difference in a div gives `block-not-writable`. A difference in a span or a comment anchor gives `inline-not-writable`.

### 10.6 Files

The file rules of M2-DESIGN.md Section 10.10 do not change.

## 11. ProseMirror schema and mapping

### 11.1 Nodes and marks

Part B adds these nodes and the mark to `prosemirror/schema.ts`.

| Name | Kind | Group | Content | Attributes (default) | Other spec fields |
|---|---|---|---|---|---|
| `div` | node | `block` | `block+` | `attributes` (empty attributes) | `defining: true` |
| `spanAnchor` | node | `inline` | | `attributes` (empty attributes) | `inline: true`, `atom: true` |
| `commentStart` | node | `inline` | | `attributes` (the class `comment-start` only), `content` (`[]`) | `inline: true`, `atom: true` |
| `commentEnd` | node | `inline` | | `attributes` (the class `comment-end` only) | `inline: true`, `atom: true` |
| `span` | mark | | | `attributes` (empty attributes) | `excludes: ''` |

- "Empty attributes" is `{ id: null, classes: [], keyValues: [] }`. The mapper always writes the attributes (M2-DESIGN.md Section 11.4).
- The node order: `div` after `blockquote`. `spanAnchor`, `commentStart` and `commentEnd` after `rawInline`.
- The mark order (rank) is `link`, `bold`, `code`, `italic`, `span`. The rank of the M2a marks does not change.
- `excludes: ''`: two span marks can be on one text. `Mark.addToSet` of prosemirror-model 1.25.13 does not add a mark if the set has an equal mark. It puts a mark after the marks that have the same rank. `Mark.setFrom` sorts with a stable sort. Thus the JSON order of the span marks stays (N19). `Node.check()` refuses two equal marks on one node, thus the mapper writes each span mark one time (N17).
- `heading` and `displayMath` keep the attribute `attributes` (default `null`). The value is null or non-empty attributes (N15).
- Each `attributes` value has a `validate` function: an object with `id` (string or null), `classes` (strings) and `keyValues` (pairs of strings). `displayMath.attributes` is null or one `eq:` ID (MA1). `commentStart` and `commentEnd` need their exact class. The schema does not accept the mark `span` or the node `spanAnchor` with exactly the class `comment-start` or `comment-end` (SP6).
- `commentStart.content` is a JSON array of ProseMirror inline nodes (the content of a `paragraph`). The validate function makes a paragraph from it with the schema of the mapper and calls `check()`. It does not use the schema of the node. If the editor schema of M3 has other nodes or other attributes, M3 gives its own validate function (Section 11.3). The comment text is not part of the document text. M3 shows it outside the document, for example in a side panel.

### 11.2 Mapping

| Tree | ProseMirror |
|---|---|
| `div` | `div`, `attributes`. A div with no blocks gets one empty `paragraph`. The inverse map gives a div with no children again. |
| `heading` with attributes | `heading`, `attributes` (null if the field is not present) |
| `displayMath` with a label | `displayMath`, `attributes` |
| `span` with content | The mark `span` with `attributes` on each run |
| `span` with no content | `spanAnchor`, `attributes` |
| `commentStart` | `commentStart`, `attributes`, `content` (the mapped inline content of the comment text) |
| `commentEnd` | `commentEnd`, `attributes` |

- The inverse map uses the algorithm of M2-DESIGN.md Section 9.3 with rule N19.
- A `div` with only one empty paragraph gives a div with no children.
- An atom loses the mark `code` (M2a rule). An atom keeps its span marks.
- `proseMirrorToMdast` copies each attribute value. It does not keep references to the JSON objects.
- The mapper loads and checks the ProseMirror JSON with `prosemirror/load.ts` (`nodeFromJson` and `checkNode`). These functions do the checks of `Node.fromJSON` and `Node.check()` of prosemirror-model 1.25.13 with an explicit stack and no recursion. The mark check is linear: `Node.check()` compares each pair of marks, and 10,000 nested span marks took 10.4 s. The mapper now maps 10,000 nested divs and 10,000 nested span marks (`markdown-performance.test.ts`). Thus M2-DESIGN.md O8 stays for the editor only. A test compares the two functions with `Node.fromJSON` and `Node.check()` for the mapping cases and for all 512 sets of three marks.
- The validate function of `commentStart.content` does the check of nested comment text one time, at the outermost comment. Else the check time doubles for each level of nested comments.

### 11.3 Rules for M3

- M3 adds the nodes `div`, `spanAnchor`, `commentStart` and `commentEnd`, and the mark `span`, with the spec fields of Section 11.1.
- M3 adds the `span` mark after Bold, Code and Italic, so that its rank is last. M3 sets `excludes: ''`. M3 decides `inclusive` for the `span` mark. The JSON does not contain it.
- The Tiptap `code` mark must not exclude the `span` mark. M2-DESIGN.md Section 11.6 says that it must not exclude `bold`, `italic` and `link`. Tiptap sets `excludes: '_'`. Thus M3 sets `excludes: 'code'`. Else `Node.check()` refuses a text with the marks `code` and `span`, for example `` [`x`]{.c} ``.
- M3 shows the classes `underline` and `ul` as underlined text, and `smallcaps` as small capitals. It shows other spans with no format. It does not use the Tiptap Underline extension: that extension makes the mark `underline`, which has no Markdown form.
- M3 must not split a span with an ID into two spans. Else the written Markdown has two spans with the same ID (open issue O23).
- M3 prevents a label that text with no white space follows (rule W32). For example, M3 can add a space after the label.
- If the editor schema has nodes or attributes that the mapper schema does not have, M3 gives `commentStart.content` its own validate function. The validate function of `proseMirrorSchemaSpec` uses the schema of the mapper (Section 11.1).

## 12. Tests

### 12.1 Fixtures

New groups and minimum counts (total 129):

| Group | Minimum | Content |
|---|---|---|
| `divs` | 34 | D1 to D14, the rows of Section 4.2, W24 to W28. Panels, boxes, notes, and nested divs with fence lengths. Divs and unclosed divs in each container. A YAML block and closed HTML elements in a div. |
| `spans` | 22 | SP1 to SP7, W29, W33, E3, E4, the rows of Section 4.4, a span with the label of a reference definition |
| `attributes` | 24 | AT1 to AT10, W19 to W23, N14, each value form and each escape, values and classes with U+00A0 and U+3000 |
| `headings` | 14 | H1 to H6, W30, W31, the rows of Section 4.5 |
| `math-labels` | 10 | MA1 to MA4, W32, the rows of Section 4.6, a label after a soft line end and after a hard break |
| `comments` | 12 | CA1 to CA6 and the comments of Section 4.7. A citation in a comment text. A comment in a heading, in a table cell and in a footnote. |
| `known-differences` | 6 | K1 to K6. The build added K7 to K11 (Section 7.8). |
| `manuscript` | 7 | A legend with panels, a methods section with a box and a note, equation labels, sections with IDs, comments from a Word file |

The M2a fixtures change as follows:

| Fixture | Change |
|---|---|
| `raw/fenced-div-panel`, `raw/fenced-div-nested`, `security/prototype-fenced-div`, `files/legend`, `manuscript/figure-legend`, `manuscript/methods-section` | Divs. `fenced-div-nested` is canonical (`::::` and `:::`). |
| `raw/heading-attributes`, `blocks/heading-attributes-closing-hashes`, `manuscript/setext-heading-crossref`, `security/prototype-heading-attributes` | Heading attributes. In `setext-heading-crossref.out.md`, `## Growth{.unnumbered}` becomes `## Growth {.unnumbered}` (W30). `blocks/heading-attributes-closing-hashes.out.md` does not change. |
| `raw/bracketed-span`, `citations/bracket-followers` | Spans. `[a comment]{.comment-start id="1"}` becomes a comment start, written as `[a comment]{#1 .comment-start}` (new `.out.md`). |
| `math/display-label` | Equation label |
| `known-differences/fenced-div-unclosed` | Moves to the group `divs`. No tags. The output is `::: note↵text↵:::`. |
| `blocks/fenced-div-open-text` | The last line `:::` is now written `\:::` (E1). New `.out.md` and the tag `not-canonical`. |
| `raw/fenced-div-after-paragraph` | No change: `Text ::: note`. |

- Each of the reasons `fenced-div`, `bracketed-span`, `heading-attributes` and `math-attributes` keeps one or more fixtures in the group `raw` with a case of Section 7.7.
- The rule ID test adds the IDs P15 to P18, N14 to N20 and W19 to W35. It also adds the families AT, D, SP, H, MA, CA, LB, E and K (K1 to K11).
- The files of `fixtures/projects/minimal` stay inputs of the round-trip test. Their legends now contain `div` nodes.

### 12.2 Pandoc oracle

- The command is `pandoc --sandbox -f markdown-smart-auto_identifiers-native_divs-native_spans-implicit_header_references -t json`. The lead added `-implicit_header_references` (decision O22, Section 16). With automatic IDs, each heading has an ID. Panelscribe does not make these IDs. Section 4.8 shows that the option changes only the heading IDs. Part C writes all oracle files again with the new command.
- With `native_divs` and `native_spans`, Pandoc reads the HTML tags `<div>` and `<span>` as `Div` and `Span`. Panelscribe keeps them as raw nodes. The M2a normalizer removes each `Div` and `Span`, thus M2a did not see this. With rules 13 and 14, `Text <span class="x">in the span</span>` cannot agree: the Pandoc text has a span mark, and the Panelscribe text has none. With the two extensions off, Pandoc gives `RawBlock` and `RawInline` for these tags. The design review ran the M2a oracle checks over all 430 M2a fixtures with the new command: 560 checks (A7 and A10), 0 failures. 10 oracle files change, all with HTML `div` or `span` tags: `raw/html-block-div`, `raw/html-inline`, `raw/html-inline-two-lines`, `raw/html-inline-tags`, `raw/html-block-tags-in-line`, `raw/html-block-tab-in-prefix`, `raw/percent-raw-block-first`, `manuscript/div-in-paragraph`, `known-differences/item-tab-after-marker` and `files/byte-order-mark-raw-block`.
- M7 decides the reader options of the export (M2-DESIGN.md O1). With the Pandoc defaults, an HTML `<div>` is a `Div`, as in M2a. M7 turns off `implicit_header_references` (O22).
- The rules 3 and 4 of M2-DESIGN.md Section 12.2 change. The new rules:

| Rule | Normalization |
|---|---|
| 12 | `Header` keeps its attributes. The Panelscribe side uses the heading attributes. |
| 13 | `Div` is a div block with its attributes and blocks. |
| 14 | `Span`, `Underline` and `SmallCaps` are marks. A `Span` with no content is an atom with its marks. |
| 15 | On the Panelscribe side, the test applies the Pandoc function `wrapSpan` to each span mark. The classes `smallcaps`, `ul` and `underline` (case-sensitive) become the marks `smallcaps` and `underline`. A pair `style` with `font-variant:small-caps` also becomes `smallcaps`: the test removes white space and `;`, and it is not case-sensitive. A span mark with the other attributes stays, if they are not empty or if no class became a mark. |
| 16 | `Span` with the classes exactly `comment-start` is a comment start atom with its content runs. `Span` with the classes exactly `comment-end` is a comment end atom. Its content comes after it (rule CA3). |
| 17 | Display math with a label is `Math DisplayMath`, then one `Space` or `SoftBreak` or nothing, then `Str` with the text `{#eq:ID}` (ID of rule AT2). After it comes `Space`, `SoftBreak`, `LineBreak` or the end of the list. The `Space` or `SoftBreak` before the label goes away. |
| 18 | Attribute values: each run of white space is one space. The ID "" is null. |
| 19 | Marks are a set in schema order. Two equal span marks are one mark. Two adjacent runs with equal marks join. |
| 20 | A raw node is a wildcard, as in M2a. |

- A10 compares the normalized files. Thus the join of adjacent equal spans (N17) does not fail A10.
- `--fuzz` uses generator G2 with the M2b nodes (Section 12.3).
- The CI step of M2-DESIGN.md Section 12.2 does not change.

### 12.3 Property tests

Generators:

- **G1 Markdown text** gets these syntax pieces: `::: note`, `:::`, `::: {#box:a .box}`, `[a]{.c}`, `]{`, `{#sec:a}`, `{.unnumbered}`, `{-}`, `{#eq:a}`, `{k="v"}`, `[]{.comment-end comment-id="0"}`, `[c]{.comment-start comment-id="0"}`, `[x]{.ul}`. The characters `=` and `"` join the syntax characters.
- **G2 Trees** gets these nodes:
  - Divs: nested, in lists and block quotes, with no blocks, and with a raw block as the last block.
  - Span marks, also nested and of the same length. Empty spans.
  - Heading attributes. Equation labels, followed by white space or the end.
  - Comment anchors with formatted comment text.
  - Attributes from a generator of writable attributes. It makes IDs with and without the characters of AT2, and classes with and without the identifier form. It makes values that contain `"`, `\`, `}` and `&amp;`. It also makes values with a white space at the start (also U+00A0 and U+3000), and empty values.

| Property | Change |
|---|---|
| P1, P2, P4, P5 | The new G1 pieces. |
| P3 | The test does not count the words `id` and `class` directly before `=` in the input. The writer writes `#x` for `id=x`, and `.a .b` for `class="a b"`. The test also does not count the span attribute words that N17 removes. A word is not lost if it is a part of a joined word (N5): `[x]{.ul}[x]{.ul}` gives `[xx]{.ul}`. |
| P6 | The new G2 nodes. |
| P7 | Text with `:::`, `::: note`, `{#a}`, `[a]{.c}` and `$$ x $$ {#eq:a}` as characters. The text parses back to the same text. |
| P8 | No change. |
| P9 (new) | Random writable attributes on a span, a div, a heading and an empty span parse back to the same attributes. |

### 12.4 Speed and pathological input

The M2a limits of M2-DESIGN.md Section 12.5 apply. Each new input has 20,000 characters and repeats one of these texts:

- `::: a` and a line end (deep unclosed divs). `:::` and a line end (closing lines with no div). `::: a`, a line end, `:::` and a line end.
- `::: a`, a line end, `> ` (divs in block quotes), and `- ::: a` and a line end (divs in list items).
- `[a]{`, `[]{.c}`, `]{.c}`, `[a]{k="`, `{k="`, `{#a `, `{.a `, `{k='a `.
- `[` 3,333 times, `a`, then `]{.c}` 3,333 times (deep spans).
- `$$x$$ {#eq:`, `$$x$$ {#eq:a}`.
- `# a {#b` and a line end, `# a {#b}` and a line end.
- One attribute block with 20,000 characters: `{.a .a ...}`, and `{k="` with 20,000 characters and `"}`.
- `[c]{.comment-start comment-id="0"}` and `[]{.comment-end comment-id="0"}`.
- `- ::: a`, a line end, `:::` and a line end. `> ::: a`, a line end, `:::` and a line end. `- ::: a`, a blank line, `:::` and a line end. The fix step added these inputs.

The line `:::` at column 0 ends the list or the block quote. Thus the last three inputs are a sequence of containers and paragraphs, and micromark 4.0.3 is quadratic for such a sequence (O13). Plain micromark takes 1,249 ms for 20,000 characters of `- a`, a blank line, `b` and a blank line. Thus the parse tests of these inputs have no growth check.

The write includes a check that parses the written text again, and the written text is up to 1.75 times as long. Thus the write tests of these inputs use 10,000 characters and have no growth check. The input `[a]{k="` also has no growth check: plain micromark does the same splices as for `[x](` (2,918 splices that move 32,684,121 array elements for 20,000 characters).

If an input cannot be linear, part A adds a depth limit as in rule M7 and writes the case in the notes file. The lead adds a row to Section 7.8. The write tests use the tree of each input. Deep divs and deep spans must not overflow the stack in the parser, the post-pass, the normal form, the semantic tree, the writer and `mdastToProseMirror`. `Node.fromJSON` of prosemirror-model uses recursion (O8). The mapper does not use it (Section 11.2). Thus the performance tests also map deep divs and deep spans to ProseMirror JSON and back.

### 12.5 Results of the build

The integration step (part B) measured these values on a computer with 4 processors (Node 22.23.5), on 2026-12-15. After the corrections of the reviews, the fix step measured some rows again on the same computer. These rows are Fixtures, Pandoc oracle, Unit tests, Time of the core tests, Property tests and Pathological inputs:

| Item | Result |
|---|---|
| Fixtures | 644 in total (M2a: 430). The new groups: `divs` 44, `spans` 33, `attributes` 28, `comments` 20, `headings` 21, `math-labels` 18. The M2a groups: `blocks` 39, `lists` 51, `citations` 43, `math` 22, `footnotes` 21, `tables` 35, `inline` 27. Also `raw` 58, `escapes` 53, `files` 18, `known-differences` 39, `security` 13, `manuscript` 61. 264 have an `.out.md` file. 39 have the tag `pandoc-changes`. |
| Pandoc oracle | `--check` runs Pandoc on 908 files (3 s). `--fuzz 200 --seed 1` passes (12 s). `--fuzz 1000` with the seeds 2 and 3 also passes (57 s each). |
| Unit tests | `npm test`: 44 files and 9,414 tests. The core has 9,121 tests in 26 files, and 8,828 of them are in the 17 files `markdown-*.test.ts`. The round-trip test has 7,454 tests, and `markdown-prosemirror.test.ts` has 362. The CLI has 145 tests, and 22 of them test the command `markdown`. |
| Time of the core tests | `npx vitest run --project core`: 32.3 to 34.1 s (part B measured 37.8 s, and part C measured 34 to 38 s). `npm test`: 39.2 s (part B: 40 to 42 s). In M2a, the values were 17 to 21 s and 24 to 30 s. The four files `markdown-performance*.test.ts` take 11 to 20 s each, and they run in parallel. The property tests take 14 s. |
| Property tests | 18 tests (P1 to P9) with 200 runs each: 3,600 runs. 2,000 runs each with the seeds 7 and 99 also pass (86 s each). Before the P3 change of Section 12.3, the seed 7 gave the false result `[x]{.ul}[x]{.ul}` in P3. |
| Document test (M2-DESIGN.md Section 12.5), production build | 117,243 characters. Parse 27 ms, write 61 ms, ProseMirror in two directions 5 ms (the minimum of 5 runs). In M2a: 21 ms, 45 ms and 3 ms. |
| Pathological inputs, development build in Vitest | 63 parse inputs and 63 write inputs of 20,000 characters. The write of the three div inputs in containers uses 10,000 characters (Section 12.4). The slowest parse is `[a]{` with about 400 ms. The div inputs in containers take 350 to 370 ms, and `[x](` takes about 350 ms. These inputs are quadratic in micromark (O13). The slowest write is `:::` and a blank line with about 320 ms. |
| Project files | The 267 Markdown files of `fixtures/projects/**` (not `README.md`) are in canonical form. The editor path gives the same semantic tree for each file. The files have 168 divs and no raw node. Each `legend.md` file gives its panel divs in the order of the file. `sections/methods.md` gives the labels `sec:imaging`, `sec:model`, `eq:model` and `box:terms`. |
| Desktop build, main JavaScript chunk | 491,504 bytes (gzip 135.50 kB), the same as M2a. The desktop application does not import the Markdown mapper yet. `packages/core` has `"sideEffects": false`, thus the bundler removes the mapper. |

**Decision of the lead:** the files `markdown-performance*.test.ts` stay in the CI job "Checks (Linux)". The core tests take about 33 s, and a separate job costs more time to start. (M3 change) The files run in a separate step of that job, one file at a time (`npm run test:performance`). Reason: with the M3 tests in parallel, one growth check failed on CI.

## 13. Security

| ID | Risk | Rule |
|---|---|---|
| S8 | Attribute keys and IDs such as `__proto__` and `constructor` | Keys stay in arrays of pairs. No code uses an attribute key or an ID as a key of a plain object. Use `Map`. Fixtures in the group `security`. |
| S9 | Comment text with HTML | The comment text is inline content of the tree. M3 shows it with the schema, never with `innerHTML`. |
| S10 | Deep nesting of divs and spans | Explicit stacks (Section 12.4). |
| S11 | Values with control characters | The tree keeps them. The writer escapes only the characters of rule W22. M3 shows the values as text. |

## 14. CLI command and demo

Part B changes the command `panelscribe markdown`:

- `--json` adds `labels`: the result of `listLabels`.
- The key `cli.markdown.summary` becomes: "Citations: {citations}. Labels: {labels}. Raw nodes: {raw}."
- Part B runs `npm run check:text` after the change.

Part B writes `docs/demo/M2b.md`: the canonical form of a legend with panels, a box, a note, a section label, an equation label and a comment. The file also shows the `listLabels` result. Part B adds the file to the script `check:text:docs` in the root `package.json`.

## 15. Work split

### 15.1 Files

Each part changes only its files. The lead commits. No part runs `git commit`, `git stash`, `git reset`, `git checkout`, `git switch`, `git restore` or `git clean`. No part edits `crates/**`. Scratch work goes in `/tmp/claude-0/s/487598596126/scratchpad/m2b/<part>/`. Requests between the parts go in `/tmp/claude-0/s/487598596126/scratchpad/m2b/notes.md` (append only, with the date, the time, the part, the request and the proof).

| Part | Files | Notes |
|---|---|---|
| A | Source in `packages/core/src/markdown/`: `parse.ts`, `runs.ts`, `syntax/**` (a new file `syntax/div.ts` for the fences), `normalize.ts`, `semantic.ts` and `check.ts`. Also `write/**` (a new file `write/attributes.ts`), `lists.ts`, and the bodies and the new export `listLabels` in `index.ts`. Also the other files of `packages/core/src/markdown/` outside `prosemirror/` (`text.ts`, `path.ts`, `errors.ts`, `file.ts`), if they need a change. In `types.ts`, only the union lines of row A of Section 15.2. Tests: `markdown-parse.test.ts`, `markdown-parse-syntax.test.ts`, `markdown-write.test.ts` and `markdown-write-escape.test.ts`. Also a new `markdown-attributes.test.ts`, a new `markdown-labels.test.ts`, and the helpers `helpers/tree-build.ts` and `helpers/tree-text.ts`. | Each rule of Sections 6 to 10 has a unit test with its rule ID in the test name. |
| B | `packages/core/src/markdown/prosemirror/**`. In `types.ts`, only the union lines of row B of Section 15.2. `packages/core/test/markdown-prosemirror.test.ts`. CLI: `packages/cli/src/commands/markdown.ts`, `packages/cli/test/markdown.test.ts`, the key of Section 14 in `packages/core/src/ui-text/en/cli.json`. `docs/demo/M2b.md` and its line in the script `check:text:docs`. CI: `.github/workflows/ci.yml` if necessary. | B needs `normalizeMarkdownTree`, `inlineToRuns` and `runsToInline` with spans from A. Until then, B tests with trees in normal form. |
| C | `packages/core/test/fixtures/markdown/**`, `scripts/markdown-oracle.mjs`, `packages/core/test/helpers/markdown-*.ts` (the oracle normalizer and the generators), `packages/core/test/helpers/node-reader.ts`, `markdown-roundtrip.test.ts`, `markdown-properties.test.ts`, `markdown-performance.test.ts`, `markdown-performance-write.test.ts`, `markdown-fixtures.test.ts`, `.gitattributes` lines for new fixtures | C can make all fixtures and oracle files before A and B finish. |
| Lead | Commits, `packages/core/test/markdown-api.test.ts` (the new export), M2-DESIGN.md outside Section 16 (Section 3.2), `docs/PLAN.md`. After the design review: `docs/M2B-DESIGN.md`, `docs/FORMAT.md` and the lines of `types.ts` that Section 15.2 does not give to a part. | A part that needs a change in these files writes a request in the notes file. |
| Design and design review | `docs/M2B-DESIGN.md`, `docs/M2-DESIGN.md` Section 16, `docs/FORMAT.md`, `packages/core/src/markdown/types.ts` (declarations), the root `package.json` script list | Done before A, B and C start. |

No part adds a package. If a part must add a package, it uses `flock /tmp/panelscribe-npm.lock npm install --save-exact -w <workspace> <pkg>@<version>` from the repository root. Then `npm run check:licences` must pass.

### 15.2 Type changes that the parts make

The design step declared the new types and fields in `types.ts`. The M2a code compiles with them. Some unions cannot change before the code that reads them changes. Else `npm run typecheck` fails. Examples: `Record<PmNodeName, NodeSpec>` in `schema.ts`, `MARK_RANK` in `to-prosemirror.ts`, the marks in `semantic.ts` and the switches in `test/helpers/tree-text.ts`. The parts make these changes:

| Part | Change in `types.ts` |
|---|---|
| A | Add `MdM2bInline` to `MdInline`, `MdM2bInlineAtom` to `MdInlineAtom`, `MdDiv` to `MdBlock`, and `SemanticSpanMark` to `SemanticMark`. Do this in one change, with the code in `normalize.ts`, `semantic.ts`, `runs.ts`, `write/**` and the test helpers. |
| B | Add `PmM2bNodeName` to `PmNodeName`, `PmM2bMarkName` to `PmMarkName` (at the end), and `PmSpanMarkJson` to `PmMarkJson`, with the schema change. |

Part B makes its change first, because the `SemanticMark` change of part A needs the rank of `span` in `to-prosemirror.ts`. Part B adds the schema entries, the rank and code that accepts `SemanticMark | SemanticSpanMark`. Then `npm run typecheck` passes. Part B tells part A in the notes file. Then part A makes its change. Each change keeps `npm run typecheck` passing.

The design review measured this on a copy of `packages/core`. The row A change alone fails in `to-prosemirror.ts` (`markJson` and `MARK_RANK`, a file of part B), `semantic.ts` and `test/helpers/tree-text.ts`. The row B change alone fails in `schema.ts` and `to-prosemirror.ts`. Thus the order B, then A, is necessary.

Before the row A change, code of parts B and C can make or read the new tree nodes. This code uses the types `MdInline | MdM2bInline`, `MdInlineAtom | MdM2bInlineAtom`, `MdBlock | MdDiv` and `SemanticMark | SemanticSpanMark`. A compare such as `node.type === 'div'` on the type `MdBlock` fails with the error TS2367 before that change. After the row A change, these types are equal to the M2a names, and part A can simplify the code of its own files.

### 15.3 Order

1. Part C: the fixtures and the oracle files (Section 12.1 and 12.2). The tests fail until A delivers.
2. Part A: attribute blocks (Section 6), then divs, spans, headings, labels and comment anchors, then the normal form and the writer, then `listLabels`.
3. Part B: the schema and the mapper, then the CLI and the demo.
4. The lead: the full check set, the counts and the times, the commit.

## 16. Open issues

| ID | Issue | Owner |
|---|---|---|
| O16 | Pandoc 3.14 drops the attribute block of `![a]{.c}` if `a` has no definition. Rule SP4 keeps it in a raw node. The export does not change. | None |
| O17 | The cases K1 to K6 and K9 change the Pandoc result at the first save (LD4). In K7 and K8, Pandoc reads the file differently from Panelscribe, also after the save. | M3 (O12) |
| O18 | M10 imports Word comments. Pandoc drops the parent of a reply, the done flag and the initials (Section 4.7). M10 decides if Panelscribe keeps them in more pairs, for example `parent="7"` and `done="true"`. The Pandoc Word writer writes each other pair as an attribute of `w:comment`, and Word can refuse an unknown attribute. Thus M7 must remove the other pairs before the export. | M7, M10, M11 |
| O19 | Comment IDs: Pandoc uses the IDs of the Word file. M11 makes new IDs as decimal integers. M7 makes the IDs unique before the export. The Pandoc Word writer copies the value of `date` into `w:date`. Word expects a date and time in the ISO 8601 form (`2026-12-01T10:00:00Z`). The design review did not test other forms in Word. M11 writes this form, and M7 tests the export of a value in a different form. | M7, M11 |
| O20 | A comment end with no comment start, or a start with no end, is valid in the tree. M11 reports them. | M11 |
| O21 | The parent of `MdCommentStart.children` is not a block. Thus the comment text cannot contain a paragraph break. A Word comment with two paragraphs comes back as one text with a hard break (Section 4.7). | M11 |
| O22 | Implicit header references: with the Pandoc defaults, Pandoc reads `[Imaging]`, `[Imaging][]` and `[text][Imaging]` as links to the heading with the text "Imaging". **Decision of the lead:** Panelscribe does not make implicit header references. The oracle and the export read with the extension `implicit_header_references` off. Then Pandoc reads text, as Panelscribe does, and the first save does not change the export. A reference to a section is `@sec:id` ([`FORMAT.md`](FORMAT.md) Section 6.1). The fixture `headings/implicit-reference` is a normal fixture. M7 turns off `implicit_header_references` (M2-DESIGN.md O10) and decides the other reader options (M2-DESIGN.md O1). Section 12.2 gives the reason for `-native_divs` and `-native_spans` in the oracle. | M7 |
| O23 | M3 can split a span with an ID into two spans with the same ID. M5 reports duplicate labels (LB8). | M3, M5 |
| O24 | Pandoc citeproc numbers the citations in a comment text. M5 and M7 decide if a citation with `inComment: true` changes the numbers. After the round trip Markdown, Word, Markdown with no citeproc, a citation in a comment text is text: `[@smith2020]` comes back as `\[@smith2020\]`. | M5, M7, M10 |
| O25 | The Pandoc Word writer gives a link in a comment text a relationship ID with no `comments.xml.rels` file. Word can report a damaged file. M7 tests this. | M7 |
| O26 | The names of the special classes (`underline`, `ul`, `smallcaps`) are case-sensitive in Pandoc. M3 uses the same names. | M3 |
| O27 | A span with an ID in a citation prefix or suffix gives no label (LB9). Pandoc reads it as a `Span` in the citation. The resolver does not find such a label. It is rare in manuscripts. | M5 |
| O28 | The round trip Markdown, Word, Markdown loses the labels. `## Methods {#sec:methods}` comes back as `## Methods`: the Pandoc Word reader gives the automatic ID `methods`. `$$ x $$ {#eq:model}` comes back as display math in its own paragraph, then a paragraph with the text `{#eq:model}`. Fenced divs and the attributes of spans go away. A reference such as `@eq:model` comes back as the text `\@eq:model`. M10 must keep the labels, the divs and the references of the Markdown file when it imports the comments of a Word file. | M10 |
| O29 | A list or a pipe table on the first line of a footnote definition. Examples: `[^1]: - a` and `[^1]: \| a \| b \|`. Pandoc keeps the space after the colon and reads the block. Panelscribe does not. The first save changes the Pandoc result: a tight list becomes a loose list, and a pipe table becomes a line block and a paragraph. The text stays. The Pandoc writer never writes a block on the first line of a footnote, thus only a file that a person writes has this case. The fixtures are `known-differences/footnote-first-line-list` and `footnote-first-line-table`. **Decision of the lead:** no change in M2b, because the fix changes the M2a function `prefixOf`. | Lead, after M9 (with O4) |
| O30 | The reverse case of K11 (Section 7.8), for example `[![]{k="}]{e=}`. The attribute scan reads a quoted value over the `]` of the outer span. `checkMarkdownTree` gives the problem `raw-value-invalid`, thus a save does not lose text. **Decision of the lead:** no change in M2b. A fix needs an attribute scan that stops at the end of the outer span. | Lead, after M9 (with O4) |
