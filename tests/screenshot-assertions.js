import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';

// Compare image bytes without asking Node's assertion formatter to diff Buffers.
// Keep original images on disk so a failed visual check remains inspectable.
// Minimal 8-bit, non-interlaced PNG decoder (Playwright screenshots) for tolerance checks.
export function decodePng(buffer) {
  if (buffer.readUInt32BE(0) !== 0x89504e47) throw new TypeError('Not a PNG');
  let offset = 8, width = 0, height = 0, channels = 0;
  const data = [];
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('latin1', offset + 4, offset + 8);
    const body = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0); height = body.readUInt32BE(4);
      if (body[8] !== 8 || body[12] !== 0 || ![2, 6].includes(body[9])) throw new TypeError('Unsupported PNG format');
      channels = body[9] === 6 ? 4 : 3;
    } else if (type === 'IDAT') data.push(body);
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(data));
  const stride = width * channels;
  const pixels = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const left = x >= channels ? pixels[y * stride + x - channels] : 0;
      const up = y ? pixels[(y - 1) * stride + x] : 0;
      const upLeft = y && x >= channels ? pixels[(y - 1) * stride + x - channels] : 0;
      const predictor = [0, left, up, (left + up) >> 1, (() => {
        const estimate = left + up - upLeft;
        const [a, b, c] = [Math.abs(estimate - left), Math.abs(estimate - up), Math.abs(estimate - upLeft)];
        return a <= b && a <= c ? left : b <= c ? up : upLeft;
      })()][filter];
      pixels[y * stride + x] = (line[x] + predictor) & 255;
    }
  }
  return { width, height, channels, pixels };
}

// Same-size images whose only differences are faint anti-aliasing noise: at most
// `maxPixels` pixels may differ by more than `maxDelta` in any channel.
export function imagesSimilar(actual, expected, { maxDelta = 16, maxPixels = 24 } = {}) {
  const a = decodePng(actual), b = decodePng(expected);
  if (a.width !== b.width || a.height !== b.height || a.channels !== b.channels) return false;
  let differing = 0;
  for (let pixel = 0; pixel < a.width * a.height; pixel++) {
    for (let channel = 0; channel < a.channels; channel++) {
      const index = pixel * a.channels + channel;
      if (Math.abs(a.pixels[index] - b.pixels[index]) > maxDelta) { differing++; break; }
    }
    if (differing > maxPixels) return false;
  }
  return true;
}

export function createScreenshotAssertions({ artifactDirectory }) {
  const check = (actual, expected, shouldMatch, message) => {
    if (!Buffer.isBuffer(actual) || !Buffer.isBuffer(expected)) {
      throw new TypeError('Screenshot comparisons require two Buffers');
    }
    if (actual.equals(expected) === shouldMatch) return;

    const label = String(message || 'Screenshot comparison failed').slice(0, 512);
    const prefix = randomUUID();
    const actualPath = join(artifactDirectory, `${prefix}-actual.png`);
    const expectedPath = join(artifactDirectory, `${prefix}-expected.png`);
    let artifacts;
    try {
      mkdirSync(artifactDirectory, { recursive: true, mode: 0o700 });
      writeFileSync(actualPath, actual, { flag: 'wx', mode: 0o600 });
      writeFileSync(expectedPath, expected, { flag: 'wx', mode: 0o600 });
      artifacts = `Images saved: ${actualPath}\n${expectedPath}`;
    } catch (error) {
      artifacts = `Could not save comparison images (${error.code || 'unknown error'}).`;
    }
    assert.fail(`${label}\nExpected images to ${shouldMatch ? 'match' : 'differ'}; sizes ${actual.length}/${expected.length} bytes.\n${artifacts.slice(0, 1024)}`);
  };
  return {
    // Tolerant restore check: SVG icons can differ by a few anti-aliased pixels between paints.
    similar(actual, expected, message) {
      if (actual.equals(expected) || imagesSimilar(actual, expected)) return;
      check(actual, expected, true, message);
    },
    equal: (actual, expected, message) => check(actual, expected, true, message),
    notEqual: (actual, expected, message) => check(actual, expected, false, message),
  };
}
