// Tests for scripts/fetch-sidecars.mjs. The tests use "file:" URLs. Thus they do not use the network.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import { makeTar, makeZip } from './archive-writer.mjs';

const SCRIPT = fileURLToPath(new URL('../../../../scripts/fetch-sidecars.mjs', import.meta.url));
const work = mkdtempSync(join(tmpdir(), 'panelscribe-fetch-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));

const WINDOWS = 'x86_64-pc-windows-msvc';
const BINARY = Buffer.from('MZ fake Windows program for the test');

/** @param {Buffer} data */
const sha256 = (data) => createHash('sha256').update(data).digest('hex');

/**
 * Make a test case folder with an archive, a manifest, a cache folder and an output folder.
 * @param {string} name
 * @param {Buffer} archiveData
 * @param {string} archiveName
 * @param {Record<string, { archivePath: string, sha256?: string }>} assets Target triple to asset.
 * @param {string} [version]
 */
function setup(name, archiveData, archiveName, assets, version = '1.0') {
  const dir = join(work, name);
  mkdirSync(dir, { recursive: true });
  const archive = join(dir, archiveName);
  writeFileSync(archive, archiveData);
  const manifestAssets = Object.fromEntries(
    Object.entries(assets).map(([triple, asset]) => [
      triple,
      {
        url: pathToFileURL(archive).href,
        sha256: asset.sha256 ?? sha256(archiveData),
        archivePath: asset.archivePath,
      },
    ]),
  );
  const manifest = join(dir, 'sidecars.json');
  writeFileSync(
    manifest,
    JSON.stringify({ $comment: 'Test manifest.', tool: { version, assets: manifestAssets } }),
  );
  return { dir, manifest, cache: join(dir, 'cache'), out: join(dir, 'out') };
}

/** @param {{ manifest: string, cache: string, out: string }} test @param {string[]} args */
function runScript(test, args) {
  const result = spawnSync(
    process.execPath,
    [
      SCRIPT,
      '--manifest',
      test.manifest,
      '--cache-dir',
      test.cache,
      '--out-dir',
      test.out,
      ...args,
    ],
    { encoding: 'utf8' },
  );
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** Find the host triple as the script does. */
function hostTriple() {
  const rustc = spawnSync('rustc', ['-vV'], { encoding: 'utf8' });
  const match = rustc.status === 0 ? /^host:\s*(\S+)$/m.exec(rustc.stdout) : null;
  if (match?.[1]) return match[1];
  const arch = { x64: 'x86_64', arm64: 'aarch64' }[process.arch];
  const os = { linux: 'unknown-linux-gnu', darwin: 'apple-darwin', win32: 'pc-windows-msvc' }[
    process.platform
  ];
  return `${arch}-${os}`;
}

describe('fetch-sidecars.mjs', () => {
  it('extracts a ZIP asset, writes over a placeholder and sets the executable bit', () => {
    const zip = makeZip([{ name: 'tool-1.0/tool.exe', data: BINARY }]);
    const test = setup('zip', zip, 'tool-1.0-windows.zip', {
      [WINDOWS]: { archivePath: 'tool-1.0/tool.exe' },
    });
    mkdirSync(test.out, { recursive: true });
    const target = join(test.out, `panelscribe-tool-${WINDOWS}.exe`);
    writeFileSync(target, '#!/bin/sh\necho placeholder\nexit 1\n');

    const result = runScript(test, ['--target', WINDOWS]);
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(readFileSync(target).equals(BINARY)).toBe(true);
    if (process.platform !== 'win32') expect(statSync(target).mode & 0o111).toBe(0o111);
    expect(existsSync(join(test.cache, 'tool-1.0', 'tool-1.0-windows.zip'))).toBe(true);
    expect(result.stdout).toContain('No check: the target is not the host.');
    // A Linux package must not install a file with only the program name. See sidecar.rs.
    expect(existsSync(join(test.out, `tool-${WINDOWS}.exe`))).toBe(false);
  });

  it('stops with exit code 1 if the SHA-256 value is different', () => {
    const zip = makeZip([{ name: 'tool.exe', data: BINARY }]);
    const test = setup('bad-hash', zip, 'tool.zip', {
      [WINDOWS]: { archivePath: 'tool.exe', sha256: '0'.repeat(64) },
    });
    const result = runScript(test, ['--target', WINDOWS]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`The SHA-256 value of tool.zip is ${sha256(zip)}`);
    expect(existsSync(join(test.out, `panelscribe-tool-${WINDOWS}.exe`))).toBe(false);
    expect(existsSync(join(test.cache, 'tool-1.0', 'tool.zip'))).toBe(false);
    expect(existsSync(join(test.cache, 'tool-1.0', 'tool.zip.part'))).toBe(false);
  });

  it('downloads a cached file again if its SHA-256 value is different', () => {
    const zip = makeZip([{ name: 'tool.exe', data: BINARY }]);
    const test = setup('bad-cache', zip, 'tool.zip', { [WINDOWS]: { archivePath: 'tool.exe' } });
    mkdirSync(join(test.cache, 'tool-1.0'), { recursive: true });
    writeFileSync(join(test.cache, 'tool-1.0', 'tool.zip'), 'damaged');
    const result = runScript(test, ['--target', WINDOWS]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('has a different SHA-256 value');
    expect(readFileSync(join(test.cache, 'tool-1.0', 'tool.zip')).equals(zip)).toBe(true);
  });

  it('stops with exit code 1 if the manifest has no asset for the target', () => {
    const zip = makeZip([{ name: 'tool.exe', data: BINARY }]);
    const test = setup('no-asset', zip, 'tool.zip', { [WINDOWS]: { archivePath: 'tool.exe' } });
    const result = runScript(test, ['--target', 'aarch64-apple-darwin']);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('no complete asset for tool and aarch64-apple-darwin');
  });

  it('stops with exit code 2 for an unknown option', () => {
    const result = spawnSync(process.execPath, [SCRIPT, '--no-such-option'], { encoding: 'utf8' });
    expect(result.status).toBe(2);
  });

  it.skipIf(process.platform === 'win32')(
    'runs the program with --version if the target is the host',
    () => {
      const host = hostTriple();
      const good = Buffer.from('#!/bin/sh\necho "tool 1.0 (test)"\n');
      const tarGz = gzipSync(makeTar([{ name: 'tool-1.0/bin/tool', data: good }]));
      const test = setup('host', tarGz, 'tool.tar.gz', {
        [host]: { archivePath: 'tool-1.0/bin/tool' },
      });
      const result = runScript(test, []);
      expect(result.stderr).toBe('');
      expect(result.status).toBe(0);
      expect(result.stdout).toContain('tool 1.0 (test)');
      expect(existsSync(join(test.out, `panelscribe-tool-${host}`))).toBe(true);

      // Some programs write the name of their file in the version line.
      const named = Buffer.from('#!/bin/sh\necho "panelscribe-tool 1.0"\n');
      const namedTar = gzipSync(makeTar([{ name: 'tool-1.0/bin/tool', data: named }]));
      const withFileName = setup('host-file-name', namedTar, 'tool.tar.gz', {
        [host]: { archivePath: 'tool-1.0/bin/tool' },
      });
      const accepted = runScript(withFileName, []);
      expect(accepted.stderr).toBe('');
      expect(accepted.status).toBe(0);

      const wrong = setup(
        'host-wrong',
        tarGz,
        'tool.tar.gz',
        {
          [host]: { archivePath: 'tool-1.0/bin/tool' },
        },
        '2.0',
      );
      const failed = runScript(wrong, []);
      expect(failed.status).toBe(1);
      expect(failed.stderr).toContain('The pinned version is 2.0.');
    },
  );
});
