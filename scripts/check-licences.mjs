#!/usr/bin/env node
// Check the licences of the production dependencies against an allowlist.
// The allowlist contains licences that agree with AGPL-3.0-or-later (see scripts/lib/spdx.mjs).
//
// - npm: the production packages of all workspaces ("npm ls --omit=dev --all --json --long").
// - Rust: the normal and build dependencies of the Cargo workspace ("cargo metadata").
//   Dev-dependencies are not in the installers. Thus the check ignores them.
// - Data files: the dictionaries of the spell check in crates/backend/dictionaries/. The table of
//   the README in that folder gives the source, the version and the SHA-256 of each file. The check
//   compares the SHA-256 values, because a change of a dictionary needs a decision of the lead
//   (docs/M3-DESIGN.md, Section 10.6).
//
// The script stops with exit code 1 if a licence is not on the allowlist and no override applies.
// Use --write-notices to write THIRD_PARTY_NOTICES.md.
// This check is not legal advice.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { checkExpression } from './lib/spdx.mjs';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const OVERRIDES_FILE = join(REPO_ROOT, 'scripts', 'licence-overrides.json');
const NOTICES_FILE = join(REPO_ROOT, 'THIRD_PARTY_NOTICES.md');
const SIDECARS_FILE = join(REPO_ROOT, 'sidecars.json');
const DICTIONARY_FOLDER = 'crates/backend/dictionaries';

const HELP = `Usage: node scripts/check-licences.mjs [options]

Check the licences of the production npm packages and Rust crates.

Options:
  --write-notices   Write THIRD_PARTY_NOTICES.md.
  --skip-cargo      Do not check the Rust crates.
  --json            Write the result as JSON.
  --help, -h        Show this help.`;

/**
 * @typedef {{ ecosystem: 'npm' | 'cargo', name: string, version: string, declared: string | null,
 *   licence: string | null, override: Override | null, workspace: boolean }} Dependency
 * @typedef {{ name: string, versions: string[], declared: string, licence: string, reason: string,
 *   source: string }} Override
 * @typedef {{ path: string, source: string, version: string, sha256: string }} DataFile
 */

/**
 * Get the licence text of a package.json: "license", or the old forms { type } and "licenses".
 * @param {Record<string, unknown>} pkg
 * @returns {string | null}
 */
function packageLicence(pkg) {
  const { license, licenses } = pkg;
  if (typeof license === 'string' && license.trim() !== '') return license.trim();
  if (license && typeof license === 'object' && 'type' in license) return String(license.type);
  if (Array.isArray(licenses) && licenses.length > 0) {
    const types = licenses.map((item) => (typeof item === 'string' ? item : item?.type));
    if (types.every((type) => typeof type === 'string')) return types.join(' OR ');
  }
  return null;
}

/**
 * Run a command and return its standard output.
 * @param {string} command
 * @param {string[]} args
 */
function runCommand(command, args) {
  const result = spawnSync(command, args, {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    shell: process.platform === 'win32',
    windowsHide: true,
  });
  if (result.error) throw new Error(`The script cannot start ${command}: ${result.error.message}`);
  return result;
}

/** Find the production npm packages of all workspaces. */
function npmDependencies() {
  const result = runCommand('npm', ['ls', '--omit=dev', '--all', '--json', '--long']);
  // "npm ls" gives exit code 1 for some problems, for example an extraneous package.
  // The JSON output is still complete. Thus the script uses it and shows the problems.
  let tree;
  try {
    tree = JSON.parse(result.stdout);
  } catch {
    throw new Error(`"npm ls" did not give JSON output. Run "npm ci" first.\n${result.stderr}`);
  }
  if (Array.isArray(tree.problems) && tree.problems.length > 0) {
    throw new Error(`"npm ls" found problems. Run "npm ci" first.\n${tree.problems.join('\n')}`);
  }
  /** @type {Map<string, Dependency>} */
  const found = new Map();
  /** @param {Record<string, any>} node */
  const walk = (node) => {
    for (const [key, child] of Object.entries(node.dependencies ?? {})) {
      const name = child.name ?? key;
      const version = child.version ?? '';
      const id = `${name}@${version}`;
      let declared = typeof child.license === 'string' ? child.license : null;
      if (
        declared === null &&
        typeof child.path === 'string' &&
        existsSync(join(child.path, 'package.json'))
      ) {
        declared = packageLicence(
          JSON.parse(readFileSync(join(child.path, 'package.json'), 'utf8')),
        );
      }
      const workspace = typeof child.resolved === 'string' && child.resolved.startsWith('file:');
      const known = found.get(id);
      if (!known || (known.declared === null && declared !== null)) {
        found.set(id, {
          ecosystem: 'npm',
          name,
          version,
          declared,
          licence: declared,
          override: null,
          workspace: workspace || (known?.workspace ?? false),
        });
      }
      walk(child);
    }
  };
  walk(tree);
  // The workspace packages of this repository have the "file:" form or a path in the repository.
  for (const dependency of found.values()) {
    if (dependency.name.startsWith('@panelscribe/')) dependency.workspace = true;
  }
  return [...found.values()];
}

/** Find the normal and build dependencies of the Cargo workspace. */
function cargoDependencies() {
  const result = runCommand('cargo', ['metadata', '--format-version', '1', '--locked']);
  if (result.status !== 0) {
    throw new Error(`"cargo metadata" stopped with exit code ${result.status}.\n${result.stderr}`);
  }
  const metadata = JSON.parse(result.stdout);
  /** @type {Map<string, Record<string, any>>} */
  const packages = new Map(metadata.packages.map((/** @type {any} */ pkg) => [pkg.id, pkg]));
  /** @type {Map<string, Record<string, any>>} */
  const nodes = new Map(metadata.resolve.nodes.map((/** @type {any} */ node) => [node.id, node]));
  const members = new Set(metadata.workspace_members);
  const queue = [...members];
  const seen = new Set(queue);
  while (queue.length > 0) {
    const node = nodes.get(queue.shift() ?? '');
    for (const dep of node?.deps ?? []) {
      // A dependency is in the installer if one of its kinds is "normal" (null) or "build".
      const kinds = (dep.dep_kinds ?? []).map((/** @type {any} */ kind) => kind.kind);
      if (!kinds.some((kind) => kind === null || kind === 'build')) continue;
      if (seen.has(dep.pkg)) continue;
      seen.add(dep.pkg);
      queue.push(dep.pkg);
    }
  }
  return [...seen].map((id) => {
    const pkg = packages.get(id) ?? {};
    const declared =
      typeof pkg.license === 'string' && pkg.license.trim() !== '' ? pkg.license.trim() : null;
    return /** @type {Dependency} */ ({
      ecosystem: 'cargo',
      name: pkg.name,
      version: pkg.version,
      declared,
      licence: declared,
      override: null,
      workspace: members.has(id),
    });
  });
}

/** Read the overrides file and check its entries. */
function readOverrides() {
  const data = JSON.parse(readFileSync(OVERRIDES_FILE, 'utf8'));
  /** @type {{ npm: Override[], cargo: Override[] }} */
  const overrides = { npm: data.npm ?? [], cargo: data.cargo ?? [] };
  for (const [ecosystem, list] of Object.entries(overrides)) {
    for (const entry of list) {
      for (const field of ['name', 'declared', 'licence', 'reason', 'source']) {
        if (typeof entry[field] !== 'string' || entry[field].trim() === '') {
          throw new Error(`An ${ecosystem} override in licence-overrides.json has no "${field}".`);
        }
      }
      if (!Array.isArray(entry.versions) || entry.versions.length === 0) {
        throw new Error(`The ${ecosystem} override for ${entry.name} has no "versions" list.`);
      }
    }
  }
  return overrides;
}

/**
 * Read the data files from the table of the README of the dictionary folder. Compare the SHA-256 of
 * each file with the table.
 * @returns {{ files: DataFile[], problems: string[] }}
 */
function dataFiles() {
  const folder = join(REPO_ROOT, DICTIONARY_FOLDER);
  const readme = join(folder, 'README.md');
  /** @type {DataFile[]} */
  const files = [];
  /** @type {string[]} */
  const problems = [];
  if (!existsSync(readme)) return { files, problems };
  for (const line of readFileSync(readme, 'utf8').split('\n')) {
    const match = /^\| `([^`]+)` \| (.+?) \| ([^|]+?) \| `([0-9a-f]{64})` \|$/.exec(line);
    if (match === null) continue;
    const [, name, source, version, sha256] = /** @type {string[]} */ (match);
    const path = `${DICTIONARY_FOLDER}/${name}`;
    files.push({ path, source, version, sha256 });
    const file = join(folder, name);
    if (!existsSync(file)) {
      problems.push(`${path}: The file does not exist. The README of the folder lists it.`);
      continue;
    }
    const actual = createHash('sha256').update(readFileSync(file)).digest('hex');
    if (actual !== sha256) {
      problems.push(
        `${path}: The SHA-256 is not the value of the README. A change of a dictionary file needs a decision of the lead.`,
      );
    }
  }
  if (files.length === 0) problems.push(`${DICTIONARY_FOLDER}/README.md: The table has no files.`);
  return { files, problems };
}

/** @param {string} text */
const cell = (text) => text.replace(/\|/g, '\\|');

/**
 * Split a text into sentences. Put each sentence on its own line.
 * @param {string} text
 */
const sentenceLines = (text) => text.split(/(?<=\.)\s+(?=[A-Z])/);

/**
 * Make the text of THIRD_PARTY_NOTICES.md.
 * @param {Dependency[]} npm
 * @param {Dependency[] | null} cargo
 * @param {{ npm: Override[], cargo: Override[] }} overrides
 * @param {DataFile[]} data
 */
function noticesText(npm, cargo, overrides, data) {
  const sidecars = JSON.parse(readFileSync(SIDECARS_FILE, 'utf8'));
  const pandoc = sidecars.pandoc ?? {};
  const typst = sidecars.typst ?? {};
  const rows = (/** @type {Dependency[]} */ list) =>
    list
      .filter((dependency) => !dependency.workspace)
      .sort(
        (a, b) => a.name.localeCompare(b.name, 'en') || a.version.localeCompare(b.version, 'en'),
      )
      .map(
        (dependency) =>
          `| ${cell(dependency.name)} | ${dependency.version} | ${cell(dependency.licence ?? 'unknown')} |`,
      );
  const decisions = [
    ...overrides.npm.map((item) => ({ kind: 'npm', item })),
    ...overrides.cargo.map((item) => ({ kind: 'Cargo', item })),
  ];
  const lines = [
    '# Third-party notices',
    '',
    'Panelscribe is free software under the GNU Affero General Public License, version 3 or later (AGPL-3.0-or-later). The file `LICENSE` contains the licence text.',
    '',
    'This file lists the third-party programs and packages that Panelscribe contains. This file is not legal advice.',
    '',
    '`node scripts/check-licences.mjs --write-notices` writes this file. Do not edit this file manually. Edit the script or `scripts/licence-overrides.json`.',
    '',
    '## 1. Sidecar programs',
    '',
    'The installers contain two separate programs. Panelscribe starts each program as a separate process with a fixed argument list. Panelscribe does not link to these programs.',
    '',
    '| Program | Version | Licence | Release |',
    '|---|---|---|---|',
    `| pandoc | ${pandoc.version} | ${pandoc.licence} | https://github.com/jgm/pandoc/releases/tag/${pandoc.version} |`,
    `| Typst CLI | ${typst.version} | ${typst.licence} | https://github.com/typst/typst/releases/tag/v${typst.version} |`,
    '',
    '### pandoc',
    '',
    '- The installer contains the pandoc program from the official release archive with no changes. A later milestone adds a code signature. The code signature is the only change.',
    '- The GPL-2.0-or-later licence applies to pandoc. It does not apply to Panelscribe, because pandoc is a separate program.',
    '- The pandoc binary contains many Haskell libraries. The file `COPYRIGHT` in the pandoc source gives their licences.',
    '- The GPL has two conditions for each installer that contains pandoc:',
    '  1. The installer contains the GPL licence text (the file `COPYING` from the pandoc source).',
    `  2. The installer contains the complete source code of pandoc ${pandoc.version}, or a written offer for the source code.`,
    '- **Task for M9.** Add `COPYING`, `COPYRIGHT` and the pandoc source archive to each installer. The Linux and macOS release archives do not contain these files.',
    '',
    '### Typst CLI',
    '',
    '- The Apache-2.0 licence applies to the Typst CLI.',
    '- The release archive contains the files `LICENSE` and `NOTICE`. Apache-2.0 section 4 needs both files in each installer.',
    '- **Task for M9.** Add the Typst `LICENSE` and `NOTICE` files to each installer.',
    '',
    '## 2. npm packages',
    '',
    'These packages are production dependencies of the workspaces.',
    'The desktop application uses react, react-dom, scheduler, @tauri-apps/api and @panelscribe/core with its dependencies.',
    'The CLI uses only @panelscribe/core with its dependencies (ajv, ajv-formats, yaml and the packages that they use).',
    'The list does not contain development tools.',
    '',
    '| Package | Version | Licence |',
    '|---|---|---|',
    ...rows(npm),
    '',
    '## 3. Rust crates',
    '',
  ];
  if (cargo === null) {
    lines.push('The check did not read the Rust crates. Run the script without --skip-cargo.', '');
  } else {
    lines.push(
      'These crates are normal dependencies and build dependencies of the Cargo workspace for all target platforms. The list does not contain dev-dependencies.',
      '',
      '| Crate | Version | Licence |',
      '|---|---|---|',
      ...rows(cargo),
      '',
    );
  }
  lines.push(
    '## 4. Licence decisions',
    '',
    'The file `scripts/licence-overrides.json` contains the licence decisions for packages with incorrect or incomplete metadata.',
    '',
    '| Package | Versions | Declared licence | Decision |',
    '|---|---|---|---|',
    ...decisions.map(
      ({ kind, item }) =>
        `| ${kind} ${cell(item.name)} | ${item.versions.join(', ')} | ${cell(item.declared)} | ${cell(item.licence)} |`,
    ),
    '',
    // The reasons are paragraphs below the table, with one sentence on each line.
    // A long table cell is difficult to read, and the text check counts the sentences of each line.
    ...decisions.flatMap(({ kind, item }) => [
      `**${kind} ${item.name}.**`,
      ...sentenceLines(item.reason),
      `Source: ${item.source}`,
      '',
    ]),
    '## 5. Licence texts',
    '',
    'MIT, BSD and Apache-2.0 need the copyright notice and the licence text in each copy. **Task for M9:** add a file with the full licence texts of all packages in sections 2 and 3 to each installer.',
    '',
  );
  if (data.length > 0) {
    const licenceFiles = data.filter((file) => /\/LICENSE[^/]*\.txt$/.test(file.path));
    lines.push(
      '## 6. Data files',
      '',
      'The Rust backend contains the dictionaries of the spell check (`crates/backend/dictionaries/`). The files are copies with no change. The licence check compares the SHA-256 of each file with this table.',
      '',
      '| File | Source | Version | SHA-256 |',
      '|---|---|---|---|',
      ...data.map(
        (file) =>
          `| \`${file.path}\` | ${cell(file.source)} | ${cell(file.version)} | \`${file.sha256}\` |`,
      ),
      '',
      '- The dictionaries are the SCOWL dictionaries en_US and en_GB-ise of 2020-12-07 (SCOWL size 60).',
      '- The npm field `license` of the packages is `(MIT AND BSD)`. This is not a valid SPDX expression. The licence files give the copyright notices and the conditions of SCOWL, Ispell, the UK English word list (UKACD) and WordNet.',
      '- The notices and the full licence texts must stay with each copy. The UKACD notice must show prominently. The About screen of Panelscribe shows it.',
      '- The Ispell licence asks for a mark on modified versions. Thus the files stay unchanged.',
      '- **Task for M9.** Add the licence files to each installer.',
      '',
    );
    for (const file of licenceFiles) {
      const text = readFileSync(join(REPO_ROOT, file.path), 'utf8').replace(/\s+$/, '');
      lines.push(`### ${file.path.split('/').pop()}`, '', '```text', text, '```', '');
    }
  }
  return lines.join('\n');
}

function main() {
  const { values } = parseArgs({
    options: {
      'write-notices': { type: 'boolean' },
      'skip-cargo': { type: 'boolean' },
      json: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
    strict: true,
  });
  if (values.help) {
    console.log(HELP);
    return 0;
  }

  const overrides = readOverrides();
  const npm = npmDependencies();
  /** @type {Dependency[] | null} */
  let cargo = null;
  /** @type {string[]} */
  const notes = [];
  if (values['skip-cargo']) {
    notes.push('The check does not read the Rust crates (--skip-cargo).');
  } else if (!existsSync(join(REPO_ROOT, 'Cargo.toml'))) {
    notes.push('The repository has no Cargo.toml. The check does not read Rust crates.');
  } else {
    cargo = cargoDependencies();
  }

  /** @type {string[]} */
  const problems = [];
  /** @type {Set<Override>} */
  const used = new Set();
  /** @type {Map<string, number>} */
  const counts = new Map();
  for (const dependency of [...npm, ...(cargo ?? [])]) {
    const list = overrides[dependency.ecosystem];
    const override = list.find(
      (entry) =>
        entry.name === dependency.name &&
        entry.versions.includes(dependency.version) &&
        entry.declared === dependency.declared,
    );
    if (override) {
      dependency.override = override;
      dependency.licence = override.licence;
      used.add(override);
    }
    const label = `${dependency.ecosystem} ${dependency.name}@${dependency.version}`;
    if (dependency.licence === null) {
      problems.push(
        `${label}: The package has no licence in its metadata. Add an override with a reason, or remove the package.`,
      );
      continue;
    }
    counts.set(dependency.licence, (counts.get(dependency.licence) ?? 0) + 1);
    const check = checkExpression(dependency.licence);
    if (check.error !== null) {
      problems.push(`${label}: ${check.error} Add an override with a reason.`);
    } else if (!check.allowed) {
      problems.push(
        `${label}: The licence "${dependency.licence}" is not on the allowlist. Examine the licence. Then add an override with a reason, or remove the package.`,
      );
    }
  }
  const unused = [...overrides.npm, ...overrides.cargo].filter((entry) => !used.has(entry));
  const data = dataFiles();
  problems.push(...data.problems);

  if (values['write-notices']) {
    writeFileSync(NOTICES_FILE, noticesText(npm, cargo, overrides, data.files));
    notes.push(`The script wrote ${NOTICES_FILE}.`);
  } else if (
    !existsSync(NOTICES_FILE) ||
    readFileSync(NOTICES_FILE, 'utf8') !== noticesText(npm, cargo, overrides, data.files)
  ) {
    notes.push(
      'THIRD_PARTY_NOTICES.md does not agree with the dependencies. Run "node scripts/check-licences.mjs --write-notices".',
    );
  }

  if (values.json) {
    console.log(
      JSON.stringify(
        {
          ok: problems.length === 0,
          npmCount: npm.length,
          cargoCount: cargo?.length ?? null,
          dataFileCount: data.files.length,
          licences: Object.fromEntries([...counts].sort((a, b) => b[1] - a[1])),
          overridesUsed: [...used].map((entry) => entry.name),
          overridesNotUsed: unused.map((entry) => entry.name),
          problems,
          notes,
        },
        null,
        2,
      ),
    );
    return problems.length === 0 ? 0 : 1;
  }

  console.log(`npm: ${npm.length} production packages.`);
  if (cargo !== null) console.log(`Cargo: ${cargo.length} crates (normal and build dependencies).`);
  console.log(`Data files: ${data.files.length} files in ${DICTIONARY_FOLDER}.`);
  console.log('');
  console.log('Licences:');
  for (const [licence, count] of [...counts].sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
  )) {
    console.log(`  ${String(count).padStart(4)}  ${licence}`);
  }
  console.log('');
  for (const entry of used) console.log(`Override in use: ${entry.name} (${entry.licence}).`);
  for (const entry of unused)
    console.log(`Override not in use: ${entry.name}. No installed package agrees with it.`);
  for (const note of notes) console.log(note);
  if (problems.length > 0) {
    console.log('');
    console.log(`Problems: ${problems.length}.`);
    for (const problem of problems) console.log(`  ${problem}`);
    console.log('The licence check found problems.');
    return 1;
  }
  console.log('The licence check found no problems.');
  return 0;
}

try {
  process.exitCode = main();
} catch (error) {
  const usageError =
    error instanceof TypeError && String(error.code ?? '').startsWith('ERR_PARSE_ARGS');
  console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = usageError ? 2 : 1;
}
