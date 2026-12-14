// Tests for scripts/lib/archive.mjs. The tests make small archives in a temporary folder.

import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import { archiveKind, extractFile } from '../../../../scripts/lib/archive.mjs';
import { makeTar, makeZip } from './archive-writer.mjs';

const work = mkdtempSync(join(tmpdir(), 'panelscribe-archive-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));

/** Data that compresses well and data that does not compress. */
const TEXT = Buffer.from('pandoc '.repeat(50_000));
const RANDOM = randomBytes(300_000);

/** @param {string} name @param {Buffer} data */
function write(name, data) {
  const path = join(work, name);
  writeFileSync(path, data);
  return path;
}

describe('archiveKind', () => {
  it('finds the archive type from the file name', () => {
    expect(archiveKind('pandoc-3.14-windows-x86_64.zip')).toBe('zip');
    expect(archiveKind('pandoc-3.14-linux-amd64.tar.gz')).toBe('tar.gz');
    expect(archiveKind('typst-x86_64-apple-darwin.tar.xz')).toBe('tar.xz');
    expect(archiveKind('typst.pkg')).toBeNull();
  });
});

describe('extractFile from a ZIP file', () => {
  const zip = write(
    'tools.zip',
    makeZip([
      { name: 'pandoc-3.14/', data: Buffer.alloc(0), method: 0 },
      { name: 'pandoc-3.14/COPYRIGHT.txt', data: TEXT, method: 8 },
      { name: 'pandoc-3.14/pandoc.exe', data: RANDOM, method: 0 },
      { name: 'pandoc-3.14/empty.txt', data: Buffer.alloc(0), method: 0 },
    ]),
  );

  it('extracts a deflated entry', async () => {
    const out = join(work, 'copyright.txt');
    expect(await extractFile(zip, 'pandoc-3.14/COPYRIGHT.txt', out)).toBe(TEXT.length);
    expect(readFileSync(out).equals(TEXT)).toBe(true);
  });

  it('extracts a stored entry', async () => {
    const out = join(work, 'pandoc.exe');
    expect(await extractFile(zip, 'pandoc-3.14/pandoc.exe', out)).toBe(RANDOM.length);
    expect(readFileSync(out).equals(RANDOM)).toBe(true);
  });

  it('extracts an empty entry', async () => {
    const out = join(work, 'empty.txt');
    expect(await extractFile(zip, 'pandoc-3.14/empty.txt', out)).toBe(0);
  });

  it('writes over a file that exists', async () => {
    const out = write('placeholder.exe', Buffer.from('#!/bin/sh\nexit 1\n'));
    await extractFile(zip, 'pandoc-3.14/pandoc.exe', out);
    expect(readFileSync(out).equals(RANDOM)).toBe(true);
  });

  it('stops with an error if the entry does not exist and removes the output file', async () => {
    const out = join(work, 'missing.exe');
    await expect(extractFile(zip, 'pandoc-3.14/missing.exe', out)).rejects.toThrow(
      /does not contain pandoc-3\.14\/missing\.exe/,
    );
    expect(() => readFileSync(out)).toThrow();
  });

  it('stops with an error if the entry is a folder', async () => {
    await expect(extractFile(zip, 'pandoc-3.14/', join(work, 'folder'))).rejects.toThrow(
      /not a regular file/,
    );
  });

  it('stops with an error if the CRC-32 value is not correct', async () => {
    const bad = write('bad-crc.zip', makeZip([{ name: 'a.bin', data: TEXT, crc: 1234 }]));
    await expect(extractFile(bad, 'a.bin', join(work, 'a.bin'))).rejects.toThrow(/CRC-32/);
  });

  it('stops with an error if the file is not a ZIP file', async () => {
    const bad = write('not-a-zip.zip', Buffer.from('This is text.'));
    await expect(extractFile(bad, 'a.bin', join(work, 'b.bin'))).rejects.toThrow(/not a ZIP/);
  });
});

describe('extractFile from a .tar.gz file', () => {
  const longFolder = `pandoc-3.14/${'long-folder-name/'.repeat(8)}`;
  const tarGz = write(
    'tools.tar.gz',
    gzipSync(
      makeTar([
        { name: 'pandoc-3.14/share/man/pandoc.1', data: TEXT },
        { name: 'pandoc-3.14/bin/pandoc', data: RANDOM },
        { name: `${longFolder}gnu-long.bin`, data: TEXT.subarray(0, 1000), longName: true },
        { name: `${longFolder}pax-long.bin`, data: TEXT.subarray(0, 2000), paxPath: true },
        { name: 'bin/with-prefix', data: TEXT.subarray(0, 3000), prefix: 'pandoc-3.14' },
        { name: 'pandoc-3.14/bin/pandoc-lua', data: Buffer.alloc(0), type: '2' },
      ]),
    ),
  );

  it('extracts a file and skips the files before it', async () => {
    const out = join(work, 'pandoc');
    expect(await extractFile(tarGz, 'pandoc-3.14/bin/pandoc', out)).toBe(RANDOM.length);
    expect(readFileSync(out).equals(RANDOM)).toBe(true);
  });

  it('reads GNU long names, pax path records and ustar prefixes', async () => {
    const gnu = join(work, 'gnu.bin');
    await extractFile(tarGz, `${longFolder}gnu-long.bin`, gnu);
    expect(readFileSync(gnu).equals(TEXT.subarray(0, 1000))).toBe(true);
    const pax = join(work, 'pax.bin');
    await extractFile(tarGz, `${longFolder}pax-long.bin`, pax);
    expect(readFileSync(pax).equals(TEXT.subarray(0, 2000))).toBe(true);
    const prefixed = join(work, 'prefixed.bin');
    await extractFile(tarGz, 'pandoc-3.14/bin/with-prefix', prefixed);
    expect(readFileSync(prefixed).equals(TEXT.subarray(0, 3000))).toBe(true);
  });

  it('stops with an error for a symbolic link', async () => {
    await expect(
      extractFile(tarGz, 'pandoc-3.14/bin/pandoc-lua', join(work, 'lua')),
    ).rejects.toThrow(/not a regular file/);
  });

  it('stops with an error if the file does not exist', async () => {
    await expect(extractFile(tarGz, 'pandoc-3.14/bin/nothing', join(work, 'x'))).rejects.toThrow(
      /does not contain/,
    );
  });

  it('stops with an error if the archive ends in the file', async () => {
    const full = gzipSync(makeTar([{ name: 'a.bin', data: RANDOM }]));
    const { gunzipSync } = await import('node:zlib');
    const cut = write('cut.tar.gz', gzipSync(gunzipSync(full).subarray(0, 512 + 1000)));
    await expect(extractFile(cut, 'a.bin', join(work, 'cut.bin'))).rejects.toThrow(/ends before/);
  });
});

describe('extractFile from a .tar.xz file', () => {
  const hasXz = spawnSync('xz', ['--version']).status === 0;

  it.skipIf(!hasXz)('extracts a file with the system tar program', async () => {
    const source = join(work, 'xz-source');
    mkdirSync(join(source, 'typst-x86_64-unknown-linux-musl'), { recursive: true });
    writeFileSync(join(source, 'typst-x86_64-unknown-linux-musl', 'typst'), RANDOM);
    const archive = join(work, 'typst.tar.xz');
    const made = spawnSync('tar', ['-cJf', archive, 'typst-x86_64-unknown-linux-musl'], {
      cwd: source,
    });
    expect(made.status).toBe(0);
    const out = join(work, 'typst');
    expect(await extractFile(archive, 'typst-x86_64-unknown-linux-musl/typst', out)).toBe(
      RANDOM.length,
    );
    expect(readFileSync(out).equals(RANDOM)).toBe(true);
    await expect(extractFile(archive, 'nothing', join(work, 'nothing'))).rejects.toThrow(
      /exit code/,
    );
  });
});
