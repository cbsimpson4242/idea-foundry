import assert from 'node:assert/strict';
import {createProjector} from './projection.js';
import {planePoint} from '../src/frames.js';
import {dragDistance,settled} from './profile-extrude-handle-browser.js';
import { originPlane } from './origin-pick.js';
const ready=page=>page.waitForFunction(()=>document.querySelector('#status').dataset.state==='ready');
const features=async page=>JSON.parse(await page.locator('#status').getAttribute('data-features')||'[]');
const close=(a,b)=>assert.ok(Math.abs(a-b)<.1,`${a} vs ${b}`);
async function point(page,plane,p){const q=(await createProjector(page))(planePoint(plane,...p));await page.keyboard.down('Alt');await page.mouse.click(q.x,q.y);await page.keyboard.up('Alt');}
async function rectangle(page,support,plane,a,b){
 await page.locator('#create-sketch').click();await support.click();await page.locator('#sketch-panel[data-phase="draw"]').waitFor();
 await page.locator('[data-sketch-tool="rectangle"]').click();await point(page,plane,a);await point(page,plane,b);
 await page.locator('#sketch-finish').click();await page.waitForFunction(()=>!document.querySelector('#viewport').dataset.sketchPhase);await ready(page);
}
async function open(page,plane,p){
 const q=(await createProjector(page))(planePoint(plane,...p));
 // As a user does: the pointer comes to the profile, then clicks. Finished sketches are drawn by the GPU over hidden SVG targets
 // that follow the camera lazily (sketch-ui.js); the pointer's arrival brings them to where the profile is drawn, even right after
 // Finish Sketch changed the view, so the profile under the pointer owns the click.
 await page.mouse.move(q.x,q.y);
 assert.ok(await page.evaluate(q=>document.elementFromPoint(q.x,q.y)?.closest('[data-profile]'),q),'actual profile interior owns click');
 await page.mouse.click(q.x,q.y);await page.keyboard.press('e');await page.locator('#extrude-panel').waitFor({state:'visible'});await ready(page);
}
async function accept(page){await page.keyboard.press('Enter');await page.locator('#extrude-panel').waitFor({state:'hidden'});await ready(page);}
export async function exerciseProfileExtrudeTargets(page,mode){
 await page.setViewportSize({width:1400,height:1000});await page.reload();await ready(page);
 const xy=originPlane(page, 'XY');
 await rectangle(page,xy,'XY',[0,0],[20,20]);await open(page,'XY',[10,10]);await settled(page,10,'new');await accept(page);
 const base=await features(page),triangles=await page.locator('canvas').getAttribute('data-triangles');
 await open(page,'XY',[10,10]);await settled(page,10,'cut');
 assert.equal(await page.locator('canvas').getAttribute('data-triangles'),'0','whole-body auto Cut previews empty, not accepted mesh');
 await dragDistance(page,5);await settled(page,5,'cut');close(Number(await page.locator('#status').getAttribute('data-preview-volume')),2000);
 await dragDistance(page,10);await settled(page,10,'cut');
 await page.screenshot({path:`.cache/${mode}-extrude-handle-empty.png`});
 await page.keyboard.press('Escape');await ready(page);assert.equal(await page.locator('canvas').getAttribute('data-triangles'),triangles);
 await open(page,'XY',[10,10]);await settled(page,10,'cut');await accept(page);assert.equal(await page.locator('canvas').getAttribute('data-triangles'),'0');
 await page.locator('#undo').click();await ready(page);assert.equal(await page.locator('canvas').getAttribute('data-triangles'),triangles);
 await page.locator('#redo').click();await ready(page);assert.equal(await page.locator('canvas').getAttribute('data-triangles'),'0');
 await page.locator('#undo').click();await ready(page);assert.equal((await features(page)).length,base.length);
 // A new, unrelated solid and another solid above the original. They are made
 // after the source sketch: detection must use the extrusion's history prefix.
 await rectangle(page,xy,'XY',[40,0],[60,20]);await open(page,'XY',[50,10]);await settled(page,10,'new');await accept(page);
 await page.locator('#tool-plane').click();await xy.click();await page.locator('#plane-value').fill('20');await ready(page);await page.keyboard.press('Enter');await ready(page);
 const plane={axis:'z',sign:1,offset:20};await rectangle(page,page.locator('.cplane-row .plane-row'),plane,[0,0],[20,20]);await open(page,plane,[10,10]);await settled(page,10,'new');await accept(page);
 close(Number(await page.locator('#status').getAttribute('data-volume')),12000);
 await page.getByLabel('Show Sketch 2',{exact:true}).uncheck();await page.getByLabel('Show Sketch 3',{exact:true}).uncheck();
 await open(page,'XY',[10,10]);await settled(page,10,'cut');await dragDistance(page,25);await settled(page,25,'cut');
 close(Number(await page.locator('#status').getAttribute('data-preview-volume')),6000);
 assert.equal(await page.locator('#status').getAttribute('data-preview-bodies'),'2','original consumed, adjacent cut, unrelated retained');
 await page.screenshot({path:`.cache/${mode}-extrude-handle-adjacent.png`});
 await accept(page);await page.locator('#undo').click();await ready(page);close(Number(await page.locator('#status').getAttribute('data-volume')),12000);
 await page.locator('#redo').click();await ready(page);close(Number(await page.locator('#status').getAttribute('data-volume')),6000);
 // Stored Cut is explicit intent even after reversing out of the material.
 await page.locator('.timeline-feature').last().dblclick();await settled(page,25,'cut');await page.locator('#extrude-distance').fill('-5');
 await page.waitForFunction(()=>document.querySelector('#status').dataset.state==='error');assert.equal(await page.locator('#extrude-operation').inputValue(),'cut');await page.keyboard.press('Enter');assert.equal(await page.locator('#extrude-panel').isVisible(),true);
 await page.keyboard.press('Escape');await ready(page);close(Number(await page.locator('#status').getAttribute('data-volume')),6000);
 console.log(`PASS ${mode}: actual intersection defaults, original/adjacent Cut, unrelated body, null preview, explicit refusal, Cancel and Undo/Redo`);
}
