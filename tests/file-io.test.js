import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pickFile, readFileText, saveFile, supportsFilePickers } from '../src/file-io.js';

// A minimal page: just enough DOM for downloads and the hidden file input.
function fakeEnv(extra = {}) {
  const appended = [];
  const clicks = [];
  const timers = [];
  const revoked = [];
  const document = {
    body: { append: (node) => appended.push(node) },
    createElement: (tag) => {
      const listeners = {};
      const node = {
        tag, style: {}, files: null,
        addEventListener: (type, fn) => { listeners[type] = fn; },
        fire: (type) => listeners[type]?.(),
        click() { clicks.push(node); },
        remove() { const at = appended.indexOf(node); if (at >= 0) appended.splice(at, 1); },
      };
      return node;
    },
  };
  class FakeBlob { constructor(parts, options) { this.parts = parts; this.type = options.type; } }
  const URL = { createObjectURL: (blob) => { URL.last = blob; return 'blob:fake'; }, revokeObjectURL: (url) => revoked.push(url) };
  return { document, Blob: FakeBlob, URL, setTimeout: (fn, ms) => timers.push([fn, ms]), appended, clicks, timers, revoked, ...extra };
}
const handleOf = (name) => {
  const writes = [];
  return { name, writes, async createWritable() { return { async write(data) { writes.push(data); }, async close() { writes.push('closed'); }, async abort() { writes.push('aborted'); } }; } };
};
const opts = { fileName: 'Part.foundry.json', mime: 'application/json', description: 'Idea Foundry project', extensions: ['.json'] };

test('without pickers, Save downloads a file with the given name and type, then releases the URL', async () => {
  const env = fakeEnv();
  assert.equal(supportsFilePickers(env), false);
  const result = await saveFile({ ...opts, data: '{"a":1}' }, env);
  assert.deepEqual(result, { name: 'Part.foundry.json', handle: null, via: 'download' });
  const link = env.clicks[0];
  assert.equal(link.tag, 'a');
  assert.equal(link.download, 'Part.foundry.json');
  assert.equal(link.href, 'blob:fake');
  assert.equal(env.URL.last.type, 'application/json');
  assert.deepEqual(env.URL.last.parts, ['{"a":1}']);
  assert.equal(env.appended.length, 0, 'the temporary link is removed');
  assert.equal(env.timers.length, 1);
  env.timers[0][0]();
  assert.deepEqual(env.revoked, ['blob:fake']);
});

test('with pickers, Save As asks once, writes through the handle, and later Saves reuse it silently', async () => {
  const picked = handleOf('Chosen.foundry.json');
  let asked = 0;
  const env = fakeEnv({ showSaveFilePicker: async (options) => { asked++; env.lastPicker = options; return picked; }, showOpenFilePicker: async () => [] });
  assert.equal(supportsFilePickers(env), true);
  const first = await saveFile({ ...opts, data: (name) => `data for ${name}` }, env);
  assert.equal(asked, 1);
  assert.deepEqual(env.lastPicker, { suggestedName: 'Part.foundry.json', types: [{ description: 'Idea Foundry project', accept: { 'application/json': ['.json'] } }] });
  assert.deepEqual(picked.writes, ['data for Chosen.foundry.json', 'closed']);
  assert.equal(first.handle, picked);
  assert.equal(first.name, 'Chosen.foundry.json');
  assert.equal(first.via, 'picker');
  picked.writes.length = 0;
  const second = await saveFile({ ...opts, data: 'v2', handle: picked }, env);
  assert.equal(asked, 1, 'no second picker');
  assert.deepEqual(picked.writes, ['v2', 'closed']);
  assert.equal(second.via, 'handle');
  await saveFile({ ...opts, data: 'v3', handle: picked, saveAs: true }, env);
  assert.equal(asked, 2, 'Save As always asks');
});

test('a cancelled picker is not an error, a failed write is, and a stale handle falls back to the picker', async () => {
  const abort = Object.assign(new Error('cancelled'), { name: 'AbortError' });
  const env = fakeEnv({ showSaveFilePicker: async () => { throw abort; }, showOpenFilePicker: async () => { throw abort; } });
  assert.deepEqual(await saveFile({ ...opts, data: 'x' }, env), { cancelled: true });
  assert.deepEqual(await pickFile({ description: 'p', extensions: ['.json'] }, env), { cancelled: true });

  const broken = { name: 'x', async createWritable() { return { async write() { throw new Error('disk full'); }, async close() {}, async abort() { broken.aborted = true; } }; } };
  const env2 = fakeEnv({ showSaveFilePicker: async () => broken, showOpenFilePicker: async () => [] });
  await assert.rejects(saveFile({ ...opts, data: 'x' }, env2), /disk full/);
  assert.equal(broken.aborted, true, 'the half-written file is aborted');

  const stale = { name: 'old', async createWritable() { throw Object.assign(new Error('gone'), { name: 'NotFoundError' }); } };
  const fresh = handleOf('new.foundry.json');
  const env3 = fakeEnv({ showSaveFilePicker: async () => fresh, showOpenFilePicker: async () => [] });
  const result = await saveFile({ ...opts, data: 'x', handle: stale }, env3);
  assert.equal(result.handle, fresh);
});

test('after a long computation the picker may refuse (SecurityError); the file is downloaded instead', async () => {
  const env = fakeEnv({ showSaveFilePicker: async () => { throw Object.assign(new Error('needs a gesture'), { name: 'SecurityError' }); }, showOpenFilePicker: async () => [] });
  const result = await saveFile({ ...opts, fileName: 'Model.3mf', mime: 'model/3mf', data: new Uint8Array([1, 2, 3]) }, env);
  assert.deepEqual(result, { name: 'Model.3mf', handle: null, via: 'download' });
  assert.equal(env.clicks[0].download, 'Model.3mf');
});

test('without pickers, Open uses a hidden file input and resolves the chosen file or a cancel', async () => {
  const env = fakeEnv();
  const pending = pickFile({ description: 'p', extensions: ['.json'], accept: '.json,.foundry.json' }, env);
  const input = env.clicks[0];
  assert.equal(input.type, 'file');
  assert.equal(input.accept, '.json,.foundry.json');
  input.files = [{ name: 'a.json' }];
  input.fire('change');
  assert.deepEqual(await pending, { file: { name: 'a.json' }, handle: null });
  assert.equal(env.appended.length, 0);

  const again = pickFile({ description: 'p', extensions: ['.json'] }, env);
  env.clicks[1].fire('cancel');
  assert.deepEqual(await again, { cancelled: true });
});

test('with pickers, Open returns the file and its handle', async () => {
  const file = { name: 'p.json', size: 3, text: async () => 'abc' };
  const handle = { getFile: async () => file };
  const env = fakeEnv({ showSaveFilePicker: async () => null, showOpenFilePicker: async (options) => { env.options = options; return [handle]; } });
  const picked = await pickFile({ description: 'Idea Foundry project', extensions: ['.json'] }, env);
  assert.equal(picked.file, file);
  assert.equal(picked.handle, handle);
  assert.equal(env.options.multiple, false);
  assert.equal(await readFileText(file, 10), 'abc');
  await assert.rejects(readFileText({ size: 5 * 1048576, text: async () => '' }, 1048576), /too large/);
});
