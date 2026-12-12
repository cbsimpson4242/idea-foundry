// Cost of named face references (docs/TOPOLOGY_NAMING.md, stage 2): 40 boxes and 50 sketches placed on their tops by name, built
//   plain      the same document with the names left out (today's guard only): the baseline;
//   stable     every name found where it was stored;
//   wiped      no name found on its own body (as after a step that wipes a body's names: Shell, Offset Face, ...);
//   moved      every box made taller, so all 50 references are brought up to date;
// each as a whole rebuild, and as preview frames of the evaluator (the first box's height dragged: every step
// after it built again). Not part of any gate: `node tests/face-names-benchmark.js`.
import { readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { createDocumentEvaluator, initializeKernel } from '../src/kernel.js';
import { resolveFeatures } from '../src/document.js';
import { circleSketch } from './sketch-fixtures.js';

await initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) });
const BODIES = 40, REFERENCES = 50, RUNS = 9, FRAMES = 9;
const box = (index, height) => ({ id: `b${index}`, type: 'box', operation: 'new', placement: { origin: 'XY' }, u: index * 30, v: 0, length: 20, width: 20, height });
const document = ({ names = 'stable', height = 10, stored = 10, first = height } = {}) => {
  const list = [];
  for (let index = 0; index < BODIES; index++) list.push(box(index, index ? height : first));
  for (let at = 0; at < REFERENCES; at++) {
    const body = at % BODIES;
    const name = names === 'plain' ? undefined : { body: `b${body}`, faces: [names === 'wiped' ? `b${body}:gone` : `b${body}:+n`] };
    list.push({ ...circleSketch(2, [body * 30 + 5 + (at >= BODIES ? 8 : 0), 5], { id: `s${at}` }), placement: { frame: { axis: 'z', sign: 1, offset: stored }, ...(name ? { name } : {}) } });
  }
  return list;
};
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

const rows = [];
// One evaluation from nothing (a whole rebuild) and preview frames, each reporting the time of the face-name work (the evaluator's
// `names` timing phase: finding named faces, bringing steps up to date, resolving and keying the steps after them).
const names = (result) => result.timing.phases.names ?? 0;
for (const [label, options] of [['plain', { names: 'plain' }], ['stable', { names: 'stable' }], ['wiped', { names: 'wiped' }], ['moved', { names: 'stable', height: 14 }]]) {
  const wholes = [], wholeNames = [], frames = [], frameNames = [];
  for (let run = 0; run < RUNS; run++) {
    const evaluator = createDocumentEvaluator({ rungMs: 0 });
    try {
      const list = resolveFeatures(document(options));
      const started = performance.now();
      const result = evaluator.evaluate(list, { timing: true });
      wholes.push(performance.now() - started);
      wholeNames.push(names(result));
      if (run) continue;
      for (let at = 0; at < FRAMES; at++) {
        const dragged = resolveFeatures(document({ ...options, first: (options.height ?? 10) + 0.5 * (at + 1) }));
        const begun = performance.now();
        const frame = evaluator.evaluate(dragged, { timing: true });
        frames.push(performance.now() - begun);
        frameNames.push(names(frame));
      }
    } finally { evaluator.dispose(); }
  }
  rows.push({ label, whole: median(wholes), wholeNames: median(wholeNames), frame: median(frames), frameNames: median(frameNames) });
}
console.log(`${BODIES} bodies, ${REFERENCES} named face references (medians of ${RUNS} rebuilds and ${FRAMES} preview frames; in brackets the face-name work)`);
for (const row of rows) console.log(`${row.label.padEnd(7)} rebuild ${row.whole.toFixed(1)} ms (${row.wholeNames.toFixed(2)} ms)   preview frame ${row.frame.toFixed(1)} ms (${row.frameNames.toFixed(2)} ms)`);
