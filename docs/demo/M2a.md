# Milestone M2a demo: Markdown mapper

This procedure shows the functions of milestone M2a (Markdown mapper). The steps use the command `panelscribe markdown` of the CLI on the example project `fixtures/projects/minimal`. The command reads a Markdown file and writes its canonical form. It does not change the file.

M2a has no screen in the application. The editor (M3) uses the mapper. [M2-DESIGN.md](../M2-DESIGN.md) gives the design.

## 1. Acceptance criteria

| Criterion of PLAN.md, Section 12 | Automatic test |
|---|---|
| Semantic round trip: `parse(write(parse(x)))` gives the same tree as `parse(x)`. | `packages/core/test/markdown-roundtrip.test.ts` and `packages/core/test/markdown-properties.test.ts` |
| Canonical round trip: `write(parse(c)) === c` for a canonical file `c`. | `packages/core/test/markdown-roundtrip.test.ts` |
| The two round trips also pass through the editor path (Markdown, tree, ProseMirror JSON, tree, Markdown). | `packages/core/test/markdown-roundtrip.test.ts` and `packages/core/test/markdown-prosemirror.test.ts` |
| The writer gives the same text at the second write. | `packages/core/test/markdown-roundtrip.test.ts` and `packages/core/test/markdown-properties.test.ts` |
| Raw nodes keep their bytes. The application does not remove text. | `packages/core/test/markdown-roundtrip.test.ts` and `packages/core/test/markdown-properties.test.ts` |
| 100 or more fixtures. | `packages/core/test/markdown-fixtures.test.ts` (430 fixtures) |
| Pandoc 3.14 reads the files as the mapper reads them. | `scripts/markdown-oracle.mjs --check` and `--fuzz` |

To run all automatic tests, do the steps in [BUILD.md](../BUILD.md). The unit tests do not use the network, and they do not run Pandoc.

## 2. Preparation

1. Go to the root folder of the repository.
2. Run `npm ci`.
3. Run `npm run build`.
4. Make a folder for the test files:

   ```sh
   mkdir -p /tmp/ps-m2a
   ```

## 3. Procedure

### 3.1 Check a file in canonical form

1. Run this command:

   ```sh
   node packages/cli/dist/main.js markdown --check fixtures/projects/minimal/results/growth.md
   echo $?
   ```

2. Make sure that the output shows these lines:

   ```text
   Citations: 5. Raw nodes: 0.
   The file fixtures/projects/minimal/results/growth.md is in canonical form.
   0
   ```

### 3.2 Keep the M2b syntax as raw nodes

M2a does not read fenced divs, heading attributes and math attributes. The mapper keeps them as raw nodes, byte for byte. M2b reads them.

1. Run this command:

   ```sh
   node packages/cli/dist/main.js markdown --check --json fixtures/projects/minimal/figures/growth/legend.md
   ```

2. Make sure that the field `rawNodes` has 3 items with the reason `fenced-div`. The `value` of each item is the full div, from `:::` to `:::`.
3. Run this command:

   ```sh
   node packages/cli/dist/main.js markdown fixtures/projects/minimal/sections/methods.md | cmp - fixtures/projects/minimal/sections/methods.md && echo same
   ```

4. Make sure that the output is `same`. The heading attributes `{#sec:imaging}` and `{#sec:model}`, the math attribute `{#eq:model}` and the box `::: {#box:terms .box}` do not change.

### 3.3 Write a file that is not in canonical form

1. Make a test file:

   ```sh
   printf 'Results\n=======\n\n* Loss of X slowed tumour growth [@fig:growth.volume;@smith2020].\n* Mice with no X lived longer.\n\n---\n\nThe model was $V(t) = V_0 e^{kt}$.[^a]\n\n[^a]: See the methods.\n' > /tmp/ps-m2a/draft.md
   sha256sum /tmp/ps-m2a/draft.md
   ```

2. Run this command:

   ```sh
   node packages/cli/dist/main.js markdown --check /tmp/ps-m2a/draft.md
   echo $?
   ```

3. Make sure that the output tells you that the file is not in canonical form. The exit code is 1.
4. Run this command:

   ```sh
   node packages/cli/dist/main.js markdown /tmp/ps-m2a/draft.md > /tmp/ps-m2a/canonical.md
   cat /tmp/ps-m2a/canonical.md
   ```

5. Make sure that the output is this text:

   ```markdown
   # Results

   - Loss of X slowed tumour growth [@fig:growth.volume; @smith2020].
   - Mice with no X lived longer.

   ***

   The model was $V(t) = V_0 e^{kt}$.[^1]

   [^1]: See the methods.
   ```

6. Run the command of step 2 on the file `/tmp/ps-m2a/canonical.md`. Make sure that the output tells you that the file is in canonical form. The exit code is 0.
7. Run `sha256sum /tmp/ps-m2a/draft.md` again. Make sure that the checksum is the same as in step 1. The command did not change the file.

### 3.4 Compare with Pandoc

This step needs the Pandoc sidecar. The command `npm run fetch-sidecars` gets it from the network.

1. Run `npm run fetch-sidecars`.
2. Run `node scripts/markdown-oracle.mjs --check`. Make sure that the exit code is 0. The script compares the Pandoc result of each fixture with the committed file.
3. Run `node scripts/markdown-oracle.mjs --fuzz 200 --seed 1`. Make sure that the output is `Pandoc agrees with 200 random trees (seed 1).`

### 3.5 Run the automatic tests

1. Run `npx vitest run --project core`.
2. Make sure that all tests pass.
3. Run `npx vitest run --project cli`.
4. Make sure that all tests pass. The file `packages/cli/test/markdown.test.ts` tests the command of this procedure.

## 4. Clean up

1. Remove the test folder:

   ```sh
   rm -r /tmp/ps-m2a
   ```
