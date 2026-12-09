import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clearBody, clearTool, effectiveExtend, newSplitSession, pickBody, pickToolAxis, pickToolBody, pickToolFace, pickToolPlane,
  samePicture, seedSession, sessionFromFeature, splitOfSession, toolFaceRecord, toolLabel,
} from '../src/split-session.js';

const mesh = {
  bodies: [
    { id: 'f1', volume: 1000 },
    { id: 'f2', volume: 200 },
    { id: 's1', kind: 'surface', volume: null },
    { id: 'm1', kind: 'mesh' },
  ],
  faces: [
    { body: 'f2', index: 0, center: [1, 2, 3], plane: { axis: 'z', sign: 1, offset: 3 }, ref: { feature: 'f2', normal: '+z' } },
    { body: 'f2', index: 1, center: [4, 5, 6], plane: null },
    { body: 'm1', index: 0, kind: 'mesh', center: [0, 0, 0], plane: null },
  ],
};

test('the body field accepts only an exact solid and a tool body cannot be that same solid', () => {
  let session = newSplitSession({ inputMesh: mesh });
  assert.equal(session.field, 'body');
  session = pickBody(session, 'm1');
  assert.match(session.notice, /exact solid/);
  assert.equal(session.body, '');
  session = pickBody(session, 's1');
  assert.match(session.notice, /open surface/);
  session = pickBody(session, 'f1');
  assert.equal(session.body, 'f1');
  assert.equal(session.field, 'tool');
  session = pickToolBody(session, 'f1');
  assert.match(session.notice, /cannot split itself/);
  assert.equal(session.tool, null);
  session = pickToolBody(session, 'm1');
  assert.match(session.notice, /mesh/);
  session = pickToolBody(session, 's1');
  assert.deepEqual(session.tool, { kind: 'body', body: 's1' });
  session = pickToolBody(session, 's1');
  assert.equal(session.tool, null, 'picking the tool body again clears it');
  session = pickBody(session, 'f1');
  assert.equal(session.body, '');
  assert.equal(session.field, 'body');
  session = pickBody(session, 'f1');
  session = clearBody(session);
  assert.equal(session.body, '');
});

test('an axis keeps an explicit angle, and a curved face is never extended', () => {
  let session = newSplitSession({ body: 'f1', inputMesh: mesh, extend: true });
  session = pickToolAxis(session, { axis: 'z' });
  assert.equal(session.tool.kind, 'axis');
  assert.equal(session.tool.angle, 0);
  assert.match(session.notice, /does not define a plane/);
  session = { ...session, angle: '30' };
  assert.equal(splitOfSession(session, 'f9').tool.angle, 30);
  assert.equal(splitOfSession(session, 'f9').extend, true);
  session = { ...session, angle: '' };
  assert.ok(Number.isNaN(splitOfSession(session).tool.angle));
  session = pickToolFace({ ...session, angle: '0' }, mesh.faces[1]);
  assert.equal(session.tool.planar, false);
  assert.equal(effectiveExtend(session), false);
  assert.equal(splitOfSession(session).extend, false);
  assert.match(session.notice, /exactly as picked/);
  assert.equal(toolLabel(session.tool, { bodyName: (id) => id.toUpperCase() }), 'F2 curved face');
  session = pickToolFace(session, mesh.faces[0]);
  assert.equal(session.tool.planar, true);
  assert.equal(session.tool.source.normal, '+z');
  assert.equal(effectiveExtend({ ...session, extend: true }), true);
  assert.equal(toolLabel(session.tool), 'f2 flat face');
  session = pickToolFace(session, { body: 'm1', index: 0, kind: 'mesh', center: [0, 0, 0] });
  assert.match(session.notice, /mesh face/);
  assert.equal(session.tool.kind, 'face', 'a rejected mesh face leaves the previous tool');
});

test('planes toggle, seeding fills both fields, and a pending angle still counts as the same picture', () => {
  let session = newSplitSession({ body: 'f1' });
  session = pickToolPlane(session, { origin: 'XZ' });
  assert.deepEqual(session.tool, { kind: 'plane', ref: { origin: 'XZ' } });
  assert.equal(toolLabel(session.tool), 'XZ plane');
  session = pickToolPlane(session, { origin: 'XZ' });
  assert.equal(session.tool, null);
  session = pickToolPlane(session, { construction: 'f4' });
  assert.equal(toolLabel(session.tool, { nameOf: () => 'Plane 1' }), 'Plane 1');
  session = clearTool(session);
  assert.equal(session.tool, null);
  assert.equal(session.field, 'tool');
  const seeded = seedSession({ mesh, selection: ['f1', 's1'] });
  assert.equal(seeded.body, 'f1');
  assert.deepEqual(seeded.tool, { kind: 'body', body: 's1' });
  const faced = seedSession({ mesh, selection: ['m1', 'f1'], face: mesh.faces[1] });
  assert.equal(faced.body, 'f1');
  assert.equal(faced.tool.planar, false);
  const feature = splitOfSession(faced, 'f9');
  const again = sessionFromFeature(feature, mesh);
  assert.equal(again.extend, false);
  assert.equal(toolFaceRecord(again)?.index, 1);
  const axis = splitOfSession(pickToolAxis(newSplitSession({ body: 'f1', angle: 15 }), { axis: 'y' }), 'f8');
  assert.equal(samePicture(axis, { ...axis, tool: { ...axis.tool, angle: 40 } }), true);
  assert.equal(samePicture(axis, { ...axis, extend: false }), false);
  assert.equal(samePicture(axis, { ...axis, body: 'f2' }), false);
});
