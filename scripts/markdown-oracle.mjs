#!/usr/bin/env node
// The Pandoc oracle of the Markdown mapper (docs/M2-DESIGN.md Section 12.2 and docs/M2B-DESIGN.md
// Section 12.2).
//
// The script runs the pinned Pandoc sidecar on each Markdown fixture and writes the normalized
// result as a golden file. The unit tests use the golden files. They never run Pandoc.
//
// - --write: run Pandoc and write the files "<name>.pandoc.json" and "<name>.out.pandoc.json".
// - --check: run Pandoc and compare the result with the files. Exit 1 if a file is different or missing.
// - --fuzz <count> --seed <n>: make random trees and write them. Run Pandoc on the text and compare
//   the result with the tree. Exit 1 at the first difference.
//
// --write and --check also do the A10 check. The Pandoc result of the canonical output must be equal
// to the Pandoc result of the input. A fixture with the tag "pandoc-changes" must give a different result.
//
// The script uses only the pinned Pandoc 3.14 sidecar, or the file in PANELSCRIBE_PANDOC. It never uses
// the Pandoc on the PATH. It runs Pandoc with --sandbox, with no shell, and only on files of the
// repository.

import { execFile, execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import {
  matchBlocks,
  normalizePandoc,
  normalizeTreeForOracle,
  oracleEqual,
  oracleText,
} from '../packages/core/test/helpers/markdown-oracle.ts';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const FIXTURE_DIR = join(REPO_ROOT, 'packages', 'core', 'test', 'fixtures', 'markdown');
const MANIFEST = join(FIXTURE_DIR, 'manifest.json');
const CORE_DIST = join(REPO_ROOT, 'packages', 'core', 'dist', 'index.js');
const PANDOC_VERSION = '3.14';
// docs/M2B-DESIGN.md Section 12.2: Panelscribe does not make the automatic heading IDs, and it keeps
// HTML `<div>` and `<span>` tags as raw nodes. Thus the oracle reads with these extensions off. The
// export (M7) keeps them on. Panelscribe also does not make implicit header references (lead decision
// O22): the oracle and the export read `[Imaging]` as text, also if a heading has the text "Imaging".
const PANDOC_ARGS = [
  '--sandbox',
  '-f',
  'markdown-smart-auto_identifiers-native_divs-native_spans-implicit_header_references',
  '-t',
  'json',
];

const HELP = `Usage: node scripts/markdown-oracle.mjs <mode> [options]

Run the pinned Pandoc ${PANDOC_VERSION} on the Markdown fixtures (docs/M2-DESIGN.md Section 12.2 and
docs/M2B-DESIGN.md Section 12.2).

Modes:
  --write             Write the normalized Pandoc result of each fixture.
  --check             Compare the Pandoc result with the committed files.
  --fuzz <count>      Write random trees and compare the Pandoc result with the trees.

Options:
  --seed <n>          The seed of --fuzz (default 1).
  --only <name>       Use only the fixtures with this name.
  --help, -h          Show this help.

The environment variable PANELSCRIBE_PANDOC gives a different Pandoc ${PANDOC_VERSION} file.`;

class StopError extends Error {}

/** The target triple of the host, as in scripts/fetch-sidecars.mjs. */
function hostTriple() {
  const arch = { x64: 'x86_64', arm64: 'aarch64' }[process.arch];
  const os = {
    linux: 'unknown-linux-gnu',
    darwin: 'apple-darwin',
    win32: 'pc-windows-msvc',
  }[process.platform];
  if (!arch || !os) {
    throw new StopError(
      `The script does not know the platform ${process.platform} ${process.arch}.`,
    );
  }
  return `${arch}-${os}`;
}

/** Find the Pandoc sidecar and check its version. */
function findPandoc() {
  const extension = process.platform === 'win32' ? '.exe' : '';
  const path =
    process.env.PANELSCRIBE_PANDOC ??
    join(
      REPO_ROOT,
      'apps',
      'desktop',
      'src-tauri',
      'binaries',
      `panelscribe-pandoc-${hostTriple()}${extension}`,
    );
  if (!existsSync(path)) {
    throw new StopError(
      `The Pandoc sidecar ${path} does not exist. Run "npm run fetch-sidecars", or set PANELSCRIBE_PANDOC.`,
    );
  }
  const version = execFileSync(path, ['--version'], { encoding: 'utf8', windowsHide: true });
  const first = version.split('\n')[0]?.trim() ?? '';
  if (first !== `pandoc ${PANDOC_VERSION}`) {
    throw new StopError(
      `The file ${path} is "${first}". The oracle needs pandoc ${PANDOC_VERSION}.`,
    );
  }
  return path;
}

/**
 * Run Pandoc on a text.
 * @param {string} pandoc
 * @param {Buffer | string} input
 * @returns {Promise<{ ok: true, json: unknown } | { ok: false, error: string }>}
 */
function runPandoc(pandoc, input) {
  return new Promise((resolve) => {
    const child = execFile(
      pandoc,
      PANDOC_ARGS,
      { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        if (error) resolve({ ok: false, error: String(stderr || error.message).trim() });
        else resolve({ ok: true, json: JSON.parse(stdout) });
      },
    );
    child.stdin?.end(input);
  });
}

/**
 * Run a function on each item with a limited number of parallel tasks.
 * @template T, R
 * @param {T[]} items
 * @param {(item: T) => Promise<R>} task
 * @returns {Promise<R[]>}
 */
async function runAll(items, task) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.max(1, availableParallelism()) }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await task(items[index]);
    }
  });
  await Promise.all(workers);
  return results;
}

/** The text of a golden file. */
function goldenText(result) {
  return `${JSON.stringify(result, null, 2)}\n`;
}

/**
 * The golden content of one Markdown file: the normalized Pandoc result, or an error object for a
 * fixture with the tag "pandoc-error".
 */
async function golden(pandoc, path, fixture) {
  const result = await runPandoc(pandoc, readFileSync(path));
  if (!result.ok) {
    if (fixture.tags.includes('pandoc-error')) return { error: 'pandoc-error' };
    throw new StopError(`Pandoc stopped with an error for ${path}: ${result.error}`);
  }
  return normalizePandoc(result.json);
}

/** The files of a fixture. A fixture with the source "tree" has no output file. */
function fixtureFiles(fixture) {
  const base = join(FIXTURE_DIR, fixture.group, fixture.name);
  const files = [{ markdown: `${base}.md`, golden: `${base}.pandoc.json`, side: 'input' }];
  if (existsSync(`${base}.out.md`)) {
    files.push({ markdown: `${base}.out.md`, golden: `${base}.out.pandoc.json`, side: 'output' });
  }
  return files;
}

async function runFixtures(mode, only) {
  const pandoc = findPandoc();
  const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'));
  const fixtures = manifest.fixtures.filter(
    (fixture) => only === undefined || fixture.name === only,
  );
  if (fixtures.length === 0) throw new StopError('No fixture agrees with the options.');
  const jobs = fixtures.flatMap((fixture) =>
    fixtureFiles(fixture).map((file) => ({ fixture, ...file })),
  );
  const results = await runAll(jobs, async (job) => ({
    ...job,
    result: await golden(pandoc, job.markdown, job.fixture),
  }));

  const problems = [];
  let written = 0;
  for (const job of results) {
    const text = goldenText(job.result);
    if (mode === 'write') {
      if (!existsSync(job.golden) || readFileSync(job.golden, 'utf8') !== text) {
        writeFileSync(job.golden, text);
        written += 1;
      }
    } else if (!existsSync(job.golden)) {
      problems.push(`The file ${job.golden} does not exist.`);
    } else if (readFileSync(job.golden, 'utf8') !== text) {
      problems.push(`The file ${job.golden} is not equal to the Pandoc result.`);
    }
  }

  // A10: the canonical output has the same Pandoc result as the input.
  for (const fixture of fixtures) {
    const pair = results.filter((job) => job.fixture === fixture);
    const input = pair.find((job) => job.side === 'input');
    const output = pair.find((job) => job.side === 'output');
    if (input === undefined || output === undefined) continue;
    const same = oracleEqual(input.result, output.result);
    const changes = fixture.tags.includes('pandoc-changes');
    if (!same && !changes) {
      problems.push(
        `A10: Pandoc reads the output of ${fixture.group}/${fixture.name} with a different meaning.\n` +
          `  input:  ${oracleText(input.result.blocks, 1500)}\n` +
          `  output: ${oracleText(output.result.blocks, 1500)}`,
      );
    }
    if (same && changes) {
      problems.push(
        `The fixture ${fixture.group}/${fixture.name} has the tag "pandoc-changes", but Pandoc reads the output with the same meaning.`,
      );
    }
  }

  if (mode === 'write') {
    console.log(`The script ran Pandoc on ${jobs.length} files and wrote ${written} files.`);
  } else {
    console.log(`The script ran Pandoc on ${jobs.length} files.`);
  }
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) {
    console.error(`The oracle found ${problems.length} problems.`);
    return 1;
  }
  return 0;
}

async function runFuzz(count, seed) {
  const pandoc = findPandoc();
  if (!existsSync(CORE_DIST)) {
    throw new StopError(
      `The file ${CORE_DIST} does not exist. Build the core package first: "npm run build -w packages/core".`,
    );
  }
  const core = await import(pathToFileURL(CORE_DIST).href);
  const fc = (await import('fast-check')).default;
  const { treeArbitrary } = await import('../packages/core/test/helpers/markdown-generators.ts');
  const trees = fc.sample(treeArbitrary(), { numRuns: count, seed });
  const parseAffix = (affix) => {
    const tree = core.parseMarkdown(`x ${affix}`);
    const first = tree.children[0];
    if (first?.type !== 'paragraph') return [];
    const children = [...first.children];
    const head = children[0];
    if (head?.type === 'text') children[0] = { ...head, value: head.value.slice(1) };
    return children;
  };
  for (let index = 0; index < trees.length; index += 1) {
    const tree = trees[index];
    let text;
    try {
      text = core.writeMarkdown(tree);
    } catch (error) {
      // The generator makes only trees that the check accepts (docs/M2-DESIGN.md Section 12.4, P6).
      console.error(`The writer did not write tree ${index} (seed ${seed}): ${String(error)}`);
      if (error instanceof core.MarkdownTreeError) console.error(JSON.stringify(error.problems));
      console.error(JSON.stringify(tree));
      return 1;
    }
    const result = await runPandoc(pandoc, text);
    if (!result.ok) {
      console.error(`Pandoc stopped with an error for tree ${index}: ${result.error}`);
      console.error(text);
      return 1;
    }
    const expected = normalizeTreeForOracle(core.normalizeMarkdownTree(tree), parseAffix);
    const actual = normalizePandoc(result.json).blocks;
    if (!matchBlocks(expected, actual)) {
      console.error(`Tree ${index} (seed ${seed}) does not agree with Pandoc.`);
      console.error('Markdown text:');
      console.error(text);
      console.error(`Tree:   ${oracleText(expected)}`);
      console.error(`Pandoc: ${oracleText(actual)}`);
      return 1;
    }
  }
  console.log(`Pandoc agrees with ${trees.length} random trees (seed ${seed}).`);
  return 0;
}

async function main() {
  const { values } = parseArgs({
    options: {
      write: { type: 'boolean', default: false },
      check: { type: 'boolean', default: false },
      fuzz: { type: 'string' },
      seed: { type: 'string', default: '1' },
      only: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.help) {
    console.log(HELP);
    return 0;
  }
  const modes = [values.write, values.check, values.fuzz !== undefined].filter(Boolean).length;
  if (modes !== 1) {
    console.error(HELP);
    return 2;
  }
  if (values.fuzz !== undefined) {
    const count = Number(values.fuzz);
    const seed = Number(values.seed);
    if (!Number.isInteger(count) || count < 1 || !Number.isInteger(seed)) {
      console.error(HELP);
      return 2;
    }
    return runFuzz(count, seed);
  }
  return runFixtures(values.write ? 'write' : 'check', values.only);
}

try {
  process.exitCode = await main();
} catch (error) {
  if (error instanceof StopError) {
    console.error(`Error: ${error.message}`);
    process.exitCode = 1;
  } else {
    console.error(error);
    process.exitCode = 3;
  }
}
