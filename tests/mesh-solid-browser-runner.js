import { roundedTrayTriangles } from './mesh-solid-fixtures.js';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseProject } from '../src/project.js';
import { createProjector } from './projection.js';
import { chromium } from 'playwright';
import { createServer, preview } from 'vite';
import { asciiStl, cubeTriangles, dividedTrayStl } from './asset-fixtures.js';
import { chooseFile } from './asset-mesh-browser.js';
import { assembly, featureCount, features, ready, waitVolume } from './component-inspect-helpers.js';

import { armFileChooser } from './file-chooser.js';
import { browserModes } from './browser-modes.js';
import { originPlane } from './origin-pick.js';
// The converted preview is ready. A dense mesh is a long exact job (every triangle sewn into one exact solid), so the wait is
// for the condition, with room for a shared machine under load; the time it took is reported.
const assetReady = async page => {
  const started = Date.now();
  await page.waitForFunction(() => JSON.parse(document.querySelector('#viewport').dataset.asset || 'null')?.ready === true, null, { timeout: 300000 });
  console.log(`asset preview ready after ${((Date.now() - started) / 1000).toFixed(1)} s`);
};
const openConvert = async page => {
  await page.locator('.body-row[data-body=f1]').click();
  await page.locator('#insert-menu-button').click();
  assert.equal(await page.locator('#insert-menu-convert').isEnabled(), true);
  await page.locator('#insert-menu-convert').click();
  await page.locator('#asset-convert-detail').selectOption('preserve');
  await page.locator('#asset-convert-preview').click();
};
const browser = await chromium.launch({ executablePath:'/usr/bin/chromium', headless:true, args:['--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
try {
  for (const mode of (process.env.MESH_SOLID_MODES?.split(',') ?? browserModes())) {
    const server = mode === 'development' ? await createServer({optimizeDeps:{include:['replicad','replicad-opencascadejs']}, server:{host:'127.0.0.1',port:0,hmr:false}}) : await preview({preview:{host:'127.0.0.1',port:0}});
    if(mode === 'development') await server.listen();
    try {
      for(const scenario of (process.env.MESH_SOLID_SCENARIOS?.split(',') ?? ['cube','open','divided','dense'])) {
        const valid=scenario!=='open';
        const page=await browser.newPage({viewport:{width:1400,height:900}}), errors=[];
        page.on('pageerror',error=>errors.push(error.message));
        try {
          await page.addInitScript(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; });
          await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
          await ready(page);
          assert.equal(await page.locator('#insert-menu-convert').isDisabled(),true);
          const triangles=scenario==='dense'?roundedTrayTriangles():cubeTriangles(10,[-5,-5,-5]);
          await chooseFile(page,'insert','stl',{name:'part.stl',mimeType:'model/stl',buffer:scenario==='divided'?await dividedTrayStl():asciiStl(valid?triangles:triangles.slice(1))});
          await assetReady(page); await page.locator('#asset-ok').click(); await featureCount(page,1);
          const owners=(await assembly(page)).owners;
          await openConvert(page);
          if(scenario==='divided') {
            await assetReady(page);await page.locator('#asset-ok').click();await featureCount(page,2);await waitVolume(page,4928);
            await page.keyboard.press('Escape');await page.getByRole('button',{name:'Fit view',exact:true}).click();
            await page.locator('.viewcube-face[data-face="Top"] [data-key="0,0,1"]').click();
            await page.waitForFunction(()=>document.querySelector('canvas').dataset.projection==='orthographic');
            await page.waitForTimeout(450);
            const references=[];
            for(const x of [10.5,29.5]){
              const point=(await createProjector(page))([x,15,2]);
              await page.mouse.click(point.x,point.y);await page.mouse.move(8,8);
              await page.locator('#tool-extrude').click();await page.locator('#extrude-panel').waitFor({state:'visible'});
              await page.locator('#extrude-distance').fill('3');await ready(page);
              const draft=await page.locator('#status').evaluate(el=>JSON.parse(el.dataset.extrudeDraft));
              assert.ok(draft.faceRef);assert.ok(Math.abs(draft.faceRef.center[0]-x)<1e-5);references.push(draft.faceRef.index);
              await page.locator('#extrude-ok').click();await featureCount(page,3);await waitVolume(page,6254);
              await page.locator('.timeline-feature').nth(2).dblclick();await ready(page);
              await page.locator('#extrude-distance').fill('4');await ready(page);
              await page.locator('#extrude-ok').click();await featureCount(page,3);await waitVolume(page,6696);
              await page.locator('#undo').click();await waitVolume(page,6254);
              await page.locator('#undo').click();await featureCount(page,2);await waitVolume(page,4928);
              await page.keyboard.press('Escape');
            }
            assert.notEqual(references[0],references[1]);
          } else if(scenario==='dense') {
            await assetReady(page);
            assert.ok(Number((await page.locator('[data-fact=converted-faces]').innerText()).replace(/,/g,''))>100,'facts are shown with thousands separators (1,035)');
            await page.locator('#asset-ok').click(); await featureCount(page,2);
            assert.ok(Number(await page.locator('#status').getAttribute('data-volume'))>0);
            await page.locator('#undo').click(); await featureCount(page,1);
            assert.match(await page.locator('.body-row[data-body=f1]').getAttribute('title'),/imported mesh/);
            await page.locator('#redo').click(); await featureCount(page,2);
          } else if(!valid) {
            await page.waitForFunction(()=>/open boundary/.test(document.querySelector('#asset-message').textContent),null,{timeout:60000});
            assert.equal(await page.locator('#asset-ok').isDisabled(),true);
            await page.locator('#asset-cancel').click(); await featureCount(page,1);
            assert.match(await page.locator('.body-row[data-body=f1]').getAttribute('title'),/imported mesh/);
          } else {
            await assetReady(page);
            assert.equal(await page.locator('#asset-ok').innerText(),'Convert');
            assert.equal(await page.locator('[data-fact=converted-faces]').innerText(),'6');
            await page.locator('#asset-cancel').click(); await featureCount(page,1);
            await openConvert(page); await assetReady(page);
            await page.keyboard.press('Enter'); await featureCount(page,2); await waitVolume(page,1000);
            assert.equal((await features(page))[1].type,'mesh-convert');
            assert.deepEqual((await assembly(page)).owners,owners);
            assert.doesNotMatch(await page.locator('.body-row[data-body=f1]').getAttribute('title'),/imported mesh/);
            await page.locator('#undo').click(); await featureCount(page,1);
            assert.match(await page.locator('.body-row[data-body=f1]').getAttribute('title'),/imported mesh/);
            await page.locator('#redo').click(); await featureCount(page,2); await waitVolume(page,1000);
            // Reopen the conversion history step and cancel without losing the accepted result.
            await page.locator('.timeline-feature').nth(1).dblclick(); await page.locator('#asset-convert-preview').click(); await assetReady(page);
            await page.keyboard.press('Escape'); await featureCount(page,2); await waitVolume(page,1000);
            // The real Split command now accepts the converted imported body.
            await page.locator('.body-row[data-body=f1]').click();
            await page.locator('#tool-split').click();
            await page.locator('#split-panel').waitFor({state:'visible'});
            await page.locator('.body-row[data-body=f1]').click();
            await page.locator('#split-tool').click();
            await originPlane(page, 'XY').click();
            await page.waitForFunction(()=>document.querySelector('#status').dataset.splitPreviewShown==='true',null,{timeout:60000});
            await page.locator('#split-ok').click(); await featureCount(page,3);
            assert.equal(await page.locator('.body-row').count(),2); await waitVolume(page,1000);
            await page.locator('.body-row[data-body="f1.2"]').click();
            await page.locator('#tool-move').click();
            await page.locator('#move-tz').fill('20'); await ready(page);
            await page.locator('#move-ok').click(); await featureCount(page,4);
            await page.keyboard.press('Escape');
            await page.getByRole('button',{name:'Fit view',exact:true}).click();
            const cut=(await createProjector(page))([1,1,0]);
            await page.mouse.click(cut.x,cut.y); await page.mouse.move(8,8);
            await page.locator('#tool-extrude').click();
            await page.locator('#extrude-panel').waitFor({state:'visible'});
            await page.locator('#extrude-operation').selectOption('new'); await ready(page);
            await page.locator('#extrude-distance').fill('20'); await ready(page);
            await page.locator('#extrude-ok').click(); await featureCount(page,5);
            const bridge=(await features(page)).at(-1).id;
            assert.equal(await page.locator('.body-row').count(),3);
            await page.keyboard.press('Escape');
            await page.getByRole('button',{name:'Combine',exact:true}).click();
            await page.locator('#combine-target').click();
            await page.locator('.body-row[data-body=f1]').click();
            await page.locator('#combine-tools').click();
            // Pick the bridge before the separated upper piece so the partial join preview remains connected.
            await page.locator(`.body-row[data-body="${bridge}"]`).click(); await ready(page);
            await page.locator('.body-row[data-body="f1.2"]').click(); await ready(page);
            await page.locator('#combine-keep').uncheck();
            await page.locator('#combine-ok').click(); await featureCount(page,6);
            await waitVolume(page,3000); assert.equal(await page.locator('.body-row').count(),1);
            // Save and reopen the real portable project, rebuilding the imported boundary and all edits.
            await page.locator('#file-menu-button').click(); await page.locator('#file-save').click();
            await page.locator('#project-dialog-name').fill('Lengthened STL');
            const downloadPromise=page.waitForEvent('download');
            await page.locator('#project-dialog-ok').click();
            const download=await downloadPromise, path=await download.path();
            const saved=parseProject(await readFile(path,'utf8'));
            assert.deepEqual(saved.features.map(f=>f.type),['mesh','mesh-convert','split','move','extrude','combine']);
            assert.ok(saved.features[0].vertices.length);
            await page.locator('#file-menu-button').click();
            await armFileChooser(page);
            const chooserPromise=page.waitForEvent('filechooser');
            await page.locator('#file-open').click();
            await (await chooserPromise).setFiles({name:'Lengthened STL.foundry.json',mimeType:'application/json',buffer:await readFile(path)});
            await featureCount(page,6); await waitVolume(page,3000);

          }
          assert.deepEqual(errors,[]);
          console.log(`PASS mesh conversion ${mode}: ${scenario==='divided'?'each coplanar compartment floor extrudes independently and survives re-edit/undo':scenario==='dense'?'dense rounded tray converts and undo/redo restore it':valid?'preview/cancel/commit/undo/redo/reopen/split/move/extrude/combine/save/open':'open mesh refusal preserves import'}`);
        } catch(error) {
          console.error('FAILED',mode,scenario,await page.locator('#status').evaluate(el=>({text:el.textContent,data:{...el.dataset}})));
          await page.screenshot({path:`.cache/mesh-solid-${mode}-${scenario}-failure.png`});
          throw error;
        } finally {await page.close();}
      }
    } finally { if(mode==='development') await server.close(); else await new Promise(resolve=>server.httpServer.close(resolve)); }
  }
} finally {await browser.close();}
