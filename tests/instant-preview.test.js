import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createExactPacer, createProxyMemo, instantPreview, insideRegion, packRegions, REGION_TYPE } from '../src/instant-preview.js';
import { roundInstantProvider } from '../src/round-proxy.js';
import { roundEqual } from '../src/round.js';
import { createEditor } from '../src/editor.js';
import { unrestedBuilds } from './instant-preview-helpers.js';

// The mechanism (instant-preview.js): when a command's proxy shows, when the exact preview replaces it, and that a stale exact
// result, an error or a candidate that cannot be drawn never leaves a proxy implying success.
const box = { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 30, width: 20, height: 25 };
const edge = { a: [30, 0, 25], m: [30, 10, 25], b: [30, 20, 25] };
const round = (size, extra = {}) => ({ id: 'f2', type: 'round', body: 'f1', edges: [edge], kind: 'fillet', size, ...extra });
const input = { faces: [{}], marker: 'input' };
const provider = (candidate, { base = input, build = () => ({ kind: 'round', count: 1 }), committed = null } = {}) => ({
  ...roundInstantProvider({ candidate, base, committed, roundEqual }), build,
});
const idle = { error: '', previewFeature: null, previewPending: false };

test('a valid candidate whose exact preview is not on screen shows its proxy over the base', () => {
  const view = instantPreview({ provider: provider(round(2)), state: idle });
  assert.equal(view.kind, 'round');
  assert.equal(view.base, input);
  assert.deepEqual(view.proxy, { kind: 'round', count: 1 });
});

test('the exact preview of the candidate replaces the proxy; one of an earlier candidate does not', () => {
  assert.equal(instantPreview({ provider: provider(round(2)), state: { ...idle, previewFeature: round(2) } }), null, 'exact for these sizes: no proxy');
  // A stale exact result: asked for when the drag paused at 2 mm, arriving after it went on to 3 mm.
  const stale = instantPreview({ provider: provider(round(3)), state: { ...idle, previewFeature: round(2) } });
  assert.equal(stale?.kind, 'round', 'the newer candidate keeps its proxy');
  // Re-editing an accepted round with nothing changed: the accepted model is its exact picture.
  assert.equal(instantPreview({ provider: provider(round(2), { committed: round(2) }), state: idle }), null);
  assert.equal(instantPreview({ provider: provider(round(2.5), { committed: round(2) }), state: idle })?.kind, 'round');
});

test('an error, an invalid candidate, a missing base or a proxy that cannot be built fall back to the exact picture', () => {
  assert.equal(instantPreview({ provider: provider(round(2)), state: { ...idle, error: 'OCCT round failed: the setback runs off the face.' } }), null, 'an error never shows a proxy');
  assert.equal(instantPreview({ provider: provider(null), state: idle }), null, 'no valid candidate');
  assert.equal(instantPreview({ provider: provider(round(2), { base: null }), state: idle }), null, 'no input to draw over');
  assert.equal(instantPreview({ provider: provider(round(2), { build: () => null }), state: idle }), null, 'unsupported geometry');
  assert.equal(instantPreview({ provider: provider(round(2), { build: () => { throw new Error('bad'); } }), state: idle }), null, 'a failing build is a fallback, not a crash');
});

test('the memo builds a proxy once per base and candidate', () => {
  const memo = createProxyMemo();
  let builds = 0;
  const build = () => ({ kind: 'round', count: ++builds });
  const first = instantPreview({ provider: provider(round(2), { build }), state: idle, memo });
  const again = instantPreview({ provider: provider(round(2), { build }), state: idle, memo });
  assert.equal(again.proxy, first.proxy);
  assert.equal(builds, 1);
  instantPreview({ provider: provider(round(3), { build }), state: idle, memo });
  assert.equal(builds, 2, 'new sizes, new proxy');
  instantPreview({ provider: provider(round(3), { build, base: { faces: [{}] } }), state: idle, memo });
  assert.equal(builds, 3, 'a new base, new proxy');
});

test('the pacer asks for the exact build when a drag rests and when it ends; typed values ask at once', () => {
  const timers = new Map();
  let serial = 0;
  const requests = [];
  let clock = 0;
  const pacer = createExactPacer({ request: () => requests.push('exact'), settleMs: 200, now: () => clock, setTimer: (run, ms) => { timers.set(++serial, Object.assign(run, { ms })); return serial; }, clearTimer: (id) => timers.delete(id) });
  pacer.change({ live: true });
  pacer.change({ live: true });
  pacer.change({ live: true });
  assert.equal(requests.length, 0, 'no kernel build per pointer event');
  assert.equal(timers.size, 1, 'each event restarts the one rest timer');
  assert.equal(pacer.waiting, true);
  [...timers.values()][0]();
  assert.deepEqual(requests, ['exact'], 'resting asks once');
  pacer.change({ live: true });
  pacer.end();
  assert.deepEqual(requests, ['exact', 'exact'], 'letting go asks at once');
  assert.equal(timers.size, 1, 'the timer that was pending is not left to fire');
  timers.clear();
  pacer.change({ live: false });
  assert.equal(requests.length, 3, 'a typed value asks at once');
  pacer.change({ live: true });
  pacer.cancel();
  assert.equal(pacer.waiting, false);
  // Pointer events 20 ms apart: a rest is 200 ms. Events 300 ms apart (a slow machine): a rest is twice that, at most 1 s.
  for (let event = 0; event < 4; event++) { clock += 20; pacer.change({ live: true }); }
  assert.equal(pacer.settle, 200);
  for (let event = 0; event < 5; event++) { clock += 300; pacer.change({ live: true }); }
  assert.equal(pacer.settle, 600);
  clock += 450; pacer.change({ live: true });
  assert.equal(pacer.settle, 900, 'the longest recent gap counts');
  for (let event = 0; event < 5; event++) { clock += 300; pacer.change({ live: true }); }
  assert.equal([...timers.values()].at(-1).ms, 600, 'the rest timer waits for a real pause');
  for (let event = 0; event < 5; event++) { clock += 900; pacer.change({ live: true }); }
  assert.equal(pacer.settle, 1000);
  pacer.end();
  assert.equal(pacer.settle, 200, 'a new drag starts from the plain settle time');
  // The first event of a drag is spaced from the pointer press.
  pacer.begin();
  clock += 400;
  pacer.change({ live: true });
  assert.equal(pacer.settle, 800);
  // A rest timer that fires 900 ms late (a long frame): it waits once more instead of asking.
  const before = requests.length;
  clock += 800 + 900;
  [...timers.values()].at(-1)();
  assert.equal(requests.length, before, 'held up, not resting');
  clock += 800;
  [...timers.values()].at(-1)();
  assert.equal(requests.length, before + 1, 'then it asks');
});

test('the pacer confirms a rest at the next frame: a pointer event that was waiting for that frame cancels the ask', () => {
  const timers = new Map(), frames = new Map();
  let serial = 0;
  const requests = [];
  // Run the latest pending timer or frame callback, as the browser would (it is no longer pending).
  const fire = (queue) => { const [id, run] = [...queue].at(-1); queue.delete(id); run(); };
  const pacer = createExactPacer({
    request: () => requests.push('exact'), settleMs: 200, now: () => 0,
    setTimer: (run) => { timers.set(++serial, run); return serial; }, clearTimer: (id) => timers.delete(id),
    nextFrame: (run) => { frames.set(++serial, run); return serial; }, cancelFrame: (id) => frames.delete(id),
  });
  pacer.begin();
  pacer.change({ live: true });
  fire(timers);
  assert.equal(requests.length, 0, 'the rest timer fired, but the frame has not started');
  assert.equal(frames.size, 1);
  assert.equal(pacer.waiting, true);
  // The frame starts with the pointer event that was queued for it: the drag goes on, so nothing is asked for.
  pacer.change({ live: true });
  assert.equal(frames.size, 0, 'the event cancels the pending ask');
  assert.equal(requests.length, 0);
  // A frame with no pointer event in it confirms the rest.
  fire(timers);
  fire(frames);
  assert.deepEqual(requests, ['exact'], 'a real rest asks once');
  assert.equal(pacer.waiting, false);
  // Letting go while a rest waits for its frame asks once, at once.
  pacer.change({ live: true });
  fire(timers);
  pacer.end();
  assert.equal(frames.size, 0, 'the frame that was pending is not left to run');
  assert.deepEqual(requests, ['exact', 'exact']);
});

test('the browser tests judge each build of a drag against the rests the page saw (instant-preview-helpers.js)', () => {
  // Pointer events 150 ms apart from a press at 0: no rest, so a build after any of them is one per pointer event.
  const brisk = [0, 150, 300, 450, 600];
  assert.equal(unrestedBuilds({ events: brisk, builds: [305, 455], from: 0 }).length, 2, 'builds between brisk events have no rest');
  assert.deepEqual(unrestedBuilds({ events: brisk, builds: [800], from: 0 }), [], 'the rest after the last event asks once');
  assert.equal(unrestedBuilds({ events: brisk, builds: [800, 900], from: 0 }).length, 1, 'one rest, one build');
  // A slow machine: a 300 ms gap is a rest, so one build in it is paced; one before any rest is not.
  const uneven = [0, 100, 400, 500];
  assert.deepEqual(unrestedBuilds({ events: uneven, builds: [350], from: 0 }), []);
  assert.equal(unrestedBuilds({ events: uneven, builds: [120], from: 0 }).length, 1);
  // A build asked for at a rest (650) but sent when the one before it finished (760, after the next event: editor.js queues it):
  // its rest still counts.
  assert.deepEqual(unrestedBuilds({ events: [0, 100, 400, 450, 700], builds: [300, 760], from: 0 }), []);
  assert.deepEqual(unrestedBuilds({ events: brisk, builds: [-50], from: 0 }), [], 'builds before the press are not the drag\'s');
});

// With the real editor and a kernel that answers when told: the proxy stays until the exact preview of the current sizes is the
// one on screen, a late answer for earlier sizes (shown as the editor's preview) never replaces it, and a refused build leaves no
// proxy.
test('editor: stale answers keep the proxy; the current answer replaces it; a refusal removes it', async () => {
  const pending = [];
  const kernel = { evaluate: (resolved) => new Promise((resolve, reject) => pending.push({ resolved, resolve, reject })), cancel() {}, endSession() {} };
  const mesh = (volume) => ({ volume, faces: [], edges: [], bodies: [{ id: 'f1', volume }], vertices: new Float32Array(0), normals: new Float32Array(0), triangles: new Uint32Array(0) });
  const editor = createEditor(kernel);
  // The box is accepted first (its build answered at once).
  editor.begin(box);
  const made = editor.apply(editor.state.draft);
  pending.shift().resolve(mesh(15000));
  assert.equal(await made, true);
  assert.equal(editor.begin(round(0.5)), true);
  const view = (size) => instantPreview({ provider: provider(round(size)), state: editor.state });
  // A drag rests at 2 mm: its exact build is asked for, and the drag goes on to 3 mm without asking.
  const resting = editor.preview(round(2));
  assert.equal(view(3)?.kind, 'round');
  pending.shift().resolve(mesh(14990));
  assert.equal(await resting, true);
  assert.equal(editor.state.previewFeature.size, 2, 'the 2 mm preview is published (it was the latest request)');
  assert.equal(view(3)?.kind, 'round', 'but it is not the 3 mm the handles show: the proxy stays');
  // Released at 3 mm: asked for at once; a further request supersedes it before it answers. Its result is still shown as the
  // editor's preview (it is newer than the 2 mm one on screen), but it is not the 3.5 mm candidate: the proxy stays over it.
  const released = editor.preview(round(3));
  const typed = editor.preview(round(3.5));
  assert.equal(view(3.5)?.kind, 'round');
  pending.shift().resolve(mesh(14980));
  assert.equal(await released, false, 'superseded: its caller hears so');
  assert.equal(editor.state.previewFeature.size, 3, 'the finished 3 mm build is the editor preview now');
  assert.equal(editor.state.previewPending, true);
  assert.equal(view(3.5)?.kind, 'round', 'not the candidate: the proxy stays');
  pending.shift().resolve(mesh(14970));
  assert.equal(await typed, true);
  assert.equal(view(3.5), null, 'the exact preview of 3.5 mm replaces the proxy');
  // A size the kernel refuses: the error shows and no proxy implies it worked.
  const refused = editor.preview(round(30));
  assert.equal(view(30)?.kind, 'round', 'drawn at once while the kernel works');
  pending.shift().reject(Object.assign(new Error('OCCT round failed: the radius is too large for this edge.'), { featureId: 'f2' }));
  assert.equal(await refused, false);
  assert.match(editor.state.error, /too large/);
  assert.equal(view(30), null, 'the refusal removes the proxy');
  // OK commits exactly: Apply sends its own evaluation whatever was on screen.
  const applied = editor.apply(round(3.5));
  assert.equal(pending.length, 1, 'Apply asks the kernel itself');
  assert.equal(pending[0].resolved.at(-1).size, 3.5);
  pending.shift().resolve(mesh(14970));
  assert.equal(await applied, true);
  assert.equal(editor.state.features.at(-1).size, 3.5);
});

test('regions: a swept line region holds its corner triangle between its end planes; a revolved one its ring', () => {
  // A straight edge along +x at the origin, faces leaving along -y (A) and -z (B), setbacks 2 and 3, chamfer.
  const line = packRegions([{
    type: REGION_TYPE.line, origin: [5, 0, 0], dir: [1, 0, 0], radius: 0, g0: [0, -1 / 2, 0], g2: [0, 0, -1 / 3], e0: 0.01, e2: 0.01,
    start: { normal: [-1, 0, 0], offset: 0 }, end: { normal: [1, 0, 0], offset: 10 }, c: 0, bound: 30,
  }]);
  assert.equal(insideRegion(line, 0, [5, 0, 0]), true, 'the edge itself');
  assert.equal(insideRegion(line, 0, [5, -1.9, 0]), true, 'face A within its setback');
  assert.equal(insideRegion(line, 0, [5, -2.1, 0]), false, 'face A beyond it');
  assert.equal(insideRegion(line, 0, [5, 0, -2.9]), true, 'face B within its setback');
  assert.equal(insideRegion(line, 0, [5, -1, -1.4]), true, 'inside the triangle');
  assert.equal(insideRegion(line, 0, [5, -1, -1.6]), false, 'past the chamfer line');
  assert.equal(insideRegion(line, 0, [11, -0.5, -0.5]), false, 'past the end plane');
  assert.equal(insideRegion(line, 0, [5, 0.5, 0]), false, 'outside face A');
  // The same corner as a fillet (equal setbacks 2, right angle: c = 2): the circle's arc bounds it.
  const fillet = packRegions([{
    type: REGION_TYPE.line, origin: [5, 0, 0], dir: [1, 0, 0], radius: 0, g0: [0, -1 / 2, 0], g2: [0, 0, -1 / 2], e0: 0.01, e2: 0.01,
    start: { normal: [-1, 0, 0], offset: 0 }, end: { normal: [1, 0, 0], offset: 10 }, c: 2, bound: 30,
  }]);
  const onArc = 2 - Math.SQRT2; // the arc's nearest point to the corner, along the bisector
  assert.equal(insideRegion(fillet, 0, [5, -onArc * 0.98, -onArc * 0.98]), true);
  assert.equal(insideRegion(fillet, 0, [5, -onArc * 1.02, -onArc * 1.02]), false, 'between the arc and the chamfer line: kept');
  // A cylinder rim (radius 20, axis +z at the origin, top at z = 0), faces radially in (A) and down (B), setbacks 5 and 4.
  const ring = packRegions([{ type: REGION_TYPE.circle, origin: [0, 0, 0], dir: [0, 0, 1], radius: 20, g0: [-1 / 5, 0], g2: [0, -1 / 4], e0: 0.01, e2: 0.01, c: 0, bound: 40 }]);
  for (const angle of [0, 1, 2, 4]) {
    const at = (r, z) => [r * Math.cos(angle), r * Math.sin(angle), z];
    assert.equal(insideRegion(ring, 0, at(16, 0)), true, 'the top inside the setback');
    assert.equal(insideRegion(ring, 0, at(14, 0)), false, 'the top beyond it');
    assert.equal(insideRegion(ring, 0, at(20, -3)), true, 'the side inside the setback');
    assert.equal(insideRegion(ring, 0, at(20, -5)), false, 'the side beyond it');
  }
  const arc = packRegions([{ type: REGION_TYPE.arc, origin: [0, 0, 0], dir: [0, 0, 1], radius: 20, g0: [-1 / 5, 0], g2: [0, -1 / 4], e0: 0.01, e2: 0.01, xd: [1, 0, 0], yd: [0, 1, 0], sweep: Math.PI / 2, angleTolerance: 0.001, c: 0, bound: 40 }]);
  assert.equal(insideRegion(arc, 0, [16 * Math.cos(0.5), 16 * Math.sin(0.5), 0]), true, 'within the arc');
  assert.equal(insideRegion(arc, 0, [16 * Math.cos(2), 16 * Math.sin(2), 0]), false, 'past its end');
  assert.equal(insideRegion(arc, 0, [16 * Math.cos(-0.5), 16 * Math.sin(-0.5), 0]), false, 'before its start');
});

test('featureProvider: the editor\'s preview of an equal feature, or an unchanged committed step, is the exact picture', async () => {
  const { featureProvider } = await import('../src/instant-preview.js');
  const { featureEqual } = await import('../src/document.js');
  const edit = (distance) => ({ id: 'f2', type: 'face', body: 'f1', plane: { axis: 'z', sign: 1, offset: 25 }, pivot: [15, 10, 25], distance, tilt: [0, 0] });
  const make = (candidate, committed = null) => featureProvider({ kind: 'face', candidate, base: input, committed, equal: featureEqual, build: () => ({ kind: 'face', count: 0, mesh: { marker: 'pushed' } }) });
  const view = instantPreview({ provider: make(edit(3)), state: idle });
  assert.equal(view.kind, 'face');
  assert.deepEqual(view.shown, { marker: 'pushed' }, 'a proxy that replaces the mesh is what is shown');
  assert.equal(view.base, input);
  assert.equal(instantPreview({ provider: make(edit(3)), state: { ...idle, previewFeature: edit(3) } }), null);
  assert.equal(instantPreview({ provider: make(edit(4)), state: { ...idle, previewFeature: edit(3) } })?.kind, 'face', 'stale exact result: the proxy stays');
  assert.equal(instantPreview({ provider: make(edit(3), edit(3)), state: idle }), null, 're-editing an unchanged step: the model is exact');
  assert.equal(instantPreview({ provider: make(edit(3), edit(2)), state: idle })?.kind, 'face');
  assert.equal(instantPreview({ provider: make(edit(3)), state: { ...idle, error: 'OCCT face failed' } }), null, 'an error removes the proxy');
});

test('regions: a prism region holds its polygon (holes excluded, edges within the tolerance) between its two heights', async () => {
  const { packPolygons } = await import('../src/instant-preview.js');
  const square = [[0, 0, 10, 0], [10, 0, 10, 10], [10, 10, 0, 10], [0, 10, 0, 0]];
  const hole = [[3, 3, 3, 7], [3, 7, 7, 7], [7, 7, 7, 3], [7, 3, 3, 3]];
  const regions = [
    { type: REGION_TYPE.prism, origin: [0, 0, 5], normal: [0, 0, 1], right: [1, 0, 0], up: [0, 1, 0], z0: -2, z1: 0, tolerance: 0.01, edges: [...square, ...hole], bound: 100 },
    // A second prism on a side plane (x = 10, normal +x): its edges follow the first's in the texture.
    { type: REGION_TYPE.prism, origin: [10, 0, 0], normal: [1, 0, 0], right: [0, 1, 0], up: [0, 0, 1], z0: 0, z1: 4, tolerance: 0.01, edges: [[0, 0, 2, 0], [2, 0, 1, 2], [1, 2, 0, 0]], bound: 100 },
  ];
  const data = packRegions(regions), poly = packPolygons(regions);
  assert.equal(poly.length, 11 * 4);
  const inside = (index, q) => insideRegion(data, index, q, poly);
  assert.equal(inside(0, [1, 1, 4]), true);
  assert.equal(inside(0, [5, 5, 4]), false, 'in the hole');
  assert.equal(inside(0, [1, 1, 2.9]), false, 'below z0');
  assert.equal(inside(0, [1, 1, 5.005]), true, 'within the tolerance above z1');
  assert.equal(inside(0, [10.005, 5, 4]), true, 'on the boundary, within the tolerance');
  assert.equal(inside(0, [10.05, 5, 4]), false);
  assert.equal(inside(1, [12, 1, 0.5]), true, 'the triangle on the side plane');
  assert.equal(inside(1, [12, 1.9, 1.9]), false);
  assert.equal(inside(1, [15, 1, 0.5]), false, 'beyond its height');
});

test('the pacer waits through several late timers in a row (long frames), then asks', () => {
  let clock = 0;
  const timers = new Map();
  let next = 0;
  const requests = [];
  const pacer = createExactPacer({ request: () => requests.push('exact'), now: () => clock,
    setTimer: (callback) => { timers.set(++next, callback); return next; }, clearTimer: (id) => timers.delete(id) });
  pacer.begin();
  clock += 50;
  pacer.change({ live: true });
  for (let late = 0; late < 3; late++) {
    clock += 200 + 600;
    [...timers.values()].at(-1)();
    assert.equal(requests.length, 0, `late fire ${late + 1}: held up, not resting`);
  }
  clock += 200 + 600;
  [...timers.values()].at(-1)();
  assert.equal(requests.length, 1, 'a fourth late fire asks: the pointer is not coming back');
});
