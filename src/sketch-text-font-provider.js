// Where the engine workers get the bytes of a bundled font (sketch-text-font-worker.js asks; kernel-client.js and analysis-client.js
// pass the question on here). The browser's font loader (sketch-text-font-loader.js) installs itself as the source: it fetches each
// file once and sends every worker that asks a copy of the bytes, transferred. Without a source (Node tests drive the clients with
// stand-in workers) a request is answered with an error, so nothing waits for ever. No dependencies, so the clients stay light.
let source = null;

// `answer(target, files)` posts { kind: 'font', file, bytes } (or { kind: 'font', file, error }) to `target` for each file.
export const setFontSource = (answer) => { source = answer; };

export function answerFontRequest(target, files) {
  if (source) { source(target, files); return; }
  for (const file of files ?? []) target.postMessage({ kind: 'font', file, error: `The font file ${file} is not available here.` });
}
