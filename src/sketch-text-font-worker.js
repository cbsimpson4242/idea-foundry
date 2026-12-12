// Fonts in an engine worker (kernel.worker.js): a request whose features hold sketch text waits until the worker has the fonts the
// text uses. The worker asks the page once per file ({ type: 'font-request', files }); the page answers with the bytes it already
// holds (sketch-text-font-loader.js), transferred, as { kind: 'font', file, bytes } or { kind: 'font', file, error }. Answers are
// taken straight from the message event, not from the request queue, which is waiting for them.
import { fontFilesOf } from './sketch-text-model.js';
import { fontAvailable, registerFontData } from './sketch-text-fonts.js';

const waiting = new Map();

// The font files the text of `features` uses that this worker does not have yet.
export const fontsMissing = (features) => fontFilesOf(features).filter((file) => !fontAvailable(file));

// Resolves when every file has arrived; rejects with the page's message when one cannot be loaded.
export function fetchFonts(files, post) {
  const asks = [];
  const promises = files.map((file) => {
    let entry = waiting.get(file);
    if (!entry) {
      entry = {};
      entry.promise = new Promise((resolve, reject) => { entry.resolve = resolve; entry.reject = reject; });
      waiting.set(file, entry);
      asks.push(file);
    }
    return entry.promise;
  });
  if (asks.length) post({ type: 'font-request', files: asks });
  return Promise.all(promises);
}

// The page's answer for one file.
export function receiveFont({ file, bytes, error }) {
  const entry = waiting.get(file);
  waiting.delete(file);
  if (error || !bytes) { entry?.reject(new Error(error || `The font file ${file} did not arrive.`)); return; }
  try { registerFontData(file, bytes); } catch (failure) { entry?.reject(failure); return; }
  entry?.resolve();
}
