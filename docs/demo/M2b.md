# Milestone M2b demo: divs, spans, attributes and comment anchors

This procedure shows the functions of milestone M2b. The steps use the command `panelscribe markdown` of the CLI on the example project `fixtures/projects/minimal` and on a test file. The command reads a Markdown file and writes its canonical form. It does not change the file.

M2b has no screen in the application. The editor (M3) uses the mapper. [M2B-DESIGN.md](../M2B-DESIGN.md) gives the design. [M2a.md](M2a.md) gives the demo of the Markdown mapper.

## 1. Acceptance criteria

| Criterion of M2B-DESIGN.md, Section 2 | Automatic test |
|---|---|
| A11: each new rule ID has one or more fixtures. | `packages/core/test/markdown-fixtures.test.ts` |
| A12: for valid M2b syntax, the parser makes the new node and not a raw node. | `packages/core/test/markdown-fixtures.test.ts` and `packages/core/test/markdown-parse-m2b.test.ts` |
| A13: the generators of the property tests contain the new syntax. | `packages/core/test/markdown-properties.test.ts` |
| A14: the parse time of each new pathological input grows linearly. | `packages/core/test/markdown-performance.test.ts` |
| A15: `listLabels` gives each label in source order. `listCitations` finds the citations in divs, spans and comment text. | `packages/core/test/markdown-labels.test.ts` and `packages/cli/test/markdown.test.ts` |
| The M2a criteria A1 to A10 also apply to the new fixtures, also on the editor path. | `packages/core/test/markdown-roundtrip.test.ts` and `packages/core/test/markdown-prosemirror.test.ts` |

To run all automatic tests, do the steps in [BUILD.md](../BUILD.md). The unit tests do not use the network, and they do not run Pandoc.

## 2. Preparation

1. Go to the root folder of the repository.
2. Run `npm ci`.
3. Run `npm run build`.
4. Make a folder for the test files:

   ```sh
   mkdir -p /tmp/ps-m2b
   ```

## 3. Procedure

### 3.1 Read the panels of a legend

1. Run this command:

   ```sh
   node packages/cli/dist/main.js markdown --check fixtures/projects/minimal/figures/growth/legend.md
   ```

2. Make sure that the output shows these lines:

   ```text
   Citations: 0. Labels: 3. Raw nodes: 0.
   The file fixtures/projects/minimal/figures/growth/legend.md is in canonical form.
   ```

   In M2a, the output was `Citations: 0. Raw nodes: 3.`. Each panel was a raw block `fenced-div`. Now each panel is a `div` node.

3. Run these commands:

   ```sh
   node packages/cli/dist/main.js markdown --check --json fixtures/projects/minimal/figures/growth/legend.md > /tmp/ps-m2b/legend.json
   node -e 'for (const l of JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).labels) console.log(l.source, l.label)' /tmp/ps-m2b/legend.json
   ```

4. Make sure that the output shows the panels in the order of the file:

   ```text
   panel volume
   panel weight
   panel survival
   ```

### 3.2 Read the labels of a section

1. Run this command:

   ```sh
   node packages/cli/dist/main.js markdown --check --json fixtures/projects/minimal/sections/methods.md > /tmp/ps-m2b/methods.json
   node -e 'for (const l of JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).labels) console.log(l.source, l.label)' /tmp/ps-m2b/methods.json
   ```

2. Make sure that the output shows these lines:

   ```text
   heading sec:imaging
   heading sec:model
   equation eq:model
   div box:terms
   ```

3. Open the file `/tmp/ps-m2b/methods.json`. Make sure that the field `rawNodes` is empty (`[]`). In M2a, the heading attributes, the equation label and the box were raw nodes.

### 3.3 Write a file that is not in canonical form

1. Make a test file:

   ```sh
   cat > /tmp/ps-m2b/draft.md <<'EOF'
   # X drives tumour growth.

   :::: {.panel   ref="volume"}
   Tumour volume over 21 days [@smith2020].
   ::::

   ::: {ref=weight .panel}
   Tumour weight at day 21.
   [Is n = 8 correct? See @lee2021.]{.comment-start comment-id="0" author="Ada Example"}The weight[]{.comment-end comment-id="0"} fell by half.
   :::

   ::: {#box:terms .box}
   **Terms.** Tumour volume is the volume of the tumour.
   :::

   ::: {#note:group2 .note}
   The mice of group 2 lived longer.
   :::

   Growth model {#sec:model}
   -------------------------

   $$ V(t) = V_0 e^{kt} $$   {#eq:model}
   EOF
   sha256sum /tmp/ps-m2b/draft.md
   ```

   The file has two panels, a comment, a box, a note with a label, a section label and an equation label.

2. Run this command:

   ```sh
   node packages/cli/dist/main.js markdown --check /tmp/ps-m2b/draft.md
   echo $?
   ```

3. Make sure that the output shows these lines. The exit code is 1.

   ```text
   Citations: 2. Labels: 6. Raw nodes: 0.
   The file /tmp/ps-m2b/draft.md is not in canonical form. Run "panelscribe markdown /tmp/ps-m2b/draft.md" to see the canonical form.
   1
   ```

4. Run this command:

   ```sh
   node packages/cli/dist/main.js markdown /tmp/ps-m2b/draft.md > /tmp/ps-m2b/canonical.md
   cat /tmp/ps-m2b/canonical.md
   ```

5. Make sure that the output is this text:

   ```markdown
   # X drives tumour growth.

   ::: {.panel ref="volume"}
   Tumour volume over 21 days [@smith2020].
   :::

   ::: {.panel ref="weight"}
   Tumour weight at day 21. [Is n = 8 correct? See @lee2021.]{.comment-start comment-id="0" author="Ada Example"}The weight[]{.comment-end comment-id="0"} fell by half.
   :::

   ::: {#box:terms .box}
   **Terms.** Tumour volume is the volume of the tumour.
   :::

   ::: {#note:group2 .note}
   The mice of group 2 lived longer.
   :::

   ## Growth model {#sec:model}

   $$ V(t) = V_0 e^{kt} $$ {#eq:model}
   ```

   The writer makes these changes:

   - A fence has 3 colons. A fence has more colons only if the div contains a div.
   - The attribute block has the ID first, then the classes, then the pairs with quotes.
   - A heading is an ATX heading. One space comes before the attribute block of a heading or of display math.

6. Run these commands:

   ```sh
   node packages/cli/dist/main.js markdown --check --json /tmp/ps-m2b/canonical.md > /tmp/ps-m2b/canonical.json
   echo $?
   node -e 'const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); for (const l of r.labels) console.log(l.source, l.label); for (const c of r.citations) console.log("citation", c.key, c.inComment)' /tmp/ps-m2b/canonical.json
   ```

7. Make sure that the output shows these lines. The exit code 0 tells you that the file is in canonical form.

   ```text
   0
   panel volume
   panel weight
   div box:terms
   div note:group2
   heading sec:model
   equation eq:model
   citation smith2020 false
   citation lee2021 true
   ```

   The citation `lee2021` is in the comment text. Thus its field `inComment` is `true`.

8. Run `sha256sum /tmp/ps-m2b/draft.md` again. Make sure that the checksum is the same as in step 1. The command did not change the file.

### 3.4 Compare with Pandoc

This step needs the Pandoc sidecar. The command `npm run fetch-sidecars` gets it from the network.

1. Run `npm run fetch-sidecars`.
2. Run `node scripts/markdown-oracle.mjs --check`. Make sure that the exit code is 0. The script compares the Pandoc result of each fixture with the committed file.
3. Run `node scripts/markdown-oracle.mjs --fuzz 200 --seed 1`. Make sure that the output is `Pandoc agrees with 200 random trees (seed 1).`

   The random trees contain divs, spans, heading attributes, equation labels and comment anchors.

### 3.5 Run the automatic tests

1. Run `npx vitest run --project core`.
2. Make sure that all tests pass.
3. Run `npx vitest run --project cli`.
4. Make sure that all tests pass. The file `packages/cli/test/markdown.test.ts` tests the command of this procedure.

## 4. Clean up

1. Remove the test folder:

   ```sh
   rm -r /tmp/ps-m2b
   ```
