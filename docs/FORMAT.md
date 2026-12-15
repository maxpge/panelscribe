# Panelscribe project format

**Format version:** 1. **Status:** milestone M3.

This document describes the files of a Panelscribe project. It is the reference for the application, the CLI and the tests. The JSON Schemas in [`packages/core/schemas/`](../packages/core/schemas/) give the same rules in a form that a computer can read. If this document and a schema do not agree, the schema is correct. Report the difference as a bug.

## 1. General rules

- A project is one folder. The folder contains Markdown, YAML, JSON, CSV and image files.
- All text files use UTF-8 with no byte order mark. Lines end with LF.
- All paths in a project file use forward slashes (`/`).
- A path in a file is relative to the folder that contains that file. For example, `file: growth.png` in `figures/growth/figure.yaml` refers to `figures/growth/growth.png`.
- Do not use absolute paths. An absolute path causes a warning, because the project cannot move to a different computer.
- A path can go outside the project folder, for example to the output folder of your analysis script. The check does not report a problem for such a link. A snapshot keeps a copy of a linked file if the rules of Section 12.2 permit it.
- Only `panelscribe.yaml` stores an order. A change of order does not rename a file.
- Files do not store numbers or panel letters. The application calculates them.

## 2. Folder structure

```
x-growth-paper/
|- panelscribe.yaml              # the project file (Section 4.1)
|- sections/<id>.md              # one file for each section (Section 4.2)
|- results/<id>.md               # one file for each Result (Section 4.3)
|- figures/<id>/figure.yaml      # one folder for each figure (Section 4.4)
|- figures/<id>/legend.md
|- tables/<id>/table.yaml        # one folder for each table (Section 4.5)
|- tables/<id>/table.csv         #   or table.md
|- tables/<id>/legend.md
|- references/references.lock.json   # the reference lock file (Section 4.6)
|- profiles/<id>/profile.yaml    # optional: a journal profile in the project (Section 4.7)
|- dictionary.txt                # optional: the project dictionary (Section 4.8)
|- supplement/notes.md           # Supplementary Notes (later milestone)
|- exports/                      # output files; not part of the format
+- .panelscribe/                 # application data; not part of the format
```

The check ignores files and folders with a name that starts with a dot.

## 3. IDs

An ID identifies a Result, a figure, a panel, a table, a section, a profile or a label. An ID does not change when a number changes.

**The ID rule.** An ID agrees with all of these conditions:

| Condition | Value |
|---|---|
| Regular expression | `^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$` |
| Length | 1 to 64 characters |
| First character | a lowercase letter from `a` to `z` |
| Other characters | lowercase letters, digits `0` to `9`, and single hyphens between two parts |
| Not permitted | the Windows reserved names `con`, `prn`, `aux`, `nul`, `com1` to `com9`, `lpt1` to `lpt9` |

- Valid IDs: `growth`, `x-up`, `growth-model2`, `p1`.
- IDs that are not valid: `Growth` (uppercase), `growth.volume` (dot), `tumour_size` (underscore), `2b` (starts with a digit), `growth--a` (two hyphens), `aux` (Windows reserved name).
- An ID never contains a dot. In a reference, a dot separates the figure ID and the panel ID: `@fig:growth.volume`.
- The ID of a Result is its file name with no `.md`. The ID of a figure, a table or a profile is its folder name.
- In the problem messages, the reason codes for an ID that is not valid are: `empty`, `too_long`, `contains_dot`, `uppercase`, `invalid_character`, `must_start_with_letter`, `hyphen_position`, `reserved_name`. The functions `isValidId()` and `explainInvalidId()` in `@panelscribe/core` use these codes.

**Reserved prefixes.** These prefixes start a reference to a project item: `fig:`, `tab:`, `eq:`, `sec:`, `box:`, `note:`, `vid:`. A citation key must not start with one of these prefixes.

## 4. Files

The tables give the fields in the fixed key order (Section 9). "Yes" in the column "Necessary" means that the field must be in the file.

### 4.1 `panelscribe.yaml`

Schema: [`project.schema.json`](../packages/core/schemas/project.schema.json).

| Field | Type | Necessary | Meaning |
|---|---|---|---|
| `format_version` | integer | yes | The format version. The value is `1`. Each migration makes a snapshot first. |
| `project_id` | text | yes | A random UUID in lowercase, for example `3f8e2c1a-9b4d-4e6f-8a2b-7c5d1e0f9a3b`. The recovery log and the history store use it. |
| `title` | text | yes | The title of the manuscript. |
| `authors` | list | yes | The authors, in order. The list can be empty. |
| `profile` | ID | yes | The ID of the journal profile, for example `nature`. |
| `sections` | list of IDs | yes | The section order. The entry `results` is the place of the Results. Each other entry has a file `sections/<id>.md`. |
| `story` | list of IDs | yes | The order of the Results cards on the board. Each entry is a Result ID. |

Fields of one author:

| Field | Type | Necessary | Meaning |
|---|---|---|---|
| `name` | text | yes | The full name. |
| `affiliations` | list of text | no | The affiliations. |
| `orcid` | text | no | The ORCID iD, in the form `0000-0002-1825-0097`. |
| `email` | text | no | The e-mail address. |
| `corresponding` | true or false | no | `true` for a corresponding author. |

```yaml
format_version: 1
project_id: 3f8e2c1a-9b4d-4e6f-8a2b-7c5d1e0f9a3b
title: X drives tumour growth in mice
authors:
  - name: Ada Example
    affiliations:
      - Institute of Example Biology, Example City
    orcid: 0000-0002-1825-0097
    corresponding: true
profile: nature
sections: [abstract, introduction, results, discussion, methods, statements]
story: [x-up, growth]
```

### 4.2 `sections/<id>.md`

A section file contains Pandoc Markdown (Section 7) with no front matter. The section ID is the file name. Typical IDs are `abstract`, `introduction`, `discussion`, `methods` and `statements`.

### 4.3 `results/<id>.md`

A Result is one Results sub-chapter and one card on the board. The file starts with YAML front matter between two lines `---`. The Markdown text follows. The text does not repeat the title.

Schema: [`result.schema.json`](../packages/core/schemas/result.schema.json).

| Field | Type | Necessary | Meaning |
|---|---|---|---|
| `id` | ID | yes | The Result ID. It is the same as the file name. |
| `title` | text | yes | The heading of the Results sub-chapter. |
| `figures` | list of IDs | yes | The main figures of the Result, in tab order. The list can be empty (a text-only Result). |
| `status` | `idea`, `draft` or `final` | yes | The work status. |
| `key_message` | text | yes | The key message of the card, in one line. It can be empty. |
| `no_results_heading` | true or false | no | `true` if the export must not write a Results heading for this Result. Use it for a model figure that only the Discussion cites. |
| `todo` | list | no | To-do items. Each item has `text` (necessary) and `done` (true or false). |

```markdown
---
id: growth
title: Tumour growth needs X
figures: [growth]
status: draft
key_message: Loss of X halves tumour growth in vivo.
---

Loss of X slowed tumour growth [@fig:growth.volume; @fig:growth.weight].
```

### 4.4 `figures/<id>/figure.yaml` and `legend.md`

A figure is one display item. Its kind is `main`, `extended` (Extended Data) or `supplementary`.

Schema: [`figure.schema.json`](../packages/core/schemas/figure.schema.json).

| Field | Type | Necessary | Meaning |
|---|---|---|---|
| `id` | ID | yes | The figure ID. It is the same as the folder name. |
| `kind` | `main`, `extended` or `supplementary` | yes | The kind. The profile gives the label for each kind. |
| `parent` | ID or `null` | no | Only for `extended` and `supplementary`: the ID of a main figure. The parent attaches the figure to the Workspace of that main figure. |
| `file` | path or `null` | no | The figure file: a file in the figure folder, or a link. The viewer shows PNG, JPEG, SVG and PDF. |
| `source` | object or `null` | no | `script`: the script that makes the figure file. |
| `source_data` | list of paths | no | The source data files of the figure. |
| `status` | `idea`, `draft` or `final` | yes | The work status. |
| `todo` | list | no | To-do items, as in a Result. |
| `panels` | list | yes | The panels. The order gives the letters a, b, c. The list can be empty. |

Fields of one panel:

| Field | Type | Necessary | Meaning |
|---|---|---|---|
| `id` | ID | yes | The panel ID. It is unique in the figure. The default IDs are `p1`, `p2`. |
| `box` | 4 numbers | no | The position of the panel in the figure: x, y, width, height. Each value is a fraction of the figure size, from 0 to 1. The application uses the box to highlight the panel. |

```yaml
id: growth
kind: main
parent: null
file: growth.png
source:
  script: ../../../analysis/fig2.R
source_data: []
status: draft
todo:
  - { text: Add n per group, done: false }
panels:
  - { id: volume, box: [0.02, 0.03, 0.31, 0.46] }
  - { id: weight }
  - { id: survival }
```

**`legend.md`** contains the legend. The first line is a level 1 heading with the legend title. Then each panel has one fenced div with the class `panel` and the attribute `ref`. The order of the divs is the panel order. Text outside the divs is general legend text.

```markdown
# X drives tumour growth.

::: {.panel ref="volume"}
Tumour volume over 21 days (n = 8 mice per group).
:::
```

### 4.5 `tables/<id>/table.yaml`, table data and `legend.md`

A table uses the same model and the same kinds as a figure.

Schema: [`table.schema.json`](../packages/core/schemas/table.schema.json).

| Field | Type | Necessary | Meaning |
|---|---|---|---|
| `id` | ID | yes | The table ID. It is the same as the folder name. |
| `kind` | `main`, `extended` or `supplementary` | yes | The kind. |
| `parent` | ID or `null` | no | Only for `extended` and `supplementary`: the ID of a main figure. |
| `file` | path or `null` | no | The table data: a CSV file (`table.csv`) or a Markdown file with a pipe table (`table.md`). |
| `status` | `idea`, `draft` or `final` | yes | The work status. |
| `todo` | list | no | To-do items, as in a Result. |

The CSV file uses commas, UTF-8 and one header row. The `legend.md` file has the same form as a figure legend, with no panel divs.

### 4.6 `references/references.lock.json`

The lock file keeps the data of each cited literature item. Thus the paper shows correctly with no Zotero, and on the computer of a co-author.

Schema: [`references-lock.schema.json`](../packages/core/schemas/references-lock.schema.json).

| Field | Type | Necessary | Meaning |
|---|---|---|---|
| `format_version` | integer | yes | The value is `1`. |
| `items` | object | yes | One entry for each citation key. |

Fields of one item:

| Field | Type | Necessary | Meaning |
|---|---|---|---|
| `uri` | text or `null` | yes | The Zotero item URI. This is the identity of the item. `null` if the item does not come from Zotero. |
| `csl` | object | yes | A copy of the item in CSL-JSON. The field `type` is necessary. |

- A citation key starts with a letter, a digit or `_`. You can use punctuation (`:.#$%&-+?<>~/`) only between two letters or digits. This is the Pandoc rule.
- A key that starts with a reserved prefix causes a warning.
- The application writes the items sorted by key, with 2 spaces of indentation. This keeps the git diffs small.

```json
{
  "format_version": 1,
  "items": {
    "smith2020": {
      "uri": "http://zotero.org/users/123456/items/ABCD2345",
      "csl": { "id": "smith2020", "type": "article-journal", "title": "Protein levels in human tumours" }
    }
  }
}
```

### 4.7 `profiles/<id>/profile.yaml` (M0 subset)

A journal profile sets labels, numbering rules and limits. The application contains the built-in profiles. A project can contain its own profiles in `profiles/<id>/`. M5 adds more keys (`citation`, `structure`, `output`).

Schema: [`profile.schema.json`](../packages/core/schemas/profile.schema.json).

| Field | Type | Necessary | Meaning |
|---|---|---|---|
| `id` | ID | yes | The profile ID. It is the same as the folder name. |
| `name` | text | yes | The name that the application shows. |
| `extends` | ID | no | A different profile. This profile starts from the values of that profile. |
| `streams` | object | no | The label streams: `figures` and `tables`. Each is a map from a stream name (an ID) to a list of kinds. Each stream has one counter. |
| `labels` | object | no | One label for each stream and for each counter `eq`, `box`, `note` and `vid`. Fields: `singular` (necessary), `plural`, `sentence_start`, `number_prefix`. |
| `counters` | object | no | `main_numbering` (`story` or `first_citation`), `supporting_numbering` (`flat` or `grouped`), `panel_case` (`lower` or `upper`). |
| `limits` | object | no | Maximum values: `main_text_words`, `abstract_words`, `title_characters`, `display_items`, `extended_data_items`, `references`, `methods_words`, `legend_words`. |

A profile with no `extends` must be complete:
- Each kind is in exactly one stream in `figures` and in exactly one stream in `tables`.
- Each stream and each counter has a label.
- A stream name is not in `figures` and in `tables` at the same time.

```yaml
id: cell
name: Cell
streams:
  figures:
    figure: [main]
    figure-s: [extended, supplementary]
  tables:
    table: [main]
    table-s: [extended, supplementary]
labels:
  figure: { singular: Figure, plural: Figures }
  figure-s: { singular: Figure, number_prefix: S }
  table: { singular: Table }
  table-s: { singular: Table, number_prefix: S }
  eq: { singular: equation }
  box: { singular: Box }
  note: { singular: Supplementary Note }
  vid: { singular: Supplementary Video }
counters:
  main_numbering: story
  supporting_numbering: flat
  panel_case: upper
```

With this profile, 2 Extended Data figures and 2 Supplementary figures become Figure S1 to Figure S4. A profile for Nature has 3 figure streams, for example `fig` (main), `ed-fig` (extended) and `supp-fig` (supplementary).

### 4.8 `dictionary.txt` (M3)

The project dictionary. The spell check accepts each word of this file in each spelling language ([`M3-DESIGN.md`](M3-DESIGN.md), Section 10.4). The file is optional. The co-authors share it with the project.

```text
# The words of the X growth paper
organoid
Panelscribe
xenografted
```

- The file is UTF-8 with no byte order mark. Lines end with LF. The reader also accepts CRLF.
- Each line has one word. A word has 1 to 64 characters and no white space. The reader removes the white space at the start and at the end of a line.
- A line that starts with `#` is a comment. The reader ignores comments and empty lines.
- The reader normalizes each word to NFC. It changes each U+2019 to an apostrophe (U+0027), because the spell check makes the same change in the text.
- A word matches the same word, the word with a capital first letter, and the word in capital letters. Thus `organoid` matches `organoid`, `Organoid` and `ORGANOID`. `Panelscribe` matches `Panelscribe` and `PANELSCRIBE`, but not `panelscribe`.
- The application adds a word as a new line before the first word that comes after it in UTF-16 code unit order. If no word comes after it, the new line goes at the end. The application does not move or remove other lines. It does not add a word that is already in the file. The file ends with LF.
- The file has a maximum of 10,000 words and 512 KiB. The reader ignores the words after the limit.
- If two co-authors change the file at the same time, a sync program can make a conflict copy. To merge the two files, keep all lines of both files. A duplicate word does no harm.

## 5. Rules between files

`validateProjectFolder()` in `@panelscribe/core` does these checks. The CLI command `panelscribe validate` uses the same function. Each problem has a code, a severity, a path and a message key. The messages are in `packages/core/src/ui-text/en/common.json`.

| Code | Severity | Rule |
|---|---|---|
| `project.file_missing` | error | The folder contains `panelscribe.yaml`. |
| `yaml.syntax`, `yaml.duplicate_key`, `json.syntax` | error | Each file has correct syntax. A key occurs one time only. |
| `yaml.warning` | warning | The YAML parser finds no possible problem, for example an unknown tag. |
| `file.read_failed`, `path.*`, `io.failed` | error | The reader can read each file. The `path.*` and `io.failed` codes come from the platform adapter (see `docs/IPC.md`). |
| `schema.*` | error | Each file agrees with its JSON Schema. |
| `schema.unknown_field` | warning | Each field is a known field. The application keeps unknown fields. |
| `schema.format_version` | error | The format version is 1. |
| `id.invalid` | error | Each ID agrees with the ID rule (Section 3), panel IDs included. |
| `id.folder_mismatch` | error | The ID in `figure.yaml`, `table.yaml` or `profile.yaml` is the folder name. |
| `id.file_mismatch` | error | The ID in a Result is the file name. |
| `id.duplicate` | error | A figure and a table do not have the same ID. |
| `item.yaml_missing` | error | Each folder in `figures/` contains `figure.yaml`. Each folder in `tables/` contains `table.yaml`. |
| `front_matter.missing`, `front_matter.unclosed` | error | Each Result file starts with front matter. |
| `sections.duplicate`, `story.duplicate` | error | A section or a Result is in its list one time only. |
| `section.file_missing` | warning | Each section in `sections` has a file. |
| `sections.results_missing` | warning | The list `sections` contains `results` if the story is not empty. |
| `story.unknown_result` | error | Each story entry has a Result file. |
| `result.not_in_story` | warning | Each Result is in the story. |
| `result.unknown_figure` | error | Each entry in `figures` of a Result is a figure. |
| `result.figure_not_main` | error | Each entry in `figures` of a Result is a main figure. |
| `result.figure_duplicate` | error | A figure is in the `figures` list of a Result one time only. |
| `figure.no_result` | error | Each main figure is in one Result. |
| `figure.multiple_results` | error | A main figure is not in two or more Results. |
| `parent.on_main` | error | A main figure or main table has no parent. |
| `parent.unknown` | error | The parent exists. |
| `parent.not_main` | error | The parent is a main figure. |
| `panel.duplicate_id` | error | Each panel ID is unique in its figure. |
| `panel.box_outside`, `panel.box_empty` | error | Each panel box is inside the figure and has a size. |
| `path.absolute` | warning | Paths are relative. |
| `name.windows` | warning | Windows accepts the name of each file and folder in the listed folders. The check reports device names such as `CON` and `COM1`, the characters `<>:"/\|?*`, control characters and a dot or a space at the end. A name has a maximum of 255 UTF-16 units, and a relative path has a maximum of 200. The check ignores the files of the operating system and of sync programs (Section 12.4). |
| `file.missing` | warning | A linked file inside the project exists. |
| `lock.reserved_prefix` | warning | A citation key does not start with a reserved prefix. |
| `citation_key.invalid` | error | Each citation key agrees with the Pandoc rule. |
| `profile.*` | error | A complete profile has a stream for each kind and a label for each stream and counter. |
| `dictionary.invalid_entry` | warning | Each word in `dictionary.txt` has 1 to 64 characters and no white space. The file has a maximum of 10,000 words and 512 KiB (Section 4.8). The parameter `line` gives the line number. |

If a file has errors, the check does not use its data for the rules between files. This prevents a chain of problems from one error.

## 6. References and labels

### 6.1 References

A reference is a link from the text to a project item. References use the Pandoc citation syntax with a reserved prefix. The text stores the ID. It does not store a kind or a number. Thus a change from `main` to `extended` changes no text.

| Item | Stored text | Nature profile | Cell profile |
|---|---|---|---|
| Figure | `@fig:growth` | Fig. 2 | Figure 2 |
| Panel in brackets | `[@fig:growth.volume]` | (Fig. 2a) | (Figure 2A) |
| Panel range | `[@fig:growth.volume; @fig:growth.weight; @fig:growth.survival]` | (Fig. 2a–c) | (Figure 2A–2C) |
| Mixed kinds | `[@fig:growth.survival; @fig:growth-model2]` | (Fig. 2c and Extended Data Fig. 3) | (Figure 2C and Figure S3) |
| Table | `@tab:cohort` | Table 1 | Table 1 |
| Equation | `@eq:model` | equation (1) | equation (1) |
| Section | `@sec:imaging` | Methods | Methods |
| Box | `@box:terms` | Box 1 | Box 1 |
| Supplementary Note | `@note:controls` | Supplementary Note 1 | Supplementary Note 1 |
| Supplementary Video | `@vid:tracking` | Supplementary Video 1 | Supplementary Video 1 |

- Square brackets put the label in parentheses.
- A panel reference is `@fig:<figure ID>.<panel ID>`.
- A reference at the end of a sentence is correct: in `@fig:growth.` the final dot is not part of the reference.
- A group can contain references and citations: `[@fig:growth; @smith2020]`. The resolver divides the group into runs, in source order.
- A page locator on a reference is an error.

### 6.2 Citations

A citation is a link to a literature item: `[@smith2020]` or `@smith2020`. The item data is in the lock file (Section 4.6).

### 6.3 Labels

A label gives an ID to an item in the text. The ID after the prefix agrees with the ID rule.

| Item | Syntax |
|---|---|
| Equation | `$$ V(t) = V_0 e^{kt} $$ {#eq:model}` |
| Section | `## Imaging {#sec:imaging}` |
| Box | `::: {#box:terms .box}` ... `:::` |
| Supplementary Note | `::: {#note:controls .note}` ... `:::` in `supplement/notes.md` |

## 7. Supported Pandoc Markdown (M2)

The Markdown mapper reads Markdown as Pandoc 3.14 reads it. [`M2-DESIGN.md`](M2-DESIGN.md) and [`M2B-DESIGN.md`](M2B-DESIGN.md) give the full rules and the Pandoc reasons.

M2a supports this subset of Pandoc Markdown:

- CommonMark blocks: paragraphs, ATX headings, thematic breaks, block quotes, bullet lists, ordered lists (`1.` and `1)`), fenced code blocks and indented code blocks.
- CommonMark inlines: emphasis, strong emphasis, inline code, inline links, autolinks and hard line breaks.
- Citations and references: `[@key]`, `[@a; @b]`, `@key`, `@key [p. 3]` and `-@key`, with prefix and suffix text.
- Inline math `$...$` and display math `$$...$$`.
- Footnotes: `[^1]` and `[^1]: text`.
- Pipe tables.

M2b adds this syntax. In M2a, each item is a raw node:

- Fenced divs: `::: {#id .class key="value"}` ... `:::`, or `::: name` ... `:::`. A name gives one class.
- Bracketed spans: `[text]{.class}`. No space comes between `]` and `{`.
- Heading attributes: `## Heading {#sec:id}`.
- Equation labels: `$$ ... $$ {#eq:id}`.
- Comment anchors (Section 7.2).

An attribute block is `{`, then IDs (`#id`), classes (`.class`) and key-value pairs (`key="value"`), then `}`. `{-}` is the class `unnumbered`.

The rules for fenced divs:

- The opening line and the closing line have no indentation. The closing line is three or more colons only. Its length does not need to agree with the opening line.
- A closing line closes the innermost open div. It also ends a paragraph.
- An opening line does not end a paragraph. Put a blank line before it.
- A div with no closing line ends at the end of its container: the file, a block quote, a list item or a footnote.
- In a div, close each HTML element, for example `<section>` with `</section>`, before the closing line. Pandoc reads a closing line in an open HTML element as text. A closing line in a YAML block (`---` ... `---`) is also YAML text.

Pandoc changes the classes `underline` and `ul` of a span into underlined text, and the class `smallcaps` into small capitals. The names are case-sensitive.

Some Pandoc rules are different from CommonMark:

- A heading, a block quote, a list or a thematic break does not interrupt a paragraph. Put a blank line before it.
- Bullets `-`, `+` and `*` in sequence make one list.
- In a list item, a nested ordered list starts at 1. A different number makes text.
- `a\ b` gives a non-breaking space. `\` and a letter start a TeX command.
- `$5 and $6` is text. Math must not start with a space, and the closing `$` must not have a digit after it.
- In math, `%` starts a TeX comment only if a line end follows. Thus `$5%$` is text.
- A code fence with no closing fence is text. The lines after it are normal blocks.
- In a list item, a line that starts with a list marker ends the paragraph. This is also true for Pandoc markers such as `b.`, `(1)` and `#.`. The application keeps a nested list with a Pandoc marker as a raw node.
- An example list marker at the start of a paragraph starts a list: `@label.`, `@label)` or `(@)`. Thus `@smith2020. We found` is a list, not a citation. The application writes `@{smith2020}. We found` for the citation.
- `II. Results` starts a list. One uppercase letter with `.` (`A. Smith`) starts a list only with two spaces after it.
- An HTML block tag such as `<div>` ends a paragraph, also in the middle of a line. A TeX environment such as `\begin{figure}` does the same, but not a math environment. The application keeps such a paragraph as a raw node.
- A heading text does not include `#` characters at the end, also with no space before them: `# C#` is the heading `C`. Write `# C\#` for the heading `C#`.

The mapper has limits for deep nesting. A list marker in a list that is more than 100 levels deep is text. A citation group in more than 32 levels of brackets is text. M2-DESIGN.md rule M7 gives the reason.

### 7.1 Raw nodes

All other syntax becomes a raw node. The application keeps a raw node byte for byte. It shows a raw node as plain text, never as live HTML. It never removes text that it cannot show.

Raw blocks:

- HTML blocks, YAML blocks in the body and TeX environments (`\begin{x}` ... `\end{x}`).
- Paragraphs with an HTML block tag or a TeX environment that is not math (Section 7).
- Reference definitions (`[x]: url`), definition lists and line blocks (`| text`).
- Simple, multiline and grid tables. Pipe tables with too many cells or with a caption.
- Fenced code with attributes. A fenced div with two IDs in its attribute block.
- Headings with 7 or more `#`. A title block (`% Title`) at the start of the file.
- Lists with Pandoc markers that CommonMark does not know: `a.`, `i.`, `IV.`, `(1)`, `#.`, `(@)` and `@label.`.

Raw inlines:

- Raw HTML, images, reference links and TeX commands (`\cite{x}`). An autolink with a URI scheme that Pandoc does not know, for example `<foo:bar>`, is raw HTML.
- Superscript (`^x^`), subscript (`~x~`), strikeout (`~~x~~`) and inline notes (`^[x]`).
- Attribute blocks on inline code and links (`` `x`{.r} ``, `[a](u){.c}`). Task markers (`[ ]` at the start of a list item).
- Attribute blocks that the application cannot show. Examples: a block with two IDs (`{#a #b}`), and `{=html}` after a span or a heading. Also an attribute block after display math that is not one equation label (`$$ x $$ {.c}`).

### 7.2 Comment anchors

A comment marks a range of text. It has two anchors, as in the Markdown that Pandoc reads from a Word file:

```markdown
The volume [Check the *n* in each group.]{.comment-start comment-id="0" author="Ada Example" date="2026-12-01T10:00:00Z"}grew fast[]{.comment-end comment-id="0"} in all mice.
```

- The start is a span with exactly the class `comment-start`. Its text is the comment text, not text of the document.
- The end is an empty span with exactly the class `comment-end`.
- The key `comment-id` connects the start and the end. The other keys are `author`, `date` and `initials`.
- The export to Word makes a Word comment from the two anchors.

## 8. Canonical Markdown form

The application writes Markdown in one canonical form. A file in canonical form does not change when the application reads it and writes it again. Files that you edit in a different editor can have a different form. The application changes them to the canonical form only at the first save of an edit.

1. UTF-8 with no byte order mark. LF line ends. The file ends with one line end.
2. One blank line between two blocks. No two blank lines together. No spaces or tabs at the end of a line. Exception: the application does not change the text of a code block, of math or of a raw node. One blank line after the front matter.
3. One paragraph is on one line. The application does not wrap lines. A hard line break, and line ends in math and in raw nodes, are the only line ends in a paragraph.
4. Headings use `#` (ATX form), with one space after the `#` characters. Attributes follow the heading text after one space: `## Imaging {#sec:imaging}`.
5. Emphasis is `*text*`. Strong emphasis is `**text**`. The application does not use `_`. At some places, `*` cannot start or end emphasis, for example between `.` and a letter. Then the application writes the letter as a character reference: `**Terms.**&#84;umour`.
6. Bullet lists use `-`. Ordered lists keep their delimiter (`1.` or `1)`) and their start number, and the next items count up by 1. A nested item has an indentation of the width of the parent list marker plus one space. A tight list has no blank lines between items. A loose list has one blank line between all items and blocks.
7. Code blocks use three backticks, or more if a code line starts with three or more backticks. The language follows the fence with no space. The application does not write indented code blocks.
8. Citation groups use `; ` between items: `[@a; @b]`. A key is in braces (`@{key}`) only where necessary. Examples: the text after the key would continue the key, or the citation would start an example list (Section 7). A space between a textual citation and a different bracketed citation group is `&#32;`. Else the two groups become one group.
9. Fenced divs use three colons. A div that contains a div directly uses one colon more than the longest fence in it, with a maximum of 32 colons. The closing line has the same number of colons as the opening line. A div with only one class and no other attributes is `::: name`, else the attributes are in braces (rule 19). No blank line comes after the opening line or before the closing line, except after a raw block (rule 18).
10. Display math is on one line when the TeX text has no line break: `$$ TeX $$`, with the label `{#eq:id}` after one space. TeX text with line breaks starts on the line after `$$`. The closing `$$` and the label are on the last line.
11. Footnotes use `[^1]`, `[^2]` in order of the first reference. The definitions are at the end of the file, in the same order. Definitions with no reference follow, in source order. The lines after the first line of a definition have 4 spaces of indentation.
12. Pipe tables have one space on each side of each cell value. The delimiter row uses `---`, `:--`, `--:` or `:-:`. For a wide table, Pandoc gives relative column widths from the number of dashes, and the delimiter row keeps the ratios of the dash counts. A table is wide if a row or the delimiter row is longer than 72 columns, with a pipe at each end. The application does not pad the columns to one width.
13. The application escapes a character only where Pandoc or CommonMark can read it as syntax at that place. Section 10.3 of `M2-DESIGN.md` gives the full list.
14. Raw nodes stay byte for byte.
15. A thematic break is `***`.
16. A hard line break is `\` at the end of the line, not two spaces.
17. A non-breaking space is `\` and a space. At the end of a line, it is `&nbsp;`.
18. In a few rare places, the application uses a different form to keep the meaning. Examples are two blank lines before a raw block that starts with `:`, a `~~~` fence, and `_` for emphasis after a TeX command. Another example is two spaces for a hard line break before `~~`. Section 10.1 of `M2-DESIGN.md` lists these places (rules W10 to W18). Section 10 of `M2B-DESIGN.md` gives the places for divs, spans and labels.
19. An attribute block is `{#id .class key="value"}`: the ID, then the classes, then the key-value pairs, with one space between them. Values are in double quotation marks, with `\` before `"` and `\`. A value that starts with white space has `\` before the first character. The class `unnumbered` is `.unnumbered`, not `-`. An empty block is `{}`.
20. A span is `[text]` and its attribute block, with no space between them. An empty span is `[]` and its attribute block. A comment uses the forms of Section 7.2.
21. A line that starts with three or more colons in a paragraph starts with `\:`.

Rules 4, 9, 10, 19, 20 and 21 apply from milestone M2b. In M2a, the application keeps attribute blocks and fenced divs byte for byte (Section 7.1).

## 9. YAML and JSON rules

- YAML files use YAML 1.2 with the core schema. Thus `no` and `yes` are text, not true or false.
- A key occurs one time only in a mapping.
- **Key order.** The order of `properties` in the JSON Schema is the order of the keys in the file. For example, `id` is always the first key. The application writes new keys in this order. `getKeyOrder()` in `@panelscribe/core` gives the order.
- The application writes YAML with the `yaml` Document API. Thus it keeps your comments and your style (block or flow) for each value.
- Short lists of IDs use the flow style: `story: [x-up, growth]`. Panels use one flow mapping on each line.
- Unknown fields cause a warning. The application keeps them.
- JSON files use 2 spaces of indentation and end with one line end.

## 10. JSON Schemas

The JSON Schemas use draft 2020-12:

- [`project.schema.json`](../packages/core/schemas/project.schema.json): `panelscribe.yaml`
- [`result.schema.json`](../packages/core/schemas/result.schema.json): the front matter of `results/<id>.md`
- [`figure.schema.json`](../packages/core/schemas/figure.schema.json): `figures/<id>/figure.yaml`
- [`table.schema.json`](../packages/core/schemas/table.schema.json): `tables/<id>/table.yaml`
- [`references-lock.schema.json`](../packages/core/schemas/references-lock.schema.json): `references/references.lock.json`
- [`profile.schema.json`](../packages/core/schemas/profile.schema.json): `profiles/<id>/profile.yaml`

Other packages can import a schema as `@panelscribe/core/schemas/<name>.schema.json`.

The application runs under a Content Security Policy that does not permit `eval`. Thus Ajv cannot compile the schemas at run time in the WebView. A script compiles all schemas into `packages/core/src/schemas/validators.generated.ts`. After a change to a schema, run this command:

```
npm run generate -w packages/core
```

A unit test fails if the generated file does not agree with the schemas.

String lengths in the schemas count UTF-16 code units. For IDs, this is the same as the number of characters.

## 11. Test projects

The folder [`fixtures/projects/`](../fixtures/projects/) contains a valid project (`minimal`) and one project for each error type (`invalid-*`). The file `fixtures/projects/expected.json` gives the expected problem for each project.

## 12. The folder `.panelscribe/` (M1)

The folder `.panelscribe/` at the project root contains application data. It is not part of the project format. Only the backend writes to it. The frontend commands refuse all paths in it (`docs/IPC.md`, Section 1.1).

```
.panelscribe/
|- .gitignore                          # one line: *
|- history/                            # the history store, if its location is "project"
|- trash/<entryId>/entry.json          # one folder for each trash entry
|- trash/<entryId>/content/<name>      # the file or the folder that the user deleted
|- restored/<restoreId>/restore.json   # one folder for each restore with linked files
+- restored/<restoreId>/<n>-<name>     # the old version of a linked file
```

General rules:

- The backend writes each JSON file atomically: a temporary file, fsync, rename, fsync of the folder. JSON files use 2 spaces of indentation and end with one line end.
- Each JSON file has the field `formatVersion` with the value `1`. A file with a higher value causes a warning. The backend does not change such a file.
- Entry IDs, snapshot IDs and restore IDs have the form `YYYYMMDD-HHMMSS-mmm-xxxxxxxx`. The first parts are the UTC date and time with milliseconds. The last part is 8 random hexadecimal digits in lowercase. The regular expression is `^[0-9]{8}-[0-9]{6}-[0-9]{3}-[0-9a-f]{8}$`. Thus the text order of the IDs is the time order.
- The file `.gitignore` contains the line `*`. Thus your Git repository ignores the folder. The backend does not change your own `.gitignore` file.
- A snapshot does not contain the folder `.panelscribe/`.
- A project folder can come from a different person. Thus the backend does not trust the content of `.panelscribe/`. It does not follow a symbolic link or a junction in it. Assume that `.panelscribe`, `history`, `trash` or `restored` is a link or a file. Then the backend renames it to `<name>-damaged-<time>` and makes a real folder (`docs/M1-DESIGN.md`, Section 5.7).

### 12.1 History store

The history store is a bare Git repository with SHA-1 object IDs. The location is `.panelscribe/history/` or `<appdata>/projects/<project_id>/history/` (Section 13). The backend makes and reads the store with the Rust crate `gix`. It never starts the `git` program, and it never reads your Git configuration.

If the project is in a cloud folder, the location is `app_data` until the user selects a location. This is also true if `.panelscribe/history/` exists, because that store can come from a different person.

Rules for the store layout:

- The backend refuses a store with a file or a folder `commondir`, `gitdir`, `objects/info/alternates`, `objects/info/http-alternates` or `worktrees`, or with a link in `objects/` or `refs/`. Such a store could send writes to a different repository. The backend moves a refused store to `history-damaged-<time>` and makes a new store.
- At each open, the backend writes the `config` file of the store with this fixed content. Other keys have no effect.

```ini
[core]
	repositoryformatversion = 0
	bare = true
	filemode = false
	logallrefupdates = false
```

References:

| Reference | Points to |
|---|---|
| `refs/panelscribe/snapshots/<snapshotId>` | The commit of a snapshot that is not a milestone. |
| `refs/panelscribe/milestones/<snapshotId>` | The commit of a milestone. |

The store has no branches. `HEAD` refers to a branch that does not exist. The backend ignores other references and references with a different name form, for example a conflict copy of a sync program. It logs them and does not change them. The prune keeps the objects that they use.

Each commit has no parent. Thus the backend can remove the objects of an old snapshot. The author and the committer are `Panelscribe <snapshot@panelscribe.invalid>`. The commit time is the snapshot time in whole seconds, with the time zone `+0000`.

The commit message has one title line, one empty line and trailers:

```
Panelscribe snapshot: milestone

Panelscribe-Format: 1
Panelscribe-Kind: milestone
Panelscribe-Name: Sent to PI
Panelscribe-Time: 2026-12-14T09:30:00.123Z
Panelscribe-Project: 3f8e2c1a-9b4d-4e6f-8a2b-7c5d1e0f9a3b
Panelscribe-Files: 21
Panelscribe-Linked: 1
```

| Trailer | Value |
|---|---|
| `Panelscribe-Format` | `1` |
| `Panelscribe-Kind` | `auto`, `milestone`, `before-export`, `before-import`, `before-migration`, `before-bulk-rewrite`, `before-restore`, `before-save` or `before-load`. The editor makes `before-save` before the first save of a file that is not in canonical form, and before "Keep my version" of a conflict. It makes `before-load` before "Load the new version" (M3). A version of Panelscribe before M3 does not know these two kinds. It does not show such a snapshot, and it does not remove it (`crates/backend/src/history/mod.rs`, `list`). |
| `Panelscribe-Name` | The milestone name, with no line break. Only milestones have this trailer. |
| `Panelscribe-Time` | The snapshot time with milliseconds (UTC). |
| `Panelscribe-Project` | The `project_id` at the time of the snapshot. |
| `Panelscribe-Files` | The number of project files in the tree. |
| `Panelscribe-Linked` | The number of linked files in the tree. |

The list of snapshots uses only the references and the commit messages. It does not read the trees.

The tree of a commit contains:

- Each project file at its relative path. The file mode is `100644`, or `100755` if the file has the execute permission on macOS or Linux.
- The manifest `.panelscribe/snapshot.json`.
- The stored linked files as `.panelscribe/linked/<n>`, with `n` = 0, 1, 2 and so on.

The tree does not contain empty folders. The entries of each tree are in Git order.

Rules for the project files in a snapshot:

| Rule | Files |
|---|---|
| Not in the snapshot | The folder `.panelscribe/` and the folder `exports/` at the project root. |
| Not in the snapshot | Each file or folder with the name `.git`, at all levels (case ignored). |
| Not in the snapshot | Temporary files of the application (`.panelscribe-tmp-*`). |
| Not in the snapshot | Files of the operating system and of sync programs (Section 12.4). |
| Not in the snapshot | Symbolic links, special files and names that are not valid Unicode. Files that a sync program keeps only in the cloud. Files that the backend cannot read. The manifest gives them in `skipped`. |
| Only the hash | A file larger than 2 GiB. The manifest gives the path, the size and the SHA-256 hash in `hashOnlyFiles`. |
| In the snapshot | All other files. |

In M1, a snapshot does not use the rules of your `.gitignore` files.

### 12.2 Snapshot manifest

```json
{
  "formatVersion": 1,
  "projectId": "3f8e2c1a-9b4d-4e6f-8a2b-7c5d1e0f9a3b",
  "hashOnlyFiles": [
    { "path": "data/scan.tif", "size": 2400000000, "sha256": "<64 hexadecimal digits>" }
  ],
  "skipped": [{ "path": "data/latest", "reason": "symbolic_link" }],
  "linkedFiles": [
    {
      "declaredIn": "figures/growth/figure.yaml",
      "field": "file",
      "link": "../../../analysis/out/fig2.png",
      "stored": true,
      "entry": ".panelscribe/linked/0",
      "size": 48213,
      "sha256": "<64 hexadecimal digits>"
    },
    {
      "declaredIn": "figures/growth/figure.yaml",
      "field": "source_data",
      "link": "../../../analysis/out/raw.h5",
      "stored": false,
      "reason": "too_large"
    }
  ]
}
```

- The manifest does not contain the time, the kind or the name of the snapshot. The commit message contains them. Thus two snapshots of the same files have the same tree.
- `skipped[].reason` is `symbolic_link`, `special_file`, `name_not_unicode`, `read_failed` or `not_downloaded`. `read_failed` is for a file that a different program held or changed during the read. `not_downloaded` is for a file that a sync program keeps only in the cloud. A read would start a download.
- `linkedFiles[].field` is `file`, `source_data` or `source.script`.
- `linkedFiles[].reason` is `missing`, `not_a_file`, `not_permitted`, `too_large`, `read_failed` or `outside_sync_root`.
- The manifest does not contain absolute paths.

A linked file is a target of one of these fields that is outside the project folder:

| File | Fields |
|---|---|
| `figures/<id>/figure.yaml` | `file`, `source_data`, `source.script` |
| `tables/<id>/table.yaml` | `file` |

The backend resolves the link relative to the folder of the YAML file. Then it makes the path canonical. A target inside the project folder is a project file, not a linked file.
For security, the backend does not store a linked file in these cases (reason `not_permitted`):

- A part of the canonical path starts with a dot, for example `~/.ssh/id_ed25519`.
- The field `file` of a figure has an extension that is not `png`, `jpg`, `jpeg`, `gif`, `svg`, `pdf`, `tif`, `tiff`, `eps`, `ai`, `webp` or `bmp`.
- The field `file` of a table has an extension that is not `csv`, `tsv`, `md`, `txt`, `xlsx`, `xls` or `ods`.
- The field `source.script` has an extension that is not `r`, `rmd`, `qmd`, `py`, `ipynb`, `jl`, `m`, `do`, `sas`, `sps` or `sh` (case ignored).
- The field `source_data` has a name of a key file or a password file. `docs/M1-DESIGN.md`, Section 5.4 gives the list.

A linked file larger than 2 GiB has the reason `too_large`.

Assume that the history store is in the project folder and that the project is in a cloud folder. Then the backend does not store a linked file from outside the project folder (reason `outside_sync_root`). The sync program would send the file to each person who shares the folder.

Possibly the user shares a different folder of the same sync account with different persons. Thus this rule uses the project folder, not the sync root. To keep such files, move the history store to the application data folder. The name of the reason stays for compatibility.

### 12.3 Trash

Each trash entry is one folder `.panelscribe/trash/<entryId>/`:

```json
{
  "formatVersion": 1,
  "entryId": "20261214-093000-123-a1b2c3d4",
  "originalPath": "figures/growth",
  "kind": "folder",
  "deletedAt": "2026-12-14T09:30:00.123Z",
  "reason": "delete",
  "fileCount": 3,
  "size": 123456
}
```

- `kind` is `file` or `folder`. `reason` is `delete` or `restore`.
- The deleted file or folder is in `content/<name>`, with the last part of `originalPath` as the name.
- The backend writes `entry.json` first. Then it renames the item into `content/`. The rename is the step that moves the item. Both paths are on the same volume, thus the rename is atomic.
- An entry folder with `entry.json` and no item in `content/` is from an interrupted operation. The backend removes such a folder when it opens the project. In a cloud folder, it removes such a folder only if `entry.json` and the folder are older than 24 hours. A sync program can send `entry.json` before the content. A removal at that time would go back to the other computers and remove the deleted file there.
- An entry folder with no `entry.json` causes a warning. The backend does not change it.
- Before a restore from the trash, the backend checks `originalPath`. It uses the rules of `docs/IPC.md`, Section 1.1, for `.git` and `.panelscribe`, and the Windows name rules. An entry that breaks a rule is not an entry. An entry folder or a `content/<name>` that is a link is also not an entry.
- The trash is in the project folder, also if the history store is in the application data folder.
- In M1, the application does not empty the trash. You can remove the folder `.panelscribe/trash/` when no session has the project open.

### 12.4 Files of the operating system and of sync programs

A snapshot and the file watcher ignore these names (case ignored):

| Source | Names |
|---|---|
| macOS | `.DS_Store`, `Icon\r`, `._*`, `.fseventsd`, `.Spotlight-V100`, `.TemporaryItems`, `.Trashes` |
| Windows | `Thumbs.db`, `desktop.ini`, `$RECYCLE.BIN`, `System Volume Information` |
| Office programs | `~$*`, `.~lock.*#` |
| Dropbox | `.dropbox`, `.dropbox.attr`, `.dropbox.cache` |
| Syncthing | `.stfolder`, `.stversions` |
| Nextcloud and ownCloud | `.sync_*.db*`, `._sync_*.db*`, `.owncloudsync.log*` |
| iCloud Drive | `.*.icloud` |
| Google Drive | `.tmp.drivedownload`, `.tmp.driveupload` |
| Linux desktops | `.Trash`, `.Trash-*` |

In the table, `*` is zero or more characters and `\r` is the carriage return character.

### 12.5 Restored linked files

A restore never writes to the path of a linked file. For each stored linked file, it writes the old version to `.panelscribe/restored/<restoreId>/<n>-<name>`. `n` is the number of the entry `.panelscribe/linked/<n>` in the snapshot. `name` is the last part of the link.

If the project is in a cloud folder, the backend writes the old versions to `<appdata>/projects/<project_id>/restored/<restoreId>/` (Section 13) instead. A linked file from outside the project folder is possibly private. A sync program would send a file in the project folder to each person who shares the folder. The folder has the same content as the folder in the project.

```json
{
  "formatVersion": 1,
  "restoreId": "20261214-093501-000-77aa88bb",
  "snapshotId": "20261210-170000-000-0badf00d",
  "createdAt": "2026-12-14T09:35:01.000Z",
  "files": [
    {
      "declaredIn": "figures/growth/figure.yaml",
      "field": "file",
      "link": "../../../analysis/out/fig2.png",
      "file": "0-fig2.png",
      "size": 48213,
      "sha256": "<64 hexadecimal digits>"
    }
  ]
}
```

A snapshot does not contain the folder `restored/`. You can remove the folder `.panelscribe/restored/` when no session has the project open.

## 13. The application data folder (M1)

The application data folder is on the local disk of the computer. The backend gets its path from Tauri (`app_local_data_dir`):

| Operating system | Path |
|---|---|
| Windows | `%LOCALAPPDATA%\app.panelscribe.desktop` |
| macOS | `~/Library/Application Support/app.panelscribe.desktop` |
| Linux | `$XDG_DATA_HOME/app.panelscribe.desktop` (the default is `~/.local/share/app.panelscribe.desktop`) |

```
<appdata>/
|- recent-projects.json
+- projects/<project_id>/
   |- settings.json
   |- session.lock
   |- recovery.log
   |- editor-state.json             # the last places of the cursor and the spelling language (M3)
   |- bulk-change.json              # only during a change of many files
   |- history/                      # the history store, if its location is "app_data"
   |- restored/<restoreId>/         # old linked files of a restore in a cloud folder (Section 12.5)
   |- history.panelscribe-move-*/   # the copy of an interrupted location change
   +- history-damaged-<time>/       # a damaged history store that the backend moved
```

The rules of Section 12 for JSON files and IDs apply also here.

### 13.1 `recent-projects.json`

```json
{
  "formatVersion": 1,
  "projects": [
    {
      "root": "/home/ada/papers/x-growth-paper",
      "projectId": "3f8e2c1a-9b4d-4e6f-8a2b-7c5d1e0f9a3b",
      "title": "X drives tumour growth in mice",
      "lastOpenedAt": "2026-12-14T09:30:00.123Z"
    }
  ]
}
```

The list has a maximum of 10 entries, newest first. `root` is the canonical path. If the file is not valid, the backend uses an empty list and replaces the file at the next change.

### 13.2 `settings.json`

```json
{
  "formatVersion": 1,
  "projectId": "3f8e2c1a-9b4d-4e6f-8a2b-7c5d1e0f9a3b",
  "historyLocation": "app_data",
  "knownRoots": ["/home/ada/Dropbox/papers/x-growth-paper"],
  "lastRetentionAt": "2026-12-14T09:00:00.000Z",
  "lastPruneAt": "2026-12-14T09:00:00.000Z",
  "oldStore": null
}
```

- `historyLocation` is `project`, `app_data` or `null`. `null` means that the user did not answer the cloud offer yet.
- `oldStore` is the path of a history store that the backend must remove, or `null`. A location change writes it after it copied all snapshots to the new store.
  - The backend removes that folder at the next open with write access, and at a change to the location that is already active. Then it sets the field to `null`. If the removal fails, the field stays for the next attempt.
  - The backend removes only the store of the location that is not active. It never removes `.panelscribe/history/` of a project in a cloud folder. For a different value, it sets the field to `null` and removes nothing.
- `knownRoots` contains the canonical roots that opened this project ID, newest first, with a maximum of 10 entries. The backend uses the list to find copies of the project folder.
- If the file is not valid, the backend moves it to `settings-damaged-<time>.json`. Then it uses the default values.

### 13.3 `session.lock`

An empty file. An open session holds an exclusive lock on it (`File::try_lock`). The operating system removes the lock when the process stops, also after a crash. On Linux and macOS, the lock is a `flock` lock. On Windows, the lock is a `LockFileEx` lock.

### 13.4 `recovery.log`

The recovery log is a sequence of frames. All numbers are little-endian.

| Offset | Size | Content |
|---|---|---|
| 0 | 4 | The magic bytes `PSRL` |
| 4 | 1 | The frame version: `1` |
| 5 | 3 | Reserved: 0 |
| 8 | 4 | The length of the metadata, from 1 to 65,536 |
| 12 | 4 | The length of the data, from 0 to 67,108,864 (64 MiB) |
| 16 | 4 | CRC-32 (IEEE) of the bytes 4 to 15, the metadata and the data |
| 20 | metadata length | The metadata: UTF-8 JSON |
| after the metadata | data length | The data: UTF-8 text |

The first frame is a header. Then each frame is a record:

| `type` | Metadata fields | Data |
|---|---|---|
| `header` | `formatVersion`, `projectId`, `createdAt` | empty |
| `edit` | `id`, `root`, `path`, `time`, `baseHash`, `textHash` | the full text of the file |
| `saved` | `root`, `path`, `time`, `hash` | empty |
| `discarded` | `root`, `path`, `time` | empty |

```json
{"type":"edit","id":"5c2a9e01f3b74d6a","root":"/home/ada/papers/x-growth-paper","path":"sections/introduction.md","time":"2026-12-14T09:29:58.004Z","baseHash":"<64 hexadecimal digits>","textHash":"<64 hexadecimal digits>"}
```

- `id` is 16 random hexadecimal digits in lowercase. `baseHash` is `null` if the file did not exist.
- The backend appends a frame with one write. After each frame, it flushes the data to the disk (`sync_data`). A `saved` frame also needs the flush. Without it, a power loss can remove the `saved` frame of a newer text. Then the next open offers the older text of the last `edit` frame.
- The reader stops at the first frame that is not complete or has a bad CRC. It ignores the remaining bytes.
- If an append fails (for example because the disk is full), the backend cuts the log back to its length before the append. If that also fails, the backend writes a new log atomically with the valid frames before the next append. Thus a part of a frame does not hide the later frames.
- An edit is pending if these two conditions are true:
  - No later `saved` or `discarded` frame has the same root and path.
  - The text hash is not the hash of the file on the disk.
- When it opens the project, the backend writes a new log atomically. The new log contains the header and only the pending edits. When no edit is pending after a save or a discard, the backend writes a log with only the header. Also if the log is larger than 16 MiB, the backend writes a new log. The backend closes its append handle before it replaces the log, and opens the new log after the rename.
- A session uses only the records with its own root. It also uses a record with a root that does not exist on the disk. Possibly the user moved the project folder.

### 13.5 `bulk-change.json`

```json
{
  "formatVersion": 1,
  "kind": "migration",
  "root": "/home/ada/papers/x-growth-paper",
  "startedAt": "2026-12-14T09:20:00.000Z",
  "snapshotId": "20261214-092000-000-12ab34cd"
}
```

`kind` is `migration`, `bulk-rewrite`, `import` or `restore`. The backend writes the file before a change of many files and removes it after the change. If the file exists when a project opens, the change did not end. Then the application tells the user and gives the snapshot from before the change.
The retention keeps the snapshot of `snapshotId` while the file exists.

### 13.6 `editor-state.json` (M3)

```json
{
  "formatVersion": 1,
  "spellingLanguage": "en-GB",
  "files": {
    "sections/introduction.md": {
      "block": 12,
      "offset": 40,
      "blockHash": "9f2c01ab",
      "at": "2026-12-14T09:30:00.123Z"
    }
  }
}
```

The editor keeps the last place of the cursor in each file and the spelling language here ([`M3-DESIGN.md`](M3-DESIGN.md), Section 11). The file is on the computer only. It contains no text of the manuscript.

| Field | Meaning |
|---|---|
| `spellingLanguage` | `en-US`, `en-GB` or `null`. With `null`, the application uses the language of the system. |
| `files` | One entry for each file, with the path relative to the project root as the key. Paths use `/`. |
| `block` | The index of the top-level block of the text, from 0. |
| `offset` | The text offset in the block. |
| `blockHash` | The FNV-1a hash (32 bits) of the first 200 UTF-16 code units of the text of the block, as 8 lowercase hexadecimal digits. The hash input is the UTF-8 bytes of these code units. The UTF-8 encoder changes a single surrogate at the end to U+FFFD. |
| `at` | The time of the last change of the place (UTC). |

`files` has a maximum of 500 entries. The backend removes the entries with the oldest `at` first. The file has a maximum of 256 KiB. If the file is not valid, the backend uses an empty state and replaces the file at the next write.
