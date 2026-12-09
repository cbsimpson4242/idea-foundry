import assert from 'node:assert/strict';
import test from 'node:test';
import { validateShell } from '../src/shell.js';
import {
  DEFAULT_SHELL_THICKNESS, exactFacesOf, faceAnchor, faceId, handleAnchor, isShellBody, isShellFace, mainFace, newShellSession, pickBody, pickFace, resolveFace,
  resolveFaces, samePicture, sessionFromFeature, shellHandles, shellOfSession, withDirection,
} from '../src/shell-session.js';

// A 10 x 10 x 10 cube as two bodies' worth of mesh records is overkill: one body with a flat top (+z, index 0), a flat bottom (index 1) and a
// curved side record (index 2) is enough to exercise picking, resolving and anchoring on a frozen input mesh.
const vertices = new Float32Array([0, 0, 10, 10, 0, 10, 10, 10, 10, 0, 10, 10, /* top */ 0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 10, 0, /* bottom */ 10, 5, 2, 10, 5, 8, 10, 0, 8]);
const normals = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 1, 0, 0, 1, 0, 0, 1, 0, 0]);
const triangles = new Uint32Array([0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6, 8, 9, 10]);
const record = (index, start, count, center, plane, extra = {}) => ({ body: 'f1', index, start, count, center, plane, bounds: { min: [0, 0, 0], max: [10, 10, 10] }, ...extra });
const mesh = {
  vertices, normals, triangles, volume: 1000,
  bodies: [{ id: 'f1', volume: 1000 }, { id: 'm1', kind: 'mesh' }],
  faces: [
    record(0, 0, 2, [5, 5, 10], { axis: 'z', sign: 1, offset: 10 }),
    record(1, 2, 2, [5, 5, 0], { axis: 'z', sign: -1, offset: 0 }),
    record(2, 4, 1, [10, 5, 5], null, { bounds: { min: [10, 0, 2], max: [10, 5, 8] } }),
    { body: 'm1', index: 0, start: 5, count: 0, center: [0, 0, 0], plane: null, bounds: { min: [0, 0, 0], max: [1, 1, 1] } },
  ],
};
const session = (extra = {}) => newShellSession({ inputMesh: mesh, ...extra });

test('a new session defaults to a 2 mm inside sharp shell with tangent chain on and is valid once it has a body', () => {
  const fresh = session();
  assert.equal(fresh.direction, 'inside');
  assert.equal(fresh.kind, 'sharp');
  assert.equal(fresh.tangentChain, true);
  assert.equal(fresh.texts.inside, String(DEFAULT_SHELL_THICKNESS));
  assert.throws(() => validateShell(shellOfSession(fresh, 'x')), /body or faces/);
  assert.doesNotThrow(() => validateShell(shellOfSession({ ...fresh, body: 'f1' }, 'x')));
});

test('picking an exact face toggles it, keeps faces sorted and records the exact reference', () => {
  let current = session();
  current = pickFace(current, mesh.faces[2]);
  current = pickFace(current, mesh.faces[0]);
  assert.equal(current.body, 'f1');
  assert.deepEqual(current.faces.map(({ index }) => index), [0, 2], 'sorted by exact face index');
  assert.deepEqual(current.faces[0].plane, { axis: 'z', sign: 1, offset: 10 });
  assert.equal(current.faces[1].plane, undefined, 'a curved face carries no plane');
  assert.deepEqual(current.faces[1].center, [10, 5, 5]);
  current = pickFace(current, mesh.faces[0]);
  assert.deepEqual(current.faces.map(({ index }) => index), [2], 'clicking a chosen face removes only that one');
  assert.doesNotThrow(() => validateShell(shellOfSession(current, 'x')));
});

test('faces of another body restart the selection on that body; mesh and surface bodies are refused', () => {
  let current = pickFace(session(), mesh.faces[0]);
  const other = { ...mesh.faces[1], body: 'f2' };
  const otherMesh = { ...mesh, bodies: [...mesh.bodies, { id: 'f2' }] };
  current = pickFace({ ...current, inputMesh: otherMesh }, other);
  assert.equal(current.body, 'f2');
  assert.deepEqual(current.faces.map(({ index }) => index), [1]);
  assert.match(current.notice, /one body/);
  const refused = pickFace(session(), mesh.faces[3]);
  assert.equal(refused.body, '');
  assert.match(refused.notice, /exact solid/);
  assert.match(pickFace(session(), { body: 'f1', index: null, center: null }).notice, /cannot be shelled/);
});

test('picking a body hollows it closed; faces clear; picking it again clears the body', () => {
  let current = pickFace(session(), mesh.faces[0]);
  current = pickBody(current, 'f1');
  assert.deepEqual(current.faces, []);
  assert.equal(current.body, 'f1');
  assert.doesNotThrow(() => validateShell(shellOfSession(current, 'x')), 'a closed hollow body is a valid shell');
  assert.equal(pickBody(current, 'f1').body, '', 'toggles off');
  assert.match(pickBody(session(), 'm1').notice, /exact solid/);
  assert.equal(isShellBody(mesh, 'f1'), true);
  assert.equal(isShellBody(mesh, 'm1'), false);
});

test('the feature reflects the direction: unused sides are saved as 0 and used sides come from the typed text', () => {
  let current = pickBody(session(), 'f1');
  current.texts = { inside: '1.2345', outside: '0.75' };
  assert.deepEqual(shellOfSession(current, 'f9'), { id: 'f9', type: 'shell', body: 'f1', faces: [], direction: 'inside', insideThickness: 1.2345, outsideThickness: 0, kind: 'sharp', tangentChain: true });
  current = withDirection(current, 'both');
  assert.equal(shellOfSession(current).insideThickness, 1.2345);
  assert.equal(shellOfSession(current).outsideThickness, 0.75);
  current = withDirection(current, 'outside');
  assert.equal(shellOfSession(current).insideThickness, 0);
  assert.equal(shellOfSession(current).outsideThickness, 0.75);
  current.texts.outside = '';
  assert.ok(Number.isNaN(shellOfSession(current).outsideThickness), 'an empty field is invalid, not zero');
  assert.throws(() => validateShell(shellOfSession(current, 'x')), /Outside Thickness/);
  assert.equal(withDirection({ ...current, direction: 'inside' }, 'outside').texts.outside, String(DEFAULT_SHELL_THICKNESS), 'a side that becomes active with no number takes the default');
});

test('a stored feature round-trips through a session, with defaults for the side it does not use', () => {
  const feature = { id: 'f4', type: 'shell', body: 'f1', faces: [{ index: 0, center: [5, 5, 10], plane: { axis: 'z', sign: 1, offset: 10 } }], direction: 'outside', insideThickness: 0, outsideThickness: 1.5, kind: 'rounded', tangentChain: false };
  const restored = sessionFromFeature(feature, mesh);
  assert.deepEqual(shellOfSession(restored, 'f4'), feature);
  assert.equal(restored.texts.inside, String(DEFAULT_SHELL_THICKNESS));
  assert.equal(restored.texts.outside, '1.5');
});

test('references resolve against the frozen input mesh by exact index and centre', () => {
  const current = pickFace(pickFace(session(), mesh.faces[0]), mesh.faces[2]);
  assert.deepEqual(resolveFaces(mesh, 'f1', current.faces).map((face) => face?.index), [0, 2]);
  assert.equal(resolveFace(mesh, 'f1', { index: 0, center: [5, 5, 11] }), null, 'a moved face no longer matches');
  assert.equal(resolveFace(mesh, 'f1', { index: 9, center: [0, 0, 0] }), null);
  assert.equal(resolveFace(mesh, 'zz', current.faces[0]), null);
});

test('selected idle faces retain exact identity and separate coplanar faces require explicit selection', () => {
  const split = { ...mesh, faces: [...mesh.faces, record(3, 4, 1, [2, 2, 10], { axis: 'z', sign: 1, offset: 10 })] };
  const exact = exactFacesOf([split.faces[0]], split);
  assert.deepEqual(exact.map(({ index }) => index), [0], 'a separate coplanar face is not implicitly selected');
  assert.deepEqual(exactFacesOf([split.faces[0],split.faces[4]],split).map(({index})=>index),[0,3],'both faces remain available when explicitly selected');
  assert.deepEqual(exactFacesOf([split.faces[2]], split).map(({ index }) => index), [2], 'a curved face stands alone');
  assert.equal(faceId(exact[0]), 'f1|0');
  assert.equal(isShellFace(exact[0]), true);
});

test('handles stand on the surface (not the axis centre) and point along the outward normal; inside opposes it', () => {
  const side = faceAnchor(mesh, mesh.faces[2]);
  assert.deepEqual(side.normal.map((value) => Math.round(value)), [1, 0, 0]);
  assert.equal(side.point[0], 10, 'on the curved wall, though its centre of mass may not be');
  assert.deepEqual(faceAnchor(mesh, mesh.faces[0]).normal, [0, 0, 1]);
  const current = pickFace(session(), mesh.faces[0]);
  const anchor = handleAnchor(current);
  const handles = shellHandles(withDirection(current, 'both'), anchor, String);
  assert.deepEqual(handles.map(({ id }) => id), ['inside', 'outside']);
  assert.deepEqual(handles[0].dir.map((value) => value + 0), [0, 0, -1]);
  assert.deepEqual(handles[1].dir, [0, 0, 1]);
  assert.equal(handles[0].label, 'Inside · 2 mm');
  assert.deepEqual(shellHandles(current, anchor).map(({ id }) => id), ['inside'], 'only the sides the direction uses');
  assert.deepEqual(shellHandles(current, null), []);
});

test('with no faces the handles stand on the body main face', () => {
  assert.equal(mainFace(mesh, 'f1').index, 0, 'the largest face by bounds (ties keep the first)');
  const closed = pickBody(session(), 'f1');
  assert.ok(handleAnchor(closed), 'a closed body still has somewhere to put its handles');
  assert.equal(handleAnchor(session()), null, 'nothing without a body');
});

test('a preview stays the right picture while only thickness changes', () => {
  const a = shellOfSession(pickBody(session(), 'f1'), 'x');
  assert.equal(samePicture(a, { ...a, insideThickness: 4 }), true);
  assert.equal(samePicture(a, { ...a, body: 'f2' }), false);
  assert.equal(samePicture(a, { ...a, faces: [{ index: 0, center: [0, 0, 0] }] }), false);
  assert.equal(samePicture(null, a), false);
});

test('source normals from a tilted primitive plane are valid shell references', () => {
  const feature = {
    type: 'shell', body: 'f1', direction: 'inside', insideThickness: 1, outsideThickness: 0, kind: 'sharp', tangentChain: true,
    faces: [{ index: 1, center: [0, 0, 1], source: { feature: 'f1', normal: '+n' } }],
  };
  for (const normal of ['+x', '-z', '+r', '-r', '+u', '-u', '+n', '-n', 'free']) {
    assert.doesNotThrow(() => validateShell({ ...feature, faces: [{ ...feature.faces[0], source: { feature: 'f1', normal } }] }), normal);
  }
  assert.throws(() => validateShell({ ...feature, faces: [{ ...feature.faces[0], source: { feature: 'f1', normal: 'north' } }] }), /source face/);
});
