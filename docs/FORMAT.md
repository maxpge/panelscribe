# Panelscribe project format

**Format version:** 1. **Status:** milestone M0.

This document describes the files of a Panelscribe project. It is the reference for the application, the CLI and the tests. The JSON Schemas in [`packages/core/schemas/`](../packages/core/schemas/) give the same rules in a form that a computer can read. If this document and a schema do not agree, the schema is correct. Report the difference as a bug.

## 1. General rules

- A project is one folder. The folder contains Markdown, YAML, JSON, CSV and image files.
- All text files use UTF-8 with no byte order mark. Lines end with LF.
- All paths in a project file use forward slashes (`/`).
- A path in a file is relative to the folder that contains that file. For example, `file: growth.png` in `figures/growth/figure.yaml` refers to `figures/growth/growth.png`.
- Do not use absolute paths. An absolute path causes a warning, because the project cannot move to a different computer.
- A path can go outside the project folder, for example to the output folder of your analysis script. The application does not check such a link in M0.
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
| `file.missing` | warning | A linked file inside the project exists. |
| `lock.reserved_prefix` | warning | A citation key does not start with a reserved prefix. |
| `citation_key.invalid` | error | Each citation key agrees with the Pandoc rule. |
| `profile.*` | error | A complete profile has a stream for each kind and a label for each stream and counter. |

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

The Markdown mapper (milestones M2a and M2b) supports this subset of Pandoc Markdown:

- CommonMark blocks: paragraphs, ATX headings, fenced code blocks, bullet lists, ordered lists and block quotes.
- CommonMark inlines: emphasis, strong emphasis, inline code, links and hard line breaks.
- Citations and references: `[@key]`, `[@a; @b]`, `@key`, with prefix and suffix text.
- Fenced divs: `::: {#id .class key="value"}` ... `:::`.
- Bracketed spans: `[text]{.class}`.
- Heading attributes: `## Heading {#sec:id}`.
- Math attributes: `$$ ... $$ {#eq:id}`.
- Footnotes: `[^1]` and `[^1]: text`.
- Pipe tables.
- Inline math `$...$` and display math `$$...$$`.

All other syntax becomes a raw node. Examples: raw HTML, images in the text, superscript and subscript (`^x^`, `~x~`), definition lists, grid tables, LaTeX commands. The application keeps a raw node byte for byte. It shows a raw node as plain text, never as live HTML. It never removes text that it cannot show.

## 8. Canonical Markdown form

The application writes Markdown in one canonical form. A file in canonical form does not change when the application reads it and writes it again. Files that you edit in a different editor can have a different form. The application changes them to the canonical form only at the first save of an edit.

1. UTF-8 with no byte order mark. LF line ends. The file ends with one line end.
2. One blank line between two blocks. No two blank lines together. No spaces at the end of a line.
3. One paragraph is on one line. The application does not wrap lines.
4. Headings use `#` (ATX form), with one space after the `#` characters. Attributes follow the heading text after one space.
5. Emphasis is `*text*`. Strong emphasis is `**text**`.
6. Bullet lists use `-`. Ordered lists use `1.`, `2.`, `3.`. A nested list item has an indentation of the width of the parent list marker.
7. Code blocks use three backticks. The application does not write indented code blocks.
8. Citation groups use `; ` between items: `[@a; @b]`.
9. Fenced divs use three colons. The attributes are in this order: the ID, then the classes, then the key-value pairs. Values are in double quotation marks.
10. Display math with a label is on one line when the TeX text has no line break: `$$ TeX $$ {#eq:id}`. TeX text with line breaks starts on the line after `$$`. The closing `$$` and the label are on the last line.
11. Footnotes use `[^1]`, `[^2]` in order of the first reference. The definitions are at the end of the file, in the same order.
12. Pipe tables have one space on each side of each cell value. The delimiter row uses `---`, `:--`, `--:` or `:-:`. The application does not pad the columns to one width.
13. The application escapes only the characters that would start Markdown syntax.
14. Raw nodes stay byte for byte.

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
