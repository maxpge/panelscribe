#!/usr/bin/env node
// Download the pinned sidecar programs (pandoc, Typst) for Tauri "externalBin".
//
// The script reads sidecars.json. For each target triple, it:
// 1. downloads the archive into .sidecar-cache/ (or uses the cached copy),
// 2. checks the SHA-256 value and stops on a difference,
// 3. extracts the binary to apps/desktop/src-tauri/binaries/panelscribe-<name>-<triple>[.exe],
// 4. sets the executable bit,
// 5. runs "<binary> --version" if the target is the host.
//
// The prefix "panelscribe-" makes sure that a Linux package does not install a second "pandoc"
// or "typst" in /usr/bin. Such a file can conflict with a package of the distribution.
//
// Usage: node scripts/fetch-sidecars.mjs [--target <triple>] [--all] [--help]
// Behind an HTTPS proxy, set NODE_USE_ENV_PROXY=1 (Node.js 22.21 or later).

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { chmod, copyFile, mkdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { archiveKind, extractFile } from './lib/archive.mjs';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const DEFAULT_MANIFEST = join(REPO_ROOT, 'sidecars.json');
const DEFAULT_CACHE = join(REPO_ROOT, '.sidecar-cache');
const DEFAULT_OUT = join(REPO_ROOT, 'apps', 'desktop', 'src-tauri', 'binaries');
const DOWNLOAD_ATTEMPTS = 3;
/** The prefix of each sidecar file name. The Rust backend finds only names with this prefix. */
const FILE_PREFIX = 'panelscribe-';

const HELP = `Usage: node scripts/fetch-sidecars.mjs [options]

Download the pinned sidecar programs from sidecars.json and put them in the Tauri binaries folder.

Options:
  --target <triple>    Get the programs for this target triple. The default is the host triple from "rustc -vV".
  --all                Get the programs for all target triples in sidecars.json.
  --manifest <file>    Use a different manifest file. The default is sidecars.json.
  --cache-dir <dir>    Keep the downloaded archives in this folder. The default is .sidecar-cache.
  --out-dir <dir>      Write the programs to this folder. The default is apps/desktop/src-tauri/binaries.
                       The file names are panelscribe-<name>-<triple>, with .exe for Windows targets.
  --help, -h           Show this help.`;

/** An error with a message for the user. The script stops with exit code 1. */
class StopError extends Error {}

/** Map the Node platform and architecture to a Rust target triple. */
function nodeTriple() {
  const arch = { x64: 'x86_64', arm64: 'aarch64' }[process.arch];
  const os = {
    linux: 'unknown-linux-gnu',
    darwin: 'apple-darwin',
    win32: 'pc-windows-msvc',
  }[process.platform];
  return arch && os ? `${arch}-${os}` : null;
}

/** Find the host target triple. Use "rustc -vV". If rustc is not available, use the Node platform. */
function hostTriple() {
  const result = spawnSync('rustc', ['-vV'], { encoding: 'utf8', windowsHide: true });
  const match = result.status === 0 ? /^host:\s*(\S+)$/m.exec(result.stdout) : null;
  if (match?.[1]) return match[1];
  const triple = nodeTriple();
  if (triple === null) {
    throw new StopError(
      `The script cannot find the host triple. Install Rust, or use --target. Platform: ${process.platform} ${process.arch}.`,
    );
  }
  console.log(`rustc is not available. The script uses the host triple ${triple} from Node.js.`);
  return triple;
}

/**
 * Compute the SHA-256 value of a file.
 * @param {string} path
 */
async function sha256File(path) {
  const hash = createHash('sha256');
  await pipeline(createReadStream(path), hash);
  return hash.digest('hex');
}

/** @param {number} bytes */
function formatSize(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(1)} MiB`;
}

/**
 * Download a URL to a file. The function copies "file:" URLs. The tests use them.
 * @param {string} url
 * @param {string} destination
 */
async function download(url, destination) {
  if (url.startsWith('file:')) {
    await copyFile(fileURLToPath(url), destination);
    return;
  }
  let lastError;
  for (let attempt = 1; attempt <= DOWNLOAD_ATTEMPTS; attempt += 1) {
    try {
      const response = await fetch(url, { redirect: 'follow' });
      if (!response.ok || response.body === null) {
        throw new Error(`The server sent HTTP status ${response.status} for ${url}.`);
      }
      await pipeline(Readable.fromWeb(response.body), createWriteStream(destination));
      return;
    } catch (error) {
      lastError = error;
      await rm(destination, { force: true });
      if (attempt < DOWNLOAD_ATTEMPTS) {
        console.log(`The download did not complete (attempt ${attempt}). The script tries again.`);
        await new Promise((done) => setTimeout(done, 2000 * attempt));
      }
    }
  }
  throw new StopError(`The script cannot download ${url}: ${String(lastError)}`);
}

/**
 * Get the archive of one asset. Use the cached copy if its SHA-256 value is correct.
 * @param {{ url: string, sha256: string }} asset
 * @param {string} cacheDir
 * @returns {Promise<string>} The path of the archive.
 */
async function getArchive(asset, cacheDir) {
  const expected = asset.sha256.toLowerCase();
  const path = join(cacheDir, basename(new URL(asset.url).pathname));
  if (existsSync(path)) {
    const actual = await sha256File(path);
    if (actual === expected) {
      console.log(`The script uses the cached file ${path}.`);
      return path;
    }
    console.log(
      `The cached file ${path} has a different SHA-256 value. The script downloads it again.`,
    );
    await rm(path, { force: true });
  }
  await mkdir(cacheDir, { recursive: true });
  const partial = `${path}.part`;
  console.log(`The script downloads ${asset.url}.`);
  await download(asset.url, partial);
  const actual = await sha256File(partial);
  if (actual !== expected) {
    await rm(partial, { force: true });
    throw new StopError(
      `The SHA-256 value of ${basename(path)} is ${actual}. sidecars.json gives ${expected}. Do not use this file. Examine the release, then correct sidecars.json.`,
    );
  }
  await rename(partial, path);
  return path;
}

/**
 * Run "<binary> --version" and check the version.
 * @param {string} binary
 * @param {string} name
 * @param {string} version
 */
function checkVersion(binary, name, version) {
  const result = spawnSync(binary, ['--version'], { encoding: 'utf8', windowsHide: true });
  if (result.error || result.status !== 0) {
    throw new StopError(
      `${binary} --version did not complete: ${String(result.error ?? result.stderr)}`.trim(),
    );
  }
  const firstLine = result.stdout.split(/\r?\n/)[0] ?? '';
  // Some builds of a program write the name of their file, for example "panelscribe-pandoc.exe".
  const pattern = new RegExp(
    `^(?:${FILE_PREFIX})?${name}(?:[.\\-_]\\S*)? ${version.replace(/\./g, '\\.')}(?:\\s|$)`,
    'i',
  );
  if (!pattern.test(firstLine)) {
    throw new StopError(
      `${binary} --version gives "${firstLine}". The pinned version is ${version}.`,
    );
  }
  return firstLine;
}

/**
 * Validate the manifest and return the sidecars.
 * @param {unknown} data
 * @returns {{ name: string, version: string, assets: Record<string, { url: string, sha256: string, archivePath: string }> }[]}
 */
function readManifest(data) {
  if (data === null || typeof data !== 'object')
    throw new StopError('The manifest is not a JSON object.');
  const sidecars = [];
  for (const [name, entry] of Object.entries(data)) {
    if (name.startsWith('$')) continue;
    if (entry === null || typeof entry !== 'object' || typeof entry.version !== 'string') {
      throw new StopError(`The manifest entry ${name} has no version.`);
    }
    sidecars.push({ name, version: entry.version, assets: entry.assets ?? {} });
  }
  return sidecars;
}

/**
 * Get one sidecar for one target triple.
 * @param {{ name: string, version: string, assets: Record<string, { url: string, sha256: string, archivePath: string }> }} sidecar
 * @param {string} triple
 * @param {{ cacheDir: string, outDir: string, host: string | null }} options
 */
async function fetchSidecar(sidecar, triple, options) {
  const asset = sidecar.assets[triple];
  if (
    !asset ||
    [asset.url, asset.sha256, asset.archivePath].some((value) => !value || value === 'TBD')
  ) {
    throw new StopError(`sidecars.json has no complete asset for ${sidecar.name} and ${triple}.`);
  }
  if (!/^[0-9a-f]{64}$/i.test(asset.sha256)) {
    throw new StopError(
      `The SHA-256 value for ${sidecar.name} and ${triple} is not 64 hexadecimal characters.`,
    );
  }
  if (archiveKind(asset.url) === null) {
    throw new StopError(
      `The archive type of ${asset.url} is not known. Use a .zip, .tar.gz or .tar.xz file.`,
    );
  }
  const archive = await getArchive(
    asset,
    join(options.cacheDir, `${sidecar.name}-${sidecar.version}`),
  );
  const archiveSize = (await stat(archive)).size;

  await mkdir(options.outDir, { recursive: true });
  const extension = triple.includes('windows') ? '.exe' : '';
  const destination = join(options.outDir, `${FILE_PREFIX}${sidecar.name}-${triple}${extension}`);
  const temporary = `${destination}.part-${process.pid}`;
  const binarySize = await extractFile(archive, asset.archivePath, temporary);
  // Remove the old file first. It can be a placeholder or a symbolic link.
  await rm(destination, { force: true });
  await rename(temporary, destination);
  await chmod(destination, 0o755);
  console.log(`Wrote ${destination} (${formatSize(binarySize)}).`);

  let versionLine = null;
  if (triple === options.host)
    versionLine = checkVersion(destination, sidecar.name, sidecar.version);
  return { name: sidecar.name, triple, archiveSize, binarySize, versionLine };
}

async function main() {
  const { values } = parseArgs({
    options: {
      target: { type: 'string' },
      all: { type: 'boolean' },
      manifest: { type: 'string' },
      'cache-dir': { type: 'string' },
      'out-dir': { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
    strict: true,
    allowPositionals: false,
  });
  if (values.help) {
    console.log(HELP);
    return;
  }
  if (values.all && values.target) throw new StopError('Use --target or --all. Do not use both.');

  const manifestPath = resolve(values.manifest ?? DEFAULT_MANIFEST);
  const sidecars = readManifest(JSON.parse(await readFile(manifestPath, 'utf8')));
  // The host triple is necessary for the default target and for the version check.
  const host = values.target ? hostOrNull() : hostTriple();
  const triples = values.all
    ? [...new Set(sidecars.flatMap((sidecar) => Object.keys(sidecar.assets)))]
    : [values.target ?? host];
  const options = {
    cacheDir: resolve(values['cache-dir'] ?? DEFAULT_CACHE),
    outDir: resolve(values['out-dir'] ?? DEFAULT_OUT),
    host,
  };

  const results = [];
  for (const triple of triples) {
    for (const sidecar of sidecars) results.push(await fetchSidecar(sidecar, triple, options));
  }

  const row = (/** @type {string[]} */ cells) =>
    [
      cells[0]?.padEnd(8),
      cells[1]?.padEnd(28),
      cells[2]?.padStart(10),
      cells[3]?.padStart(10),
      cells[4],
    ]
      .join('  ')
      .trimEnd();
  console.log('');
  console.log(row(['Program', 'Target triple', 'Archive', 'Binary', 'Version check']));
  for (const result of results) {
    console.log(
      row([
        result.name,
        result.triple,
        formatSize(result.archiveSize),
        formatSize(result.binarySize),
        result.versionLine ?? 'No check: the target is not the host.',
      ]),
    );
  }
}

/** Find the host triple for the version check. Return null if the function cannot find the triple. */
function hostOrNull() {
  try {
    return hostTriple();
  } catch {
    return null;
  }
}

try {
  await main();
} catch (error) {
  const usageError =
    error instanceof TypeError && String(error.code ?? '').startsWith('ERR_PARSE_ARGS');
  if (error instanceof StopError || usageError) {
    console.error(`Error: ${error.message}`);
  } else {
    console.error(error);
  }
  process.exitCode = usageError ? 2 : 1;
}
