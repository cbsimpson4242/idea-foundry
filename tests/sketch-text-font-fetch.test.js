// Fetching a bundled font file (sketch-text-font-fetch.js): a stalled request gives up with a clear, retryable message instead of
// holding the engine worker that waits for it; a slow link that keeps delivering is not cut off; a file the server no longer has
// says to reload the page.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fetchFont } from '../src/sketch-text-font-fetch.js';

const FILE = 'Cantarell-Regular.ttf';
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// A response whose body arrives in `chunks`, `gap` ms apart; `hang` stops delivering after them (the connection stalls).
function streamed(chunks, { gap = 0, hang = false } = {}) {
  let i = 0;
  return new Response(new ReadableStream({
    async pull(controller) {
      if (gap) await wait(gap);
      if (i < chunks.length) { controller.enqueue(new Uint8Array(chunks[i++])); return; }
      if (hang) return new Promise(() => {});
      controller.close();
    },
  }));
}
// A stand-in fetch that honours the abort signal, as the browser's does.
const abortable = (respond) => (url, { signal }) => new Promise((resolve, reject) => {
  signal.addEventListener('abort', () => reject(new DOMException('The operation was aborted.', 'AbortError')), { once: true });
  respond(resolve, reject);
});

test('a font file arrives as its bytes, also over a slow link that keeps delivering', async () => {
  const quick = await fetchFont('/assets/f.ttf', FILE, { fetch: async () => streamed([[1, 2], [3]]) });
  assert.deepEqual([...new Uint8Array(quick)], [1, 2, 3]);
  // Ten chunks 20 ms apart (200 ms in all) with a 60 ms stall limit: never 60 ms without data, so it is not cut off.
  const chunks = Array.from({ length: 10 }, (_, i) => [i]);
  const slow = await fetchFont('/assets/f.ttf', FILE, { fetch: async () => streamed(chunks, { gap: 20 }), stallMs: 60 });
  assert.deepEqual([...new Uint8Array(slow)], chunks.flat());
});

test('a request that stalls gives up with a retryable message: before the answer, or in the middle of the file', async () => {
  const never = abortable(() => {});
  await assert.rejects(fetchFont('/assets/f.ttf', FILE, { fetch: never, stallMs: 40 }),
    { message: 'The font file Cantarell-Regular.ttf did not arrive (nothing received for 0.04 s). Check the connection; it is tried again with the next change.' });
  const halfway = abortable((resolve) => resolve(streamed([[1, 2]], { hang: true })));
  await assert.rejects(fetchFont('/assets/f.ttf', FILE, { fetch: halfway, stallMs: 40 }), /Cantarell-Regular\.ttf did not arrive \(nothing received for 0\.04 s\)\. Check the connection; it is tried again with the next change\./);
});

test('a file the server no longer has says to reload the page; other failures say what happened and that it is tried again', async () => {
  for (const status of [404, 410]) {
    await assert.rejects(fetchFont('/assets/f.ttf', FILE, { fetch: async () => new Response('gone', { status }) }),
      { message: `The font file Cantarell-Regular.ttf is no longer on the server (HTTP ${status}): the app has probably been updated since this page was loaded. Save your work, then reload the page.` });
  }
  await assert.rejects(fetchFont('/assets/f.ttf', FILE, { fetch: async () => new Response('', { status: 503 }) }),
    { message: 'The font file Cantarell-Regular.ttf could not be loaded (HTTP 503). It is tried again with the next change.' });
  await assert.rejects(fetchFont('/assets/f.ttf', FILE, { fetch: async () => { throw new TypeError('Failed to fetch'); } }),
    { message: 'The font file Cantarell-Regular.ttf could not be loaded (Failed to fetch). Check the connection; it is tried again with the next change.' });
});
