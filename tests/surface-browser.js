import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {expectTool,pointerTo,startToEdit} from './box-tool-browser.js';
import {createProjector} from './projection.js';
import { originPlane } from './origin-pick.js';
const ready=p=>p.waitForSelector('#status[data-state=ready]',{timeout:60000});
const data=p=>p.locator('#viewport').evaluate(e=>JSON.parse(e.dataset.solidAnalysis||'null'));
const display=p=>p.locator('canvas').evaluate(e=>JSON.parse(e.dataset.analysis||'{}'));
const done=p=>p.waitForFunction(()=>{const s=JSON.parse(document.querySelector('#viewport').dataset.solidAnalysis||'null');return s&&!s.busy&&!s.error&&!document.querySelector('#solid-analysis-ok').disabled;},null,{timeout:120000});
const open=async(p,id)=>{await p.locator('#inspect-menu-button').click();await p.locator('#inspect-menu-'+id).click();};
const change=async(p,id,value)=>{await p.locator('#surface-'+id).fill(String(value));await p.locator('#surface-'+id).blur();await done(p);};
const image=async p=>createHash('sha256').update(await p.screenshot({clip:{x:350,y:220,width:400,height:330}})).digest('hex');
const selectAll=async p=>{await p.locator('#analysis-select-all').click();await done(p);};
async function cylinder(page){
 await page.getByRole('button',{name:'Create Cylinder',exact:true}).click();
 await expectTool(page,'plane');await originPlane(page, 'XY').click();await expectTool(page,'corner');
 const a=await pointerTo(page,'XY',[10,10]),b=await pointerTo(page,'XY',[20,10]);
 await page.mouse.click(a.x,a.y);await expectTool(page,'size');
 await page.mouse.move(b.x,b.y,{steps:4});await page.mouse.click(b.x,b.y);await expectTool(page,'edit');
 for(const [id,v]of [['panel-length',20],['panel-height',25]]){await page.locator('#'+id).fill(String(v));await page.locator('#'+id).blur();await ready(page);}
 await page.keyboard.press('Enter');await page.waitForFunction(()=>document.querySelector('#status').dataset.editing==='false');await ready(page);await page.mouse.move(8,8);
}
export async function exerciseSurfaceAnalysis(page,mode='development'){
 await page.reload();await ready(page);await cylinder(page);
 await startToEdit(page,{a:[30,0],b:[50,20]});await page.locator('#panel-operation').selectOption('new');await ready(page);await page.locator('#box-ok').click();await ready(page);
 const before=await page.locator('#status').getAttribute('data-features'),triangles=await page.locator('canvas').getAttribute('data-triangles');
 // Exact edge indices come from topology. Pick a real circular rim with the pointer.
 await open(page,'curvatureComb');
 await page.waitForFunction(()=>document.querySelector('#surface-add-edge')?.options.length>1);
 const radius=JSON.parse(before)[0].diameter/2,feature=JSON.parse(before)[0];
 const at=(await createProjector(page))([feature.u,feature.v-radius,25]);
 await page.mouse.click(at.x,at.y);
 await done(page);
 let s=await data(page);assert.equal(s.refs[0].kind,'edge');assert.equal(s.result.teeth,20);
 assert.match(await page.locator('#solid-analysis-results').innerText(),/0.100000/,'circle curvature is 1/r');
 await page.locator('#surface-density').fill('12');await page.keyboard.press('Enter');
 assert.equal(await page.locator('#solid-analysis-panel').isVisible(),true,'Enter commits a changed numeric field before accepting an analysis');
 assert.equal(await page.locator('.analysis-row').count(),0,'no prior-parameter result can be retained while the new geometry preview is pending');
 await done(page);assert.equal((await data(page)).params.density,12);assert.equal((await data(page)).result.teeth,12);
 await page.locator('[data-remove-ref]').click();assert.equal((await data(page)).refs.length,0);
 const circle=await page.locator('#surface-add-edge option').evaluateAll(options=>options.find(o=>/CIRCLE/.test(o.textContent))?.value);
 assert.ok(circle,'topology exposes true circle');await page.locator('#surface-add-edge').selectOption(circle);await done(page);
 await page.locator('#solid-analysis-ok').click();assert.equal(await page.locator('.analysis-row').count(),1);
 // Surface replacement, thresholds, opacity, quality and reversible retained styling.
 await open(page,'curvatureMap');await selectAll(page);
 s=await data(page);assert.ok(s.result.faces>=9);assert.ok(s.result.gaussianRange.every(v=>Math.abs(v)<1e-6),'plane/cylinder Gaussian curvature is zero');
 assert.match(await page.locator('#solid-analysis-results').innerText(),/1\/mm²/);
 const standard=s.result.vertices;
 await page.locator('#surface-opacity').fill('40');await page.keyboard.press('Enter');await done(page);
 assert.equal((await data(page)).params.opacity,40,'Enter also commits a style-only cached preview');
 assert.equal(await page.locator('.analysis-row').count(),1,'a style input Enter does not accept the previous value');
 await change(page,'opacity',100);const green=await image(page);
 await change(page,'opacity',0);assert.notEqual(await image(page),green,'map opacity affects actual framebuffer');
 await change(page,'opacity',100);
 await page.locator('#surface-type').selectOption('minimum');await done(page);
 await change(page,'limit',-1);const red=await image(page);
 await change(page,'limit',1);assert.notEqual(await image(page),red,'principal threshold changes colors');
 await page.locator('#surface-type').selectOption('gaussian');await done(page);
 await page.locator('#surface-bands').selectOption('true');await done(page);
 await page.locator('#surface-highQuality').check();await done(page);assert.ok((await data(page)).result.vertices>standard);
 await page.screenshot({path:'.cache/surface-analysis/ui-evidence/'+mode+'-curvature.png'});
 await page.locator('#solid-analysis-ok').click();
 await page.waitForFunction(()=>JSON.parse(document.querySelector('canvas').dataset.analysis).surface.covered.length>0);
 assert.equal(await page.locator('canvas').getAttribute('data-triangles'),triangles,'fine analysis triangles excluded from model count');
 // Chrome uses real distinct radiance environments and mirror/rotation controls.
 await open(page,'environmentMap');await selectAll(page);const studio=await image(page);
 await page.locator('#surface-environment').selectOption('strips');await done(page);assert.notEqual(await image(page),studio,'environment is a reflection image, not just a label');
 const strips=await image(page);await change(page,'rotation',90);assert.notEqual(await image(page),strips,'rotation changes reflections');
 const mirror=await image(page);await page.locator('#surface-mirror').uncheck();await done(page);assert.notEqual(await image(page),mirror,'mirror off removes environment reflection');
 await page.locator('#surface-mirror').check();await done(page);
 await page.screenshot({path:'.cache/surface-analysis/ui-evidence/'+mode+'-environment.png'});await page.locator('#solid-analysis-ok').click();
 // Reflected zebra shader, observer lock and style-only changes.
 await open(page,'zebra');await selectAll(page);const vertical=await image(page);
 await page.locator('#surface-direction').selectOption('horizontal');await done(page);assert.notEqual(await image(page),vertical);
 await change(page,'repeats',22);await page.locator('#surface-lock').check();await done(page);
 const observer=(await data(page)).params.observer;
 await page.locator('.viewcube-face[data-face=Top] [data-key="0,0,1"]').click();
 await page.waitForFunction(()=>document.querySelector('canvas').dataset.projection==='orthographic');
 assert.deepEqual((await data(page)).params.observer,observer,'locked stripes retain observer across orbit');
 await change(page,'opacity',0);const faded=await image(page);await change(page,'opacity',100);assert.notEqual(await image(page),faded);
 await page.locator('#surface-highQuality').check();await done(page);
 await page.screenshot({path:'.cache/surface-analysis/ui-evidence/'+mode+'-zebra.png'});await page.locator('#solid-analysis-ok').click();
 // Mixed whole-body plus one face is preserved. Exact face trims are covered numerically too.
 await open(page,'isocurve');
 await page.locator('input[data-body=f1]').check();await done(page);
 const face=await page.locator('#surface-add-face option').evaluateAll(options=>options.find(o=>o.value&&JSON.parse(o.value)[0]==='f2')?.value);
 await page.locator('#surface-add-face').selectOption(face);await done(page);
 s=await data(page);assert.deepEqual(s.refs.map(r=>r.kind),['body','face']);assert.ok(s.result.curves>0);
 await page.locator('#surface-direction').selectOption('u');await done(page);const u=(await data(page)).result.curves;
 await page.locator('#surface-direction').selectOption('v');await done(page);assert.ok((await data(page)).result.curves>0);
 await page.locator('#surface-direction').selectOption('both');await done(page);assert.ok((await data(page)).result.curves>=u);
 await page.locator('#surface-combs').check();await done(page);assert.ok((await data(page)).result.teeth>0);
 await change(page,'count',3);await change(page,'density',8);
 for(const size of [{width:1200,height:420},{width:420,height:520}]){
  await page.setViewportSize(size);const b=await page.locator('#solid-analysis-panel').boundingBox(),f=await page.locator('#solid-analysis-panel footer').boundingBox();
  assert.ok(b.x>=0&&b.y>=0&&b.x+b.width<=size.width+1&&f.y+f.height<=size.height,'compact panel and footer fit');
 }
 await page.setViewportSize({width:1200,height:800});await page.locator('#solid-analysis-ok').click();
 assert.equal(await page.locator('.analysis-row').count(),5);
 assert.equal(await page.locator('#status').getAttribute('data-features'),before,'retained analyses leave history unchanged');
 // Editing replaces exactly one item. Cancel restores it; hiding every skin restores original geometry.
 await page.locator('.analysis-row .analysis-name').last().click();await done(page);await change(page,'count',4);await page.keyboard.press('Escape');
 assert.equal(await page.locator('.analysis-row').count(),5);
 await page.locator('.analysis-row .analysis-name').last().click();await done(page);await change(page,'count',4);await page.locator('#solid-analysis-ok').click();
 assert.equal(await page.locator('.analysis-row').count(),5,'Edit updates exactly one retained analysis');
 for(const row of await page.locator('.analysis-row').all())await row.locator('[aria-label$=visibility]').click();
 await page.waitForFunction(()=>JSON.parse(document.querySelector('canvas').dataset.analysis).surface.covered.length===0);
 for(const row of await page.locator('.analysis-row').all())await row.locator('[aria-label$=visibility]').click();
 await page.waitForFunction(()=>JSON.parse(document.querySelector('canvas').dataset.analysis).surface.covered.length>0);
 // A document change conservatively stales exact face/edge references; Redo restores them.
 await page.locator('#undo').click();await ready(page);await page.waitForSelector('.analysis-row[data-status=stale]');
 await page.locator('#redo').click();await ready(page);await page.waitForFunction(()=>document.querySelectorAll('.analysis-row[data-status=stale]').length===0);
 await page.waitForFunction(()=>JSON.parse(document.querySelector('canvas').dataset.analysis).surface.covered.length>0);
 await open(page,'centerOfMass');await selectAll(page);await page.locator('#solid-analysis-ok').click();
 await open(page,'section');await page.locator('#section-support').selectOption('origin:XY');await page.locator('#section-offset').fill('12');await page.locator('#section-offset').blur();await done(page);await page.locator('#solid-analysis-ok').click();
 await page.waitForFunction(()=>{const s=JSON.parse(document.querySelector('canvas').dataset.analysis);return s.planes.length===1&&s.surface.covered.length>0;});
 assert.equal((await display(page)).points.length,0,'COM above the section disappears');
 await page.screenshot({path:'.cache/surface-analysis/ui-evidence/'+mode+'-combined.png'});
 // Removing all retained analyses releases every overlay and restores appearance.
 while(await page.locator('.analysis-row').count())await page.locator('.analysis-row [aria-label^=Delete]').first().click();
 await page.waitForFunction(()=>{const s=JSON.parse(document.querySelector('canvas').dataset.analysis);return !s.planes.length&&!s.surface.covered.length&&!s.surface.curves;});
 assert.equal(await page.locator('#status').getAttribute('data-features'),before);
 // A picked flat face retains a local pivot for the section triad and both tilt angles.
 await open(page,'section');
 const faceAt=(await createProjector(page))([40,10,25]);await page.mouse.click(faceAt.x,faceAt.y);await done(page);
 const picked=(await data(page)).refs[0];assert.equal(picked.kind,'face');assert.deepEqual(picked.pivot,[40,10,25]);
 await page.locator('#section-tilt0').fill('30');await page.locator('#section-tilt0').blur();await done(page);
 assert.deepEqual((await display(page)).planes[0].origin,[40,10,25],'section rotation uses face-center pivot');
 await page.keyboard.press('Escape');
 await open(page,'zebra');await page.locator('#analysis-select-all').click();await page.keyboard.press('Escape');
 await page.waitForFunction(()=>!document.querySelector('#viewport').dataset.solidAnalysis);
 assert.equal((await display(page)).surface.covered.length,0,'late cancelled result never returns');
 console.log('PASS '+mode+': five surface tools, exact refs, real GPU styles, lifecycle and core coexistence');
}
