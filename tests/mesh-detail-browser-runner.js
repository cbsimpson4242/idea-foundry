import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import {createServer,preview} from 'vite';
import {roundedTrayTriangles} from './mesh-solid-fixtures.js';
import {asciiStl} from './asset-fixtures.js';
import {chooseFile} from './asset-mesh-browser.js';
import {featureCount,features,ready,waitVolume} from './component-inspect-helpers.js';
import {parseProject} from '../src/project.js';
import {createProjector} from './projection.js';
import { armFileChooser } from './file-chooser.js';
import { browserModes } from './browser-modes.js';
const assetReady=page=>page.waitForFunction(()=>JSON.parse(document.querySelector('#viewport').dataset.asset||'null')?.ready===true,null,{timeout:90000});
const fact=(page,key)=>page.locator(`[data-fact="${key}"]`).innerText().then(text=>Number(text.replaceAll(',','').replace(/[^0-9.eE+-]/g,'')));
const previewDetail=async page=>{await page.locator('#asset-convert-preview').click();await assetReady(page);};
const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{
 for(const mode of browserModes()){
  const server=mode==='development'?await createServer({server:{host:'127.0.0.1',port:0,hmr:false}}):await preview({preview:{host:'127.0.0.1',port:0}});
  if(mode==='development')await server.listen();
  const page=await browser.newPage({viewport:{width:1400,height:1000}}),errors=[];page.on('pageerror',error=>errors.push(error.message));
  try{
   await page.addInitScript(()=>{delete window.showSaveFilePicker;delete window.showOpenFilePicker;});
   await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);await ready(page);
   const triangles=roundedTrayTriangles(64);
   await chooseFile(page,'insert','stl',{name:'detail-tray.stl',mimeType:'model/stl',buffer:asciiStl(triangles)});
   await assetReady(page);await page.locator('#asset-ok').click();await featureCount(page,1);
   await page.locator('.body-row[data-body=f1]').click();await page.locator('#insert-menu-button').click();await page.locator('#insert-menu-convert').click();
   assert.equal(await page.locator('#asset-convert-detail').inputValue(),'balanced');
   assert.equal(await page.locator('#asset-ok').isDisabled(),true,'choosing options never starts an expensive conversion automatically');
   assert.equal((await features(page)).length,1);
   await page.locator('#asset-convert-detail').selectOption('fast');await previewDetail(page);
   assert.equal(await fact(page,'input-triangles'),triangles.length);assert.equal(await fact(page,'output-triangles'),500);
   const fastFaces=await fact(page,'converted-faces');assert.ok(fastFaces<400);await page.screenshot({path:`.cache/mesh-detail-${mode}-panel.png`});
   assert.ok(await fact(page,'estimated-error')<=.2);assert.ok(Math.abs(await fact(page,'volume-change'))<1);
   await page.locator('#asset-convert-detail').selectOption('custom');
   assert.equal(await page.locator('#asset-ok').isDisabled(),true,'settings changes invalidate the previous preview');
   await page.locator('#asset-convert-error').fill('');await page.locator('#asset-convert-preview').click();
   assert.match(await page.locator('#asset-message').innerText(),/simplification error/i);assert.equal(await page.locator('#asset-ok').isDisabled(),true);
   await page.locator('#asset-convert-error').fill('0.1');await page.locator('#asset-convert-target').fill('800');await previewDetail(page);
   assert.equal(await fact(page,'output-triangles'),800);
   const customFaces=await fact(page,'converted-faces'),customVolume=await fact(page,'converted-volume');assert.ok(customFaces>fastFaces);
   await page.locator('#asset-ok').click();await featureCount(page,2);
   assert.match(await page.locator('.timeline-feature').nth(1).getAttribute('title'),/800 triangles/);
   await page.locator('#undo').click();await featureCount(page,1);assert.match(await page.locator('.body-row[data-body=f1]').getAttribute('title'),/imported mesh/);
   await page.locator('#redo').click();await featureCount(page,2);await waitVolume(page,customVolume);
   await page.locator('.timeline-feature').nth(1).dblclick();
   assert.equal(await page.locator('#asset-convert-detail').inputValue(),'custom');assert.equal(await page.locator('#asset-convert-target').inputValue(),'800');
   await page.locator('#asset-convert-detail').selectOption('preserve');await previewDetail(page);
   assert.equal(await fact(page,'output-triangles'),triangles.length);assert.equal(await fact(page,'estimated-error'),0);assert.equal(await fact(page,'volume-change'),0);
   assert.ok(await fact(page,'converted-faces')>customFaces);
   await page.locator('#asset-cancel').click();await featureCount(page,2);await waitVolume(page,customVolume);
   assert.match(await page.locator('.timeline-feature').nth(1).getAttribute('title'),/800 triangles/);
   await page.locator('.timeline-feature').nth(1).dblclick();assert.equal(await page.locator('#asset-convert-detail').inputValue(),'custom');await page.locator('#asset-convert-detail').selectOption('fast');await previewDetail(page);
   assert.equal(await fact(page,'converted-faces'),fastFaces);
   const fastVolume=await fact(page,'converted-volume');await page.locator('#asset-ok').click();await featureCount(page,2);await waitVolume(page,fastVolume);
   await page.locator('#file-menu-button').click();await page.locator('#file-save').click();await page.locator('#project-dialog-name').fill('Detail controls');
   const downloadPromise=page.waitForEvent('download');await page.locator('#project-dialog-ok').click();const file=await downloadPromise,path=await file.path();
   const bytes=await readFile(path),saved=parseProject(bytes.toString('utf8'));
   assert.deepEqual(saved.features[0].vertices,triangles.flat(2),'saving keeps the complete original imported mesh');
   assert.deepEqual(saved.features[1].simplification,{maxErrorMm:.2,targetTriangles:500});
   await page.locator('#file-menu-button').click();await armFileChooser(page);const chooser=page.waitForEvent('filechooser');await page.locator('#file-open').click();
   await (await chooser).setFiles({name:'Detail controls.foundry.json',mimeType:'application/json',buffer:bytes});await featureCount(page,2);await waitVolume(page,fastVolume);
   await page.keyboard.press('Escape');await page.getByRole('button',{name:'Fit view',exact:true}).click();
   await page.locator('.viewcube-face[data-face="Top"] [data-key="0,0,1"]').click();await page.waitForFunction(()=>document.querySelector('canvas').dataset.projection==='orthographic');await page.waitForTimeout(450);
   const point=(await createProjector(page))([10,10,3]);await page.mouse.click(point.x,point.y);await page.mouse.move(8,8);
   await page.locator('#tool-extrude').click();await page.locator('#extrude-panel').waitFor({state:'visible'});
   await page.locator('#extrude-distance').fill('5');await ready(page);await page.locator('#extrude-ok').click();await featureCount(page,3);
   assert.ok(Number(await page.locator('#status').getAttribute('data-volume'))>fastVolume);
   await page.locator('#undo').click();await featureCount(page,2);await waitVolume(page,fastVolume);
   assert.deepEqual(errors,[]);console.log(`PASS ${mode}: detail presets/custom/error validation/explicit preview/dirty fencing/preserve/cancel/edit/undo/redo/save/open/native extrusion`);
  }catch(error){console.error('STATUS',await page.locator('#status').evaluate(el=>({text:el.textContent,data:{...el.dataset}})));await page.screenshot({path:`.cache/mesh-detail-${mode}-failure.png`});throw error;}
  finally{await page.close();if(mode==='development')await server.close();else await new Promise(resolve=>server.httpServer.close(resolve));}
 }
}finally{await browser.close();}
