# Glossary of project terms

This glossary gives the approved terms for Panelscribe. Use one word for one meaning. Use these terms in the user interface, in the CLI output, in messages, in the documentation and in code comments.

The column "Do not use" gives words with the same meaning. Do not use them for this meaning.

## Manuscript structure

| Term | Meaning | Do not use |
|---|---|---|
| project | One paper in one folder. The folder contains `panelscribe.yaml`. | workspace (for the folder), document |
| project folder | The folder of a project. | directory, workspace |
| manuscript | The text of the paper: title, authors, sections and Results. | document, paper (in messages) |
| section | One part of the manuscript in one file, for example the Introduction or the Methods. | chapter, page |
| Result | One Results sub-chapter and one card on the board. It has a title, a key message, a status and text. Write "Result" with an uppercase R in user text. | finding, claim, story item |
| key message | The one-line statement of a Result. | summary, claim, headline |
| story | The order of the Results on the board. | storyline, flow, sequence |
| board | The screen that shows the Results as cards in story order. | dashboard, canvas, kanban |
| card | One Result on the board. | tile, item (for a card) |
| lane | A row on the board for one kind of supporting figure. The profile sets the lanes. | column, track |
| Workspace | The screen that shows a figure, its supporting items, its Results text and its legend together. Write "Workspace" with an uppercase W. | editor, view (for this screen) |

## Display items

| Term | Meaning | Do not use |
|---|---|---|
| item | A figure, a table, an equation, a box, a Supplementary Note or a Supplementary Video. | element, object, entity |
| figure | A display item with an image file. Its kind is main, extended or supplementary. | image (for the item), plot, graphic |
| main figure | A figure of the kind `main`. | primary figure, key figure |
| Extended Data | The kind `extended`. Write "Extended Data" with uppercase letters. You can use the short form "ED" where space is small. | extended figure, ED figure (in full text) |
| supplementary | The kind `supplementary`. In labels, write "Supplementary" with an uppercase S. | SI figure, appendix figure |
| supporting figure | An Extended Data figure or a Supplementary figure. | secondary figure, child figure |
| parent | The main figure that a supporting figure or table attaches to. | owner, main item |
| kind | The type of a figure or table: main, extended or supplementary. | type, category |
| panel | One part of a figure. It has an ID. Its letter comes from the panel order. | subfigure, part, sub-panel |
| panel letter | The letter of a panel (a, b, c). The application calculates it. | panel number, panel label |
| table | A display item with data in a CSV or Markdown file. | grid, sheet |
| legend | The text that describes a figure or a table: a title and one block for each panel. | caption, description |
| source data | A data file that belongs to a figure. | raw data, data file (for this meaning) |
| status | The work status of a Result, a figure or a table: idea, draft or final. | state, stage, progress |
| to-do item | A task in a Result, a figure or a table. | task, note (for this meaning) |

## References and citations

| Term | Meaning | Do not use |
|---|---|---|
| reference | A link from the text to a project item, for example `@fig:growth`. | cross-reference, link, ref |
| citation | A link from the text to a literature item, for example `[@smith2020]`. | reference (for this meaning), cite |
| citation key | The key of a literature item, for example `smith2020`. | cite key, BibTeX key |
| literature item | One publication in Zotero or in the lock file. | reference (for this meaning), paper |
| References | The section of the manuscript that lists the literature items. The navigator uses this name. Write "References" with an uppercase R. | Bibliography (in user text) |
| lock file | The file `references/references.lock.json`. It keeps the data of each cited literature item. | cache, bibliography file |
| label | The text that the application calculates for an item, for example "Fig. 2" or "Extended Data Fig. 3". | number (for the full text), caption |
| label stream | A group of kinds that share one counter. The profile sets the streams. | series, sequence |
| counter | The number sequence of one label stream, or of equations, boxes, notes or videos. | index, numbering |
| reserved prefix | One of `fig:`, `tab:`, `eq:`, `sec:`, `box:`, `note:`, `vid:`. | namespace, type prefix |
| chip | The element in the editor that shows a reference or a citation. | pill, tag, badge |

## Screen areas

Write the name of a screen area always in the same form. Keep the capitalisation of the column "Term" in a sentence. For example, write "Show or hide the Inspector".

| Term | Meaning | Do not use |
|---|---|---|
| Navigator | The list of sections and item groups at the left side of the window. | sidebar, tree |
| Inspector | The panel at the right side of the window. It shows the problems, the citations and the history. | details pane, info panel |
| command palette | The dialog that lists all commands. It opens with Ctrl+K, or with Cmd+K on macOS. | command bar, `quick open` |
| status bar | The bar at the bottom of the window. It shows the save state and the number of problems. | footer |
| top bar | The bar at the top of the window. It shows the project title, the profile and the Zotero state. | header, toolbar |

## Files, history and export

| Term | Meaning | Do not use |
|---|---|---|
| ID | The stable name of an item, a Result, a panel or a section, for example `growth`. | slug (in user text), key, name |
| profile | A journal profile: labels, limits, order, style and templates. | template, journal style, preset |
| milestone | A named snapshot, for example "Sent to PI". | version, checkpoint, tag |
| snapshot | A saved state of the project in the history store. | backup, commit (in user text), version |
| history store | The store of snapshots in `.panelscribe/history/`. | repository (in user text), archive |
| trash | The folder `.panelscribe/trash/`. Deleted items go there. | recycle bin, bin |
| export | The procedure that makes DOCX, PDF or HTML files from the project. | publish, render, build (in user text) |
| export check | The check before an export: limits, references, legends and statements. | preflight (in user text), validation |
| problem | A finding of a check. A problem is an error or a warning. | issue (in user text), alert, notice |
| error | A problem that stops an export. | failure, fault |
| warning | A problem that does not stop an export. | notice, hint |
| raw node | Markdown text that the application cannot show as formatted text. The application keeps it with no change. | unknown block, unsupported text |
| sidecar | A program that the application contains and starts: pandoc or Typst. | plugin, helper, binary (in user text) |

## Verbs

| Verb | Meaning | Do not use |
|---|---|---|
| select | To mark an item or an option in the user interface. | choose, pick |
| click | To push a mouse button on an element. | press, tap (for a mouse) |
| push | To push a key on the keyboard. | press, hit |
| type | To write text with the keyboard. | enter, input |
| delete | To move an item to the trash. | erase, destroy |
| remove | To take an entry out of a list. The item stays. | delete (for this meaning), drop |
| open | To show a project, a file or a screen. | launch, load (in user text) |
| save | To write changes to the disk. | store, persist |
| check | To examine something against rules. | validate (in user text), verify |
| change | To make something different. | modify, alter, update (for text) |
