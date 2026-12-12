// A geometry cache entry (geometry-cache.js) as bytes, so it can travel through the project store (geometry-share.js) and come back
// as exactly the value it was. The entry itself is not changed or looked into here: any value IndexedDB would keep for it (plain
// objects and arrays, strings, numbers, booleans, null, undefined, typed arrays, ArrayBuffers, Maps, Sets, Dates, BigInts) goes
// through, and anything else (a class instance, a function, a cycle) refuses to encode, so nothing is shared rather than something
// changed. Whatever comes back is checked by the cache exactly like an entry of its own (format, engine, every step key, counts,
// seal, shapes that read back): decoding only refuses bytes that are not an entry's at all.
//
// Layout (little-endian): 'IFGE', u32 codec version, u32 byte length of the JSON, the JSON (UTF-8), zero padding to a multiple of 8,
// then the binary section: the bytes of every typed array and ArrayBuffer, each starting at a multiple of 8. In the JSON a value
// that JSON cannot hold is a one-member object whose name is a tag: {"$a": [type, offset, length]} a typed array, {"$B": [offset,
// bytes]} an ArrayBuffer, {"$m": [[key, value] ...]} a Map, {"$s": [...]} a Set, {"$u": 0} undefined, {"$h": 0} an array hole,
// {"$n": "NaN" | "Infinity" | "-Infinity" | "-0"} a number, {"$d": time} a Date, {"$b": "digits"} a BigInt. An object's own member
// whose name starts with '$' is written with one more '$' in front, so no data can pass for a tag. The encoder places the binary
// data in the order the values are written, so a decoder walking the JSON in the same order meets the ranges in increasing order.
// Transfer form: those bytes gzip-compressed (CompressionStream); the store keeps them as they are.
//
// Decoding is bounded by the bytes themselves, whatever they claim: the decoded size is the one the record says (and at most what
// arrives), each range of the binary section may be used once, in increasing order and without overlapping another (so all the
// arrays together never hold more than the section), nesting is at most MAX_DEPTH deep and a BigInt at most MAX_DIGITS digits. A
// refusal because of what the bytes hold is a `damaged` error (isDamaged): only those prove an entry bad; any other failure (the
// browser could not allocate the memory, the transfer stopped) says nothing about the entry.

export const ENTRY_CODEC = 1;
const MAGIC = [0x49, 0x46, 0x47, 0x45]; // 'IFGE'
const HEAD = 12;
const TYPES = { Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array, BigInt64Array, BigUint64Array };
const TAGS = new Set(['$a', '$B', '$m', '$s', '$u', '$h', '$n', '$d', '$b']);
const littleEndian = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
export const MAX_DEPTH = 256;
const MAX_DIGITS = 4096;
const FIRST_CHUNK = 16 * 1024 * 1024; // the decoded bytes are allocated as they arrive, never all at once on the record's word
const damaged = (message) => Object.assign(new Error(message), { damaged: true });
// Whether `error` proves the bytes are not a whole entry (as opposed to a failure of this browser or of the transfer).
export const isDamaged = (error) => error?.damaged === true;
const align = (offset) => Math.ceil(offset / 8) * 8;

// `entry` as bytes: { parts, size } (parts: Uint8Arrays to put in a Blob in order; `size` their total). Throws when the value holds
// something that cannot be carried faithfully.
export function encodeEntry(entry) {
  if (!littleEndian) throw new Error('this computer stores numbers big-endian; geometry is not shared from it');
  const blobs = [];
  let binary = 0;
  const keep = (bytes) => { const offset = binary; blobs.push({ offset, bytes }); binary = align(offset + bytes.byteLength); return offset; };
  const ancestors = new Set();
  const number = (value) => (Number.isNaN(value) ? { $n: 'NaN' } : value === Infinity ? { $n: 'Infinity' } : value === -Infinity ? { $n: '-Infinity' } : Object.is(value, -0) ? { $n: '-0' } : value);
  const walk = (value) => {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
    if (value === undefined) return { $u: 0 };
    if (typeof value === 'number') return number(value);
    if (typeof value === 'bigint') return { $b: value.toString() };
    if (typeof value !== 'object') throw new Error(`a ${typeof value} cannot be shared`);
    if (ArrayBuffer.isView(value)) {
      const type = value.constructor?.name;
      if (TYPES[type] !== value.constructor) throw new Error(`a ${type ?? 'view'} cannot be shared`);
      return { $a: [type, keep(new Uint8Array(value.buffer, value.byteOffset, value.byteLength)), value.length] };
    }
    if (value instanceof ArrayBuffer) return { $B: [keep(new Uint8Array(value)), value.byteLength] };
    if (value instanceof Date) return { $d: number(value.getTime()) };
    if (ancestors.has(value)) throw new Error('a value that contains itself cannot be shared');
    ancestors.add(value);
    try {
      if (Array.isArray(value)) {
        const out = new Array(value.length);
        for (let index = 0; index < value.length; index++) out[index] = index in value ? walk(value[index]) : { $h: 0 };
        return out;
      }
      if (value instanceof Map) return { $m: [...value].map(([key, item]) => [walk(key), walk(item)]) };
      if (value instanceof Set) return { $s: [...value].map(walk) };
      const proto = Object.getPrototypeOf(value);
      if (proto !== Object.prototype && proto !== null) throw new Error(`a ${value.constructor?.name ?? 'value'} cannot be shared`);
      const out = {};
      for (const key of Object.keys(value)) Object.defineProperty(out, key.startsWith('$') ? `$${key}` : key, { value: walk(value[key]), writable: true, enumerable: true, configurable: true });
      return out;
    } finally { ancestors.delete(value); }
  };
  const json = new TextEncoder().encode(JSON.stringify(walk(entry)));
  const head = new Uint8Array(HEAD);
  head.set(MAGIC);
  const view = new DataView(head.buffer);
  view.setUint32(4, ENTRY_CODEC, true);
  view.setUint32(8, json.byteLength, true);
  const start = align(HEAD + json.byteLength);
  const parts = [head, json, new Uint8Array(start - HEAD - json.byteLength)];
  let at = 0;
  for (const { offset, bytes } of blobs) {
    if (offset > at) parts.push(new Uint8Array(offset - at));
    parts.push(bytes);
    at = offset + bytes.byteLength;
  }
  return { parts, size: start + at };
}

// The value `bytes` (a Uint8Array: encodeEntry's parts, in one) hold. Throws on anything that is not such bytes. Every typed array
// gets its own buffer (one shared buffer would be stored whole with each of them).
export function decodeEntry(bytes) {
  if (!littleEndian) throw new Error('this computer stores numbers big-endian; shared geometry cannot be read on it');
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < HEAD || MAGIC.some((byte, index) => bytes[index] !== byte)) throw damaged('these are not the bytes of a geometry entry');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(4, true) !== ENTRY_CODEC) throw damaged('the geometry entry is written in another version');
  const length = view.getUint32(8, true);
  const start = align(HEAD + length);
  if (start > bytes.byteLength) throw damaged('the geometry entry is cut short');
  let tree;
  try { tree = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(HEAD, HEAD + length))); }
  catch (error) { if (error instanceof RangeError) throw error; throw damaged('the geometry entry has a damaged index'); }
  const binary = bytes.byteLength - start;
  // Each range once, in increasing order, none overlapping another: the arrays together hold at most the binary section.
  let next = 0;
  const slice = (offset, size) => {
    if (!(Number.isSafeInteger(offset) && Number.isSafeInteger(size) && offset >= 0 && size >= 0 && offset % 8 === 0 && offset + size <= binary)) throw damaged('the geometry entry has data out of range');
    if (offset < next) throw damaged('the geometry entry uses its data twice');
    next = offset + size;
    return bytes.buffer.slice(bytes.byteOffset + start + offset, bytes.byteOffset + start + offset + size);
  };
  const numbers = { NaN, Infinity, '-Infinity': -Infinity, '-0': -0 };
  const number = (value) => {
    if (typeof value === 'number') return value;
    if (value && typeof value === 'object' && Object.keys(value).length === 1 && Object.hasOwn(numbers, value.$n)) return numbers[value.$n];
    throw damaged('the geometry entry has a damaged number');
  };
  const set = (out, key, value) => Object.defineProperty(out, key, { value, writable: true, enumerable: true, configurable: true });
  const walk = (value, depth) => {
    if (value === null || typeof value !== 'object') return value;
    if (depth > MAX_DEPTH) throw damaged('the geometry entry is nested too deeply');
    const inner = (item) => walk(item, depth + 1);
    if (Array.isArray(value)) {
      const out = new Array(value.length);
      value.forEach((item, index) => { if (!(item && typeof item === 'object' && !Array.isArray(item) && Object.keys(item).length === 1 && Object.hasOwn(item, '$h'))) out[index] = inner(item); });
      return out;
    }
    const keys = Object.keys(value);
    if (keys.length === 1 && TAGS.has(keys[0])) {
      const [tag] = keys, data = value[tag];
      if (tag === '$u') return undefined;
      if (tag === '$n') return number(value);
      if (tag === '$d') return new Date(number(data));
      if (tag === '$b') { if (typeof data !== 'string' || data.length > MAX_DIGITS || !/^-?[0-9]+$/.test(data)) throw damaged('the geometry entry has a damaged number'); return BigInt(data); }
      if (tag === '$m' && Array.isArray(data)) return new Map(data.map((pair) => { if (!Array.isArray(pair) || pair.length !== 2) throw damaged('the geometry entry has a damaged map'); return [inner(pair[0]), inner(pair[1])]; }));
      if (tag === '$s' && Array.isArray(data)) return new Set(data.map(inner));
      if (tag === '$B' && Array.isArray(data) && data.length === 2) return slice(data[0], data[1]);
      if (tag === '$a' && Array.isArray(data) && data.length === 3 && Object.hasOwn(TYPES, data[0])) {
        const Type = TYPES[data[0]];
        if (!Number.isSafeInteger(data[2]) || data[2] < 0) throw damaged('the geometry entry has a damaged array');
        return new Type(slice(data[1], data[2] * Type.BYTES_PER_ELEMENT));
      }
      throw damaged('the geometry entry has a damaged value');
    }
    const out = {};
    for (const key of keys) {
      if (key.startsWith('$') && !key.startsWith('$$')) throw damaged('the geometry entry has a damaged value');
      set(out, key.startsWith('$') ? key.slice(1) : key, inner(value[key]));
    }
    return out;
  };
  return walk(tree, 0);
}

// The transfer form: `entry` encoded and gzip-compressed, as a Blob (`size`: its encoded, uncompressed size).
export async function packEntry(entry, { signal } = {}) {
  const { parts, size } = encodeEntry(entry);
  const packed = new Blob(parts).stream().pipeThrough(new CompressionStream('gzip'), signal ? { signal } : undefined);
  return { blob: await new Response(packed).blob(), size };
}

// The entry in a gzip-compressed `source` (a Uint8Array, a Blob or a ReadableStream of bytes) that decodes to exactly `size` bytes:
// more or fewer is refused (a stream that would grow without bound stops at `size`). The memory grows with what arrives. When the
// source is whole (bytes or a Blob, whose sha256 the caller checked), compressed data that does not decompress is `damaged`; from
// a stream it may be the transfer that failed, so it is not.
export async function unpackEntry(source, { size, signal } = {}) {
  if (!(Number.isSafeInteger(size) && size >= HEAD)) throw damaged('the geometry entry has no proper size');
  const whole = source instanceof Uint8Array || (typeof Blob !== 'undefined' && source instanceof Blob);
  const input = source instanceof Uint8Array ? new Blob([source]).stream() : whole ? source.stream() : source;
  const reader = input.pipeThrough(new DecompressionStream('gzip'), signal ? { signal } : undefined).getReader();
  let bytes = new Uint8Array(Math.min(size, FIRST_CHUNK));
  let at = 0;
  try {
    for (;;) {
      let step;
      try { step = await reader.read(); }
      catch (error) { if (whole && !signal?.aborted && !(error instanceof RangeError)) throw damaged('the geometry entry\'s compressed bytes are damaged'); throw error; }
      const { done, value } = step;
      if (done) break;
      if (at + value.byteLength > size) throw damaged('the geometry entry is larger than its record says');
      if (at + value.byteLength > bytes.byteLength) {
        const grown = new Uint8Array(Math.min(size, Math.max(bytes.byteLength * 2, at + value.byteLength)));
        grown.set(bytes.subarray(0, at));
        bytes = grown;
      }
      bytes.set(value, at);
      at += value.byteLength;
    }
  } catch (error) { void reader.cancel().catch(() => {}); throw error; }
  if (at !== size) throw damaged('the geometry entry is smaller than its record says');
  return decodeEntry(bytes);
}
