import assert from 'node:assert/strict';
import { createProjector } from './projection.js';
import { planePoint } from '../src/frames.js';
const ready=page=>page.waitForFunction(()=>document.querySelector('#status').dataset.state==='ready');
const fresh=async page=>{await page.reload();await ready(page);};
const features=page=>page.locator('#status').getAttribute('data-features').then(v=>JSON.parse(v||'[]'));
const projection=page=>page.locator('canvas').getAttribute('data-projection');
async function pointer(page,plane,p){const q=(await createProjector(page))(planePoint(plane,...p));await page.keyboard.down('Alt');await page.mouse.click(q.x,q.y);await page.keyboard.up('Alt');}
async function rectangle(page,support,plane,a,b){
 await page.locator('#create-sketch').click();await support.click();
 await page.locator('#sketch-panel[data-phase="draw"]').waitFor({timeout:5000});
 await page.locator('[data-sketch-tool="rectangle"]').click();await pointer(page,plane,a);await pointer(page,plane,b);
 await page.locator('#sketch-finish').click();await page.waitForFunction(()=>!document.querySelector('#viewport').dataset.sketchPhase);await ready(page);
}
async function extrude(page,plane,p,distance){
 await pointer(page,plane,p);await page.locator('#tool-extrude').click();await page.locator('#extrude-panel').waitFor({state:'visible'});
 await page.locator('#extrude-operation').selectOption('new');await page.locator('#extrude-distance').fill(String(distance));await ready(page);await page.locator('#extrude-ok').click();await page.locator('#extrude-panel').waitFor({state:'hidden'});await ready(page);
}
export async function exerciseSketchIntegration(page,mode){
 await page.setViewportSize({width:1400,height:1000});await fresh(page);
 // Projection is part of the saved view, not just eye/target/up. Orbit intentionally
 // leaves orthographic during a sketch; Cancel and Finish must restore it.
 for(const finish of [false,true]){
  await page.locator('.viewcube-face[data-face="Top"] [data-key="0,0,1"]').click();
  await page.waitForFunction(()=>document.querySelector('canvas').dataset.projection==='orthographic');await page.waitForTimeout(450);
  const pose=await page.locator('canvas').getAttribute('data-camera');
  await page.locator('#create-sketch').click();await page.locator('.plane-row[data-plane="XY"]').click();
  await page.locator('[data-sketch-tool="rectangle"]').click();await pointer(page,'XY',[0,0]);await pointer(page,'XY',[20,20]);
  await page.mouse.move(600,500);await page.keyboard.down('Shift');await page.mouse.down({button:'middle'});await page.mouse.move(655,530,{steps:6});await page.mouse.up({button:'middle'});await page.keyboard.up('Shift');
  assert.equal(await projection(page),'perspective','orbit deliberately leaves orthographic');
  // Cancel Sketch asks first: the rectangle is a change to discard.
  await page.locator(finish?'#sketch-finish':'#sketch-cancel').click();if(!finish)await page.locator('#sketch-discard-ok').click();await page.waitForFunction(()=>!document.querySelector('#viewport').dataset.sketchPhase);await ready(page);await page.waitForTimeout(100);
  assert.equal(await projection(page),'orthographic',`${finish?'Finish':'Cancel'} restores prior orthographic projection`);
  assert.equal(await page.locator('canvas').getAttribute('data-camera'),pose,'the prior eye and target also survive ribbon resize');
 }
 console.log(`PASS ${mode}: sketch Cancel/Finish restore orthographic pose after real middle-button orbit`);
 await fresh(page);
 // Two profile solids feed Combine, with sketches still visible. Overlay input must
 // yield to other commands, and the support picker must lock them before a draft exists.
 await rectangle(page,page.locator('.plane-row[data-plane="XY"]'),'XY',[0,0],[20,20]);await extrude(page,'XY',[10,10],10);
 await rectangle(page,page.locator('.plane-row[data-plane="XY"]'),'XY',[10,0],[30,20]);await extrude(page,'XY',[25,10],10);
 assert.equal(await page.locator('#status').getAttribute('data-bodies'),'2');
 await page.locator('#create-sketch').click();
 for(const selector of ['#tool-combine','#tool-plane','#create-box','#tool-move']){
  const button=page.locator(selector);if(await button.count())assert.equal(await button.isDisabled(),true,`${selector} excluded by sketch picker`);
 }
 await page.locator('#sketch-cancel').click();
 await page.locator('#tool-combine').click();await ready(page);
 assert.equal(await page.locator('#create-sketch').isEnabled(),true,'Create Sketch can follow Combine: starting it accepts or cancels Combine (command flow)');
 assert.equal(await page.locator('#sketch-panel').isHidden(),true,'sketch panel is a sibling, not a Combine ancestor');
 assert.equal(await page.locator('#extrude-panel').isHidden(),true);
 assert.ok(Math.abs(Number(await page.locator('#status').getAttribute('data-preview-volume'))-6000)<.01);
 await page.locator('#combine-ok').click();await ready(page);assert.equal((await features(page)).at(-1).type,'combine');
 assert.equal(await page.locator('#status').getAttribute('data-bodies'),'1');
 await page.locator('#undo').click();await ready(page);assert.equal(await page.locator('#status').getAttribute('data-bodies'),'2');
 await page.locator('#redo').click();await ready(page);assert.equal(await page.locator('#status').getAttribute('data-bodies'),'1');
 await page.locator('#tool-plane').click();
 assert.equal(await page.locator('#create-sketch').isEnabled(),true,'Create Sketch can follow the construction picker (command flow)');
 await page.locator('.plane-row[data-plane="XY"]').click();await page.locator('#plane-value').fill('30');await ready(page);
 assert.ok(Math.abs(Number(await page.locator('#status').getAttribute('data-preview-volume'))-6000)<.01,'terminal reference plane retains accepted profile/Combine solid');
 await page.keyboard.press('Escape');await ready(page);
 await page.screenshot({path:`.cache/${mode}-sketch-combine-integration.png`});
 console.log(`PASS ${mode}: profile solids feed Combine; session guards, sibling panels, terminal plane preview and Undo/Redo`);
 await fresh(page);
 // Upstream construction plane -> sketch -> profile solid -> Combine. Reference-only
 // features must never become solids or hide a successful null downstream mesh.
 await rectangle(page,page.locator('.plane-row[data-plane="XY"]'),'XY',[0,0],[20,20]);await extrude(page,'XY',[10,10],10);
 await page.locator('#tool-plane').click();await page.locator('.plane-row[data-plane="XY"]').click();await page.locator('#plane-value').fill('5');await ready(page);await page.keyboard.press('Enter');await ready(page);
 const plane={axis:'z',sign:1,offset:5};
 await rectangle(page,page.locator('.cplane-row .plane-row'),plane,[0,0],[20,20]);
 const doc=await features(page);assert.deepEqual(doc.at(-1).placement,{construction:doc[2].id});
 await extrude(page,plane,[10,10],20);
 await page.locator('#tool-combine').click();await page.locator('#combine-operation').selectOption('cut');await ready(page);await page.locator('#combine-ok').click();await ready(page);
 assert.ok(Math.abs(Number(await page.locator('#status').getAttribute('data-volume'))-2000)<.01);
 const triangles=await page.locator('canvas').getAttribute('data-triangles');
 const dependentProfile=page.locator(`[data-sketch="${doc.at(-1).id}"] .sk-profile`);
 const acceptedProfile=await dependentProfile.getAttribute('d');
 const editEmpty=async()=>{
  await page.locator('.timeline-feature').nth(2).dblclick();await page.locator('#plane-value').fill('0');
  await page.waitForFunction(()=>{const s=document.querySelector('#status').dataset;return s.state==='ready'&&JSON.parse(s.previewFeature||'null')?.distance===0&&s.previewBodies==='0';});
  assert.equal(await page.locator('canvas').getAttribute('data-triangles'),'0','plane/sketch/Combine null preview is authoritative');
  assert.notEqual(await dependentProfile.getAttribute('d'),acceptedProfile,'finished sketch overlay follows the successful upstream plane preview');
 };
 await editEmpty();await page.screenshot({path:`.cache/${mode}-sketch-plane-combine-empty.png`});await page.keyboard.press('Escape');await ready(page);
 assert.equal(await page.locator('canvas').getAttribute('data-triangles'),triangles);
 await editEmpty();await page.keyboard.press('Enter');await ready(page);assert.equal(await page.locator('canvas').getAttribute('data-triangles'),'0');
 await page.locator('#undo').click();await ready(page);assert.equal(await page.locator('canvas').getAttribute('data-triangles'),triangles);
 await page.locator('#redo').click();await ready(page);assert.equal(await page.locator('canvas').getAttribute('data-triangles'),'0');
 console.log(`PASS ${mode}: Browser construction support -> sketch -> profile extrusion -> empty Combine Cut; Cancel and Undo/Redo`);
 await fresh(page);
}
