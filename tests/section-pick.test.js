import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sectionHover, sectionHoverKey, sectionPickNote, sectionPickOptions, sectionPickPrompt, sectionPickStatus, sectionRef } from '../src/section-pick.js';
import { chooseSupport, supportPickOptions } from '../src/support-pick.js';

const flat = { body: 'f1', index: 4, plane: { axis: 'z', sign: 1, offset: 25 }, center: [10, 10, 25] };

test('Section Analysis picking: only origin planes, construction planes and flat faces are chosen', () => {
  assert.deepEqual(sectionHover({ kind: 'origin', name: 'XZ' }), { origin: 'XZ' });
  assert.deepEqual(sectionHover({ kind: 'construction', id: 'p2', plane: {} }), { construction: 'p2' });
  assert.deepEqual(sectionHover({ kind: 'face', face: flat }), { face: flat });
  assert.equal(sectionHover({ kind: 'face', face: { body: 'f1', index: 2 } }), null, 'a curved face is never a section plane');
  assert.equal(sectionHover(null), null, 'empty space');
  assert.equal(sectionHoverKey(null), '');
  assert.equal(sectionHoverKey({ face: flat }), 'face:f1|4');
  assert.equal(sectionHoverKey({ origin: 'XY' }), 'origin:XY');
  assert.equal(sectionHoverKey({ construction: 'p2' }), 'construction:p2');
});

test('a picked hover becomes the section reference it always was', () => {
  assert.deepEqual(sectionRef({ origin: 'YZ' }, 'doc'), { kind: 'origin', name: 'YZ' });
  assert.deepEqual(sectionRef({ construction: 'p2' }, 'doc'), { kind: 'construction', id: 'p2' });
  assert.deepEqual(sectionRef({ face: flat }, 'doc'), { kind: 'face', body: 'f1', index: 4, plane: flat.plane, pivot: flat.center, document: 'doc' });
  assert.equal(sectionRef(null, 'doc'), null);
});

test('the picking prompt names only what a click can choose', () => {
  assert.equal(sectionPickPrompt(), 'Click an origin plane or a flat face of a body');
  assert.equal(sectionPickPrompt({ construction: true }), 'Click an origin plane, a construction plane or a flat face of a body');
  assert.equal(sectionPickPrompt({ originShown: false }), 'Click a flat face of a body (the origin is hidden)');
  assert.equal(sectionPickPrompt({ originShown: false, construction: true }), 'Click a flat face of a body or a construction plane (the origin is hidden)');
});

test('the status and the panel note teach Shift while a plane patch can be under the pointer', () => {
  assert.equal(sectionPickStatus(), 'Section Analysis · Click an origin plane or a flat face of a body · Shift: pick a face behind a plane · Esc: Close');
  assert.equal(sectionPickStatus({ originShown: false, construction: true }), 'Section Analysis · Click a flat face of a body or a construction plane (the origin is hidden) · Shift: pick a face behind a plane · Esc: Close');
  assert.equal(sectionPickStatus({ originShown: false }), 'Section Analysis · Click a flat face of a body (the origin is hidden) · Esc: Close', 'no patch is drawn: Shift changes nothing');
  assert.equal(sectionPickNote(), 'Click an origin plane or a flat face of a body. Hold Shift for a face behind a plane.');
  assert.equal(sectionPickNote({ originShown: false }), 'Click a flat face of a body (the origin is hidden).');
  assert.deepEqual(sectionPickOptions(false), { planesFirst: true });
  assert.deepEqual(sectionPickOptions(true), { facesOnly: true });
});

test('support precedence: nearest by default, a plane patch first for Section Analysis, faces only with Shift', () => {
  const curved = { body: 'c1', index: 1 };
  const origin = { name: 'XZ', distance: 100 }, construction = { id: 'p2', plane: { origin: [0, 0, 0] }, distance: 120 };
  const front = { face: flat, distance: 80 }, behind = { face: flat, distance: 150 }, curvedFront = { face: curved, distance: 80 };
  // Default (sketch plane, Move, Construct, Insert): whatever is nearest the camera, a curved face in front blocks the patch.
  assert.deepEqual(chooseSupport({ face: front, origin }), { kind: 'face', face: flat });
  assert.deepEqual(chooseSupport({ face: behind, origin }), { kind: 'origin', name: 'XZ' });
  assert.equal(chooseSupport({ face: curvedFront, origin }), null);
  assert.deepEqual(chooseSupport({ face: { face: flat, distance: 100 }, origin }), { kind: 'face', face: flat }, 'a face on the patch wins a tie');
  assert.deepEqual(chooseSupport({ origin, construction }), { kind: 'origin', name: 'XZ' });
  assert.deepEqual(chooseSupport({ origin: { name: 'XY', distance: 130 }, construction }), { kind: 'construction', id: 'p2', plane: construction.plane });
  assert.equal(chooseSupport({}), null);
  // planesFirst: a patch drawn over a body is chosen through it, the nearer patch still wins between patches.
  assert.deepEqual(chooseSupport({ face: curvedFront, origin }, { planesFirst: true }), { kind: 'origin', name: 'XZ' }, 'the origin plane inside a cylinder');
  assert.deepEqual(chooseSupport({ face: front, origin }, { planesFirst: true }), { kind: 'origin', name: 'XZ' }, 'the origin plane behind a flat face');
  assert.deepEqual(chooseSupport({ face: front, origin, construction }, { planesFirst: true }), { kind: 'origin', name: 'XZ' });
  assert.deepEqual(chooseSupport({ face: front, origin: { name: 'XY', distance: 130 }, construction }, { planesFirst: true }), { kind: 'construction', id: 'p2', plane: construction.plane });
  assert.deepEqual(chooseSupport({ face: front }, { planesFirst: true }), { kind: 'face', face: flat }, 'no patch under the pointer: the flat face');
  assert.equal(chooseSupport({ face: curvedFront }, { planesFirst: true }), null);
  // facesOnly (Shift): the patches are ignored; curved faces still give nothing.
  assert.deepEqual(chooseSupport({ face: behind, origin, construction }, { facesOnly: true }), { kind: 'face', face: flat });
  assert.equal(chooseSupport({ face: curvedFront, origin }, { facesOnly: true }), null);
  assert.equal(chooseSupport({ origin }, { facesOnly: true }), null);
});

test('other plane picks: nearest by default, and Shift puts the origin and construction patches first', () => {
  const flat = { id: 'f1:face:1', plane: { origin: [0, 0, 10], normal: [0, 0, 1] } };
  const front = { face: flat, distance: 5 };
  const origin = { name: 'XY', distance: 15 };
  assert.deepEqual(supportPickOptions(false), {});
  assert.deepEqual(supportPickOptions(true), { planesFirst: true });
  assert.deepEqual(chooseSupport({ face: front, origin }, supportPickOptions(false)), { kind: 'face', face: flat }, 'a body in front of the origin plane');
  assert.deepEqual(chooseSupport({ face: front, origin }, supportPickOptions(true)), { kind: 'origin', name: 'XY' }, 'Shift picks the plane it covers');
  assert.deepEqual(chooseSupport({ face: front }, supportPickOptions(true)), { kind: 'face', face: flat }, 'no patch under the pointer: the face');
});
