import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { crc32, createZip, readZip } from '../src/zip.js';

const text = (bytes) => new TextDecoder().decode(bytes);

test('crc32 matches the standard check value', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  assert.equal(crc32(new Uint8Array()), 0);
});

test('zip round trip keeps names, order, UTF-8 and exact bytes (deflated and stored)', async () => {
  const big = 'abcdefghij'.repeat(5000);
  const binary = Uint8Array.from({ length: 4096 }, (_, i) => (i * 31) % 251);
  const entries = [
    { name: '[Content_Types].xml', data: '<a/>' },
    { name: 'dir/ünïcode ✓.txt', data: 'héllo wörld' },
    { name: 'big.txt', data: big },
    { name: 'empty.bin', data: new Uint8Array() },
    { name: 'bin/data.bin', data: binary },
  ];
  for (const compress of [true, false]) {
    const archive = await createZip(entries, { compress, date: new Date(2026, 10, 7, 12, 30, 44) });
    const files = await readZip(archive);
    assert.deepEqual([...files.keys()], entries.map((entry) => entry.name));
    assert.equal(text(files.get('[Content_Types].xml')), '<a/>');
    assert.equal(text(files.get('dir/ünïcode ✓.txt')), 'héllo wörld');
    assert.equal(text(files.get('big.txt')), big);
    assert.equal(files.get('empty.bin').length, 0);
    assert.deepEqual([...files.get('bin/data.bin')], [...binary]);
    if (compress) assert.ok(archive.length < big.length / 4, 'repetitive data is deflated');
  }
});

test('readZip rejects corruption instead of returning wrong data', async () => {
  const archive = await createZip([{ name: 'a.txt', data: 'hello hello hello hello' }], { compress: false });
  const bad = archive.slice();
  bad[40] ^= 0xff; // a data byte of the stored entry
  await assert.rejects(readZip(bad), /CRC-32|wrong size/);
  await assert.rejects(readZip(archive.slice(0, 10)), /Not a ZIP/);
  await assert.rejects(readZip(new TextEncoder().encode('not a zip file at all, just text')), /Not a ZIP/);
});

test('createZip refuses unusable entries', async () => {
  await assert.rejects(createZip([]), /at least one/);
  await assert.rejects(createZip([{ name: 'a', data: '1' }, { name: 'a', data: '2' }]), /Duplicate/);
  await assert.rejects(createZip([{ name: '/abs', data: '1' }]), /Invalid ZIP entry name/);
  await assert.rejects(createZip([{ name: 'back\\slash', data: '1' }]), /Invalid ZIP entry name/);
});

// An independent reader must accept the archive too (Python's zipfile checks CRCs and structure).
test('archives pass Python zipfile verification', { skip: spawnSync('python3', ['--version']).status !== 0 && 'python3 not available' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'zip-test-'));
  try {
    const archive = await createZip([{ name: '[Content_Types].xml', data: '<a/>' }, { name: '3D/x.model', data: 'x'.repeat(10000) }, { name: 'ünï.txt', data: 'ü' }]);
    writeFileSync(join(dir, 'a.zip'), archive);
    const result = spawnSync('python3', ['-I', '-c', 'import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print(",".join(z.namelist()))', join(dir, 'a.zip')], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), '[Content_Types].xml,3D/x.model,ünï.txt');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
