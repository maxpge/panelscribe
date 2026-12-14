# Panelscribe: product and engineering plan

**Status.** This is a plan. I write no code before you approve it.

**Working name: Panelscribe.** On 2026-12-13, no package on npm, crates.io or PyPI had this name. One web search found no product with this name. I did not do a trademark check. You can change the name (decision D1).

**Facts.** I checked versions and release files on 2026-12-13. **UNVERIFIED** marks each claim that I could not confirm.

**Text standard.** This plan, all text in the application and all user documents use ASD-STE100 (Section 9).

---

## 1. Purpose and design rules

**Purpose.** A results paper is a sequence of figures. Each figure supports one claim. Panelscribe shows each figure together with its supporting figures, its text and its legend on one screen. The application keeps the numbers, panel letters, citations, limits and files correct.

**Main functions**
1. **Board and Figure Workspace.** Click a Results card. The figure, its Extended Data (ED) and Supplementary figures, its Results text and its legend open together.
2. **Automatic numbering.** Move a figure on the board. All labels in the text, the legends and the exports change.
3. **Live figure files.** Your R or Python script writes a new figure file. The application shows the new figure in less than 2 seconds.
4. **Project overview.** One screen shows the status, the limits, the problems and the next step.
5. **Word exchange.** Co-authors get a normal .docx file. In v1, their tracked changes come back as suggestions.

**Design rules**
| # | Rule | Meaning |
|---|---|---|
| R1 | Figures and text together | The board shows the order of the story. Each card has a one-line key message. |
| R2 | No manual numbering | The text stores IDs. The application calculates all numbers and letters. |
| R3 | Your files on your disk | A project is a folder of Markdown, YAML and image files. No account. No cloud. No telemetry. |
| R4 | Data safety | Atomic writes, a recovery log, automatic snapshots and named milestones. |
| R5 | No setup | Export operates offline at the first start. Zotero is optional. |
| R6 | No pop-ups | Problems show as underlines and as a counter. |
| R7 | Speed | Typing latency less than 16 ms. Open a 100-figure project in less than 2 s. Renumber in less than 100 ms. |
| R8 | ASD-STE100 text | All text that the application shows or writes uses ASD-STE100. |

**"Portable" in this plan** has two meanings:
1. Installers for macOS, Windows and Linux. A Windows portable zip (no installation, WebView2 necessary) and a Linux AppImage are also available.
2. A portable project folder. All links are relative. A lock file keeps the citation data. "Collect files" copies linked figure files into the project. You can move the folder to a different computer and it opens with no changes.

**Start and recovery.** The application opens at the paragraph that you edited last. The Overview shows one "Next step". Citations show from the project lock file when Zotero is closed. Dark mode and focus mode have one shortcut each.

**Not in the MVP and not in v1.** Real-time co-editing. AI writing. A LaTeX editor. Mobile applications. A cloud service. A new reference manager.

---

## 2. Concepts and information structure

| Concept | Meaning | Stored as |
|---|---|---|
| Project | One paper, one folder | `panelscribe.yaml` and subfolders |
| Manuscript | Title, authors, profile, section order, story order | `panelscribe.yaml` |
| Section | Abstract, Introduction, Discussion, Methods, Statements | One `.md` file for each section |
| Result | A Results sub-chapter and one board card: heading, text, key message, status | `results/<id>.md` |
| Figure | One display item with a stable ID. Kind is `main`, `extended` or `supplementary` | `figures/<id>/figure.yaml` |
| Supporting figure | An ED or Supplementary figure. An optional `parent` attaches it to the Workspace of a main figure | Same, with `kind` and `parent` |
| Panel | A part of a figure. Stable ID. The letter comes from the panel order | `panels:` in `figure.yaml` |
| Table | Same model and kinds as a figure | `tables/<id>/` (CSV or Markdown) |
| Legend | A title, then one block for each panel | `legend.md` in the figure or table folder |
| Supplementary Note, Supplementary Video | Numbered supporting items | `supplement/notes.md`, `supplement/videos/` |
| Source data | A data file attached to a figure. The profile sets the label ("Source Data Fig. 2") | `source_data:` in `figure.yaml` |
| Text block | Paragraph, list, equation, heading | Pandoc Markdown |
| Citation | A link to a literature item | `[@key]`. Item data in the lock file |
| Note | To-dos (MVP). Comments (v1) | Front matter or `figure.yaml`. `notes/comments.yaml` |
| Milestone | A named snapshot | The history store (Section 4) |
| Journal profile | Labels, limits, order, style, templates | `profiles/<id>/` |

**The link between Results and figures**
- Each board card is a Result.
- A Result holds zero, one or more main figures. The figure pane shows one tab for each figure.
- Each main figure belongs to one Result.
- A Result with no figure is a text-only result.
- A card with a figure and no text is valid (for example, a model figure).
- You can set a card to "No Results heading". Then the export does not write an empty heading. Use this for a model figure that only the Discussion cites.
- The numbers of main figures follow the story order on the board.

```
Manuscript
 |- Title, Abstract, Introduction
 |- Results
 |   |- R1 "X is up in tumours"    <->  Fig. 1 --+-- ED Fig. 1, ED Fig. 2
 |   |                                           +-- Suppl. Fig. 1
 |   +- R2 "Tumour growth needs X" <->  Fig. 2 --+-- ED Fig. 3, ED Fig. 4
 |                                     Fig. 3
 |- Discussion, Methods (subsections), Statements
 +- Made at export: References, Methods references, Legends, ED legends
```

---

## 3. User interface

**Main layout.**
- Left: the navigator.
- Centre: the work area.
- Right: the inspector (citations, problems, history). The inspector is closed when the application starts.
- Top bar: journal profile, Zotero status, words against the limit, command palette (Ctrl/Cmd+K).

### 3.1 Figure Workspace (opens when you click a Results sub-chapter)

```
+- Panelscribe . X-growth paper ------- [Nature v] [Zotero: on] [3,940/4,300 w] [Ctrl+K] -+
| NAVIGATOR         | RESULT 2 . Tumour growth needs X         [Draft v] [Focus] [Swap]   |
| (o) Overview      | Key message: Loss of X halves tumour growth in vivo.                |
| (o) Board         +-----------------------------------+---------------------------------+
| Abstract          | [Fig. 2] [Fig. 3] [+]  2 min ago  | RESULTS TEXT              412 w |
| Introduction      | +---------+----------+---------+  | Tumour growth needs X           |
| Results           | | a       | b ###### | c       |  | Loss of X slowed tumour growth  |
|   1 X is up  [x]  | |         | ######## |         |  | (Fig. 2a-c). A second model     |
| > 2 Growth   [~]  | +---------+----+-----+---------+  | gave the same result (Extended  |
|   3 Model    [ ]  | | d            | e (!)         |  | Data Fig. 3)^12,13.             |
| Discussion        | +--------------+---------------+  |  ^ point at a chip: box b shows |
| Methods           | Panels: [a][b][c][d][e (!)]  [+]  | ------------------------------- |
| Extended Data (6) | --------------------------------- | LEGEND  [Fig. 2] [ED 3] [ED 4]  |
| Supplementary (9) | SUPPORTING ITEMS             [+]  | Fig. 2. X drives tumour growth. |
| Tables (3)        | [ED 3   ] [ED 4   ] [Suppl. 7]    | a, Tumour volume over 21 d      |
| References (58)   |  cited 2x  cited 1x  NOT CITED    | (n = 8 mice per group). b, ...  |
| Export            | [ED 8   ] cited here (parent 1)   | e, (!) no text for this panel   |
|                   | Source: fig2.R (current)          |                                 |
+-------------------+-----------------------------------+---------------------------------+
  Problems: 2  |  Saved 3 s ago  |  Last milestone: "Sent to PI" (2 days ago)
```

- Drag the pane borders to change their size. "Swap" moves the text to the left side.
- The supporting strip shows two groups:
  1. Items with this figure as `parent`.
  2. Items that the text of this Result cites, with a "cited here" mark. A "Set parent" command attaches such an item to this figure.
- Click a supporting card. It opens in the figure pane, and the legend pane shows its legend. Push Esc to go back.
- Put the pointer on a chip in the text. The application highlights that panel box on the figure.
- Click a panel button (`[b]`). The application highlights each reference to panel b in the text and in the legend.
- Supporting cards show "cited Nx" or "NOT CITED". A panel that has no citation shows a mark.
- Tables use the same pane. A table shows as a grid.

### 3.2 Project Overview

```
+- Overview . X-growth paper ------------------------------------ Nature . Article -+
| NEXT STEP > Fig. 2 legend: panel e has no text.                         [Open]    |
+-----------------------------------------------------------------------------------+
| STORY BOARD   [Figures first | Story first]   Drag a card to change order or kind |
| +--------+  +--------+  +--------+  +--------+  + - - - -+                        |
| | Fig. 1 |  | Fig. 2 |  | Fig. 3 |  | (no    |  : + new  :                        |
| | [img]  |  | [img]  |  | [img]  |  | image) |  + - - - -+                        |
| | X is up|  | Growth |  | Y      |  | Model  |                                    |
| | final  |  | draft  |  | draft  |  | idea   |                                    |
| | 380 w  |  | 412 w  |  | 120 w  |  | 0 w    |                                    |
| | ED 1-2 |  | ED 3-4 |  | S 1    |  |        |                                    |
| +--------+  +--------+  +--------+  +--------+                                    |
| LANES (from profile)  Extended Data 6/10: [ED 5] [ED 6]   Suppl.: [S 1] ... [S 9] |
+--------------------------+---------------------------+----------------------------+
| LIMITS (Nature Article)  | PROBLEMS                  | REFERENCES                 |
| Main text  3,940/4,300   | ERROR ED Fig. 5 not cited | 58 cited, 3 with no DOI    |
| Summary      180/200     | WARN Fig. 3 before Fig. 2 | 1 not in library           |
| Display items  4/6       | WARN Fig. 2e: no legend   | Zotero: connected          |
| Extended Data  6/10      | 1 unknown citation key    | Style: Nature              |
| References    58/~50     | 5 open to-dos             | [Open References]          |
+--------------------------+---------------------------+----------------------------+
| SECTIONS  Abstract [x]  Intro [~] 810 w  Discussion [ ]  Methods [~] 2,100 w      |
| HISTORY   Today +420 words.  Milestones: "Sent to PI" (2 d), "Lab meeting" (9 d)  |
+-----------------------------------------------------------------------------------+
```

- **Figures first or story first.** A card can have a key message before it has an image.
- **Lanes.** The journal profile sets the lanes. The `nature` profile has an Extended Data lane and a Supplementary lane. The `cell` profile has one "S" lane. Drag a figure to a lane to change its kind. The text does not change. Only the labels change. When you move a main figure to a lane, its card stays as a text-only result.
- **Next step** shows the most important open problem. "Open" goes to the exact location.

### 3.3 Section editor (Introduction, Discussion, Methods)

```
+- Methods ----------------------------------------- 2,100 w . Nature . Ctrl+K -+
| OUTLINE            |                                      | IN THIS SECTION   |
| Mice          310  |  Flow cytometry                      | Cited: 6 items    |
| Treatment     280  |  We stained cells with antibodies    | Figures: ED 1, 3  |
| > Flow cytom. 640  |  in Supplementary Table 2 and gated  | Tables: S2        |
| Statistics    190  |  them as in Extended Data Fig. 1a.   | [12] Lee 2021 (Z) |
| Data avail.   (!)  |  The committee approved all work^31. | [31] Kim 2019 (Z) |
| [+ subsection]     |  (one centred column, ~70 chars)     | To-dos: 1         |
+--------------------+--------------------------------------+-------------------+
```

The editor has one centred text column, an outline with word counts and a context panel. `(Z)` opens the item in Zotero. The `cell` profile adds the STAR Methods headings as a template.

### 3.4 Main procedures

1. **Start a project.** Type a title. Select a journal profile. If the Zotero local API is off, the application shows the setting to change.
2. **Add a result.** Click "+ new". Type a title and a key message. Drop an image on the card, or link the file that your script writes.
3. **Insert a reference or a citation.** Type `@`. A list opens with groups: figures and panels (with small images), tables, sections, then literature. On Results pages, figures are first. In the Introduction, literature is first. Type "2b", "growth" or "smith 2020" to filter. Push Enter. Push Shift+Enter to add more panels to the same chip ("Fig. 2b–d"). Shortcuts: Ctrl/Cmd+Shift+F (only figures), Ctrl/Cmd+Shift+C (only literature). The list does not open for `@` in e-mail addresses and in code.
4. **Drag to make a reference.** Drag a panel box or a supporting card into the text. The application adds a chip.
5. **Change the story order.** Drag a card on the board. All labels change. A message shows "7 references changed" and an Undo button.
6. **Update a figure.** Save the file in R, Python or Illustrator. The small image changes. The card shows a message: "Figure changed. Check the panel letters." The panel-order dialog opens only when you change the panel list.
7. **Delete a figure.** The application shows the number of references to it. The figure goes to the project trash. Each broken chip has a "Restore" command.
8. **Save a milestone.** Push Ctrl/Cmd+Shift+S. Type a name ("Sent to PI"). Later, you can compare or restore it.
9. **Change the journal.** Select a different profile. Labels, section order, citation style and limits change. No text file changes.
10. **Import a Word draft.** Select a .docx file. The application makes sections, keeps the Zotero citations and marks plain "Fig. 2b" text as a problem with a "Convert to reference" command.

---

## 4. Data model and project folder

```
x-growth-paper/
|- panelscribe.yaml          # format_version, project_id (UUID), title, authors,
|                            #   profile, section order, story order
|- sections/                 # abstract.md introduction.md discussion.md methods.md statements.md
|- results/                  # one file for each Results sub-chapter, named by ID (no number)
|   |- x-up.md               #   front matter: id, title, figures, status, key message
|   +- growth.md
|- figures/
|   |- growth/               # figure.yaml, legend.md, growth.pdf (or a link)
|   +- growth-model2/        # kind: extended, parent: growth
|- tables/cohort/            # table.yaml, table.csv, legend.md
|- supplement/               # notes.md (Supplementary Notes), videos/
|- references/
|   |- references.lock.json  # for each cited key: Zotero item URI + CSL-JSON
|   +- styles/               # CSL files in use
|- notes/comments.yaml       # v1
|- exports/                  # output files; not in git; not in snapshots
+- .panelscribe/
    |- cache/                # CAN BE MADE AGAIN: small images, converted figures, search index
    |- history/              # KEEP: snapshot store (a separate bare git repository)
    +- trash/                # KEEP: deleted figures, tables and sections
```

```yaml
# panelscribe.yaml (part)
format_version: 1
project_id: 7d3f0c2e-...      # key for the recovery log and an external history store
profile: nature
sections: [abstract, introduction, results, discussion, methods, statements]
story: [x-up, growth, model]  # card order; only this file stores the order
```

```yaml
# figures/growth/figure.yaml
id: growth                     # cited as @fig:growth
kind: main                     # main | extended | supplementary
parent: null                   # main figure ID for a supporting figure
file: ../analysis/out/fig2.pdf # a link (live) or a file in this folder
source: { script: ../analysis/fig2.R }   # optional; "script newer than figure" in v1
source_data: [../analysis/out/fig2_source.xlsx]
status: draft                  # idea | draft | final
todo: [{ text: Add n per group, done: false }]
panels:                        # this order gives the letters a, b, c
  - { id: volume, box: [0.02, 0.03, 0.31, 0.46] }  # box: optional, for highlight
  - { id: weight }
  - { id: survival }
```

```markdown
<!-- figures/growth/legend.md -->
# X drives tumour growth.

::: {.panel ref="volume"}
Tumour volume over 21 days (n = 8 mice per group).
:::
```

**Format rules**
- All text is UTF-8 Pandoc Markdown or YAML.
- The JSON Schema sets one fixed order of YAML keys (for example, `id` first). The application writes YAML with the `yaml` Document API. This keeps your YAML comments. Git diffs stay small.
- Only `panelscribe.yaml` stores the order. A change of order does not rename a file.
- IDs are lowercase slugs. They do not change when numbers change. The slug check refuses names that Windows does not accept (`con`, `prn`, `aux`, `nul`, `com1`–`com9`, `lpt1`–`lpt9`).
- An ID rename changes all references in one transaction. The application makes a snapshot first.
- The parser keeps unknown syntax as a raw node. The application never removes text that it cannot show.
- `format_version` controls migrations. Each migration makes a snapshot first.
- From M0, `FORMAT.md` and JSON Schemas describe each file. `FORMAT.md` also gives the canonical Markdown form and the label syntax:
  - Equation: `$$ ... $$ {#eq:model}`
  - Section: `## Imaging {#sec:imaging}`
  - Box: `::: {#box:terms .box}`
  - Supplementary Note: `::: {#note:controls .note}`
- **Figure files.** A figure is a copy in the project or a relative link. "Collect files" copies linked files into the project. The viewer shows PNG, JPEG, SVG and PDF (pdf.js). The Rust backend makes previews of TIFF files. EPS and AI files show "No preview" in the MVP.

**Data safety**
- Autosave starts 1 s after you stop typing, and when the window loses focus.
- Each write goes to a temporary file in the same folder, then fsync, then rename. On macOS and Linux, the application also does fsync on the folder. On Windows, the rename tries again with a delay if an antivirus program or a sync program holds the file.
- A write-ahead recovery log restores unsaved edits after a crash. It is in the application data folder (`<appdata>/projects/<project_id>/recovery.log`). Sync programs do not touch it.
- A file watcher (`notify` 9.0.0) finds changes from git, sync programs or other editors. The watcher ignores the application's own writes (by path and hash, for a short time). If there are no local edits, the application loads the file again. If there are local edits, it shows a merge view. It also finds "conflicted copy" files from cloud sync and shows them as a problem.
- Delete moves items to `.panelscribe/trash/`.

**History store (snapshots and milestones)**
| Rule | Detail |
|---|---|
| Separate store | A bare git repository in `.panelscribe/history/`. The project folder is its work tree. Crate: `gix` 0.91.0 or `git2` 0.21.0. The application never reads or writes your own `.git` folder. |
| Not a cache | "Clear cache" changes only `.panelscribe/cache/`. If you use git, the application adds `.panelscribe/` to your `.gitignore`. |
| When | After each 10 minutes of editing. Before each export, import, migration and large rewrite. For each named milestone. |
| Linked figures | A linked file is outside the work tree. So at each snapshot, the application writes each linked file into the store as a blob. A snapshot manifest records path and hash. A restore writes the old file to a restore folder. It never writes over the output of your script. |
| Large files | Git stores an unchanged file only one time. A file larger than 50 MB (setting) causes a warning. You can keep such a file by hash only. Then a restore cannot bring it back, and the application tells you this. |
| Retention | Milestones stay. Automatic snapshots: all for 1 day, then one each hour for 1 week, then one each day. Then git gc runs. Settings shows the store size. |
| Cloud folders | The application checks the folder path for Dropbox, OneDrive, iCloud Drive and Google Drive. If the project is in such a folder, it offers to keep the history in `<appdata>/projects/<project_id>/history/`. Sync programs can damage a git store. |

---

## 5. Cross-reference system

**Storage syntax.** References use Pandoc citation syntax with reserved prefixes. Pandoc 3.1.3 reads `[@fig:growth.volume; @fig:growth.survival]` as two citation keys (tested). Pandoc also reads `@fig:growth-model2` and a reference at the end of a sentence (`@fig:growth.`) correctly (tested). The ID has no kind and no number. Thus a move from main to ED changes no text. Square brackets put the label in parentheses.

| You write | Stored text | Nature | Cell (some details UNVERIFIED; you can edit them) |
|---|---|---|---|
| Figure | `@fig:growth` | Fig. 2 | Figure 2 |
| Panel in brackets | `[@fig:growth.volume]` | (Fig. 2a) | (Figure 2A) |
| Panel range | `[@fig:growth.volume; @fig:growth.weight; @fig:growth.survival]` | (Fig. 2a–c) | (Figure 2A–2C) |
| Mixed kinds | `[@fig:growth.survival; @fig:growth-model2]` | (Fig. 2c and Extended Data Fig. 3) | (Figure 2C and Figure S3) |
| Other items | `@tab:cohort`, `@eq:model`, `@sec:imaging`, `@box:terms`, `@note:controls`, `@vid:tracking` | Table 1, equation (1), Methods, Box 1, Supplementary Note 1, Supplementary Video 1 | similar |

**Reserved prefixes.** `fig:`, `tab:`, `eq:`, `sec:`, `box:`, `note:` and `vid:`. If a Zotero key starts with one of these prefixes, the application shows a warning. It then gives that item a different key in the lock file.

**Mixed groups.** The resolver divides a group such as `[@fig:growth; @smith2020]` into runs, in source order.
1. Adjacent reference items make one label group. The profile sets how they join.
2. Adjacent literature items make one citeproc cluster.
3. The profile sets the join between the runs. Author-date styles give "(Fig. 2; Smith et al., 2020)". Numeric superscript styles give "(Fig. 2)" and then the superscript number.
4. A page locator on a reference item is an error. The error has a quick fix.

**Numbering rules** (one pure TypeScript resolver)
- **Label streams.** The profile maps kinds to label streams. Each stream has one counter.
  - `nature`: stream "Fig." (main), stream "Extended Data Fig." (extended), stream "Supplementary Fig." (supplementary).
  - `cell`, `science`, `plos`, `preprint`: stream "Figure" (main) and one stream "S" for `[extended, supplementary]`. Thus 2 ED figures and 2 Supplementary figures become S1 to S4, with no duplicate labels.
  - Tables use the same method (`tab`, `xtab`, `stab`). Equations, boxes, notes and videos have their own counters.
- **Main figures follow the story order** on the board. Thus the number on the card is the number in the text. A check gives a warning when the first citations are not in order. It offers "Change board order to agree with the text". A profile can select `main_numbering: first_citation`.
- **Supporting figures** follow the profile mode:
  - `flat`: by first citation (Nature ED, Cell "Figure S1").
  - `grouped`: by parent order.
  - `nested`: eLife "Figure 1—figure supplement 1" (v1).
- The profile sets the reading order for "first citation". Nature: main text, main legends, Methods, ED legends.
- The profile sets the panel letter case, bold text, list joiner ("2b,c" or "2B and 2C"), range joiner (en dash), plural ("Figs.") and the form at the start of a sentence ("Figure 2").

**Panel identity.** Each panel has a stable ID. The default IDs are `p1`, `p2`. You can rename them, for example to `volume`. The letter comes from the order in `figure.yaml`. The image also has letters in it. When you change the panel list, the application shows a dialog: "Make sure that the letters in the image agree: a = volume, b = weight …". You confirm or correct the order. The application uses letters to find panels only for old text, for example "Fig. 2b" in an imported .docx file.

**Live renumbering.** The resolver is a pure function: (project index, profile) → label map. It runs after each change of structure. Chips are atomic editor nodes. Thus a text edit cannot break a reference. Files do not store numbers. Thus a renumber writes nothing to the disk. Target: less than 100 ms on the performance test project.

**Broken references**
- An unknown ID shows a red chip `??fig:old` with quick fixes: similar IDs, or remove.
- A reference to a figure in the trash has a "Restore" command.
- The Problems list shows figures and panels with no citation, and legend panels with no text.
- The export check stops on broken references. A setting allows "??" in the output, with a warning.

---

## 6. Zotero connection and citation rendering

**Identity.** The identity of a citation is the Zotero item URI, not the key. `references.lock.json` maps each key to its URI and to a CSL-JSON copy. Thus the paper shows correctly offline and on the computer of a co-author. If a key changes in Zotero, the application finds the item by its URI. It then offers to change the key in the text.

**Data sources**
| Source | Stage | Use |
|---|---|---|
| Zotero local API (Zotero 7 and later) | MVP | Search, CSL-JSON, keys, group libraries |
| Better BibTeX (BBT), optional | MVP | The Zotero item picker (CAYW), "open PDF at page" |
| File watch: `.bib`, CSL-JSON, BBT auto-export | MVP | Users with no Zotero; fallback |
| Lock file | MVP, always | Offline rendering |
| Zotero 10 write access (after `/api/local/authorize`) | v1 | Add by DOI, write a key back. Never DELETE |
| Zotero Web API (key in the OS keychain, `keyring` 4.2.0) | v1 | Group libraries when Zotero is closed. Tests with recorded responses only |
| `zotero.sqlite` | never | Zotero locks the file. The schema is internal |

**Local API details** (the research step read the Zotero source, tags 7.0.32 to 10.0.10)
- Only the Rust backend calls Zotero. Zotero refuses requests with a `Mozilla/` User-Agent or with an `Origin` header. Thus a WebView cannot call Zotero.
- **Detection in two steps:**
  1. `GET /connector/ping`. No answer: "Zotero is not open." HTTP 200: Zotero runs.
  2. `GET /api/users/0/items/top?limit=1`. HTTP 403: the application shows the setup guide (Zotero Settings → Advanced → "Allow other applications on this computer to communicate with Zotero"). HTTP 200: connected.
- **Picker index.** `GET /api/users/0/items/top?format=json&include=data`. This gives the citation keys. Group libraries: `/api/users/0/groups`, then `/api/groups/<id>/items/top` with the same query.
- **CSL-JSON** only for cited items: `itemKey=` in batches. The lock file keeps the result. (Per-item export can be slow on a large library: UNVERIFIED. The M6 performance test uses a recorded 10,000-item response.)
- **Keys.**
  1. Zotero 8 and later: `data.citationKey` (native field).
  2. Zotero 7: the "Citation Key:" line in the `extra` field. If BBT is present, the JSON-RPC method `item.citationkey`.
  3. If no source gives a key, the application makes a stable key (author, year, suffix) and stores it in the lock file.
- **Change detection.** Zotero 10: send `If-Modified-Since-Version` (304 means no change). Zotero 7 to 9: request `sort=dateModified&direction=desc&limit=50`. The application asks when the window gets focus and when the picker opens.
- **BBT.** Detection: `/better-bibtex/cayw?probe=1`. Picker: `cayw?format=json`.

**Rendering**
- The citation engine is citeproc-js (npm `citeproc` 2.5.0), the same engine as Zotero. It runs in a Web Worker in the application and in Node in the CLI.
- The application sends citations in the profile reading order across all parts. Thus numeric styles give correct numbers. It calls `rebuildProcessorState` when a project opens and `processCitationCluster` while you type.
- **Output for export.** A custom citeproc-js output format writes Pandoc AST JSON (Superscript, Emph, Strong, SmallCaps, Link). The bibliography is one Div with one entry for each item. It uses a "Bibliography" style from `reference.docx` (hanging indent, numbers). Thus superscript numbers and italic journal names stay correct in DOCX and PDF.
- The preview and the export use the same engine. A parity test checks that they agree. The "Pandoc bundle" output keeps `[@key]` for `pandoc --citeproc`. Thus you are not locked in.
- **Bibliography:** one list or split lists. The Nature "Methods references" continue the numbers. References that only ED items cite go at the end.
- **Styles:** about 15 bundled CSL files with CC BY-SA 3.0 attribution: `nature`, `cell`, `science`, `pnas`, `elife`, `plos`, `apa`, `ieee`, `nlm-citation-sequence` (NLM/Vancouver; there is no `vancouver.csl`) and the dependent style `nature-communications`. You can add any `.csl` file (MVP). A style browser that downloads from the CSL GitHub repository comes in v1. A style change shows the new citations immediately.

**Missing items**
- An unknown key has a red underline with the commands "Search Zotero", "Select a different item" and "Remove". "Add by DOI" comes in v1.
- An item that you deleted in Zotero still shows from the lock file, with a "Not in library" mark.

---

## 7. Export and journal profiles

| Format | Method | Stage |
|---|---|---|
| DOCX (manuscript) | pandoc + profile `reference.docx`: styles, spacing, line numbers. Pandoc copies `w:sectPr` with `w:lnNumType` from the reference file (tested with 3.1.3; test again with 3.14) | MVP |
| PDF (manuscript) | pandoc `-t typst` + profile `template.typ` + Typst CLI. Line numbers through `par.line` | MVP |
| Supplementary Information document (DOCX and PDF) | Same pipeline, profile SI template: title page, Supplementary Notes, Supplementary figures with legends, Supplementary Tables, SI-only references | MVP |
| HTML, one file | pandoc `--embed-resources`, for co-authors who only read | MVP |
| Pandoc bundle | Resolved Markdown, CSL-JSON, CSL file, figures | MVP |
| Large Supplementary Tables | Separate `.xlsx` or `.csv` files | MVP |
| DOCX with live Zotero fields | Raw OpenXML fields inside the normal pandoc DOCX output | v1 |
| LaTeX zip (Overleaf); JATS; Quarto project | pandoc | v1; later |

**Pipeline.**
1. Assemble: profile order → one Pandoc document.
2. Resolve: our resolver. No pandoc-crossref, because it has no journal counters.
3. Cite: citeproc-js → Pandoc AST.
4. Prepare figures: convert figure files for each output format (see below).
5. Render: pandoc, Typst.
6. Post-process: DOCX XML (page breaks, line-number restart).
7. Package.

All steps except Render are in the pure TypeScript core. Thus the headless CLI does the full export.

**Prepare figures.** Word cannot show a PDF image inside a DOCX file (tested with pandoc 3.1.3: the figure is broken). Typst cannot read TIFF. Most browsers cannot show TIFF.
- The step makes PNG copies at the profile dpi: PDF and EPS to PNG for DOCX and HTML; TIFF to PNG for Typst and HTML.
- To convert PDF to PNG with no new dependency, the step compiles a one-image Typst file (`page(width: auto, height: auto, margin: 0pt)`) with `typst compile --format png --ppi <dpi>`. The image quality of this method is UNVERIFIED. M7 tests it.
- The cache folder keeps the copies. The submission package uses the original files.
- Tables: pandoc pipe or grid tables in DOCX and Typst. `reference.docx` has a table style for each profile.

**Pinned sidecars: pandoc 3.14 and Typst 0.15.1, the same versions in the container, in CI and in the application**
- **Reason.** A failure is confirmed: the output of pandoc 3.1.3 `-s -t typst` does not compile with Typst 0.15.1 ("font fallback list must not be empty"). The same document compiles with pandoc 3.14.
- **Release files** (HTTP 200 on 2026-12-13): pandoc 3.14 for Linux amd64 and arm64, Windows x86_64, macOS x86_64 and arm64. Typst 0.15.1 for Linux (musl), macOS x86_64 and aarch64, Windows x86_64 and aarch64. I found no pandoc file for Windows arm64 (UNVERIFIED).
- **Delivery.** The installer contains both binaries (default). Tauri `bundle.externalBin` needs one binary for each target triple, for example `panelscribe-pandoc-aarch64-apple-darwin`. Option: download at the first export, check SHA-256, keep in the application data folder.
- **System pandoc.** The application uses it only if `pandoc --version` gives the pinned version.
- **Size.** The pandoc 3.14 Linux binary is approximately 170 MB unpacked. M0 measures the installer sizes. The plan then gives the measured sizes.
- **Fonts.** Each `template.typ` sets a list of fonts. The application contains open fonts. It starts Typst with `--ignore-system-fonts` and `--font-path` (option confirmed in typst-cli 0.15.1). Thus the PDF is the same on all systems.
- **Licences.** Pandoc is GPL-2.0-or-later. The application contains the unmodified pandoc program as a separate program. The only addition is a code signature. The application contains the COPYING file and the matching source archive. Typst is Apache-2.0. This is not legal advice.

**Live Zotero fields in DOCX (v1).** The assembler writes each citation as a raw OpenXML field inside the Pandoc document: `fldChar begin` / `instrText ADDIN ZOTERO_ITEM CSL_CITATION {json}` / `separate` / rendered text / `end`. BBT `zotero.lua` uses the same method. A test with pandoc 3.1.3 wrote such a field and read it back correctly. No separate DOCX writer is necessary.
- The field text is the rendered citation. Thus the file reads correctly before a Zotero "Refresh".
- Document preferences (`ZOTERO_PREF_n`) go into `docProps/custom.xml` through pandoc metadata. The effect in Word is UNVERIFIED.
- The bibliography field (`ADDIN ZOTERO_BIBL …`) in DOCX is UNVERIFIED.
- Test: open the file in Word, click Zotero "Refresh", and make sure that citations stay live (on your computer).

**.docx import.**
- **MVP (basic):** pandoc `-f docx+citations`. A test showed that pandoc 3.1.3 converts a `ZOTERO_ITEM CSL_CITATION` field into a citation with its item data. The importer maps the item URIs to lock-file entries. It keeps headings and paragraphs. Plain "Fig. 2b" text stays plain text and shows a "Convert to reference" problem.
- **v1 (full):** a remap dialog for figure references, and import of tracked changes and comments.

**Word round trip (v1, immediately after the MVP).** Pandoc changes spans with the classes `insertion`, `deletion`, `comment-start` and `comment-end` into Word tracked changes and comments. `--track-changes=all` reads them back (tested with 3.1.3; test again with 3.14). The docx reader drops block bookmarks. Thus the Rust backend reads them from `word/document.xml`. A three-way compare (export snapshot, returned DOCX, current text) changes each co-author edit into a suggestion. The application never writes over your text without a message.

**Journal profiles.** A profile is a folder: `profile.yaml`, `reference.docx`, `template.typ` with fonts, a CSL ID and an optional `checks.yaml`. A profile can use `extends:` to start from a different profile.
- Keys: `meta` (source URLs and a `last_checked` date that the application shows), `article_types` and limits, `structure` (section order, legend position, single or split references), `streams` and `counters` (labels, supporting mode, panel style), `citation`, `output` (file-name patterns), `figure_specs`, `stages` (first or final submission).
- You can copy and edit each profile.
- **MVP:** `nature` (Fig. 1a, Extended Data Fig. 1, split references, ED maximum 10), `cell` (Figure 1A, Figure S1, STAR Methods headings), `generic`. These three profiles cover both types of supporting labels.
- **v1:** `nature-communications`, `science`, `plos`, `elife` (nested), `preprint`. I build your target journal first. Some journal values are UNVERIFIED. Thus each profile shows its sources.

**Export check (preflight).** Limits (words, display items, ED count, references). Each figure and panel has a citation, in order. Legend panels agree with figure panels. No unknown keys. Required statements are present.

**Submission package (v1).** One zip file: DOCX and PDF, figure files with the journal names (`Fig1.tif`, `S2_Fig.pdf`), ED files, the SI document, a cover-letter draft and an HTML preflight report.

---

## 8. Extra features

| Feature | Stage | Reason |
|---|---|---|
| Board, Figure Workspace, panel references, live renumbering, lanes from profile streams | MVP | The core request |
| Tables: CSV/Markdown import, grid view, legend, references | MVP | Most papers have a Table 1 or Supplementary Tables |
| Live figure files (file watch, update in less than 2 s) | MVP | Figures agree with the latest analysis |
| Overview: next step, limits, problems; key message, status and to-dos for each card | MVP | The project overview |
| Legend and reference check: each panel has a description and a citation, in order | MVP | Finds errors before the reviewers do |
| Milestones with compare and restore | MVP | No more "final_v7.docx" |
| Spell check with one engine on all systems (`spellbook` 0.4.2 + Hunspell dictionaries) | MVP | WKWebView spell check possibly does not operate (UNVERIFIED) |
| Basic .docx import with Zotero citations | MVP | Most papers start as a Word draft |
| SI document export | MVP | Journals need it at the first submission |
| HTML export; headless CLI (`validate`, `export`) | MVP | Low cost; the CLI makes CI and tests possible |
| Dark mode, focus mode, command palette, open at last paragraph | MVP | Comfort and speed |
| Word exchange: live-field DOCX, full import, tracked changes and comments | v1 | Labs do not change tools without it |
| Comments and suggestion mode | v1 | Tasks in context |
| Revision view: reviewer points linked to edits, response letter with locations, marked-up diff | v1 | Revision is the most difficult round |
| Read-through mode; figure history ("Fig. 3 in May") | v1 | See the paper as a reviewer sees it |
| "Script newer than figure" mark | v1 | Figures agree with the data |
| Figure check (dpi, colour mode, colour-blind preview); reference check (duplicate DOIs, missing data, Crossref retractions); add by DOI | v1 | Fewer questions from production; clean reference list |
| Authors, CRediT, funding; reporting checklists (ARRIVE 2.0, CONSORT 2025); abbreviations | v1 | Less repeated text, fewer missing items |
| Lab-meeting slides from figures and key messages | v1 | Use the project for talks |
| Statistics check (n, test, p); optional AI help (your own key or a local model, off by default); thesis mode | later | Useful, not core |
| Optional plain-language check of your own text (uses the ASD-STE100 checker from Section 9) | later | Low cost, because the checker exists |
| Real-time co-editing | not planned | Does not agree with offline plain files |

---

## 9. Text standard: ASD-STE100 for all application text

**Scope.** These items use ASD-STE100:
- Menus, buttons, labels, tooltips, status text, empty-screen text.
- Messages, warnings, errors, problem descriptions and quick-fix names.
- Onboarding, in-app help, the user guide, release notes.
- CLI output and CLI help.
- Text that the application writes into documents: preflight report, response-letter template, cover-letter draft, SI title page.
- Code comments, commit messages and repository documentation.

**Not in scope.** Your manuscript text. The application does not change it.

**Rules for application text**
- A procedural sentence has a maximum of 20 words. A descriptive sentence has a maximum of 25 words.
- One instruction in each sentence. Use the imperative: "Start Zotero."
- Use the active voice.
- Use one word for one meaning. A glossary in the repository (`docs/glossary.md`) gives the approved project terms: Result, figure, panel, Extended Data, supplementary, legend, reference, citation, milestone, profile.
- Technical names (Zotero, DOCX, CSL, Better BibTeX) are permitted as technical names.
- No marketing words. No jokes. No filler text. No exclamation marks.
- Error messages have two parts: what occurred, then what to do.

| Not permitted | ASD-STE100 |
|---|---|
| "Oops! Something went wrong while talking to Zotero." | "Zotero did not answer. Start Zotero." |
| "Seamlessly sync your references with one click!" | "Get the references from Zotero." |
| "Are you sure you want to delete this figure?" | "Delete Figure 2? 4 references use it." |
| "It looks like the local API might be disabled." | "The Zotero local API is off. Open Zotero Settings, then Advanced. Select 'Allow other applications'." |

**How the build keeps this rule**
1. All text is in the catalog files `ui-text/en/common.json`, `en/app.json` and `en/cli.json`. Components use keys. A lint rule refuses literal text in components.
2. A CI check tests each string: sentence length, a list of words that are not permitted (for example "utilize", "via", "leverage", "seamless", "simply", "oops", "please note"), passive-voice patterns, exclamation marks.
3. You review new strings at each milestone demo.
4. ASD gives the ASD-STE100 specification free of charge on request (UNVERIFIED). Its licence possibly does not permit a copy of the dictionary in the application (UNVERIFIED). Thus the check uses our own word lists.

---

## 10. Technology and architecture

| Layer | Choice | Reason |
|---|---|---|
| Shell | Tauri 2 (`tauri` 2.13.1); plugins dialog, updater, single-instance, window-state | Small installers, low memory, official CI action |
| UI | React + TypeScript + Vite (M0 pins the versions) | Tiptap has React bindings |
| Editor | Tiptap v3 (3.35.2) on ProseMirror, MIT parts only | Typed inline atoms for references and citations |
| Markdown | `remark-parse` 11, `remark-stringify` 11, `remark-math` 6, own micromark extensions, own mdast ↔ ProseMirror mapper | Full control of the round trip, with tests |
| Math, PDF view | KaTeX 0.19.1; `pdfjs-dist` 6.5.438 | Stable, offline |
| Citations | `citeproc` 2.5.0; `@citation-js/core` 0.9.0 for BibTeX | The Zotero engine |
| Backend | Rust: `notify` 9.0.0 + `notify-debouncer-full` 0.8.0, `gix` 0.91.0 or `git2` 0.21.0, `spellbook` 0.4.2, `image`, Zotero HTTP client | Speed. Zotero accepts only calls that do not come from a browser |
| Sidecars | pandoc 3.14, Typst CLI 0.15.1 | Good DOCX writer; fast PDF |

```
packages/core   pure TypeScript: no DOM, no Tauri. Runs in the WebView AND in Node.
                model + schemas | Markdown <-> mdast <-> ProseMirror JSON | resolver
                profiles | checks | export assembler | citation service | Storage
                and Runner interfaces | ui-text catalog + ASD-STE100 checker
   |                         |                              |
apps/desktop (WebView)    packages/cli (Node)             tests (Vitest, Node)
React UI, Tiptap,         panelscribe validate            goldens, fixtures,
citation Web Worker,      panelscribe export --profile    performance project
platform adapter          (Node fs + child_process)
   |  typed commands and events (IPC)
crates/backend (Rust, no Tauri dependency, so `cargo test` runs alone)
   store + atomic writes | recovery log | watcher | history store | trash
   Zotero/BBT client | small images | spell check | sidecar runner -> pandoc, typst
```

The platform adapter isolates Tauri. Thus Playwright tests run in a normal browser with a mock adapter. If WebKitGTK has problems on Linux, a change to Electron does not change the editor.

**Security** (projects come from co-authors, for example through Dropbox)
- A strict Content Security Policy. No inline script.
- Raw nodes show as plain text, never as live HTML.
- SVG figures show only through `<img>`.
- The frontend has no access to the shell plugin and no access to the fs plugin. Only Rust commands start sidecars, with fixed argument lists. All file access is in the Rust store, inside the project folder.
- Minimal Tauri capability files.
- An e2e test opens a project with `<script>` in Markdown and in SVG. No script runs.

**Licence scan.** npm metadata for `citeproc` says "CPAL-1.0 OR AGPL-1.0". The LICENSE file says CPAL 1.0 or later, or AGPL v3 or later. M0 adds a scanner override that cites the LICENSE text.

---

## 11. Build, packages, signing, update and tests

- **CI:** GitHub Actions with `tauri-apps/tauri-action@v1`. Matrix: `macos-latest` (aarch64, x86_64), `ubuntu-22.04` (`libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf`), `windows-latest`. CI downloads the pinned sidecars and checks SHA-256.
- **Packages:** macOS `.dmg`. Windows `.msi`, NSIS `.exe` and a portable zip. Linux AppImage, `.deb`, `.rpm`. Flatpak comes later.
- **Signing:** alpha builds have no signature. macOS notarization needs an Apple Developer account (99 USD each year). Windows needs an OV certificate or Azure signing. Keys are only in GitHub secrets.
- **Sidecars and OS security** (all UNVERIFIED; M9 tests them):
  - macOS: notarization needs a signature with the hardened runtime on each executable in the `.app`. CI signs both sidecars. I check if Tauri signs `externalBin` files automatically. A downloaded sidecar can cause Gatekeeper checks. Thus the installer contains the sidecars (default). A clean macOS CI runner does an export after installation.
  - Windows: SmartScreen rates the installer. Smart App Control blocks applications with no signature. CI signs the installer and both sidecar `.exe` files with the same certificate.
- **Update:** `tauri-plugin-updater` 2.14.1 with mandatory signatures (`createUpdaterArtifacts: true`). AppImage, macOS, MSI and NSIS update in place. `.deb` and `.rpm` show "Update available" with a link.
- **Linux GPU:** on NVIDIA, the application sets `WEBKIT_DISABLE_DMABUF_RENDERER=1` and `__NV_DISABLE_EXPLICIT_SYNC=1` at start. A "safe rendering" setting is also available.

**Tests**
| Type | What |
|---|---|
| Unit | Vitest and `cargo test`. Resolver fixtures for `nature`, `cell`, `generic`: labels, ranges, mixed groups, order, key collisions, label streams (2 ED + 2 Supplementary under `cell` give S1–S4; back to `nature` gives ED 1–2 and Supplementary Fig. 1–2) |
| Round trip | (a) Semantic: parse(write(parse(x))) gives the same tree as parse(x). (b) Canonical: write(parse(c)) == c for canonical files. 100+ golden fixtures. Property tests |
| Durability | Stop the process during writes. No half-written file. The recovery log restores the edits. A restore gives byte-identical files. A linked figure changes, then a milestone restore shows the old image. Windows reserved names. Rename retry |
| Zotero contract | Mock server: Zotero not open; ping 200 + API 403; API 200; 304 not changed; Zotero 7 keys in `extra`; BBT present; BBT not present; key collision; recorded 10,000-item library |
| Golden export | Pinned pandoc 3.14 and Typst 0.15.1 only. Unzip DOCX, normalize the XML, check styles, `lnNumType`, order, labels, split references. A Nature citation is a superscript run in `document.xml`. A PDF figure in DOCX is a PNG. A TIFF figure compiles in the PDF. `@tab:cohort` is "Table 1" in DOCX, PDF and preview. Compile PDF, extract text, check labels. Parity: preview labels = export labels |
| Security | A project with `<script>` in Markdown and SVG runs no script |
| Text standard | ASD-STE100 check on the `ui-text/en/*.json` catalog, CLI text and generated documents |
| e2e | Playwright on the browser build with the mock adapter: Chromium in the container, WebKit in CI. Screenshot tests of the 3 main screens |
| Native smoke test | Each OS in CI: install, open the sample project, export. `tauri-driver` supports only Linux and Windows. Thus macOS gets a manual checklist |
| Performance | Test project: 100 figures (12 main, 10 ED, 78 Supplementary), 300 references. Typing less than 16 ms, open less than 2 s, renumber less than 100 ms |
| Manual (U) | Zotero 7, 8 and 10; Word "Refresh"; macOS and Windows installation |

---

## 12. Milestones

**C** = I build and verify it in the Linux container. **CI** = GitHub Actions. **U** = your computer.

In the container, I download pandoc 3.14 (Linux archive, HTTP 200) and Typst 0.15.1 and check SHA-256. I do not use the system pandoc 3.1.3 for golden files. A full Tauri build in the container needs the WebKitGTK development packages. It is UNVERIFIED if they install there. If they do not, CI builds the desktop application.

Each milestone ends with a demo build (browser build and CI installers) and a short demo procedure.

| M | Scope | Acceptance criteria | Verify |
|---|---|---|---|
| M0 Skeleton | Monorepo (`packages/core`, `packages/cli`, `apps/desktop`, `crates/backend`), platform adapter, `FORMAT.md` (canonical form, label syntax, supported Pandoc subset), JSON Schemas, sidecar download script, CI matrix, `ui-text` catalog + ASD-STE100 check, licence scan, CSP and capability files | Lint and unit tests pass. Browser build opens. CI makes installers with no signature for 3 OS. Installer sizes are measured | C, CI |
| M1 Project store | Atomic writes, recovery log, watcher (ignores own writes), history store with linked-file blobs and retention, trash, migration frame, cloud-folder check, Windows name check | Stop-during-write test passes. An external edit shows in less than 1 s. Restore is byte-identical. Restore of a linked figure gives the old image. `.git` is never touched | C |
| M2a Markdown mapper | Citations, references, inline and display math, raw nodes, footnotes, pipe tables | Semantic and canonical round-trip tests pass on 100+ fixtures | C |
| M2b Markdown mapper | Fenced divs (panels, boxes, notes), bracketed spans, heading and math attributes, comment anchors | Same tests, extended fixtures | C |
| M3 Editor | Section editor, outline, word counts, `@` picker frame, autosave, spell check, command palette, dark and focus mode, open at last paragraph, security rules | Playwright: type, insert, undo, load again with no loss. Spell check ignores atoms. Script-injection test passes | C |
| M4 Figures and tables | Viewer, panels and boxes, legend editor, supporting strip ("parent" and "cited here"), figure tabs, board with lanes, figures first and story first, live update, tables (import, grid, legend) | Workspace e2e passes. A changed file shows in less than 2 s. Lane drag changes kind, not text | C |
| M5 Cross-references | Resolver, label streams, counters, ranges, mixed groups, profiles `nature`/`cell`/`generic`, broken references, ID rename, panel-order dialog, "N references changed" with Undo | Resolver fixtures pass (with the stream fixture). Board order change updates all chips. Renumber less than 100 ms on the performance project | C |
| M6 Zotero | Two-step detection, local API, Zotero 7 and 8 keys, BBT detection and CAYW, file watch, lock file, citeproc worker, styles, bibliography, missing items | Contract tests pass. The project shows offline from the lock file. Your Zotero checklist passes | C, U |
| M7 Export + CLI | Assembler, citeproc → Pandoc AST, Prepare figures, DOCX, PDF, HTML, SI document, Pandoc bundle, tables, split references, fonts, preflight, `panelscribe validate` and `export` | Golden tests pass with pandoc 3.14 and Typst 0.15.1 in C and CI. Parity test passes. Export smoke test on 3 OS | C, CI |
| M8 Overview + import | Dashboard, next step, limits, problems, milestone timeline with compare and restore, onboarding, sample paper, basic .docx import | Dashboard values agree with fixture values. e2e: milestone, edit, restore. Import fixture keeps Zotero citations. Open 100 figures in less than 2 s | C |
| **M9 MVP 0.1** | Sidecars for each target triple, signing hooks, updater, safe start after a crash, keyboard access, user guide (ASD-STE100), portable zip, AppImage | CI release with update test. Export on a clean runner on 3 OS. You install on macOS and Windows | CI, U |
| M10 Word exchange (v1) | Live Zotero fields as raw OpenXML, full .docx import with remap dialog, tracked changes and comments import with three-way compare | Import fixtures pass (C). Word "Refresh" keeps citations live (U) | C, U |
| M11 Revision (v1) | Comments, suggestion mode, revision view, marked-up diff, read-through mode, figure history | A fixture revision gives a letter with correct locations | C |
| M12 Submission (v1) | More profiles, figure checks, package builder, reference check, add by DOI, Web API (recorded responses), checklists, slides | Golden tests for each profile. Package agrees with profile file-name patterns | C, CI |

MVP = M0 to M9.

---

## 13. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Markdown mapper: the micromark extensions for Pandoc syntax are the largest technical risk | Split into M2a and M2b. Fixed list of supported syntax. Raw nodes for all other syntax. Semantic and canonical tests |
| Text loss in the round trip | Own mapper, raw nodes, golden and property tests, snapshot before the first save of a file that you edited outside the application |
| pandoc and Typst versions do not agree (confirmed failure with 3.1.3) | One pinned pair in all locations. System pandoc only with the same version. Golden PDF tests |
| Figure conversion quality through Typst (UNVERIFIED) | Test in M7. Fallback: a Rust PDF rasterizer crate |
| A shared project contains harmful HTML or SVG | CSP, raw nodes as text, SVG only through `<img>`, no shell or fs access from the frontend |
| A sync program damages the history store, or the store becomes too large | Application data location for cloud folders. "Conflicted copy" detection. Retention rule. Size warning and a hash-only option with a label |
| Letters in the image and the panel order do not agree | Panel-order dialog; legend check |
| Sidecar signing, Gatekeeper, SmartScreen (UNVERIFIED) | Installer contains and signs the sidecars. Export test on a clean runner |
| WebKitGTK problems on Linux | Start-up settings, safe-rendering setting, WebKit e2e, Electron fallback through the adapter |
| Zotero local API off; Zotero releases every 6–10 weeks | Setup guide, lock-file fallback, feature detection, contract tests recorded again before each release |
| Live Word fields partly UNVERIFIED (bibliography field, preferences) | Test in Word early in M10. Fallback: BBT `zotero.lua` |
| The track-changes library is new (`@handlewithcare/prosemirror-suggest-changes` 0.1.8) | Wrap it. Fallback: own marks on `prosemirror-changeset` |
| citeproc-js licence | Decision D2. The engine is behind an interface |
| Journal rules change; some values UNVERIFIED | Profiles show sources and `last_checked`. You can edit them |
| The container cannot reach zotero.org, crossref.org, doi.org | Recorded responses; manual checks on your computer |
| Scope becomes too large | Fixed list of items that are not in scope. New ideas go to "later". Demo build at each milestone |

---

## 14. Decisions for you

| # | Decision | Recommended default |
|---|---|---|
| D1 | Name and repository | 1. Keep "Panelscribe". Other names: Figscribe, Panelwright. I did no trademark check. 2. Give the GitHub owner and repository name. Default: a new public repository. 3. CI needs the repository to build for macOS and Windows. |
| D2 | Licence | 1. AGPL-3.0-or-later (recommended). It agrees with citeproc-js and Zotero. 2. For MIT or a closed licence: use citeproc-js under CPAL with its attribution notice (legal review necessary). 3. Or use hayagriva (MIT/Apache-2.0) as the citation engine. Its CSL coverage is UNVERIFIED. This is not legal advice. |
| D3 | First journal profiles | `nature`, `cell`, `generic`. Give your field and your next target journal. I build that profile first. |
| D4 | Word co-authors | 1. MVP: plain DOCX and basic .docx import. 2. M10, immediately after the MVP: live Zotero fields and tracked-change import. 3. If your co-authors use only Word, I move live Zotero fields into the MVP. |
| D5 | Figure files | Link to the file that your script writes (live). Use "Collect files" before you send the project. Other option: always copy the file into the project. |
| D6 | Signing and sidecars | Alpha with no signature for you and your lab. The installer contains pandoc and Typst. Buy the Apple and Windows certificates before a wider release. |

**Status of the decisions (2026-12-13).** You approved the defaults for D1 to D6. The repository is `maxpge/panelscribe`.

**Your setup**
| Item | Value | Effect on the plan |
|---|---|---|
| Primary operating system | macOS 26 Tahoe | macOS is the first test platform. CI builds for Apple silicon and Intel. The e2e tests also run in WebKit, because the macOS WebView is WebKit. |
| Zotero | 10.0.8 | M6 tests Zotero 10 first: native `citationKey` field and `If-Modified-Since-Version`. Zotero 7 to 9 support stays, with recorded responses. |
| Better BibTeX | Not used | The application uses only the Zotero 10 local API and its own citation picker. Many items can have an empty `citationKey`. For these items, the application makes a stable key and keeps it in the lock file. In v1, the application can write these keys back to Zotero. The Better BibTeX support stays optional, for other users. |

**Unsigned alpha builds on macOS.** Gatekeeper stops an application with no Apple signature. To open the alpha build: open the application one time, then go to System Settings → Privacy & Security and click "Open Anyway". Decision D6 adds the Apple signature before a wider release.
