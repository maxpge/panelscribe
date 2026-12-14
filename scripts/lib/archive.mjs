// Extract one file from a .zip, .tar.gz or .tar.xz archive.
//
// - .zip and .tar.gz: this module reads the archive with Node only (node:zlib).
//   Thus the extraction operates on Linux, macOS and Windows with no external program.
// - .tar.xz: Node has no xz decoder. The module starts the system "tar" program with -J.
//   GNU tar (Linux, with xz-utils) and bsdtar (macOS, Windows 11) can read .tar.xz files.

import { spawn } from 'node:child_process';
import { createReadStream, createWriteStream } from 'node:fs';
import { open, rm, stat } from 'node:fs/promises';
import { basename, dirname } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip, createInflateRaw, crc32 } from 'node:zlib';

/**
 * Find the archive type from the file name.
 * @param {string} name
 * @returns {'zip' | 'tar.gz' | 'tar.xz' | null}
 */
export function archiveKind(name) {
  const lower = name.toLowerCase();
  if (lower.endsWith('.zip')) return 'zip';
  if (lower.endsWith('.tar.gz') || lower.endsWith('.tgz')) return 'tar.gz';
  if (lower.endsWith('.tar.xz') || lower.endsWith('.txz')) return 'tar.xz';
  return null;
}

/**
 * Extract the file "member" from "archive" and write it to "destination".
 * The function writes over a file that exists at "destination".
 * @param {string} archive The path of the archive.
 * @param {string} member The path of the file in the archive, with forward slashes.
 * @param {string} destination The path of the output file.
 * @returns {Promise<number>} The size of the output file in bytes.
 */
export async function extractFile(archive, member, destination) {
  const kind = archiveKind(archive);
  try {
    if (kind === 'zip') await extractFromZip(archive, member, destination);
    else if (kind === 'tar.gz') await extractFromTar(gunzipFile(archive), member, destination);
    else if (kind === 'tar.xz') await extractWithSystemTar(archive, member, destination);
    else
      throw new Error(
        `The archive type of ${archive} is not known. Use a .zip, .tar.gz or .tar.xz file.`,
      );
  } catch (error) {
    await rm(destination, { force: true });
    throw error;
  }
  return (await stat(destination)).size;
}

// ---------------------------------------------------------------------------
// ZIP

const EOCD_SIGNATURE = 0x06054b50;
const ZIP64_LOCATOR_SIGNATURE = 0x07064b50;
const ZIP64_EOCD_SIGNATURE = 0x06064b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const MAX32 = 0xffffffff;

/**
 * @param {import('node:fs/promises').FileHandle} handle
 * @param {number} position
 * @param {number} length
 */
async function readAt(handle, position, length) {
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await handle.read(buffer, 0, length, position);
  if (bytesRead !== length) throw new Error('The ZIP file is shorter than its directory tells.');
  return buffer;
}

/**
 * Read the central directory of a ZIP file.
 * @param {import('node:fs/promises').FileHandle} handle
 * @param {number} fileSize
 */
async function readCentralDirectory(handle, fileSize) {
  const tailLength = Math.min(fileSize, 22 + 0xffff);
  const tail = await readAt(handle, fileSize - tailLength, tailLength);
  let eocd = -1;
  for (let index = tail.length - 22; index >= 0; index -= 1) {
    if (tail.readUInt32LE(index) === EOCD_SIGNATURE) {
      eocd = index;
      break;
    }
  }
  if (eocd === -1) throw new Error('The file is not a ZIP file: the end record is missing.');
  let entries = tail.readUInt16LE(eocd + 10);
  let size = tail.readUInt32LE(eocd + 12);
  let offset = tail.readUInt32LE(eocd + 16);
  if (entries === 0xffff || size === MAX32 || offset === MAX32) {
    const locatorPosition = fileSize - tailLength + eocd - 20;
    const locator = await readAt(handle, locatorPosition, 20);
    if (locator.readUInt32LE(0) !== ZIP64_LOCATOR_SIGNATURE) {
      throw new Error('The ZIP64 end record is missing.');
    }
    const record = await readAt(handle, Number(locator.readBigUInt64LE(8)), 56);
    if (record.readUInt32LE(0) !== ZIP64_EOCD_SIGNATURE)
      throw new Error('The ZIP64 end record is not correct.');
    entries = Number(record.readBigUInt64LE(32));
    size = Number(record.readBigUInt64LE(40));
    offset = Number(record.readBigUInt64LE(48));
  }
  return { entries, directory: await readAt(handle, offset, size) };
}

/**
 * Find one entry in the central directory.
 * @param {Buffer} directory
 * @param {number} count
 * @param {string} member
 */
function findZipEntry(directory, count, member) {
  let position = 0;
  for (let index = 0; index < count; index += 1) {
    if (directory.readUInt32LE(position) !== CENTRAL_SIGNATURE) {
      throw new Error('The central directory of the ZIP file is not correct.');
    }
    const flags = directory.readUInt16LE(position + 8);
    const method = directory.readUInt16LE(position + 10);
    const crc = directory.readUInt32LE(position + 16);
    let compressedSize = directory.readUInt32LE(position + 20);
    let size = directory.readUInt32LE(position + 24);
    const nameLength = directory.readUInt16LE(position + 28);
    const extraLength = directory.readUInt16LE(position + 30);
    const commentLength = directory.readUInt16LE(position + 32);
    const externalAttributes = directory.readUInt32LE(position + 38);
    let localOffset = directory.readUInt32LE(position + 42);
    const nameStart = position + 46;
    const name = directory.toString(
      flags & 0x800 ? 'utf8' : 'latin1',
      nameStart,
      nameStart + nameLength,
    );
    const extraStart = nameStart + nameLength;
    if (name.replace(/\\/g, '/') === member) {
      // The ZIP64 extra field (ID 1) holds each value that is 0xFFFFFFFF in the main record.
      let extra = extraStart;
      while (extra + 4 <= extraStart + extraLength) {
        const id = directory.readUInt16LE(extra);
        const length = directory.readUInt16LE(extra + 2);
        if (id === 0x0001) {
          let field = extra + 4;
          if (size === MAX32) {
            size = Number(directory.readBigUInt64LE(field));
            field += 8;
          }
          if (compressedSize === MAX32) {
            compressedSize = Number(directory.readBigUInt64LE(field));
            field += 8;
          }
          if (localOffset === MAX32) localOffset = Number(directory.readBigUInt64LE(field));
        }
        extra += 4 + length;
      }
      const unixType = (externalAttributes >>> 16) & 0o170000;
      return {
        flags,
        method,
        crc,
        compressedSize,
        size,
        localOffset,
        isLink: unixType === 0o120000,
        isFolder: name.endsWith('/'),
      };
    }
    position = extraStart + extraLength + commentLength;
  }
  return null;
}

/** A stream that computes the CRC-32 value and counts the bytes. */
class Crc32Counter extends Transform {
  crc = 0;
  bytes = 0;
  /** @param {Buffer} chunk */
  _transform(chunk, _encoding, callback) {
    this.crc = crc32(chunk, this.crc);
    this.bytes += chunk.length;
    callback(null, chunk);
  }
}

/**
 * @param {string} archive
 * @param {string} member
 * @param {string} destination
 */
async function extractFromZip(archive, member, destination) {
  const handle = await open(archive, 'r');
  let entry;
  let dataStart;
  try {
    const { size: fileSize } = await handle.stat();
    const { entries, directory } = await readCentralDirectory(handle, fileSize);
    entry = findZipEntry(directory, entries, member);
    if (entry === null)
      throw new Error(`The archive ${basename(archive)} does not contain ${member}.`);
    if (entry.isFolder || entry.isLink)
      throw new Error(`${member} in ${basename(archive)} is not a regular file.`);
    if (entry.flags & 0x1) throw new Error(`${member} in ${basename(archive)} is encrypted.`);
    if (entry.method !== 0 && entry.method !== 8) {
      throw new Error(
        `${member} in ${basename(archive)} uses the compression method ${entry.method}. Only stored and deflate entries are supported.`,
      );
    }
    const local = await readAt(handle, entry.localOffset, 30);
    if (local.readUInt32LE(0) !== LOCAL_SIGNATURE)
      throw new Error('The local header of the ZIP entry is not correct.');
    dataStart = entry.localOffset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
  } finally {
    await handle.close();
  }

  const counter = new Crc32Counter();
  const output = createWriteStream(destination);
  if (entry.compressedSize === 0) {
    await finish(output);
  } else {
    const input = createReadStream(archive, {
      start: dataStart,
      end: dataStart + entry.compressedSize - 1,
    });
    if (entry.method === 8) await pipeline(input, createInflateRaw(), counter, output);
    else await pipeline(input, counter, output);
  }
  if (counter.bytes !== entry.size) {
    throw new Error(
      `${member} has ${counter.bytes} bytes after extraction. The ZIP directory gives ${entry.size} bytes.`,
    );
  }
  if (counter.crc >>> 0 !== entry.crc >>> 0)
    throw new Error(`The CRC-32 value of ${member} is not correct.`);
}

// ---------------------------------------------------------------------------
// TAR

/**
 * Open a .gz file as a stream of decompressed data. A read error stops the stream.
 * @param {string} path
 */
function gunzipFile(path) {
  const source = createReadStream(path);
  const gunzip = createGunzip();
  source.on('error', (error) => gunzip.destroy(error));
  return source.pipe(gunzip);
}

/**
 * Close a write stream and wait until the data is on the disk.
 * @param {import('node:fs').WriteStream} stream
 */
function finish(stream) {
  return new Promise((resolve, reject) => {
    stream.on('error', reject);
    stream.end(resolve);
  });
}

/**
 * Read a number field of a tar header: octal text, or base-256 if the first bit has the value 1.
 * @param {Buffer} field
 */
function tarNumber(field) {
  if ((field[0] ?? 0) & 0x80) {
    let value = 0n;
    for (let index = 0; index < field.length; index += 1) {
      value =
        (value << 8n) | BigInt(index === 0 ? (field[index] ?? 0) & 0x7f : (field[index] ?? 0));
    }
    return Number(value);
  }
  const text = field.toString('latin1').replace(/\0.*$/s, '').trim();
  return text === '' ? 0 : Number.parseInt(text, 8);
}

/** @param {Buffer} field */
function tarString(field) {
  const end = field.indexOf(0);
  return field.toString('utf8', 0, end === -1 ? field.length : end);
}

/**
 * Read the "path" record of a pax extended header.
 * @param {Buffer} data
 */
function paxPath(data) {
  let position = 0;
  let path = null;
  while (position < data.length) {
    const space = data.indexOf(0x20, position);
    if (space === -1) break;
    const length = Number.parseInt(data.toString('latin1', position, space), 10);
    if (!Number.isFinite(length) || length <= 0) break;
    const record = data.toString('utf8', space + 1, position + length - 1);
    const equals = record.indexOf('=');
    if (record.slice(0, equals) === 'path') path = record.slice(equals + 1);
    position += length;
  }
  return path;
}

/** @param {string} name */
function cleanTarName(name) {
  return name.replace(/^(\.\/)+/, '');
}

/**
 * Read a tar stream and write the file "member" to "destination".
 * The function supports ustar names with a prefix, GNU long names and pax path records.
 * @param {AsyncIterable<Buffer>} stream The decompressed tar stream.
 * @param {string} member
 * @param {string} destination
 */
export async function extractFromTar(stream, member, destination) {
  /** @type {Buffer[]} */
  let pending = [];
  let pendingBytes = 0;
  /** @type {null | { kind: 'skip' | 'write' | 'meta', remaining: number, padding: number, type: string, chunks: Buffer[] }} */
  let body = null;
  /** @type {string | null} */
  let nextName = null;
  /** @type {import('node:fs').WriteStream | null} */
  let output = null;
  let found = false;
  let done = false;

  /** @param {number} length */
  const take = (length) => {
    const all = pending.length === 1 ? pending[0] : Buffer.concat(pending);
    if (all === undefined) throw new Error('The tar reader has no data.');
    const head = all.subarray(0, length);
    const rest = all.subarray(length);
    pending = rest.length > 0 ? [rest] : [];
    pendingBytes = rest.length;
    return head;
  };

  for await (const chunk of stream) {
    if (done) continue;
    pending.push(chunk);
    pendingBytes += chunk.length;
    while (!done) {
      if (body !== null) {
        if (body.remaining > 0) {
          if (pendingBytes === 0) break;
          const part = take(Math.min(body.remaining, pendingBytes));
          body.remaining -= part.length;
          if (body.kind === 'meta') body.chunks.push(part);
          if (body.kind === 'write' && output !== null && !output.write(part)) {
            const writer = output;
            await new Promise((resolve) => writer.once('drain', resolve));
          }
          continue;
        }
        if (pendingBytes < body.padding) break;
        take(body.padding);
        if (body.kind === 'meta') {
          const data = Buffer.concat(body.chunks);
          if (body.type === 'L') nextName = tarString(data);
          if (body.type === 'x') nextName = paxPath(data) ?? nextName;
        }
        if (body.kind === 'write') {
          done = true;
          break;
        }
        body = null;
        continue;
      }
      if (pendingBytes < 512) break;
      const header = take(512);
      if (header.every((byte) => byte === 0)) {
        done = true;
        break;
      }
      const size = tarNumber(header.subarray(124, 136));
      const type = String.fromCharCode(header[156] ?? 0);
      const prefix = tarString(header.subarray(345, 500));
      const isUstar = header.toString('latin1', 257, 262) === 'ustar';
      const headerName = tarString(header.subarray(0, 100));
      const name = cleanTarName(
        nextName ?? (isUstar && prefix !== '' ? `${prefix}/${headerName}` : headerName),
      );
      const padding = (512 - (size % 512)) % 512;
      if (type === 'L' || type === 'x') {
        body = { kind: 'meta', remaining: size, padding, type, chunks: [] };
        continue;
      }
      if (type === 'g') {
        body = { kind: 'skip', remaining: size, padding, type, chunks: [] };
        continue;
      }
      nextName = null;
      if (name === member) {
        if (type !== '0' && type !== '\0' && type !== '7') {
          throw new Error(
            `${member} in the archive is not a regular file (type ${JSON.stringify(type)}).`,
          );
        }
        found = true;
        output = createWriteStream(destination);
        body = { kind: 'write', remaining: size, padding, type, chunks: [] };
        continue;
      }
      body = { kind: 'skip', remaining: size, padding, type, chunks: [] };
    }
  }
  if (output !== null) await finish(output);
  if (!found) throw new Error(`The archive does not contain ${member}.`);
  if (!done) throw new Error(`The archive ends before the end of ${member}.`);
}

/**
 * Extract one file from a .tar.xz archive with the system tar program.
 * The function sends the file to the standard output of tar (-O). Thus tar writes no other files.
 * @param {string} archive
 * @param {string} member
 * @param {string} destination
 */
async function extractWithSystemTar(archive, member, destination) {
  const output = createWriteStream(destination);
  // Use the folder of the archive as the working folder and a relative file name.
  // GNU tar on Windows reads "C:" in a path as a remote host name.
  const child = spawn('tar', ['-xJOf', basename(archive), member], {
    cwd: dirname(archive),
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  /** @type {Buffer[]} */
  const errors = [];
  child.stderr.on('data', (chunk) => errors.push(chunk));
  const exit = new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => resolve(code));
  });
  try {
    await pipeline(child.stdout, output);
  } catch (error) {
    child.kill();
    throw error;
  }
  let code;
  try {
    code = await exit;
  } catch (error) {
    throw new Error(
      `The script cannot start "tar" for ${basename(archive)}: ${String(error)}. Install a tar program that can read .tar.xz files.`,
      { cause: error },
    );
  }
  if (code !== 0) {
    const message = Buffer.concat(errors).toString('utf8').trim();
    throw new Error(
      `"tar -xJOf ${basename(archive)} ${member}" stopped with exit code ${code}. ${message}`,
    );
  }
}
