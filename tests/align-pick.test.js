// Align's picking and session, without the kernel or a browser: curved faces (a hole wall, a rod side) give their axis for From and
// To (move-pick.js pickReference with `curvedFaces`), a hole lands on a rod (align.js line → line with two face-axis references),
// and the command opens with From armed, takes its moving object from the From pick, swaps it on a re-pick, keeps an explicit
// choice, and survives emptying the Moving row or changing Objects (align-ui.js, driven through a stub DOM).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { faceAxisRef, pickReference } from '../src/move-pick.js';
import { alignMove } from '../src/align.js';
import { refGeometry, validateRef } from '../src/move-refs.js';
import { applyMove, rotationMatrix, transformVector } from '../src/move-math.js';
import { createAlignUI } from '../src/align-ui.js';

const bounds = (min, max) => ({ min, max });
const norm = (a) => Math.hypot(...a);
const unit = (a) => a.map((value) => value / norm(a));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const sub = (a, b) => a.map((value, axis) => value - b[axis]);
const close = (a, b, message, tolerance = 1e-9) => a.forEach((value, index) => assert.ok(Math.abs(value - b[index]) <= tolerance * Math.max(1, Math.abs(b[index])), `${message}: ${a} vs ${b}`));

// Face records as the kernel reports them: a plate f1 with a hole (curved face 6) and its top (flat face 5); a rod f3 tilted off Z.
const ROD_DIR = unit([0.3, -0.5, 0.81]);
const holeWall = { body: 'f1', index: 6, faceCount: 7, plane: null, center: [21.7, 13.3, 3.5], bounds: bounds([16.9, 8.5, -0.5], [26.5, 18.1, 7.5]), axis: { kind: 'cylinder', point: [21.7, 13.3, -0.5], dir: [0, 0, -1], radius: 4.8 } };
const plateTop = { body: 'f1', index: 5, faceCount: 7, plane: { axis: 'z', sign: 1, offset: 7 }, center: [30, 20, 7], bounds: bounds([0, 0, 7], [60, 40, 7]) };
const rodSide = { body: 'f3', index: 0, faceCount: 3, plane: null, center: [91.3, 22.9, 24.1], bounds: bounds([80, 10, 0], [100, 35, 45]), axis: { kind: 'cylinder', point: [85.3, 32.9, 7.9], dir: ROD_DIR, radius: 4.8 } };
const ball = { body: 'f4', index: 0, faceCount: 1, plane: null, center: [0, 0, 50], bounds: bounds([-5, -5, 45], [5, 5, 55]), axis: { kind: 'sphere', point: [0, 0, 50], dir: [0, 0, 1], radius: 5 } };
const rim = { body: 'f1', index: 9, n: 15, sa: true, a: [26.5, 13.3, 7], b: [26.5, 13.3, 7], m: [16.9, 13.3, 7], points: [26.5, 13.3, 7, 16.9, 13.3, 7, 26.5, 13.3, 7], circle: { center: [21.7, 13.3, 7], axis: [0, 0, 1], radius: 4.8 } };
const mesh = { faces: [plateTop, holeWall, rodSide, ball], selectionEdges: [rim] };
const event = { clientX: 300, clientY: 200 };
// A viewport stand-in: what lies under the pointer. `support` is what pickSupport reports (null when the front face is curved).
const viewportWith = ({ point = null, edge = null, axis = null, face = null, support = undefined, body = null } = {}) => ({
  pickInspectPoint: () => point, pickInspectEdge: () => edge, pickAxis: () => axis, pickFace: () => face,
  pickSupport: () => (support !== undefined ? support : face?.plane ? { kind: 'face', face } : null), pickBody: () => body ?? face?.body ?? null,
});
const any = (view, options = {}) => pickReference(view, mesh, event, 'any', { curvedFaces: true, ...options });

test('Align picks a curved face in front as its axis; points and edges near the pointer still come first', () => {
  const hole = any(viewportWith({ face: holeWall }));
  assert.deepEqual(hole.ref, faceAxisRef(mesh, holeWall));
  assert.equal(hole.ref.kind, 'face-axis');
  validateRef(hole.ref, 'line');
  assert.deepEqual(hole.hover, { face: holeWall });
  close(hole.ref.at.point, [21.7, 13.3, 3.5], 'through the point of the axis nearest the face centre');
  assert.equal(any(viewportWith({ face: rodSide })).ref.face, 0);
  // The rim edge under the pointer wins over the wall behind it; so does a vertex.
  assert.equal(any(viewportWith({ edge: rim, face: holeWall })).ref.kind, 'edge');
  const seam = { point: [26.5, 13.3, 7], ref: { kind: 'vertex', body: 'f1', edge: 9, end: 'start', n: 15, at: [26.5, 13.3, 7] } };
  assert.equal(any(viewportWith({ point: seam, face: holeWall })).ref.kind, 'vertex');
  // A circle centre floats in the hole, over its far wall on screen: the wall (whose axis holds the centre) wins over it...
  const rimCentre = { point: [21.7, 13.3, 7], ref: { kind: 'center', body: 'f1', edge: 9, n: 15, at: [21.7, 13.3, 7] } };
  assert.equal(any(viewportWith({ point: rimCentre, face: holeWall })).ref.kind, 'face-axis');
  // ...but not a centre off that axis, nor where the face under the pointer is flat, nor outside Align.
  const elsewhere = { point: [40, 13.3, 7], ref: { kind: 'center', body: 'f1', edge: 10, n: 15, at: [40, 13.3, 7] } };
  assert.equal(any(viewportWith({ point: elsewhere, face: holeWall })).ref.kind, 'center');
  assert.equal(any(viewportWith({ point: rimCentre, face: plateTop })).ref.kind, 'center');
  assert.equal(pickReference(viewportWith({ point: rimCentre, face: holeWall }), mesh, event, 'any').ref.kind, 'center');
  // A flat face in front is its plane, as before.
  assert.equal(any(viewportWith({ face: plateTop })).ref.kind, 'face');
  // A sphere has no axis: nothing to take (never a flat face behind it).
  assert.equal(any(viewportWith({ face: ball })), null);
  // Nothing under the pointer.
  assert.equal(any(viewportWith()), null);
});

test('the model under the pointer wins over an origin plane\'s pick patch; off the model, and for construction planes, the plane', () => {
  const origin = { kind: 'origin', name: 'XY' };
  assert.equal(any(viewportWith({ face: rodSide, support: origin })).ref.kind, 'face-axis');
  assert.equal(any(viewportWith({ face: rodSide, support: origin }), { allowOrigin: false }).ref.kind, 'face-axis');
  assert.deepEqual(any(viewportWith({ support: origin })).ref, { kind: 'origin-plane', plane: 'XY' }, 'off the model the origin plane is picked');
  assert.equal(any(viewportWith({ support: origin }), { allowOrigin: false }), null);
  // Move's pickers are unchanged: the support decides.
  assert.deepEqual(pickReference(viewportWith({ face: plateTop, support: origin }), mesh, event, 'any').ref, { kind: 'origin-plane', plane: 'XY' });
  assert.equal(any(viewportWith({ face: plateTop, support: origin }), { allowOrigin: false }).ref.kind, 'face');
  const plane = { origin: [0, 0, 0], right: [1, 0, 0], up: [0, 1, 0] };
  assert.equal(any(viewportWith({ face: rodSide, support: { kind: 'construction', id: 'f9', plane } })).ref.kind, 'construction-plane');
});

test('Move and the other pickers are unchanged: without curvedFaces a curved face is no reference for any or plane', () => {
  assert.equal(pickReference(viewportWith({ face: holeWall }), mesh, event, 'any'), null);
  assert.equal(pickReference(viewportWith({ face: holeWall }), mesh, event, 'plane', { curvedFaces: true }), null);
  assert.equal(pickReference(viewportWith({ face: holeWall }), mesh, event, 'line').ref.kind, 'face-axis');
});

test('line → line with two face axes: the hole turns onto the rod axis and its centre lands on the rod centre; Flip and Angle keep it there', () => {
  const from = faceAxisRef(mesh, holeWall), to = faceAxisRef(mesh, rodSide);
  for (const flip of [false, true]) for (const angle of [0, 90, 37]) {
    const label = `flip=${flip} angle=${angle}`;
    const move = alignMove(refGeometry(from), refGeometry(to), { flip, angle });
    const turned = transformVector(rotationMatrix(move.r), refGeometry(from).dir);
    close(turned, flip ? ROD_DIR.map((value) => -value) : ROD_DIR, `${label}: the hole axis runs along the rod`, 1e-9);
    close(applyMove(move, from.at.point), to.at.point, `${label}: the hole centre lands on the rod centre`, 1e-9);
    // Any point of the hole axis lies on the rod axis afterwards.
    const along = applyMove(move, [21.7, 13.3, 50]);
    assert.ok(norm(cross(sub(along, to.at.point), ROD_DIR)) < 1e-8, `${label}: the whole hole axis is on the rod axis`);
  }
});

// ---- The session (align-ui.js) through a stub DOM ---------------------------------------------------------------------------
function stubDocument() {
  const elements = new Map();
  const element = () => {
    const listeners = {};
    const attributes = {};
    return {
      hidden: false, disabled: false, readOnly: false, value: '', textContent: '', title: '', dataset: {}, listeners,
      addEventListener(type, fn) { (listeners[type] ??= []).push(fn); },
      setAttribute(name, value) { attributes[name] = String(value); }, getAttribute: (name) => attributes[name] ?? null, removeAttribute(name) { delete attributes[name]; },
      fire(type) { for (const fn of listeners[type] ?? []) fn({}); },
    };
  };
  globalThis.document = { activeElement: null, getElementById: (id) => { if (!elements.has(id)) elements.set(id, element()); return elements.get(id); } };
  return (id) => globalThis.document.getElementById(id);
}
function harness({ owners = {}, components = {} } = {}) {
  const $ = stubDocument();
  const editor = {
    state: { pending: false, draft: null, features: [], error: '' },
    previews: [], cancels: 0,
    begin(initial) { if (this.state.draft) return false; this.state.draft = { ...initial, id: 'f9' }; return true; },
    preview(feature) { this.previews.push(feature); this.state.draft = feature; return Promise.resolve(true); },
    discardPreview() {}, apply: async () => true,
    // Cancelling redraws at once, as the real editor does: the UI's sync() then sees the draft gone.
    cancel() { this.state.draft = null; this.cancels++; ui.sync(this.state); },
  };
  let under = {};
  const viewport = {
    pickInspectPoint: () => null, pickInspectEdge: () => null, pickAxis: () => null,
    pickFace: () => under.face ?? null, pickSupport: () => (under.face?.plane ? { kind: 'face', face: under.face } : null), pickBody: () => under.face?.body ?? null,
  };
  const ui = createAlignUI({
    editor, viewport, changed: () => ui?.render(editor.state), canStart: () => true, formatMm: (value) => String(value), pickMesh: () => mesh,
    bodyName: (id) => ({ f1: 'Body1', f3: 'Body2', f4: 'Body3' })[id] ?? id, ownerOf: (body) => owners[body] ?? null,
    componentBodies: (id) => components[id] ?? [], componentName: (id) => ({ c1: 'Plate', c2: 'Rod' })[id] ?? id, centreOf: () => [1, 2, 3],
  });
  ui.attachListeners();
  const click = (face) => { under = { face }; return ui.pickAt({ clientX: 1, clientY: 1 }); };
  const hover = (face) => { under = { face }; return ui.pointerMove({ clientX: 1, clientY: 1, buttons: 0 }); };
  return { ui, editor, $, click, hover };
}
test('Align opens with From armed; the From pick takes its body as the moving object, then To is armed and the preview aligns', async () => {
  const { ui, editor, $, click, hover } = harness();
  assert.equal(ui.start(), true);
  assert.equal(ui.field, 'from');
  assert.equal(ui.prompt(), 'Select a face, edge or point on the part to move (From)');
  assert.equal($('align-objects').textContent, 'Select');
  // Hovering the hole wall shows its axis (a line marker), so it is clearly pickable.
  assert.equal(hover(holeWall), true);
  assert.equal(ui.dataset().hover.kind, 'face-axis');
  assert.ok(ui.markers().some((marker) => marker.line && marker.role === 'hover'), 'the axis is drawn as a line');
  click(holeWall);
  assert.deepEqual(ui.selectedBodies(), ['f1']);
  assert.equal(ui.dataset().auto, true);
  assert.equal($('align-objects').textContent, 'Body1', 'Moving names the automatic choice');
  assert.equal($('align-from').textContent, 'Face axis · Body1');
  assert.equal(ui.field, 'to');
  assert.equal(ui.prompt(), 'Select a face, edge or point on the target (To)');
  assert.equal(ui.dataset().hover, null);
  click(rodSide);
  assert.equal(ui.field, null);
  const draft = editor.previews.at(-1);
  assert.deepEqual([draft.align.from.kind, draft.align.to.kind], ['face-axis', 'face-axis']);
  assert.deepEqual(draft.bodies, ['f1']);
  close(applyMove(draft, draft.align.from.at.point), draft.align.to.at.point, 'the hole centre is on the rod centre');
  assert.equal($('align-ok').disabled, false);
  assert.equal(await ui.confirm(), true);
  assert.equal(ui.active, false);
});

test('a From re-pick on another body swaps an automatic choice; an explicit choice keeps the notice', () => {
  const { ui, editor, $, click } = harness();
  ui.start();
  click(plateTop);
  assert.deepEqual(ui.selectedBodies(), ['f1']);
  // Re-arm From (the old pick is cleared) and pick on the rod instead: the rod moves now.
  $('align-from').fire('click');
  assert.equal(ui.field, 'from');
  click(rodSide);
  assert.deepEqual(ui.selectedBodies(), ['f3']);
  assert.equal($('align-objects').textContent, 'Body2');
  assert.equal(ui.field, 'to');
  click(holeWall);
  assert.deepEqual(editor.previews.at(-1).bodies, ['f3']);
  assert.equal(editor.previews.at(-1).align.to.body, 'f1');
  // A From re-pick on the To body swaps again and clears the To (it would be on the part that moves).
  $('align-from').fire('click');
  click(plateTop);
  assert.deepEqual(ui.selectedBodies(), ['f1']);
  assert.equal(ui.dataset().draft, null, 'the To on the plate is gone');
  assert.equal(ui.field, 'to');
  ui.cancel();

  // Explicit: the Moving row (or the Browser) chooses; From must then be on one of them.
  const second = harness();
  second.ui.start();
  second.$('align-objects').fire('click');
  assert.equal(second.ui.field, 'objects');
  assert.match(second.ui.prompt(), /^Click the bodies to move together/);
  second.click(plateTop);
  second.click(ball);
  assert.equal(second.$('align-objects').textContent, '2 selected');
  assert.equal(second.ui.dataset().auto, false);
  second.$('align-objects').fire('click');
  assert.equal(second.ui.field, 'from', 'done choosing: From is armed');
  second.click(rodSide);
  assert.match(second.$('align-note').textContent, /must be on one of the moving objects/);
  assert.deepEqual(second.ui.selectedBodies(), ['f1', 'f4']);
  second.click(holeWall);
  assert.equal(second.ui.field, 'to');
  second.click(rodSide);
  assert.deepEqual(second.editor.previews.at(-1).bodies, ['f1', 'f4']);
  // A Browser row toggles the moving bodies whichever field is armed.
  second.ui.pickBodyRow('f4');
  assert.deepEqual(second.ui.selectedBodies(), ['f1']);
  assert.equal(second.$('align-objects').textContent, 'Body1');
});

test('emptying the Moving row, clearing it and changing Objects keep the command open (no crash on the vanished draft)', () => {
  const { ui, editor, $, click } = harness({ owners: { f3: 'c2' }, components: { c2: ['f3'] } });
  ui.start();
  $('align-objects').fire('click');
  click(plateTop);
  assert.equal(editor.state.draft?.id, 'f9');
  click(plateTop);
  assert.equal(ui.active, true, 'deselecting the last body leaves Align open');
  assert.deepEqual(ui.selectedBodies(), []);
  assert.equal(editor.cancels, 1);
  click(plateTop);
  $('align-objects-clear').fire('click');
  assert.equal(ui.active, true);
  assert.equal(ui.field, 'from');
  // Objects = Components with nothing chosen: the From pick takes the body's component.
  $('align-object').value = 'components';
  $('align-object').fire('change');
  assert.equal(ui.active, true);
  assert.equal(ui.field, 'from');
  click(rodSide);
  assert.deepEqual(ui.selectedBodies(), ['f3']);
  assert.equal($('align-objects').textContent, 'Rod');
  assert.deepEqual(editor.state.draft.components, ['c2'], 'the draft moves the component');
  // A body in no component cannot be moved as a component: a plain notice, nothing chosen.
  $('align-from').fire('click');
  click(holeWall);
  assert.match($('align-note').textContent, /belongs to no component/);
  assert.equal(ui.active, true);
  // Back to Bodies: the automatic choice follows the From pick (From is still armed after the refusal).
  assert.equal(ui.field, 'from');
  click(rodSide);
  $('align-object').value = 'bodies';
  $('align-object').fire('change');
  assert.deepEqual(ui.selectedBodies(), ['f3']);
  assert.equal($('align-objects').textContent, 'Body2');
  assert.equal($('align-from').textContent, 'Face axis · Body2', 'the From pick is kept');
});

test('bodies selected before Align are the moving objects, with From armed; From must be on them', () => {
  const { ui, $, click } = harness();
  ui.start({ bodies: ['f1'] });
  assert.equal(ui.field, 'from');
  assert.equal($('align-objects').textContent, 'Body1');
  assert.equal(ui.dataset().auto, false);
  click(rodSide);
  assert.match($('align-note').textContent, /must be on one of the moving objects/);
  click(holeWall);
  assert.equal(ui.field, 'to');
});
