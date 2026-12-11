import assert from 'node:assert/strict';
import {startToEdit,expectTool} from './box-tool-browser.js';
import {createProjector} from './projection.js';
import { originPlane } from './origin-pick.js';
const snapshot=page=>page.locator('#viewport').evaluate(e=>JSON.parse(e.dataset.solidAnalysis||'null'));
const ready=page=>page.waitForSelector('#status[data-state="ready"]',{timeout:60000});
const complete=page=>page.waitForFunction(()=>{
 const e=document.querySelector('#viewport'),s=JSON.parse(e.dataset.solidAnalysis||'null');
 return s&&!s.busy&&!s.error&&!document.querySelector('#solid-analysis-ok').disabled;
},null,{timeout:60000});
const open=async(page,id)=>{await page.locator('#inspect-menu-button').click();await page.locator('#inspect-menu-'+id).click();};
export async function box(page,u,length,count){
 await page.getByRole('button',{name:'Create Box',exact:true}).click();await expectTool(page,'plane');
 await originPlane(page, 'XY').click();await expectTool(page,'corner');
 const project=await createProjector(page),a=project([0,0,0]),b=project([20,20,0]);
 await page.mouse.click(a.x,a.y);await expectTool(page,'size');
 await page.mouse.move(b.x,b.y,{steps:3});await page.mouse.click(b.x,b.y);await expectTool(page,'edit');
 for(const [id,value] of [['panel-x',u],['panel-y',0],['panel-z',0],['panel-length',length],['panel-width',20],['panel-height',25]]){
   await page.locator('#'+id).fill(String(value));await page.locator('#'+id).blur();
   await ready(page);
 }
 await page.locator('#panel-operation').selectOption('new');await ready(page);
 await page.locator('#box-ok').click();
 await page.waitForFunction(n=>{const s=document.querySelector('#status');return s.dataset.state==='ready'&&s.dataset.editing==='false'&&JSON.parse(s.dataset.features||'[]').length===n;},count);
 await page.mouse.move(8,8);
}
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,a+' vs '+b);
export async function exerciseSolidAnalysis(page,mode='development'){
 await page.reload();await ready(page);
 await box(page,0,20,1);await box(page,15,20,2);await box(page,35,10,3);
 const before=await page.locator('#status').getAttribute('data-features'),triangles=await page.locator('canvas').getAttribute('data-triangles');
 await open(page,'interference');
 await page.locator('#analysis-select-all').click();
 await page.locator('#solid-analysis-compute').click();
 await page.waitForFunction(()=>{const s=JSON.parse(document.querySelector('#viewport').dataset.solidAnalysis);return !s.busy&&s.result;},null,{timeout:60000});
 let s=await snapshot(page);assert.equal(s.result.pairs.length,1);near(s.result.pairs[0].volume,2500);
 await page.locator('#interference-coincident').check();
 await page.locator('#solid-analysis-compute').click();
 await page.waitForFunction(()=>JSON.parse(document.querySelector('#viewport').dataset.solidAnalysis).result?.pairs.length===2,null,{timeout:60000});
 s=await snapshot(page);assert.deepEqual(s.result.pairs.map(p=>p.kind).sort(),['coincident','overlap']);
 near(s.result.pairs.find(p=>p.kind==='coincident').area,500);
 await page.locator('[data-pair]').first().click();await page.locator('#interference-sort').selectOption('bodies');
 assert.equal(await page.locator('[data-pair][aria-pressed=true]').count(),1,'sort retains pair identity');
 await page.keyboard.press('Escape');
 assert.equal(await page.locator('.analysis-row').count(),0,'interference is transient');
 await open(page,'centerOfMass');await page.locator('#analysis-select-all').click();await complete(page);
 s=await snapshot(page);near(s.result.center[0],22);near(s.result.center[1],10);near(s.result.center[2],12.5);
 assert.equal(s.result.mass,null);assert.equal(s.result.density,'uniform');
 await page.locator('#solid-analysis-ok').click();
 assert.equal(await page.locator('.analysis-row').count(),1);
 // The associative center is a named Measure snap, and disappears when its analysis is hidden.
 await page.waitForFunction(()=>JSON.parse(document.querySelector('canvas').dataset.analysis||'{}').points?.length===1);
 await page.keyboard.press('i');
 await page.waitForFunction(()=>JSON.parse(document.querySelector('#viewport').dataset.measure||'null')?.topology==='ready');
 const at=(await createProjector(page))([22,10,12.5]);await page.mouse.move(at.x,at.y);await page.mouse.click(at.x,at.y);
 await page.waitForFunction(()=>JSON.parse(document.querySelector('#viewport').dataset.measure).selection.some(s=>s.includes('analysis point')));
 await page.locator('.analysis-row .eye-button').first().click();
 await page.waitForFunction(()=>JSON.parse(document.querySelector('#viewport').dataset.measure).selection.length===0);
 await page.keyboard.press('Escape');
 await page.locator('.analysis-row .eye-button').first().click();
 await open(page,'section');
 await page.locator('#section-support').selectOption('origin:XY');
 await page.locator('#section-offset').fill('12');await page.keyboard.press('Enter');
 assert.equal(await page.locator('#solid-analysis-panel').isVisible(),true,'Enter commits section input before accepting');
 assert.equal(await page.locator('.analysis-row').count(),1,'the previous section offset is never saved while the requested preview is pending');
 await complete(page);assert.equal((await snapshot(page)).params.offset,12);
 s=await snapshot(page);assert.equal(s.section.length,3);near(s.section.reduce((a,f)=>a+f.area,0),1000);
 await page.locator('#section-flip').check();await complete(page);await page.locator('#section-flip').uncheck();await complete(page);
 await page.locator('#section-hatch').uncheck();await complete(page);await page.locator('#section-color').fill('#ee8855');await page.locator('#section-color').dispatchEvent('change');await complete(page);
 assert.equal(await page.locator('canvas').getAttribute('data-triangles'),triangles,'analysis triangles are excluded from modeling count');
 await page.locator('#solid-analysis-ok').click();
 assert.equal(await page.locator('.analysis-row').count(),2);
 await page.waitForFunction(()=>JSON.parse(document.querySelector('canvas').dataset.analysis||'{}').planes?.length===1);
 await page.locator('.viewcube-face[data-face=Top] [data-key="0,0,1"]').click();
 await page.waitForFunction(()=>document.querySelector('canvas').dataset.projection==='orthographic');
 await page.keyboard.press('i');
 await page.waitForFunction(()=>JSON.parse(document.querySelector('#viewport').dataset.measure||'null')?.topology==='ready');
 const capAt=(await createProjector(page))([6,8,12]);
 await page.mouse.click(capAt.x,capAt.y);
 assert.equal(JSON.parse(await page.locator('#viewport').getAttribute('data-measure')).selection.length,0,'a displayed cap is not a B-rep face and clipped top faces cannot be measured');
 await page.locator('#measure-mode').selectOption('body');await page.mouse.click(capAt.x,capAt.y);
 await page.waitForFunction(()=>JSON.parse(document.querySelector('#viewport').dataset.measure).selection[0]==='Body1');
 await page.keyboard.press('Escape');
 await page.locator('.analysis-row .analysis-name').last().click();await page.locator('#section-offset').fill('-10');await page.locator('#section-offset').blur();await complete(page);
 assert.deepEqual((await snapshot(page)).section,[],'fully excluded bodies have no floating fallback cap');
 await page.keyboard.press('Escape');
 // Cancel restores the retained section. A second plane clips all three body caps consistently.
 await open(page,'section');await page.locator('#section-support').selectOption('origin:YZ');
 await page.locator('#section-offset').fill('10');await page.locator('#section-offset').blur();await complete(page);
 s=await snapshot(page);assert.ok(s.section.every(f=>f.body==='f1'));
 await page.locator('#solid-analysis-ok').click();
 assert.equal(await page.locator('.analysis-row').count(),3);
 await page.locator('.analysis-row [aria-label^=Delete]').last().click();
 assert.equal(await page.locator('.analysis-row').count(),2);
 assert.equal(await page.locator('#status').getAttribute('data-features'),before,'analyses leave model history unchanged');
 await page.locator('.analysis-row').last().click({button:'right'});
 await page.getByRole('menuitem',{name:'Edit',exact:true}).click();
 await complete(page);
 await page.locator('#section-tilt0').fill('15');await page.locator('#section-tilt0').blur();await complete(page);
 await page.locator('#section-tilt1').fill('10');await page.locator('#section-tilt1').blur();await complete(page);
 await page.locator('#section-tilt0').fill('0');await page.locator('#section-tilt0').blur();await complete(page);
 await page.locator('#section-tilt1').fill('0');await page.locator('#section-tilt1').blur();await complete(page);
 await page.keyboard.press('Escape');
 // Compact panels keep the action footer visible while settings scroll.
 await page.locator('.analysis-row .analysis-name').last().click();
 for(const size of [{width:1200,height:420},{width:420,height:520}]){
   await page.setViewportSize(size);
   const b=await page.locator('#solid-analysis-panel').boundingBox(),f=await page.locator('#solid-analysis-panel footer').boundingBox();
   assert.ok(b.x>=0&&b.y>=0&&b.x+b.width<=size.width+1&&b.y+b.height<=size.height+1,'panel fits');
   assert.ok(f.y+f.height<=size.height,'footer stays reachable');
 }
 await page.setViewportSize({width:1200,height:800});await page.keyboard.press('Escape');
 // Upstream deletion marks COM stale; Undo recovers the original body references.
 await page.locator('#undo').click();await ready(page);
 await page.waitForSelector('.analysis-row[data-status=stale]');
 await page.locator('#redo').click();await ready(page);
 await page.waitForFunction(()=>document.querySelectorAll('.analysis-row[data-status=stale]').length===0);
 await page.screenshot({path:'.cache/'+mode+'-solid-analysis.png'});
 console.log('PASS '+mode+': Section, Interference, Center of Mass');
}
