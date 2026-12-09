// A small ZIP writer and reader, enough for OPC packages such as 3MF. No dependency: DEFLATE comes from the platform's
// CompressionStream / DecompressionStream ('deflate-raw'); when a platform lacks them entries are stored uncompressed, which is
// still a valid ZIP. Entries are written in the order given (3MF wants [Content_Types].xml first). No ZIP64: a package is limited
// to 65,535 entries and 4 GiB, far beyond any 3MF this app produces, and larger input is refused rather than written corrupt.

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

const TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

const toBytes = (data) => (typeof data === 'string' ? encoder.encode(data) : data instanceof Uint8Array ? data : new Uint8Array(data));

async function pipe(bytes, stream) {
  const writer = stream.writable.getWriter();
  const written = writer.write(bytes).then(() => writer.close());
  const chunks = [];
  const reader = stream.readable.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  await written;
  const out = new Uint8Array(chunks.reduce((n, chunk) => n + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.length; }
  return out;
}

export const canDeflate = () => typeof CompressionStream === 'function';
export const deflateRaw = (bytes) => pipe(bytes, new CompressionStream('deflate-raw'));
export const inflateRaw = (bytes) => pipe(bytes, new DecompressionStream('deflate-raw'));

// MS-DOS date/time, 1980 to 2107, two-second resolution.
function dosDateTime(date) {
  const year = Math.min(2107, Math.max(1980, date.getFullYear()));
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

// entries: [{ name, data: string | Uint8Array }]. Returns the finished archive as a Uint8Array.
export async function createZip(entries, { date = new Date(), compress = true } = {}) {
  if (!Array.isArray(entries) || !entries.length) throw new Error('A ZIP archive needs at least one entry.');
  if (entries.length > 0xfffe) throw new Error('Too many entries for a ZIP archive.');
  const stamp = dosDateTime(date);
  const useDeflate = compress && canDeflate();
  const names = new Set();
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const entry of entries) {
    const name = encoder.encode(String(entry.name));
    if (!entry.name || name.length > 0xffff || String(entry.name).startsWith('/') || String(entry.name).includes('\\')) throw new Error(`Invalid ZIP entry name: ${entry.name}`);
    if (names.has(entry.name)) throw new Error(`Duplicate ZIP entry name: ${entry.name}`);
    names.add(entry.name);
    const raw = toBytes(entry.data);
    if (raw.length >= 0xffffffff) throw new Error('A ZIP entry exceeds 4 GiB.');
    let data = raw;
    let method = 0;
    if (useDeflate && raw.length) {
      const packed = await deflateRaw(raw);
      if (packed.length < raw.length) { data = packed; method = 8; }
    }
    const crc = crc32(raw);
    const local = new Uint8Array(30 + name.length);
    const view = new DataView(local.buffer);
    view.setUint32(0, 0x04034b50, true);
    view.setUint16(4, 20, true); // version needed
    view.setUint16(6, 0x0800, true); // UTF-8 names
    view.setUint16(8, method, true);
    view.setUint16(10, stamp.time, true);
    view.setUint16(12, stamp.date, true);
    view.setUint32(14, crc, true);
    view.setUint32(18, data.length, true);
    view.setUint32(22, raw.length, true);
    view.setUint16(26, name.length, true);
    view.setUint16(28, 0, true);
    local.set(name, 30);
    const central = new Uint8Array(46 + name.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true); // version made by
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, method, true);
    cv.setUint16(12, stamp.time, true);
    cv.setUint16(14, stamp.date, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, raw.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    central.set(name, 46);
    locals.push(local, data);
    centrals.push(central);
    offset += local.length + data.length;
    if (offset >= 0xffffffff) throw new Error('The ZIP archive exceeds 4 GiB.');
  }
  const centralSize = centrals.reduce((n, part) => n + part.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  const parts = [...locals, ...centrals, end];
  const out = new Uint8Array(offset + centralSize + 22);
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

// Reads every entry of a ZIP archive (stored or deflated), checking each CRC-32 and size. Returns a Map of name -> Uint8Array
// in archive order. Throws on anything malformed. Used by tests and by anything that must verify a package it wrote.
export async function readZip(input) {
  const bytes = toBytes(input);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Not a ZIP archive: end of central directory is missing.');
  const count = view.getUint16(eocd + 10, true);
  let at = view.getUint32(eocd + 16, true);
  const files = new Map();
  for (let n = 0; n < count; n++) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error('Corrupt ZIP central directory.');
    const method = view.getUint16(at + 10, true);
    const crc = view.getUint32(at + 16, true);
    const packed = view.getUint32(at + 20, true);
    const size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    const localAt = view.getUint32(at + 42, true);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    if (view.getUint32(localAt, true) !== 0x04034b50) throw new Error(`Corrupt ZIP local header for ${name}.`);
    const start = localAt + 30 + view.getUint16(localAt + 26, true) + view.getUint16(localAt + 28, true);
    const body = bytes.subarray(start, start + packed);
    let data;
    if (method === 0) data = body;
    else if (method === 8) data = await inflateRaw(body);
    else throw new Error(`Unsupported ZIP compression method ${method} for ${name}.`);
    if (data.length !== size) throw new Error(`ZIP entry ${name} has the wrong size.`);
    if (crc32(data) !== crc) throw new Error(`ZIP entry ${name} fails its CRC-32 check.`);
    if (files.has(name)) throw new Error(`Duplicate ZIP entry ${name}.`);
    files.set(name, data);
    at += 46 + nameLength + extraLength + commentLength;
  }
  return files;
}
