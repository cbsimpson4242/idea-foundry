// Two same-height PNG screenshots side by side in one PNG (the instant-preview browser test puts each proxy mid-drag next to the
// exact preview of the same value), with a thin divider. Node only: zlib and the decoder of screenshot-assertions.js.
import { deflateSync } from 'node:zlib';
import { decodePng } from './screenshot-assertions.js';

const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (bytes) => { let c = 0xffffffff; for (const byte of bytes) c = CRC[(c ^ byte) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, body) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length, 0);
  head.write(type, 4, 'latin1');
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0);
  return Buffer.concat([head, body, tail]);
}

export function sideBySide(left, right, gap = 6) {
  const a = decodePng(left), b = decodePng(right);
  const height = Math.max(a.height, b.height), width = a.width + gap + b.width;
  const raw = Buffer.alloc((width * 3 + 1) * height, 0);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1) + 1;
    for (let x = 0; x < width; x++) {
      const [image, at] = x < a.width ? [a, x] : x < a.width + gap ? [null, 0] : [b, x - a.width - gap];
      const out = row + x * 3;
      if (!image) { raw[out] = raw[out + 1] = raw[out + 2] = 230; continue; }
      if (y >= image.height) continue;
      const source = (y * image.width + at) * image.channels;
      raw[out] = image.pixels[source]; raw[out + 1] = image.pixels[source + 1]; raw[out + 2] = image.pixels[source + 2];
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4);
  header[8] = 8; header[9] = 2; header[10] = 0; header[11] = 0; header[12] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
