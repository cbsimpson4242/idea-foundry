import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseSTL } from '../src/mesh-import.js';
import { asciiStl, binaryStl, cubeTriangles } from './asset-fixtures.js';
import { assembly, bodies, featureCount, features, projectBody, ready, sampleScreen, statusData, triangles } from './component-inspect-helpers.js';

import { armFileChooser } from './file-chooser.js';
import { onlyIn } from './message-places.js';
const assetData = (page) => page.locator('#viewport').evaluate((e) => JSON.parse(e.dataset.asset || 'null'));
const waitAsset = (page, predicate, arg) => page.waitForFunction(([source, value]) => { const data = JSON.parse(document.querySelector('#viewport').dataset.asset || 'null'); return data && new Function('data', 'value', 'return ' + source)(data, value); }, [predicate, arg], { timeout: 60000 });
const previewReady = (page) => waitAsset(page, 'data.ready === true && !data.busy');
export async function chooseFile(page, menu, item, file) {
  await page.locator(`#${menu}-menu-button`).click();
  await armFileChooser(page);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator(`#${menu}-menu-${item}`).click()]);
  await chooser.setFiles(file);
}
const facts = (page) => page.locator('#asset-results').evaluate((e) => Object.fromEntries([...e.querySelectorAll('dt')].map((dt) => [dt.textContent, dt.nextElementSibling.textContent])));
const spread = (color) => Math.max(...color) - Math.min(...color);
const near = (a, b, tolerance = 40) => a.every((value, i) => Math.abs(value - b[i]) <= tolerance);

export async function exerciseMesh(page, mode, shots) {
  await ready(page);
  const cube = cubeTriangles(10, [20, 20, 20]);
  assert.equal(await page.locator('#insert-menu-stl').isDisabled(), false, 'Insert > Import Mesh is available in an empty document');
  assert.equal(await page.locator('#file-export-stl').isDisabled(), true, 'Export STL needs a body');
  assert.equal(await page.locator('#insert-menu-faces').isDisabled(), true, 'Face Groups need a selected mesh');

  // An invalid file shows its error, creates no history step, and the panel stays usable.
  await chooseFile(page, 'insert', 'stl', { name: 'broken.stl', mimeType: 'model/stl', buffer: Buffer.from('solid x\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0\n') });
  await page.waitForSelector('#asset-panel:not([hidden])');
  assert.match(await page.locator('#asset-message').innerText(), /invalid vertex|unexpected or incomplete|incomplete/i);
  assert.equal(await page.locator('#asset-ok').isDisabled(), true);
  await page.keyboard.press('Escape');
  await page.waitForSelector('#asset-panel', { state: 'hidden' });
  assert.deepEqual(await features(page), []);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'insert-menu-button', 'focus returns to the Insert menu button');

  // ASCII STL: the real file chooser, units, group angle, preview facts, then one history step with a component.
  await chooseFile(page, 'insert', 'stl', { name: 'cube.stl', mimeType: 'model/stl', buffer: asciiStl(cube) });
  await previewReady(page);
  await page.waitForFunction(() => document.querySelector('#asset-results [data-fact=groups]')?.textContent === '6');
  let f = await facts(page);
  assert.equal(f.Format, 'ascii STL');
  assert.equal(f.Triangles, '12');
  assert.equal(f.Size, '10 × 10 × 10 mm');
  assert.equal(f['Boundary edges'], '0');
  assert.equal(f['Non-manifold edges'], '0');
  assert.equal(f['Inconsistent edges'], '0');
  await page.locator('#asset-angle').fill('100');
  await page.waitForFunction(() => document.querySelector('#asset-results [data-fact=groups]')?.textContent === '1');
  await page.locator('#asset-angle').fill('30');
  await page.waitForFunction(() => document.querySelector('#asset-results [data-fact=groups]')?.textContent === '6');
  await page.locator('#asset-angle').fill('');
  assert.match(await page.locator('#asset-message').innerText(), /0 to 180/, 'a blank angle is an error, not zero');
  assert.equal(await page.locator('#asset-ok').isDisabled(), true);
  await page.locator('#asset-angle').fill('30');
  await previewReady(page);
  assert.equal((await features(page)).length, 0, 'the preview is not history');
  if (shots) await page.screenshot({ path: shots + '/' + mode + '-stl-import.png' });
  await page.keyboard.press('Enter');
  await featureCount(page, 1);
  assert.equal(await page.locator('#file-export-stl').isEnabled(), true, 'Export STL is available once a body exists');
  const mesh = (await features(page))[0];
  assert.equal(mesh.type, 'mesh');
  assert.equal(mesh.triangles, 12);
  assert.equal((await assembly(page)).components.length, 2, 'the new body got its own component in the same step');
  assert.deepEqual((await assembly(page)).owners.map((o) => o.body), ['f1']);
  assert.equal(await page.locator('.body-row[data-body=f1]').getAttribute('title').then((t) => /imported mesh/.test(t)), true);
  assert.equal(await triangles(page), '12', 'canonical triangle count: overlays and selections are not model triangles');
  assert.equal(await page.locator('#insert-menu-stl').isEnabled(), true);

  // Picking stays on the original mesh triangles: a click selects the real face group under the pointer.
  await page.mouse.move(8, 8);
  const top = await projectBody(page, [25, 25, 30]);
  await page.mouse.click(top[0], top[1]);
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.selection || '[]').some((s) => /Body1 mesh group \d/.test(s)));
  assert.equal(await triangles(page), '12');
  await page.keyboard.press('Escape');

  // One Undo removes mesh and component together; Redo restores both.
  await page.locator('#undo').click();
  await featureCount(page, 0);
  assert.equal((await assembly(page)).components.length, 1);
  await page.locator('#redo').click();
  await featureCount(page, 1);
  assert.equal((await assembly(page)).components.length, 2);

  // Generate Mesh Face Groups for the selected mesh: angle 100 merges the six faces into one group; Shift+F shows real group colours.
  await page.locator('.body-row[data-body=f1]').click();
  await page.locator('#insert-menu-button').click();
  assert.equal(await page.locator('#insert-menu-faces').isEnabled(), true);
  await page.locator('#insert-menu-faces').click();
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.asset || 'null')?.ready === true);
  await page.waitForFunction(() => document.querySelector('#asset-results [data-fact=groups]')?.textContent === '6');
  await page.locator('#asset-angle').fill('100');
  await page.waitForFunction(() => document.querySelector('#asset-results [data-fact=groups]')?.textContent === '1');
  await page.locator('#asset-angle').fill('30');
  await page.waitForFunction(() => document.querySelector('#asset-results [data-fact=groups]')?.textContent === '6');
  await page.locator('#asset-tolerance').fill('0.001');
  await previewReady(page);
  await page.locator('#asset-cancel').click();
  assert.equal((await features(page)).length, 1, 'Cancel leaves the document unchanged');
  await page.locator('#insert-menu-button').click();
  await page.locator('#insert-menu-faces').click();
  await previewReady(page);
  await page.locator('#asset-angle').fill('100');
  await page.waitForFunction(() => document.querySelector('#asset-results [data-fact=groups]')?.textContent === '1');
  await page.locator('#asset-ok').click();
  await featureCount(page, 2);
  assert.deepEqual({ type: (await features(page))[1].type, angle: (await features(page))[1].angle }, { type: 'mesh-groups', angle: 100 });
  await page.keyboard.press('Escape');
  const p = [await projectBody(page, [25, 25, 30]), await projectBody(page, [25, 20, 25]), await projectBody(page, [30, 25, 25])];
  await page.mouse.move(8, 8);
  const plain = await sampleScreen(page, p);
  assert.ok(plain.every((c) => spread(c) < 20), 'no colours until the toggle is on: ' + JSON.stringify([plain, await statusData(page, 'selected')]));
  await page.keyboard.press('Shift+F');
  await page.waitForFunction(() => document.querySelector('#status').dataset.meshGroups === 'true');
  await page.mouse.move(8, 8);
  const oneGroup = await sampleScreen(page, p);
  assert.ok(near(oneGroup[0], oneGroup[1], 60) || spread(oneGroup[0]) > 20, 'one group = one colour family: ' + JSON.stringify(oneGroup));
  await page.locator('#undo').click();
  await featureCount(page, 1);
  await page.mouse.move(8, 8);
  const six = await sampleScreen(page, p);
  assert.ok(spread(six[0]) > 20 && spread(six[1]) > 20 && spread(six[2]) > 20, 'six groups, six colours: ' + JSON.stringify(six));
  assert.equal(new Set(six.map((c) => c.join())).size, 3, 'the three visible faces are three different groups');
  // Group colours take precedence over component colours on a mesh.
  await page.keyboard.press('Shift+N');
  await page.waitForFunction(() => document.querySelector('#status').dataset.componentColors === 'true');
  await page.mouse.move(8, 8);
  const both = await sampleScreen(page, p);
  assert.ok(both.every((c, i) => near(c, six[i], 12)), 'mesh group colours win over the component colour: ' + JSON.stringify([both, six]));
  if (shots) await page.screenshot({ path: shots + '/' + mode + '-mesh-groups.png' });
  await page.keyboard.press('Shift+F');
  await page.waitForFunction(() => document.querySelector('#status').dataset.meshGroups === undefined);
  await page.mouse.move(8, 8);
  const componentOnly = await sampleScreen(page, p);
  const tint = (c) => c.map((v) => v / Math.max(...c));
  assert.ok(componentOnly.every((c) => spread(c) > 20 && tint(c).every((v, i) => Math.abs(v - tint(componentOnly[0])[i]) < 0.15)), 'with group colours off the whole mesh shows one component colour: ' + JSON.stringify(componentOnly));
  await page.keyboard.press('Shift+N');

  // Units: a 1-inch cube is 25.4 mm. Binary STL whose header starts with "solid" is still binary; cancelling adds nothing.
  await page.locator('#undo').click();
  await featureCount(page, 0);
  await chooseFile(page, 'insert', 'stl', { name: 'inch.stl', mimeType: 'model/stl', buffer: binaryStl(cubeTriangles(1)) });
  await previewReady(page);
  await page.waitForFunction(() => document.querySelector('#asset-results dt')?.textContent === 'Format');
  f = await facts(page);
  assert.equal(f.Format, 'binary STL');
  assert.equal(f.Size, '1 × 1 × 1 mm');
  await page.locator('#asset-units').selectOption('in');
  await page.waitForFunction(() => document.querySelector('#asset-results dd:nth-of-type(3)')?.textContent === '25.4 × 25.4 × 25.4 mm');
  await page.locator('#asset-component').uncheck();
  await previewReady(page);
  await page.locator('#asset-ok').click();
  await featureCount(page, 1);
  assert.equal((await assembly(page)).components.length, 1, 'no component when the box is unchecked');
  // Feature ids are never reused after an Undo (the timeline keeps them stable), so the body is named by its feature.
  const inch = (await features(page))[0].id;
  const bounds = await page.locator('#status').evaluate((e, id) => JSON.parse(e.dataset.bodyBounds)[id], inch);
  assert.ok(Math.abs(bounds.max[0] - 25.4) < 1e-3 && Math.abs(bounds.min[0]) < 1e-3, JSON.stringify(bounds));

  // Canvas drop imports STL at millimetres with no dialog, keeps going past bad files, and is one Undo.
  const beforeDrop = (await features(page)).length;
  await page.locator('#viewport').evaluate((element, specs) => {
    const transfer = new DataTransfer();
    for (const spec of specs) transfer.items.add(new File([Uint8Array.from(spec.bytes)], spec.name, { type: spec.type }));
    for (const type of ['dragenter', 'dragover', 'drop']) element.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer }));
  }, [
    { name: 'drop-cube.stl', type: 'model/stl', bytes: [...binaryStl(cubeTriangles(10), 'drop cube')] },
    { name: 'notes.txt', type: 'text/plain', bytes: [...Buffer.from('hello')] },
    { name: 'broken.stl', type: 'model/stl', bytes: [...Buffer.from('solid nope\nfacet\n')] },
  ]);
  // Files that could not be imported make the result a failure: the canvas notice only, naming them (docs/MESSAGES.md).
  await onlyIn(page, '#canvas-notice', /Imported/, { timeout: 60000 });
  assert.equal(await page.locator('#asset-panel').isHidden(), true, 'a canvas drop does not open the units dialog');
  assert.match(await page.locator('#canvas-notice').innerText(), /notes\.txt|broken\.stl/);
  // Dismissed, the app is ready again (data-state="error" says only that a failure shows).
  await page.locator('#canvas-notice button[data-action="dismiss"]').click();
  await featureCount(page, beforeDrop + 1);
  const dropped = (await features(page)).at(-1);
  assert.equal(dropped.type, 'mesh');
  assert.equal(dropped.triangles, 12);
  const dropBounds = await page.locator('#status').evaluate((element, id) => JSON.parse(element.dataset.bodyBounds)[id], dropped.id);
  assert.ok(Math.abs(dropBounds.max[0] - dropBounds.min[0] - 10) < 1e-3, JSON.stringify(dropBounds));
  assert.equal((await assembly(page)).components.length, 2, 'the dropped mesh gets its own component');
  await page.locator('#undo').click();
  await featureCount(page, beforeDrop);
  await page.locator('#redo').click();
  await featureCount(page, beforeDrop + 1);

  // Export the selected inch mesh, then the whole model. Binary STL, millimetres, baked coordinates.
  await page.evaluate(() => { window.showSaveFilePicker = undefined; window.showOpenFilePicker = undefined; });
  await page.locator('.body-row[title*="inch"]').click();
  await page.waitForFunction(() => JSON.parse(document.querySelector('#status').dataset.selected || '[]').length === 1);
  const exportStl = async (scope) => {
    await page.locator('#file-menu-button').click();
    await page.locator('#file-export-stl').click();
    await page.locator('#stl-export-dialog').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#stl-export-units').inputValue(), 'mm');
    if (scope) await page.locator(scope).check();
    const directory = await mkdtemp(join(tmpdir(), 'foundry-stl-'));
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.locator('#stl-export-ok').click()]);
    const path = join(directory, download.suggestedFilename());
    await download.saveAs(path);
    const bytes = await readFile(path);
    return { bytes, name: download.suggestedFilename(), parsed: parseSTL(bytes) };
  };
  const selectedFile = await exportStl('#stl-export-selection');
  assert.equal(selectedFile.name, 'inch.stl');
  assert.equal(selectedFile.bytes[0], 0x49, 'binary STL header does not start with "solid"');
  assert.notEqual(selectedFile.bytes.subarray(0, 5).toString('latin1'), 'solid');
  assert.equal(selectedFile.parsed.triangles.length / 3, 12);
  const selectedX = [];
  for (let index = 0; index < selectedFile.parsed.vertices.length; index += 3) selectedX.push(selectedFile.parsed.vertices[index]);
  assert.ok(Math.abs(Math.max(...selectedX) - 25.4) < 1e-3 && Math.abs(Math.min(...selectedX)) < 1e-3, JSON.stringify(selectedX.slice(0, 6)));
  const whole = await exportStl('#stl-export-model');
  assert.equal(whole.name, 'Untitled.stl');
  assert.equal(whole.parsed.triangles.length / 3, 24, 'selected export was one mesh; the whole model is both');

  // Two files share one panel. Escape imports nothing; Import adds one Undo step per file.
  const beforeBatch = (await features(page)).length;
  const chooseTwo = async () => {
    await page.locator('#insert-menu-button').click();
    await armFileChooser(page);
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#insert-menu-stl').click()]);
    await chooser.setFiles([
      { name: 'one.stl', mimeType: 'model/stl', buffer: asciiStl(cubeTriangles(4), 'one') },
      { name: 'two.stl', mimeType: 'model/stl', buffer: asciiStl(cubeTriangles(5), 'two') },
    ]);
  };
  await chooseTwo();
  await page.waitForSelector('#asset-stl-files li');
  assert.equal(await page.locator('#asset-units').inputValue(), 'mm');
  assert.equal(await page.locator('#asset-name').count(), 0, 'a batch has no single component-name field');
  await page.keyboard.press('Escape');
  await page.waitForSelector('#asset-panel', { state: 'hidden' });
  assert.equal((await features(page)).length, beforeBatch, 'Escape leaves the document unchanged');
  await chooseTwo();
  await page.waitForFunction(() => !document.querySelector('#asset-ok').disabled);
  await page.locator('#asset-ok').click();
  await featureCount(page, beforeBatch + 2);
  await page.locator('#undo').click();
  await featureCount(page, beforeBatch + 1);
  await page.locator('#undo').click();
  await featureCount(page, beforeBatch);

  console.log('mesh', mode, 'ok');
}
