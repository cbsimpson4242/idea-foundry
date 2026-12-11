// The reported model: a cup (Cylinder, then Shell with its top face removed) and a thin pin standing against its outer wall,
// built with real pointer and panel input. Shared by the Circular Pattern axis browser tests and the reproduction.
import { field, pointerTo, expectTool } from './box-tool-browser.js';
import { createProjector } from './projection.js';
import { originPlane } from './origin-pick.js';

export const CUP = { radius: 20, height: 50, wall: 2 };
export const PIN = { x: 21.4, y: 0, diameter: 3, height: 50 };
export const ready = (page) => page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready', null, { timeout: 120000 });
export const features = async (page) => JSON.parse(await page.locator('#status').getAttribute('data-features') || '[]');
export const statusData = async (page, key) => page.locator('#status').getAttribute(`data-${key}`);
export const jsonData = async (page, key) => JSON.parse(await statusData(page, key) ?? 'null');
export const clickWorld = async (page, point) => { const at = (await createProjector(page))(point); await page.mouse.click(at.x, at.y); return at; };
export const hoverWorld = async (page, point) => { const at = (await createProjector(page))(point); await page.mouse.move(at.x, at.y, { steps: 2 }); return at; };

export async function cylinder(page, center, diameter, height, operation = 'new') {
  await page.getByRole('button', { name: 'Create Cylinder', exact: true }).click();
  // A point of the XY plane on the camera's side of the model, so nothing hides it.
  const [position] = JSON.parse(await page.locator('canvas').getAttribute('data-camera'));
  const toward = Math.atan2(position[1], position[0]);
  const spot = [36 * Math.cos(toward), 36 * Math.sin(toward)];
  await originPlane(page, 'XY').click();
  await expectTool(page, 'corner');
  const first = await pointerTo(page, 'XY', spot);
  await page.mouse.click(first.x, first.y);
  await expectTool(page, 'size');
  const rim = await pointerTo(page, 'XY', [spot[0] + 4, spot[1]]);
  await page.mouse.move(rim.x, rim.y, { steps: 3 });
  await page.mouse.click(rim.x, rim.y);
  await expectTool(page, 'edit');
  await field(page, 'Diameter').fill(String(diameter));
  await field(page, 'Height').fill(String(height));
  await field(page, 'Position X').fill(String(center[0]));
  await field(page, 'Position Y').fill(String(center[1]));
  await page.locator('#panel-operation').selectOption(operation);
  await ready(page);
  await page.keyboard.press('Enter');
  await ready(page);
}

// Cup at the origin, open at the top; pin against its wall (a separate body, or joined into the cup).
export async function buildCupAndPin(page, { pinOperation = 'new' } = {}) {
  await cylinder(page, [0, 0], CUP.radius * 2, CUP.height);
  await page.getByRole('button', { name: 'Fit view', exact: true }).click();
  await page.mouse.move(8, 8);
  await page.locator('#tool-shell').click();
  await clickWorld(page, [0, 0, CUP.height]);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.shellDraft ?? '{}').faces?.length === 1);
  await page.locator('#shell-inside').fill(String(CUP.wall));
  await ready(page);
  await page.locator('#shell-ok').click();
  await page.waitForFunction(() => { const s = document.querySelector('#status'); return s.dataset.state === 'ready' && !s.dataset.shelling && JSON.parse(s.dataset.features ?? '[]').length === 2; }, null, { timeout: 120000 });
  await cylinder(page, [PIN.x, PIN.y], PIN.diameter, PIN.height, pinOperation);
  await page.getByRole('button', { name: 'Fit view', exact: true }).click();
  await page.mouse.move(8, 8);
  return features(page);
}

// World points on the cup that face the camera: the outer wall, the far inner wall (seen through the open top), the near outer
// rim and the far inner rim at the top. `away` turns the outer-wall point a little away from the pin.
// `x` and `radius` describe the cup after it has been moved or resized.
export async function cupPoints(page, { x = 0, radius = CUP.radius } = {}) {
  const [position] = JSON.parse(await page.locator('canvas').getAttribute('data-camera'));
  const toward = Math.atan2(position[1], position[0] - x);
  const at = (r, angle, z) => [x + r * Math.cos(angle), r * Math.sin(angle), z];
  const inner = radius - CUP.wall;
  return {
    outerWall: at(radius, toward + 0.5, CUP.height * 0.45),
    innerWall: at(inner, toward + Math.PI + 0.3, CUP.height * 0.8),
    outerRim: at(radius, toward + 0.35, CUP.height),
    innerRim: at(inner, toward + Math.PI + 0.35, CUP.height),
  };
}
