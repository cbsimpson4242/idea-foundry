import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { deflateSync } from 'node:zlib';
import { createScreenshotAssertions, imagesSimilar } from './screenshot-assertions.js';

function fixture(run) {
  const dir = mkdtempSync(join(tmpdir(), 'screenshot-assertions-'));
  try { return run(dir, createScreenshotAssertions({ artifactDirectory: dir })); }
  finally { rmSync(dir, { recursive: true, force: true }); }
}

test('equal and different screenshot checks preserve exact byte semantics', () => fixture((dir, images) => {
  images.equal(Buffer.from([1, 2]), Buffer.from([1, 2]), 'same bytes');
  images.notEqual(Buffer.from([1, 2]), Buffer.from([1, 3]), 'changed byte');
  images.notEqual(Buffer.from([1, 2]), Buffer.from([1]), 'changed length');
  assert.deepEqual(readdirSync(dir), []);
}));

for (const method of ['equal', 'notEqual']) {
  test(`${method} failure saves both original images and reports bounded diagnostics`, () => fixture((dir, images) => {
    const actual = Buffer.from([137, 80, 78, 71, 1]);
    const expected = method === 'equal' ? Buffer.from([137, 80, 78, 71, 2]) : Buffer.from(actual);
    const failures = [];
    for (let i = 0; i < 2; i++) {
      let error;
      try { images[method](actual, expected, 'camera comparison'); } catch (e) { error = e; }
      assert.equal(error?.code, 'ERR_ASSERTION');
      assert.match(error.message, /camera comparison/);
      assert.ok(error.message.length < 2048);
      assert.equal(error.actual, undefined, 'failure must not retain a large Buffer');
      assert.equal(error.expected, undefined);
      failures.push(error);
    }
    const paths = readdirSync(dir);
    assert.equal(paths.length, 4, 'each failure owns two non-overwritten artifacts');
    const actualPaths = paths.filter((p) => p.endsWith('-actual.png'));
    const expectedPaths = paths.filter((p) => p.endsWith('-expected.png'));
    assert.equal(actualPaths.length, 2);
    assert.equal(expectedPaths.length, 2);
    for (const p of actualPaths) assert.ok(readFileSync(join(dir, p)).equals(actual));
    for (const p of expectedPaths) assert.ok(readFileSync(join(dir, p)).equals(expected));
  }));
}

test('invalid inputs fail without recording their values', () => fixture((dir, images) => {
  assert.throws(() => images.equal('not an image', Buffer.alloc(1)), {
    name: 'TypeError', message: 'Screenshot comparisons require two Buffers',
  });
  assert.deepEqual(readdirSync(dir), []);
}));

test('artifact storage failure still reports the original comparison failure', () => fixture((dir) => {
  const blocked = join(dir, 'not-a-directory');
  writeFileSync(blocked, 'preserve');
  const images = createScreenshotAssertions({ artifactDirectory: blocked });
  assert.throws(() => images.equal(Buffer.from([1]), Buffer.from([2]), 'camera mismatch'), (error) => {
    assert.equal(error.code, 'ERR_ASSERTION');
    assert.match(error.message, /camera mismatch/);
    assert.match(error.message, /Could not save comparison images/);
    assert.equal(error.actual, undefined);
    assert.ok(error.message.length < 2048);
    return true;
  });
  assert.equal(readFileSync(blocked, 'utf8'), 'preserve');
}));

test('large mismatched screenshots fail normally under a small heap budget', () => fixture((dir) => {
  const helper = new URL('./screenshot-assertions.js', import.meta.url).href;
  const code = `
    import { createScreenshotAssertions } from ${JSON.stringify(helper)};
    const images = createScreenshotAssertions({ artifactDirectory: ${JSON.stringify(dir)} });
    const a=Buffer.alloc(300000, 1), b=Buffer.alloc(300000, 2);
    for (const [method, right] of [['equal', b], ['notEqual', a]]) {
      try { images[method](a, right, 'deliberate image mismatch'); process.exit(2); }
      catch(e) { if(e.code !== 'ERR_ASSERTION' || e.message.length > 2048 || e.actual !== undefined) process.exit(3); }
    }
    console.log('bounded-failures-ok');
  `;
  const child = spawnSync(process.execPath, ['--max-old-space-size=64', '--input-type=module', '-e', code], {
    encoding: 'utf8', timeout: 8000, maxBuffer: 65536,
  });
  assert.equal(child.error, undefined, `child execution failed: ${child.error?.code}`);
  assert.equal(child.signal, null, `child terminated by ${child.signal}`);
  assert.equal(child.status, 0, child.stderr.slice(-1000));
  assert.match(child.stdout, /bounded-failures-ok/);
}));

function png(width, height, paint) {
  const raw = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const [r, g, b] = paint(x, y);
    raw.set([r, g, b, 255], y * (width * 4 + 1) + 1 + x * 4);
  }
  const chunk = (type, body) => {
    const out = Buffer.alloc(12 + body.length);
    out.writeUInt32BE(body.length, 0); out.write(type, 4, 'latin1'); body.copy(out, 8);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

test('similar accepts faint anti-aliasing noise but rejects a real shift', () => fixture((dir, images) => {
  const base = png(40, 30, (x, y) => [50 + x, 60, 70 + y]);
  const noisy = png(40, 30, (x, y) => [50 + x + (x === 5 && y === 5 ? 1 : 0), 60, 70 + y]);
  const shifted = png(40, 30, (x, y) => [50 + x + 60, 60, 70 + y]);
  assert.equal(imagesSimilar(base, noisy), true);
  assert.equal(imagesSimilar(base, shifted), false);
  assert.equal(imagesSimilar(base, png(41, 30, () => [0, 0, 0])), false, 'different sizes never match');
  images.similar(base, noisy, 'noise only');
  assert.throws(() => images.similar(base, shifted, 'moved'), /moved/);
  assert.equal(readdirSync(dir).length, 2, 'a real mismatch keeps both originals');
}));
