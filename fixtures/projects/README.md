# Test projects

These folders are Panelscribe projects for the tests of the core and the CLI.

- `minimal/`: a small valid project. The check finds no errors and no warnings. The file `dictionary.txt` is the project dictionary (M3).
- `hostile/`: a valid project with hostile input for the script injection test of M3 (`docs/M3-DESIGN.md` Section 13.3). The files contain HTML, event attributes, `javascript:` URLs, an SVG file with a script and `__proto__` keys. The check finds no errors and two warnings. Do not open these files in a browser.
- `invalid-*/`: a copy of `minimal/` with one change. The check finds exactly one error and no warnings.

The file `expected.json` gives the expected check output for each folder:

| Field | Meaning |
|---|---|
| `description` | The change in the project. |
| `errors` | The number of errors. |
| `warnings` | The number of warnings. |
| `issue` | For an `invalid-*` folder: the expected problem (`code`, `path` and some `params`). |

## Rules

1. Do not change a project without a change to `expected.json`.
2. Each `invalid-*` project has exactly one error and no warnings.
3. To add a project, copy `minimal/`, make one change and add an entry to `expected.json`.
4. The test `packages/core/test/validate.test.ts` checks each folder against `expected.json`.

Some `invalid-*` files have a syntax error on purpose. Do not format them with Prettier.

The PNG files are 8 x 6 pixels.
