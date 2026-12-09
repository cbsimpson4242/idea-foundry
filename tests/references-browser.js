import assert from 'node:assert/strict';
import { createScreenshotAssertions } from './screenshot-assertions.js';
const screenshots = createScreenshotAssertions({ artifactDirectory: '.cache/screenshot-failures' });
export async function checkEmptyReferences(page, emptyCanvas) {
      // Floor grid, origin planes and the ViewCube exist before any model does.
      const gridToggle = page.getByRole('button', { name: 'Grid', exact: true });
      const originToggle = page.getByRole('button', { name: 'Origin', exact: true });
      assert.equal(await gridToggle.getAttribute('aria-pressed'), 'true');
      assert.equal(await originToggle.getAttribute('aria-pressed'), 'true');
      await gridToggle.click();
      const withoutGrid = await page.locator('canvas').screenshot();
      screenshots.notEqual(withoutGrid, emptyCanvas, 'the floor grid renders in an empty workspace');
      await originToggle.click();
      const bare = await page.locator('canvas').screenshot();
      screenshots.notEqual(bare, withoutGrid, 'origin planes render in an empty workspace');
      assert.equal(await page.locator('canvas').getAttribute('data-triangles'), '0', 'references are not model triangles');
      await gridToggle.click();
      await originToggle.click();
      screenshots.similar(await page.locator('canvas').screenshot(), emptyCanvas, 'toggling references back on restores the view');
      assert.equal(await gridToggle.getAttribute('aria-pressed'), 'true');
      assert.equal(await originToggle.getAttribute('aria-pressed'), 'true');
      const cubeBox = await page.locator('#view-cube').boundingBox();
      const area = await page.locator('#viewport').boundingBox();
      assert.ok(cubeBox.x + cubeBox.width > area.x + area.width - 30 && cubeBox.y < area.y + 30,
        'the ViewCube sits in the top-right corner of the viewport, not the header');
      assert.ok(cubeBox.y >= area.y, 'the ViewCube is inside the canvas area');

}
export async function checkViewReferences(page, assertOverlayLayout, mode) {
  const gridToggle = page.getByRole('button', { name: 'Grid', exact: true });
  const originToggle = page.getByRole('button', { name: 'Origin', exact: true });
  await page.getByRole('button', { name: 'Fit view' }).click();
  const initial = await page.locator('canvas').screenshot();
      // ViewCube: follows the camera, snaps to standard views, Home returns to the fit view.
      const cube = page.locator('#view-cube');
      const ISO = '0.50,-0.70,0.50';
      const direction = async () => cube.getAttribute('data-direction');
      const settle = async (expected) => {
        await page.waitForFunction((value) => document.querySelector('#view-cube').dataset.direction === value, expected);
        await page.waitForTimeout(450);
        assert.equal(await direction(), expected);
      };
      const region = (face, key) => page.locator(`.viewcube-face[data-face="${face}"] [data-key="${key}"]`);
      assert.equal(await direction(), ISO, 'the cube starts at the default isometric view');
      const cubeFront = page.locator('.viewcube-face[data-face="Front"]');
      const beforeFront = await cubeFront.getAttribute('style');
      await page.mouse.move(600, 400);
      await page.keyboard.down('Shift'); await page.mouse.down({ button: 'middle' });
      await page.mouse.move(700, 430, { steps: 8 });
      await page.mouse.up({ button: 'middle' }); await page.keyboard.up('Shift');
      assert.notEqual(await direction(), ISO, 'orbiting rotates the cube with the camera');
      assert.notEqual(await cubeFront.getAttribute('style'), beforeFront, 'the cube faces re-project with the camera');
      await page.getByRole('button', { name: 'Home view', exact: true }).click();
      await settle(ISO);
      // A canvas locator screenshot includes DOM overlays; do not compare a hovered Home button with an unhovered one.
      await page.mouse.move(10, 10);
      screenshots.similar(await page.locator('canvas').screenshot(), initial, 'Home returns to exactly the fitted default view');

      await page.getByRole('button', { name: 'Front view', exact: true }).click();
      await settle('0.00,-1.00,0.00');
      assert.equal(await page.locator('canvas').getAttribute('data-triangles'), '12', 'camera moves never change the model');
      await assertOverlayLayout();
      await page.getByRole('button', { name: 'Home view', exact: true }).click(); await settle(ISO);
      await page.getByRole('button', { name: 'Right view', exact: true }).click(); await settle('1.00,0.00,0.00');
      await page.getByRole('button', { name: 'Home view', exact: true }).click(); await settle(ISO);
      await page.getByRole('button', { name: 'Top view', exact: true }).click(); await settle('0.00,0.00,1.00');
      const [topBox, frontBox] = await Promise.all([page.locator('.viewcube-face[data-face="Top"]').boundingBox(),
        page.locator('.viewcube-face[data-face="Front"]').boundingBox()]);
      assert.ok(frontBox.y + frontBox.height / 2 > topBox.y + topBox.height / 2, 'Top view keeps Front toward the bottom of the screen');
      await assertOverlayLayout();
      await region('Top', '1,0,1').click();
      await settle('0.71,0.00,0.71');
      await page.getByRole('button', { name: 'Home view', exact: true }).click(); await settle(ISO);
      await region('Front', '0,-1,1').click(); await settle('0.00,-0.71,0.71');
      await region('Front', '-1,-1,1').click(); await settle('-0.58,-0.58,0.58');
      await page.getByRole('button', { name: 'Home view', exact: true }).click(); await settle(ISO);
      await region('Front', '0,-1,-1').click();
      await settle('0.00,-0.71,-0.71');
      await page.getByRole('button', { name: 'Bottom view', exact: true }).click();
      await settle('0.00,0.00,-1.00');
      const backBefore = await page.locator('canvas').screenshot();
      await page.mouse.move(600, 400); await page.keyboard.down('Shift'); await page.mouse.down({ button: 'middle' }); await page.mouse.move(640, 420, { steps: 4 }); await page.mouse.up({ button: 'middle' }); await page.keyboard.up('Shift');
      screenshots.notEqual(await page.locator('canvas').screenshot(), backBefore, 'manual orbit still works after a cube view');
      await page.getByRole('button', { name: 'Fit view' }).click();
      await settle(ISO);

      // Reference toggles are display-only: the model triangle count is untouched.
      const withReferences = await page.locator('canvas').screenshot();
      await gridToggle.click();
      assert.equal(await gridToggle.getAttribute('aria-pressed'), 'false');
      assert.equal(await page.locator('canvas').getAttribute('data-triangles'), '12');
      const noGrid = await page.locator('canvas').screenshot();
      screenshots.notEqual(noGrid, withReferences, 'grid toggle changes the rendered image');
      await originToggle.click();
      assert.equal(await page.locator('canvas').getAttribute('data-triangles'), '12');
      const modelOnly = await page.locator('canvas').screenshot();
      screenshots.notEqual(modelOnly, noGrid, 'origin toggle changes the rendered image');
      await page.screenshot({ path: `.cache/${mode}-model-only.png` });
      await gridToggle.click(); await originToggle.click();
      screenshots.similar(await page.locator('canvas').screenshot(), withReferences);
      await page.screenshot({ path: `.cache/${mode}-viewcube.png` });

 console.log(`PASS ${mode}: grid/origin toggles; ViewCube faces/edges/corners; canonical Home and Fit; reference-only display`);
}
