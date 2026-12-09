import {dragDistance,settled} from './profile-extrude-handle-browser.js';
import assert from 'node:assert/strict';
import { createProjector } from './projection.js';
const ready=page=>page.waitForFunction(()=>document.querySelector('#status').dataset.state==='ready');
const features=async page=>JSON.parse(await page.locator('#status').getAttribute('data-features')||'[]');
const volume=async page=>Number(await page.locator('#status').getAttribute('data-volume'));
async function point(page,p,click=true){const q=(await createProjector(page))(p);await page.mouse.move(q.x,q.y);if(click){await page.keyboard.down('Alt');await page.mouse.click(q.x,q.y);await page.keyboard.up('Alt');}return q;}
// A plain click selects the face under the pointer. (point() Alt-clicks to bypass snapping while placing, but an
// Alt-click on an idle model is Select's "cycle through the depth stack", so a repeat at one spot picks what is behind.)
async function selectFace(page,p){const q=(await createProjector(page))(p);await page.mouse.move(q.x,q.y);await page.mouse.click(q.x,q.y);
 await page.waitForFunction(()=>JSON.parse(document.querySelector('#viewport').dataset.selection||'[]').length===1);}
async function freshCylinder(page){
 await page.reload();await ready(page);
 await page.locator('#create-cylinder').click();await point(page,[27,27,0]);
 await point(page,[0,0,0]);await point(page,[40,0,0]);await page.keyboard.press('Enter');
 await page.waitForFunction(()=>JSON.parse(document.querySelector('#status').dataset.features||'[]').length===1&&!document.querySelector('#status').dataset.pending&&document.querySelector('#status').dataset.editing==='false');await ready(page);
 return (await features(page))[0];
}
async function drawCircles(page,base,overlap){
 await point(page,[0,0,base.height]);await page.locator('#create-sketch').click();
 await page.locator('#sketch-panel[data-phase="draw"]').waitFor();
 await page.locator('button[data-sketch-tool="circle"]').click();
 await point(page,[0,-5,base.height]);await point(page,[10,-5,base.height]);
 if(overlap){await page.locator('button[data-sketch-tool="circle"]').click();await point(page,[0,5,base.height]);await point(page,[10,5,base.height]);}
 assert.equal(JSON.parse(await page.locator('#viewport').getAttribute('data-sketch-draft')).entities.length,overlap?2:1,'both circles actually drawn before Finish');
 await page.locator('#sketch-finish').click();await page.waitForFunction(()=>!document.querySelector('#viewport').dataset.sketchPhase);await ready(page);
 assert.deepEqual((await features(page))[1].placement,{face:{feature:base.id,normal:'+z'}});
}
async function pick(page,p,{add=false}={}){
 const q=await point(page,p,false);
 const hit=await page.evaluate(({x,y})=>{const e=document.elementFromPoint(x,y);return {profile:e?.dataset.profile,tag:e?.tagName,opacity:e?getComputedStyle(e).fillOpacity:null};},q);
 if(!hit.profile){await page.mouse.click(q.x,q.y);console.error('REGION_PICK_RED',JSON.stringify({hit,selection:await page.locator('#viewport').getAttribute('data-selection')}));await page.screenshot({path:'.cache/profile-selection-solid-instead-of-region.png'});}
 assert.ok(hit.profile,`region interior must hit sketch profile, not underlying ${JSON.stringify(hit)}`);
 assert.equal(hit.opacity,'0.34','region alone highlights on real pointer hover');
 assert.equal(await page.locator('#viewport').getAttribute('data-preselect')??'','','solid is not preselected behind profile');
 if(add)await page.keyboard.down('Shift');await page.mouse.click(q.x,q.y);if(add)await page.keyboard.up('Shift');
 await page.mouse.move(8,8);await page.waitForTimeout(80);
 const chosen=page.locator('.sk-profile.selected');assert.ok(await chosen.count());
 assert.equal(await chosen.first().evaluate(e=>getComputedStyle(e).fillOpacity),'0.34','selection remains highlighted after leaving');
 assert.deepEqual(JSON.parse(await page.locator('#viewport').getAttribute('data-selection')||'[]'),[],'only the region, not the solid, is selected');
 return hit.profile;
}
export async function exerciseProfileSelection(page,mode){
 for(const width of [1400,598]){
  await page.setViewportSize({width,height:width===598?1030:1000});
  for(const overlap of [true,false]){
   const base=await freshCylinder(page);await drawCircles(page,base,overlap);
   const before=await volume(page);const target=[0,overlap?0:-5,base.height];
   await page.screenshot({path:`.cache/${mode}-profile-${width}-${overlap?'overlap':'circle'}-before.png`});
   // A previously selected face must not retain authority when a region is picked.
   await selectFace(page,[25,0,base.height]);
   const key=await pick(page,target);
   assert.equal(await page.locator('.sk-profile').count(),overlap?3:1,'overlap is a lens and two crescents');
   await page.screenshot({path:`.cache/${mode}-profile-${width}-${overlap?'lens':'circle'}-selected.png`});
   const at=await point(page,target,false);await page.keyboard.down('Shift');await page.mouse.click(at.x,at.y);await page.keyboard.up('Shift');
   assert.equal(await page.locator('.sk-profile.selected').count(),0);
   // Nothing selected: Extrude opens empty, waiting for a pick (Fusion's way), and never falls back to all regions.
   await page.keyboard.press('e');await page.locator('#extrude-panel[data-pick="none"]').waitFor({state:'visible'});assert.equal(await page.locator('#extrude-ok').isDisabled(),true);
   await page.keyboard.press('Escape');await page.locator('#extrude-panel').waitFor({state:'hidden'});assert.equal((await features(page)).length,2,'empty region selection never falls back to all regions');
   await pick(page,target);
   await page.keyboard.press('e');await page.locator('#extrude-panel').waitFor({state:'visible'});
   assert.equal(await page.locator('#extrude-panel').getAttribute('data-pick'),'profiles','E targets the sketch, not the cylinder face');
   await ready(page);await page.locator('#extrude-operation').selectOption('join');await ready(page);
   await page.locator('#extrude-ok').click();await page.locator('#extrude-panel').waitFor({state:'hidden'});await ready(page);
   const feature=(await features(page)).at(-1);assert.equal(feature.type,'profile-extrude');assert.deepEqual(feature.profiles,[key]);
   const area=overlap?200*Math.acos(.5)-5*Math.sqrt(300):Math.PI*100;
   assert.ok(Math.abs((await volume(page))-before-area*10)<.01,'OCCT extrudes only selected region');
   await page.screenshot({path:`.cache/${mode}-profile-${width}-${overlap?'lens':'circle'}-extruded.png`});
   await page.locator('#undo').click();await ready(page);assert.ok(Math.abs((await volume(page))-before)<1e-5);
   await page.locator('#redo').click();await ready(page);assert.ok(Math.abs((await volume(page))-before-area*10)<.01);
   await page.locator('#undo').click();await ready(page);
   if(overlap){
    const left=await pick(page,[0,-10,base.height]);await page.screenshot({path:`.cache/${mode}-profile-${width}-crescent-selected.png`});
    const right=await pick(page,[0,10,base.height],{add:true});assert.equal(await page.locator('.sk-profile.selected').count(),2);
    await page.locator('#tool-extrude').click();await page.locator('#extrude-panel').waitFor({state:'visible'});await ready(page);
    await dragDistance(page,-5);await settled(page,-5,'cut');await page.locator('#extrude-operation').selectOption('cut');await ready(page);
    assert.ok(Math.abs(Number(await page.locator('#status').getAttribute('data-preview-volume'))-(before-2*(Math.PI*100-area)*5))<.01);
    await page.keyboard.press('Escape');await ready(page);assert.equal((await features(page)).length,2);assert.ok(Math.abs((await volume(page))-before)<1e-5);
    await pick(page,[0,-10,base.height]);await page.locator('#tool-extrude').click();await page.locator('#extrude-panel').waitFor({state:'visible'});await ready(page);
    await page.locator('#extrude-operation').selectOption('new');await ready(page);
    await page.locator('#extrude-ok').click();await page.locator('#extrude-panel').waitFor({state:'hidden'});await ready(page);
    assert.deepEqual((await features(page)).at(-1).profiles,[left]);assert.notEqual(left,right);
    assert.equal(await page.locator('#status').getAttribute('data-bodies'),'2');
    await page.screenshot({path:`.cache/${mode}-profile-${width}-crescent-extruded.png`});
   }
   const count=(await features(page)).length;
   await selectFace(page,[25,0,base.height]);assert.equal(JSON.parse(await page.locator('#viewport').getAttribute('data-profile-selection')),null);
   await page.keyboard.press('e');await page.locator('#extrude-panel').waitFor({state:'visible'});assert.equal(await page.locator('#extrude-panel').getAttribute('data-pick'),'faces');
   await page.keyboard.press('Escape');await ready(page);assert.equal((await features(page)).length,count,'ordinary face extrusion remains separate and cancellable');
   console.log(`PASS ${mode}: ${width}px ${overlap?'lens/crescents':'simple circle'} hover/select, E/ribbon, exact solid, Cancel and Undo/Redo`);
  }
 }
}
