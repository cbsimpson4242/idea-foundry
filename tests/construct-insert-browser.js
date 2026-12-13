import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { createProjector } from './projection.js';
import { rectParts, sketchOf } from './sketch-fixtures.js';
import { originPlane } from './origin-pick.js';

// Construct ▸ axes and points, and Insert ▸ Canvas, SVG, DXF and Decal, through the real UI with real pointer and keyboard input
// against the real OCCT worker. State is read from the #status data hooks (features, preview), the canvas's `data-marks` (the
// construction axes and points drawn) and `data-images` (canvases and decals drawn).
const PI = Math.PI;
const status = (page) => page.locator('#status');
const read = async (page, key) => JSON.parse((await status(page).getAttribute(`data-${key}`)) ?? 'null');
const features = async (page) => (await read(page, 'features')) ?? [];
const marks = async (page) => JSON.parse((await page.locator('canvas').getAttribute('data-marks')) || '[]');
const images = async (page) => JSON.parse((await page.locator('canvas').getAttribute('data-images')) || '[]');
const ready = (page) => page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', null, { timeout: 60000 });
const settled = (page, count) => page.waitForFunction((n) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && !s.dataset.planing && !s.dataset.inserting && JSON.parse(s.dataset.features ?? '[]').length === n;
}, count, { timeout: 60000 });
const waitPreview = (page, test, argument) => page.waitForFunction(({ source, argument: value }) => {
  const s = document.querySelector('#status');
  if (s.dataset.state !== 'ready' || !s.dataset.previewFeature) return false;
  return new Function('feature', 'argument', `return (${source})(feature, argument)`)(JSON.parse(s.dataset.previewFeature), value);
}, { source: test.toString(), argument }, { timeout: 30000 });
const near = (a, b, tolerance, message) => assert.ok(Math.abs(a - b) <= tolerance, `${message}: ${a} vs ${b}`);
const nearPoint = (a, b, tolerance, message) => a.forEach((value, i) => near(value, b[i], tolerance, `${message}[${i}]`));
const tiles = (page) => page.locator('.timeline-feature');

async function screen(page, point) {
  const p = (await createProjector(page))(point);
  const box = await page.locator('canvas').boundingBox();
  assert.ok(p.x > box.x + 3 && p.x < box.x + box.width - 3 && p.y > box.y + 3 && p.y < box.y + box.height - 3, `point ${point} is off screen`);
  return p;
}
async function clickWorld(page, point) {
  const p = await screen(page, point);
  await page.mouse.move(p.x, p.y, { steps: 2 });
  await page.mouse.click(p.x, p.y);
}
// Click the middle of a drawn construction axis, or a construction point marker.
async function clickMark(page, id) {
  const mark = (await marks(page)).find((item) => item.id === id);
  assert.ok(mark, `mark ${id} is drawn`);
  const at = mark.kind === 'point' ? mark.point : mark.a.map((value, axis) => value * 0.6 + mark.b[axis] * 0.4);
  await clickWorld(page, at);
}
async function construct(page, label) {
  await page.getByRole('button', { name: /^CONSTRUCT/ }).click();
  await page.getByRole('menuitem', { name: label, exact: true }).click();
  await page.locator('#plane-panel').waitFor({ state: 'visible' });
}
async function insertMenu(page, id) {
  await page.locator('#insert-menu-button').click();
  await page.locator(id).click();
}
const browserPlane = (page, name) => originPlane(page, name).click();

// A small PNG (RGBA, no dependencies): a coloured gradient so the texture is visible in screenshots.
function png(width, height) {
  const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buffer) => { let c = 0xffffffff; for (const byte of buffer) c = table[(c ^ byte) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const head = Buffer.alloc(8); head.writeUInt32BE(data.length, 0); head.write(type, 4, 'ascii'); const tail = Buffer.alloc(4); tail.writeUInt32BE(crc(Buffer.concat([head.subarray(4), data])), 0); return Buffer.concat([head, data, tail]); };
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * (width * 4 + 1) + 1 + x * 4;
    raw[i] = Math.round(255 * x / width); raw[i + 1] = Math.round(255 * y / height); raw[i + 2] = 160; raw[i + 3] = 255;
  }
  const header = Buffer.alloc(13); header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

let directory = null;
async function openFile(page, path, count) {
  const chooser = page.waitForEvent('filechooser');
  page.once('dialog', (dialog) => dialog.accept());
  await page.locator('#file-menu-button').click();
  await page.locator('#file-open').click();
  await (await chooser).setFiles(path);
  await settled(page, count);
}
async function chooseFile(page, action, path) {
  const chooser = page.waitForEvent('filechooser');
  await action();
  await (await chooser).setFiles(path);
}

// A 40 x 30 x 20 box at the origin, a cylinder (Ø20, 30 high) at (-60, -60) and a 4 x 10 rectangle on XZ at x = 60..64.
const setup = () => [
  { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 40, width: 30, height: 20 },
  { id: 'f2', type: 'cylinder', operation: 'new', placement: { origin: 'XY' }, u: -60, v: -60, diameter: 20, height: 30 },
  sketchOf({ id: 'f3', placement: { origin: 'XZ' }, ...rectParts(4, 10, 60, 0) }),
];
const BOX = 40 * 30 * 20, CYL = PI * 100 * 30;

export async function exerciseConstructInsert(page, mode) {
  directory ??= await mkdtemp(join(tmpdir(), 'foundry-construct-insert-'));
  const start = join(directory, 'start.foundry.json');
  await writeFile(start, JSON.stringify({ format: 'idea-foundry-project', version: 1, app: 'test', name: 'Construct', savedAt: new Date().toISOString(), summary: { steps: 3 }, document: { features: setup() } }));
  await openFile(page, start, 3);
  near(Number(await read(page, 'volume')), BOX + CYL, 1e-3, 'setup volume');
  let count = 3;
  const accept = async () => { await page.keyboard.press('Enter'); count += 1; await settled(page, count); return (await features(page)).at(-1); };

  // ---- Axes ---------------------------------------------------------------------------------------------------------------
  // Axis Through Two Planes from two Browser rows: the Z axis (YZ x XZ = -Z).
  await construct(page, 'Axis Through Two Planes');
  assert.equal(await page.locator('#plane-title').innerText(), 'AXIS THROUGH TWO PLANES');
  await browserPlane(page, 'YZ');
  await browserPlane(page, 'XZ');
  await waitPreview(page, (f) => f.type === 'axis' && Math.abs(Math.abs(f.line.dir[2]) - 1) < 1e-9);
  const zAxis = await accept();
  assert.deepEqual([zAxis.type, zAxis.method, zAxis.a, zAxis.b], ['axis', 'axisTwoPlanes', { origin: 'YZ' }, { origin: 'XZ' }]);
  assert.ok((await marks(page)).some((m) => m.id === zAxis.id && m.kind === 'axis'), 'the axis is drawn');
  assert.equal(await page.locator(`.cplane-row[data-plane="${zAxis.id}"]`).count(), 1, 'Browser ▸ Construction lists it');
  // Esc discards a command with references picked.
  await construct(page, 'Axis Through Two Planes');
  await browserPlane(page, 'XY');
  await page.keyboard.press('Escape');
  await page.locator('#plane-panel').waitFor({ state: 'hidden' });
  assert.equal((await features(page)).length, count);

  await construct(page, 'Axis Through Edge');
  await clickWorld(page, [40, 0, 10]);
  await waitPreview(page, (f) => f.method === 'axisEdge');
  const edgeAxis = await accept();
  assert.deepEqual(edgeAxis.edge, { edge: { feature: 'f1', faces: ['+x', '-y'] } });

  await construct(page, 'Axis Through Two Points');
  await clickWorld(page, [40, 0, 20]);
  await clickWorld(page, [40, 30, 20]);
  await waitPreview(page, (f) => f.method === 'axisTwoPoints' && Math.abs(f.line.dir[1] - 1) < 1e-9);
  await accept();

  // Faces are picked on the front (-Y) face: while a plane is wanted the origin patches are enlarged, and the XZ patch lies in
  // front of the top face from this view (it coincides with the front face, which wins the tie).
  await construct(page, 'Axis Perpendicular to Face at Point');
  await clickWorld(page, [20, 0, 10]);
  await clickWorld(page, [0, 0, 20]);
  await waitPreview(page, (f) => f.method === 'axisFacePoint' && Math.abs(f.line.dir[1] + 1) < 1e-9);
  const facePoint = await accept();
  assert.deepEqual(facePoint.face, { face: { feature: 'f1', normal: '-y' } });

  await construct(page, 'Axis Perpendicular at Point');
  await clickWorld(page, [10, 0, 8]);
  await waitPreview(page, (f) => f.method === 'axisNormalAt');
  const normalAt = await accept();
  nearPoint(normalAt.support.at, [10, 8], 0.6, 'the clicked point on the front face');

  await construct(page, 'Axis Through Cylinder/Cone/Torus');
  await clickWorld(page, [-60 + 10 * 0.58, -60 - 10 * 0.81, 15]);
  await waitPreview(page, (f) => f.method === 'axisCylinder');
  const cylAxis = await accept();
  assert.deepEqual(cylAxis.surface, { feature: 'f2' }, 'the unmoved cylinder is a symbolic reference');

  // ---- Points ---------------------------------------------------------------------------------------------------------------
  await construct(page, 'Point at Vertex');
  await clickWorld(page, [40, 0, 20]);
  await waitPreview(page, (f) => f.type === 'point' && Math.abs(f.xyz[0] - 40) < 1e-9 && Math.abs(f.xyz[2] - 20) < 1e-9);
  const vertexPoint = await accept();
  assert.ok((await marks(page)).some((m) => m.id === vertexPoint.id && m.kind === 'point'));

  await construct(page, 'Point Through Two Edges');
  await clickWorld(page, [40, 0, 10]);
  await clickWorld(page, [20, 0, 20]);
  await waitPreview(page, (f) => f.method === 'pointTwoEdges' && Math.abs(f.xyz[0] - 40) < 1e-9 && Math.abs(f.xyz[2] - 20) < 1e-9);
  await accept();

  await construct(page, 'Point Through Three Planes');
  for (const name of ['XY', 'XZ', 'YZ']) await browserPlane(page, name);
  await waitPreview(page, (f) => f.method === 'pointThreePlanes' && f.xyz.every((value) => Math.abs(value) < 1e-9));
  await accept();

  await construct(page, 'Point at Center of Circle/Sphere/Torus');
  await clickWorld(page, [-60 + 10 * 0.58, -60 - 10 * 0.81, 30]);
  await waitPreview(page, (f) => f.method === 'pointCenter');
  const centre = await accept();
  assert.deepEqual(centre.center, { circle: { feature: 'f2', cap: '+z' } });

  await construct(page, 'Point at Edge and Plane');
  await clickWorld(page, [20, 0, 20]);
  await browserPlane(page, 'YZ');
  await waitPreview(page, (f) => f.method === 'pointEdgePlane' && Math.abs(f.xyz[0]) < 1e-9 && Math.abs(f.xyz[2] - 20) < 1e-9);
  await accept();
  // A refused point keeps the command open with its reason: two parallel edges never meet.
  await construct(page, 'Point Through Two Edges');
  await clickWorld(page, [40, 0, 10]);
  await clickWorld(page, [0, 0, 10]);
  await page.waitForFunction(() => /parallel/.test(document.querySelector('#plane-error').textContent), null, { timeout: 15000 });
  await page.keyboard.press('Escape');
  await page.locator('#plane-panel').waitFor({ state: 'hidden' });

  await construct(page, 'Point Along Path');
  await clickWorld(page, [40, 0, 10]);
  await waitPreview(page, (f) => f.method === 'pointPath' && Math.abs(f.xyz[2] - 10) < 1e-9);
  await page.locator('#plane-value').fill('0.25');
  await waitPreview(page, (f) => Math.abs(f.xyz[2] - 5) < 1e-9);
  await page.locator('#plane-option').selectOption('distance');
  await page.locator('#plane-value').fill('15');
  await waitPreview(page, (f) => f.along === 'distance' && Math.abs(f.xyz[2] - 15) < 1e-9);
  const along = await accept();
  assert.deepEqual([along.along, along.distance], ['distance', 15]);
  const constructed = count;

  // ---- Browser: visibility and rename; timeline re-edit; Undo / Redo -----------------------------------------------------------
  const eye = page.locator(`.cplane-row[data-plane="${vertexPoint.id}"] .eye-button`);
  await eye.click();
  await page.waitForFunction((id) => !JSON.parse(document.querySelector('canvas').dataset.marks || '[]').some((m) => m.id === id), vertexPoint.id);
  await eye.click();
  await page.waitForFunction((id) => JSON.parse(document.querySelector('canvas').dataset.marks || '[]').some((m) => m.id === id), vertexPoint.id);
  await page.locator(`.cplane-row[data-plane="${zAxis.id}"] .plane-row`).dblclick();
  await page.locator('.browser-rename').fill('Spin axis');
  await page.keyboard.press('Enter');
  await page.waitForFunction((id) => JSON.parse(document.querySelector('#status').dataset.features).find((f) => f.id === id)?.name === 'Spin axis', zAxis.id);
  assert.match(await page.locator(`.cplane-row[data-plane="${zAxis.id}"]`).innerText(), /Spin axis/);
  await tiles(page).nth(constructed - 1).dblclick();
  await page.locator('#plane-panel').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#plane-method').isDisabled(), true, 'the type is fixed while re-editing');
  await page.locator('#plane-value').fill('7');
  await waitPreview(page, (f) => Math.abs(f.xyz[2] - 7) < 1e-9);
  await page.keyboard.press('Enter');
  await page.waitForFunction((id) => JSON.parse(document.querySelector('#status').dataset.features).find((f) => f.id === id)?.distance === 7 && document.querySelector('#status').dataset.state === 'ready', along.id);
  await page.locator('#undo').click();
  await page.waitForFunction((id) => JSON.parse(document.querySelector('#status').dataset.features).find((f) => f.id === id)?.distance === 15, along.id);
  await page.locator('#redo').click();
  await page.waitForFunction((id) => JSON.parse(document.querySelector('#status').dataset.features).find((f) => f.id === id)?.distance === 7, along.id);
  await ready(page);

  // ---- Revolve about a construction axis, and a circular Pattern about one --------------------------------------------------------
  await page.locator('#tool-revolve').click();
  await page.locator('#form-panel').waitFor({ state: 'visible' });
  await clickWorld(page, [62, 0, 5]);
  assert.equal(await page.locator('#form-profile').textContent(), '1 profile');
  await clickMark(page, zAxis.id);
  assert.equal(await page.locator('#form-axis').textContent(), 'Spin axis');
  await page.locator('#form-extent').selectOption('full');
  const ringVolume = 2 * PI * 62 * 40;
  await page.waitForFunction(([v, t]) => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && s.dataset.formPreviewShown === 'true' && Math.abs(Number(s.dataset.previewVolume) - v) < t; }, [BOX + CYL + ringVolume, 0.5], { timeout: 60000 });
  await page.locator('#form-ok').click();
  count += 1;
  await settled(page, count);
  assert.deepEqual((await features(page)).at(-1).axis, { construction: zAxis.id });
  near(Number(await read(page, 'volume')), BOX + CYL + ringVolume, 0.5, 'revolved about the construction axis');

  await page.locator('#tool-pattern').click();
  await page.locator('#pattern-panel').waitFor({ state: 'visible' });
  await page.locator('[data-pattern-kind="circular"]').click();
  await page.locator('#pattern-objects').click();
  await page.locator('.body-row').first().click();
  await page.locator('#pattern-axis-ref').click();
  await clickMark(page, zAxis.id);
  assert.equal(await page.locator('#pattern-axis-ref').textContent(), 'Construction axis');
  await page.locator('#pattern-circ-count').fill('4');
  await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready' && Number(document.querySelector('#status').dataset.previewBodies) === 6, null, { timeout: 60000 });
  await page.locator('#pattern-ok').click();
  count += 1;
  await settled(page, count);
  assert.deepEqual((await features(page)).at(-1).axis, { construction: zAxis.id });
  assert.equal(Number(await read(page, 'bodies')), 6, 'the box and three copies round the axis, the cylinder and the ring');

  // ---- Insert Canvas: place, typed values, drag, Calibrate -------------------------------------------------------------------------
  const picture = join(directory, 'trace.png');
  await writeFile(picture, png(400, 200));
  await chooseFile(page, () => insertMenu(page, '#insert-menu-canvas'), picture);
  await page.locator('#insert-panel').waitFor({ state: 'visible' });
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.inserting || 'null')?.phase === 'place');
  await browserPlane(page, 'XZ');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.inserting || 'null')?.phase === 'edit');
  await waitPreview(page, (f) => f.type === 'canvas');
  assert.match(await page.locator('#insert-summary').innerText(), /400 × 200 px · 40 × 20 mm/);
  await page.locator('#insert-u').fill('-80');
  await page.locator('#insert-v').fill('40');
  await page.locator('#insert-opacity').fill('60');
  await waitPreview(page, (f) => f.u === -80 && f.v === 40 && f.opacity === 60);
  // The move handle drags the canvas on its plane; releasing commits nothing.
  // The overlay is redrawn (its handles replaced) on every viewport frame: read the box of a handle that stays put for the read.
  let handle = null;
  for (let tries = 0; !handle && tries < 50; tries++) {
    handle = await page.locator('#insert-overlay [data-handle="move"]').boundingBox();
    if (!handle) await page.waitForTimeout(50);
  }
  assert.ok(handle, 'the move handle is shown');
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2 + 40, handle.y + handle.height / 2, { steps: 6 });
  await page.mouse.up();
  await waitPreview(page, (f) => f.u > -80 + 2);
  assert.equal((await features(page)).length, count, 'a drag is not a step');
  // Calibrate: two points 200 px apart along the image (20 mm at scale 1) are really 50 mm apart.
  await page.locator('#insert-calibrate').click();
  const draftCanvas = JSON.parse(await status(page).getAttribute('data-inserting')).feature;
  const world = (px, py) => { const x = (px / 400 - 0.5) * 40, y = (0.5 - py / 200) * 20; return [draftCanvas.u + x, 0, draftCanvas.v + y]; };
  await clickWorld(page, world(100, 100));
  await clickWorld(page, world(300, 100));
  await page.locator('#insert-distance').fill('50');
  await page.locator('#insert-calibrate-apply').click();
  await waitPreview(page, (f) => Math.abs(f.scale[0] - 2.5) < 0.05 && Math.abs(f.scale[1] - 2.5) < 0.05);
  await page.locator('#insert-ok').click();
  count += 1;
  await settled(page, count);
  const canvas = (await features(page)).at(-1);
  assert.equal(canvas.type, 'canvas');
  assert.equal(canvas.image.width, 400);
  assert.ok(Math.abs(canvas.calibration.distance - 50) < 1e-9);
  assert.ok((await images(page)).some((item) => item.id === canvas.id && item.kind === 'canvas'));
  assert.equal(await page.locator(`.image-row[data-image="${canvas.id}"]`).count(), 1, 'Browser ▸ Canvases lists it');
  await page.locator(`.image-row[data-image="${canvas.id}"] .eye-button`).click();
  await page.waitForFunction((id) => !JSON.parse(document.querySelector('canvas').dataset.images || '[]').some((item) => item.id === id), canvas.id);
  await page.locator(`.image-row[data-image="${canvas.id}"] .eye-button`).click();
  near(Number(await read(page, 'volume')), BOX * 4 + CYL + ringVolume, 0.5, 'a canvas changes no geometry');

  // ---- Insert SVG into a new sketch, then Extrude one of its profiles ---------------------------------------------------------------
  const svgPath = join(directory, 'plate.svg');
  await writeFile(svgPath, '<svg xmlns="http://www.w3.org/2000/svg" width="60mm" height="40mm" viewBox="0 0 60 40"><rect x="0" y="0" width="30" height="20" rx="4"/><circle cx="45" cy="10" r="6"/><text x="0" y="30">label</text></svg>');
  await chooseFile(page, () => insertMenu(page, '#insert-menu-svg'), svgPath);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.inserting || 'null')?.phase === 'place');
  await browserPlane(page, 'XY');
  await page.locator('#insert-u').fill('100');
  await page.locator('#insert-v').fill('60');
  assert.match(await page.locator('#insert-summary').innerText(), /4 lines, 4 arcs, 1 circle as a new sketch\. Not imported: 1 text/);
  await page.locator('#insert-ok').click();
  count += 1;
  await settled(page, count);
  const svgSketch = (await features(page)).at(-1);
  assert.equal(svgSketch.type, 'sketch');
  assert.equal(svgSketch.entities.length, 9);
  await page.locator('#fit').click();
  await ready(page);
  // The circle of the SVG: centre (145, 50) once placed at (100, 60) with y up.
  await clickWorld(page, [145, 50, 0]);
  await page.getByRole('button', { name: 'Extrude', exact: true }).click();
  await page.locator('#extrude-panel').waitFor({ state: 'visible' });
  await page.getByLabel('Extrude Distance', { exact: true }).fill('5');
  await page.getByLabel('Extrude Operation', { exact: true }).selectOption('new');
  await ready(page);
  await page.locator('#extrude-ok').click();
  count += 1;
  await settled(page, count);
  near(Number(await read(page, 'volume')), BOX * 4 + CYL + ringVolume + PI * 36 * 5, 0.5, 'the inserted circle extrudes exactly');

  // ---- Insert DXF with a layer filter ----------------------------------------------------------------------------------------------------
  await chooseFile(page, () => insertMenu(page, '#insert-menu-dxf'), fileURLToPath(new URL('./fixtures/insert-entities.dxf', import.meta.url)));
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.inserting || 'null')?.phase === 'place');
  await browserPlane(page, 'XY');
  await page.locator('#insert-u').fill('100');
  await page.locator('#insert-v').fill('-60');
  await page.locator('#insert-layers input[data-layer="0"]').uncheck();
  await page.waitForFunction(() => /2 lines, 2 arcs, 2 circles/.test(document.querySelector('#insert-summary').textContent));
  assert.equal(await page.locator('#insert-units').inputValue(), '4', '$INSUNITS millimetres');
  await page.locator('#insert-ok').click();
  count += 1;
  await settled(page, count);
  const dxfSketch = (await features(page)).at(-1);
  assert.deepEqual(dxfSketch.entities.map((e) => e.kind).sort(), ['arc', 'arc', 'circle', 'circle', 'line', 'line']);

  // ---- Decal on the box's top face -----------------------------------------------------------------------------------------------------------
  await chooseFile(page, () => insertMenu(page, '#insert-menu-decal'), picture);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.inserting || 'null')?.phase === 'place');
  await clickWorld(page, [20, 15, 20]);
  await waitPreview(page, (f) => f.type === 'decal');
  await page.locator('#insert-angle').fill('15');
  await waitPreview(page, (f) => f.angle === 15);
  await page.locator('#insert-ok').click();
  count += 1;
  await settled(page, count);
  const decal = (await features(page)).at(-1);
  assert.deepEqual(decal.target.plane, { face: { feature: 'f1', normal: '+z' } });
  await page.waitForFunction((id) => JSON.parse(document.querySelector('canvas').dataset.images || '[]').some((item) => item.id === id && item.kind === 'decal' && item.triangles > 0), decal.id);
  assert.equal(await page.locator(`.image-row[data-image="${decal.id}"]`).count(), 1, 'Browser ▸ Decals lists it');
  await page.locator('#undo').click();
  await settled(page, count - 1);
  await page.locator('#redo').click();
  await settled(page, count);
  await page.screenshot({ path: `.cache/construct-insert-${mode}.png` });

  // ---- Save and reopen ---------------------------------------------------------------------------------------------------------------------------
  const before = await features(page);
  const volume = Number(await read(page, 'volume'));
  // The project was opened from a file, so it has a name: Save writes it straight away (a download here).
  await page.locator('#file-menu-button').click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#file-save').click()]);
  const saved = join(directory, 'saved.foundry.json');
  await download.saveAs(saved);
  assert.equal(JSON.parse(await readFile(saved, 'utf8')).version, 8);
  await openFile(page, start, 3);
  await openFile(page, saved, before.length);
  assert.deepEqual(await features(page), before, 'the reopened document is the saved one');
  near(Number(await read(page, 'volume')), volume, 1e-6, 'and rebuilds the same model');
  await page.waitForFunction((n) => JSON.parse(document.querySelector('canvas').dataset.marks || '[]').length === n, 12);
  assert.equal((await images(page)).length, 2, 'the canvas and the decal are back');
}

// ---- Names: an axis, a point and a plane picked on a body that no primitive owns follow it through an upstream edit -------------------
// The box and the cylinder carried 5 mm up by a free Move: a pick on them is a fixed snapshot (an edge's segment, a vertex's point, a
// cylinder's surface), and stores the item's persistent name beside it (the step's `refNames`; move-pick.js snapshotName). Box 1 made
// 10 mm longer through the timeline: the axis, the point and the plane stand on the same edge and corner, drawn where they now are.
export async function exerciseNamedConstruction(page) {
  directory ??= await mkdtemp(join(tmpdir(), 'foundry-construct-insert-'));
  const path = join(directory, 'names.foundry.json');
  const lifted = [...setup().slice(0, 2), { id: 'f3', type: 'move', bodies: ['f1', 'f2'], t: [0, 0, 5], r: [0, 0, 0], pivot: [0, 0, 0] }];
  await writeFile(path, JSON.stringify({ format: 'idea-foundry-project', version: 1, app: 'test', name: 'Names', savedAt: new Date().toISOString(), summary: { steps: 3 }, document: { features: lifted } }));
  await openFile(page, path, 3);
  let count = 3;
  const accept = async () => { await page.keyboard.press('Enter'); count += 1; await settled(page, count); return (await features(page)).at(-1); };

  await construct(page, 'Axis Through Edge');
  await clickWorld(page, [40, 0, 15]);
  await waitPreview(page, (f) => f.method === 'axisEdge');
  const axis = await accept();
  assert.ok(axis.edge.segment, 'a fixed snapshot of the edge');
  assert.equal(axis.refNames?.edge?.body, 'f1');
  assert.deepEqual(axis.refNames.edge.name.faces, [['f1:+u'], ['f1:-v']], 'with the edge\'s name');

  await construct(page, 'Point at Vertex');
  await clickWorld(page, [40, 0, 25]);
  await waitPreview(page, (f) => f.type === 'point' && Math.abs(f.xyz[0] - 40) < 1e-9 && Math.abs(f.xyz[2] - 25) < 1e-9);
  const point = await accept();
  assert.ok(point.vertex.xyz && point.refNames?.vertex?.name && point.refNames.vertex.meets, 'a vertex stores its edge\'s name and the other edge\'s');

  await construct(page, 'Plane Through Two Edges');
  await clickWorld(page, [40, 0, 15]);
  await clickWorld(page, [20, 0, 25]);
  await waitPreview(page, (f) => f.method === 'twoEdges');
  const plane = await accept();
  assert.ok(plane.refNames?.a?.name && plane.refNames?.b?.name, 'both edges named');

  await construct(page, 'Axis Through Cylinder/Cone/Torus');
  await clickWorld(page, [-60 + 10 * 0.58, -60 - 10 * 0.81, 20]);
  await waitPreview(page, (f) => f.method === 'axisCylinder');
  const cylinder = await accept();
  assert.ok(cylinder.surface.surface && cylinder.refNames?.surface?.name, 'a cylinder snapshot stores the face\'s name');

  // Box 1 made 10 mm longer: its right front edge and corner are at x = 50 now.
  await tiles(page).nth(0).dblclick();
  await page.getByLabel('Length', { exact: true }).waitFor({ state: 'visible' });
  await page.getByLabel('Length', { exact: true }).fill('50');
  await page.keyboard.press('Enter');
  await settled(page, count);
  await page.waitForFunction((id) => JSON.parse(document.querySelector('#status').dataset.features).find((f) => f.id === id)?.vertex?.xyz?.[0] === 50, point.id, { timeout: 60000 });
  const now = await features(page);
  const byId = (id) => now.find((feature) => feature.id === id);
  nearPoint(byId(point.id).vertex.xyz, [50, 0, 25], 1e-9, 'the point on the moved corner');
  for (const end of ['a', 'b']) near(byId(axis.id).edge.segment[end][0], 50, 1e-9, 'the axis on the moved edge');
  assert.deepEqual(byId(axis.id).refNames, axis.refNames, 'the names kept');
  near(byId(plane.id).a.segment.a[0], 50, 1e-9, 'the plane through the moved edge');
  const drawn = (await marks(page)).find((mark) => mark.id === axis.id);
  near(drawn.a[0], 50, 1e-6, 'the axis is drawn on the moved edge');
  near(drawn.b[0], 50, 1e-6, 'the axis is drawn on the moved edge');
  const shown = (await marks(page)).find((mark) => mark.id === point.id);
  nearPoint(shown.point, [50, 0, 25], 1e-6, 'the point is drawn on the moved corner');
}
