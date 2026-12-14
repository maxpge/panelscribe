// Make small .zip and .tar archives for the tests of scripts/lib/archive.mjs.
// The writers support only the features that the tests need.

import { crc32, deflateRawSync } from 'node:zlib';

/**
 * Make a ZIP file.
 * @param {{ name: string, data: Buffer, method?: 0 | 8, crc?: number }[]} entries
 * @returns {Buffer}
 */
export function makeZip(entries) {
  /** @type {Buffer[]} */
  const locals = [];
  /** @type {Buffer[]} */
  const centrals = [];
  let offset = 0;
  for (const entry of entries) {
    const method = entry.method ?? 8;
    const compressed = method === 8 ? deflateRawSync(entry.data) : entry.data;
    const name = Buffer.from(entry.name, 'utf8');
    const crc = entry.crc ?? crc32(entry.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc >>> 0, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x031e, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc >>> 0, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE((0o100755 << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, compressed);
    centrals.push(central, name);
    offset += local.length + name.length + compressed.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

/**
 * Make one tar header block.
 * @param {string} name
 * @param {number} size
 * @param {string} type
 * @param {string} [prefix]
 */
function tarHeader(name, size, type, prefix = '') {
  const header = Buffer.alloc(512);
  header.write(name.slice(0, 100), 0, 'utf8');
  header.write('0000755\0', 100, 'latin1');
  header.write('0000000\0', 108, 'latin1');
  header.write('0000000\0', 116, 'latin1');
  header.write(`${size.toString(8).padStart(11, '0')}\0`, 124, 'latin1');
  header.write('00000000000\0', 136, 'latin1');
  header.write('        ', 148, 'latin1');
  header.write(type, 156, 'latin1');
  header.write('ustar\0', 257, 'latin1');
  header.write('00', 263, 'latin1');
  header.write(prefix, 345, 'utf8');
  let sum = 0;
  for (const byte of header) sum += byte;
  header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'latin1');
  return header;
}

/** @param {Buffer} data */
function padded(data) {
  const padding = (512 - (data.length % 512)) % 512;
  return Buffer.concat([data, Buffer.alloc(padding)]);
}

/**
 * Make a tar file.
 * Each entry can use a GNU long name ("longName") or a pax path record ("paxPath").
 * @param {{ name: string, data: Buffer, type?: string, prefix?: string, longName?: boolean, paxPath?: boolean }[]} entries
 * @returns {Buffer}
 */
export function makeTar(entries) {
  /** @type {Buffer[]} */
  const blocks = [];
  for (const entry of entries) {
    let headerName = entry.name;
    if (entry.longName) {
      const longName = Buffer.from(`${entry.name}\0`, 'utf8');
      blocks.push(tarHeader('././@LongLink', longName.length, 'L'), padded(longName));
      headerName = entry.name.slice(0, 99);
    }
    if (entry.paxPath) {
      const body = ` path=${entry.name}\n`;
      let length = body.length;
      while (`${length}${body}`.length !== length) length = `${length}${body}`.length;
      const record = Buffer.from(`${length}${body}`, 'utf8');
      blocks.push(tarHeader('PaxHeader', record.length, 'x'), padded(record));
      headerName = 'short-name-in-header';
    }
    blocks.push(
      tarHeader(headerName, entry.data.length, entry.type ?? '0', entry.prefix),
      padded(entry.data),
    );
  }
  blocks.push(Buffer.alloc(1024));
  return Buffer.concat(blocks);
}
