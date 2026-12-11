import assert from 'node:assert/strict';
import {dragDistance,settled} from './profile-extrude-handle-browser.js';
import { exerciseSketchControls, exerciseTiltedHandles } from './sketch-controls-browser.js';
import { createProjector } from './projection.js';
import { planePoint, frameOf, toPlaneCoordinates } from '../src/frames.js';
import { originPlane } from './origin-pick.js';

const features=page=>page.locator('#status').getAttribute('data-features').then(v=>JSON.parse(v||'[]'));
const draft=page=>page.locator('#viewport').getAttribute('data-sketch-draft').then(JSON.parse);
const ready=page=>page.waitForFunction(()=>document.querySelector('#status').dataset.state==='ready',null,{timeout:30000});
const volume=async(page,v)=>{await page.waitForFunction(v=>Math.abs(Number(document.querySelector('#status').dataset.volume)-v)<.01,v,{timeout:30000});};
const close=(a,b,t=1e-5)=>assert.ok(Math.abs(a-b)<t,`${a} != ${b}`);
async function point(page,plane,p){return (await createProjector(page))(planePoint(plane,...p));}
async function click(page,plane,p,alt=true){const q=await point(page,plane,p);if(alt)await page.keyboard.down('Alt');await page.mouse.click(q.x,q.y);if(alt)await page.keyboard.up('Alt');}
async function drawRect(page,plane,a,b){await page.getByRole('button',{name:'Rectangle',exact:true}).click();await click(page,plane,a);await click(page,plane,b);}
async function finish(page){await page.getByRole('button',{name:'Finish Sketch',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('#viewport').dataset.sketchPhase);await ready(page);}
async function typedPoint(page,u,v){await page.getByLabel('Sketch local X',{exact:true}).fill(String(u));await page.getByLabel('Sketch local Y',{exact:true}).fill(String(v));await page.locator('#sketch-enter').click();}
async function extrude(page,plane,p,distance,operation='new'){
 await click(page,plane,p);await page.getByRole('button',{name:'Extrude',exact:true}).click();
 await page.locator('#extrude-panel').waitFor({state:'visible'});
 await page.getByLabel('Extrude Distance',{exact:true}).fill(String(distance));
 await page.getByLabel('Extrude Operation',{exact:true}).selectOption(operation);await ready(page);
 if(typeof plane==='object'){
  await dragDistance(page,-3);await settled(page,-3,operation);
  await dragDistance(page,distance);await settled(page,distance,operation);
  await page.screenshot({path:'.cache/tilted-extrude-handle.png'});
 }
 await page.locator('#extrude-ok').click();await page.locator('#extrude-panel').waitFor({state:'hidden'});await ready(page);
}
async function fresh(page){await page.reload();await ready(page);}
async function create(page,name='XY'){
 await page.getByRole('button',{name:'Create Sketch',exact:true}).click();
 assert.equal(await page.getByRole('button',{name:'Create Box',exact:true,includeHidden:true}).isDisabled(),true);
 await originPlane(page, name).click();await page.locator('#sketch-panel[data-phase="draw"]').waitFor();
}
export async function exerciseSketch(page,mode='sketch'){
 await exerciseSketchControls(page,mode);
 // Canceling the support picker must release every other command, not just hide its panel.
 await page.getByRole('button',{name:'Create Sketch',exact:true}).click();
 assert.equal(await page.getByRole('button',{name:'Create Box',exact:true,includeHidden:true}).isDisabled(),true);
 await page.getByRole('button',{name:'Cancel Sketch',exact:true}).click();
 assert.equal(await page.getByRole('button',{name:'Create Box',exact:true}).isEnabled(),true,'canceling the plane picker releases primitive guards');
 assert.equal((await features(page)).length,0);
 await create(page);
 // True local-axis camera, pointer preview, Alt bypass and endpoint/grid snaps.
 const o=await point(page,'XY',[0,0]),x=await point(page,'XY',[10,0]),y=await point(page,'XY',[0,10]);
 assert.ok(x.x>o.x&&Math.abs(x.y-o.y)<.01);assert.ok(y.y<o.y&&Math.abs(y.x-o.x)<.01);
 await page.getByRole('button',{name:'Rectangle',exact:true}).click();await click(page,'XY',[0,0]);
 const to=await point(page,'XY',[20,10]);await page.mouse.move(to.x,to.y);assert.equal(await page.locator('.sk-preview').count(),1);
 await click(page,'XY',[20,10]);assert.equal((await draft(page)).entities.length,4);
 assert.equal((await features(page)).length,0,'draft is not document history');
 await page.getByRole('button',{name:'Draft Undo',exact:true}).click();assert.equal((await draft(page)).entities.length,0);
 await page.keyboard.press('Control+Shift+z');assert.equal((await draft(page)).entities.length,4);
 await page.getByRole('button',{name:'Select',exact:true}).last().click();
 await click(page,'XY',[10,0]);const line=(await draft(page)).entities[0];
 await page.getByLabel('Sketch dimension value',{exact:true}).fill('20');await page.locator('#sketch-set-dimension').click();
 assert.ok((await draft(page)).constraints.some(c=>c.type==='length'));
 // Conflicting vertical on a horizontal dimensioned line: explicit refusal, unchanged draft.
 const before=await draft(page);await page.getByRole('button',{name:'Vertical',exact:true}).click();
 await page.locator('#sketch-error').waitFor({state:'visible'});assert.match(await page.locator('#sketch-error').innerText(),/conflict|contradict/i);assert.deepEqual(await draft(page),before);
 // A dimension is selectable/editable, not a one-off typed length.
 await page.locator('.sk-dimension').click();await page.getByLabel('Sketch dimension value',{exact:true}).fill('30');await page.locator('#sketch-set-dimension').click();
 const dimmed=await draft(page);assert.equal(dimmed.constraints.find(c=>c.type==='length').value,30);
 await page.locator('#sketch-undo').click();assert.equal((await draft(page)).constraints.find(c=>c.type==='length').value,20);
 // Point drag owns the gesture and makes one draft undo step.
 const pointId=before.points[2].id;const marker=page.locator(`[data-point="${pointId}"]`);const b=await marker.boundingBox();
 const camera=await page.locator('canvas').getAttribute('data-camera');
 await page.mouse.move(b.x+b.width/2,b.y+b.height/2);await page.mouse.down();await page.mouse.move(b.x+b.width/2,b.y+b.height/2-20,{steps:5});await page.mouse.up();
 assert.equal(await page.locator('canvas').getAttribute('data-camera'),camera);assert.notDeepEqual((await draft(page)).points,before.points);
 await page.locator('#sketch-undo').click();assert.deepEqual((await draft(page)).points,before.points);
 const navAt=await point(page,'XY',[10,5]),navBefore=await page.locator('canvas').getAttribute('data-camera'),navDraft=await draft(page);
 await page.mouse.move(navAt.x,navAt.y);await page.mouse.down({button:'middle'});await page.mouse.move(navAt.x+35,navAt.y+15,{steps:5});await page.mouse.up({button:'middle'});
 assert.notEqual(await page.locator('canvas').getAttribute('data-camera'),navBefore,'middle pan starts over SVG profiles');assert.deepEqual(await draft(page),navDraft);
 await finish(page);assert.equal((await features(page)).length,1);assert.ok(await page.locator('#sketch-layer .sk-entity').count());
 await page.getByLabel('Show Sketch 1',{exact:true}).uncheck();assert.equal(await page.locator('#sketch-layer .sk-entity').count(),0);
 await page.getByLabel('Show Sketch 1',{exact:true}).check();assert.equal(await page.locator('#sketch-layer .sk-entity').count(),4);
 await extrude(page,'XY',[10,5],5);await volume(page,1000);
 assert.equal((await features(page))[1].type,'profile-extrude');
 // Re-edit from Browser; downstream exact solid rebuild and one document history step.
 await page.getByRole('button',{name:'Edit Sketch 1',exact:true}).click();
 await page.locator('.sk-dimension').click();await page.locator('#sketch-dimension').fill('30');await page.locator('#sketch-set-dimension').click();await finish(page);
 await volume(page,1500);assert.equal((await features(page)).length,2);
 await page.locator('#undo').click();await volume(page,1000);await page.locator('#redo').click();await volume(page,1500);
 // Timeline extrusion re-edit and Cancel preserve accepted result.
 await page.locator('.timeline-feature').nth(1).dblclick();await page.locator('#extrude-distance').fill('7');await ready(page);await page.keyboard.press('Escape');await volume(page,1500);
 await page.screenshot({path:`.cache/${mode}-sketch.png`});
 // Nested profiles with exact circle dimension / hole. XZ uses different local axes.
 await fresh(page);await create(page,'XZ');await drawRect(page,'XZ',[0,0],[40,30]);
 await page.getByRole('button',{name:'Circle',exact:true}).click();await typedPoint(page,20,15);
 // The circle's typed size is its diameter (Fusion's): 10 is radius 5.
 await page.locator('#sketch-size').fill('10');await page.locator('#sketch-enter').click();
 await page.getByRole('button',{name:'Select',exact:true}).last().click();await click(page,'XZ',[25,15]);
 await page.locator('#sketch-dimension').fill('10');await page.locator('#sketch-set-dimension').click();
 assert.equal((await draft(page)).constraints.find(c=>c.type==='diameter').value,10);
 await finish(page);await extrude(page,'XZ',[8,8],3);await volume(page,(1200-Math.PI*25)*3);
 // Open profile refusal also works alongside existing bodies, without stealing face Extrude.
 await create(page,'XZ');await page.getByRole('button',{name:'Line',exact:true}).click();await typedPoint(page,50,0);await page.locator('#sketch-size').fill('10');await page.locator('#sketch-second').fill('0');await page.locator('#sketch-enter').click();await finish(page);
 // Extrude opens empty (waiting for a pick) and its status says why the open sketch gives nothing to extrude.
 await page.getByRole('button',{name:'Extrude',exact:true}).click();assert.match(await page.locator('#extrude-error').innerText(),/no closed profile/i);assert.doesNotMatch(await page.locator('#status').innerText(),/no closed profile/i,'the Extrude panel says it, the status line does not repeat it');assert.equal(await page.locator('#extrude-panel').getAttribute('data-pick'),'none');await page.keyboard.press('Escape');await page.locator('#extrude-panel').waitFor({state:'hidden'});await page.locator('#undo').click();await ready(page);
 // Profile Join and Cut preserve exact bodies through their actual panel.
 await create(page,'XZ');await drawRect(page,'XZ',[0,0],[10,10]);await finish(page);
 await extrude(page,'XZ',[5,5],-2,'join');await volume(page,(1200-Math.PI*25)*3+200);
 await create(page,'XZ');await page.getByRole('button',{name:'Circle',exact:true}).click();await typedPoint(page,10,10);await page.locator('#sketch-size').fill('4');await page.locator('#sketch-enter').click();await finish(page);
 await extrude(page,'XZ',[10,10],3,'cut');await volume(page,(1200-Math.PI*25)*3+200-Math.PI*4*3);
 // Open / construction-only profiles are visibly reported, never silently extruded.
 await fresh(page);await create(page,'YZ');
 await page.getByRole('button',{name:'Line',exact:true}).click();await typedPoint(page,0,0);
 await page.locator('#sketch-size').fill('12.25');await page.locator('#sketch-second').fill('0');await page.locator('#sketch-enter').click();
 await page.locator('#sketch-size').fill('8');await page.locator('#sketch-second').fill('90');await page.locator('#sketch-enter').click();
 assert.equal((await draft(page)).entities.length,2);assert.match(await page.locator('#sketch-profiles').innerText(),/0 closed profiles.*1 open/);
 await page.keyboard.press('Escape'); // ends chain, not command
 await page.getByRole('button',{name:'3-point arc',exact:true}).click();await typedPoint(page,20,0);await typedPoint(page,25,5);await typedPoint(page,30,0);
 assert.equal((await draft(page)).entities.at(-1).kind,'arc');
 await page.getByRole('button',{name:'Select',exact:true}).last().click();
 await click(page,'YZ',[25,5]);await page.locator('#sketch-construction').check();assert.equal((await draft(page)).entities.at(-1).construction,true);
 await page.getByRole('button',{name:'Select',exact:true}).last().click();await page.keyboard.press('Delete');assert.equal((await draft(page)).entities.length,2);await page.keyboard.press('Control+z');assert.equal((await draft(page)).entities.length,3);
 await page.locator('#sketch-cancel').click();await page.locator('#sketch-discard-ok').click();assert.equal((await features(page)).length,0);
 // Crossing rectangles form three regions; a duplicate edge is refused visibly with no profile fills.
 await create(page);await drawRect(page,'XY',[0,0],[20,20]);await drawRect(page,'XY',[10,10],[30,30]);
 assert.match(await page.locator('#sketch-profiles').innerText(),/^3 closed profiles/);assert.equal(await page.locator('.sk-profile').count(),3);
 await drawRect(page,'XY',[0,0],[20,20]);
 assert.match(await page.locator('#sketch-profiles').innerText(),/overlap|ambiguous/i);assert.equal(await page.locator('.sk-profile').count(),0);
 await page.locator('#sketch-cancel').click();await page.locator('#sketch-discard-ok').click();
 // Grid/endpoint snapping and Alt bypass through pointer events.
 await create(page);await page.getByRole('button',{name:'Line',exact:true}).click();await click(page,'XY',[.13,.17],false);await click(page,'XY',[12.37,6.29],true);
 let snapped=await draft(page);close(snapped.points[0].u,0);close(snapped.points[0].v,0);close(snapped.points[1].u,12.37,.001);close(snapped.points[1].v,6.29,.001);
 await page.getByRole('button',{name:'Line',exact:true}).click();await click(page,'XY',[12.45,6.32],false);await click(page,'XY',[20.25,10.75]);
 snapped=await draft(page);assert.equal(snapped.entities[0].b,snapped.entities[1].a,'endpoint snap reuses the existing point');await page.locator('#sketch-cancel').click();await page.locator('#sketch-discard-ok').click();
 await create(page);await page.getByRole('button',{name:'Circle',exact:true}).click();await page.locator('#sketch-construction').check();await typedPoint(page,0,0);await page.locator('#sketch-size').fill('10');await page.locator('#sketch-enter').click();await finish(page);
 await page.getByRole('button',{name:'Extrude',exact:true}).click();assert.match(await page.locator('#extrude-error').innerText(),/no closed profile.*open or construction/i);assert.equal(await page.locator('#extrude-panel').getAttribute('data-pick'),'none');await page.keyboard.press('Escape');await page.locator('#extrude-panel').waitFor({state:'hidden'});
 await fresh(page);
 // A three-point arc plus a closing line is an exact OCCT profile, including a hole.
 await create(page);await page.getByRole('button',{name:'3-point arc',exact:true}).click();await typedPoint(page,0,0);await typedPoint(page,5,5);await typedPoint(page,10,0);
 await page.getByRole('button',{name:'Line',exact:true}).click();await typedPoint(page,10,0);await page.locator('#sketch-size').fill('10');await page.locator('#sketch-second').fill('180');await page.locator('#sketch-enter').click();
 await page.getByRole('button',{name:'Circle',exact:true}).click();await typedPoint(page,5,2);await page.locator('#sketch-size').fill('1');await page.locator('#sketch-enter').click();await finish(page);
 await extrude(page,'XY',[5,1],4);await volume(page,(Math.PI*25/2-Math.PI*.25)*4);await fresh(page);
 // Constraint pairings through real entity and point selection.
 await create(page);await page.getByRole('button',{name:'Line',exact:true}).click();await typedPoint(page,0,0);await page.locator('#sketch-size').fill('15');await page.locator('#sketch-second').fill('0');await page.locator('#sketch-enter').click();
 await page.getByRole('button',{name:'Line',exact:true}).click();await typedPoint(page,0,10);await page.locator('#sketch-size').fill('12');await page.locator('#sketch-second').fill('15');await page.locator('#sketch-enter').click();
 await page.getByRole('button',{name:'Select',exact:true}).last().click();
 const pair=async()=>{
  const s=await draft(page);
  for(const [i,e]of s.entities.entries()){
   const a=s.points.find(p=>p.id===e.a),b=s.points.find(p=>p.id===e.b);
   if(i)await page.keyboard.down('Shift');await click(page,'XY',[(a.u+b.u)/2,(a.v+b.v)/2]);if(i)await page.keyboard.up('Shift');
  }
 };
 await pair();await page.getByRole('button',{name:'Parallel',exact:true}).click();assert.ok((await draft(page)).constraints.some(c=>c.type==='parallel'));
 await page.getByRole('button',{name:'Equal',exact:true}).click();assert.ok((await draft(page)).constraints.some(c=>c.type==='equal'));
 const validPair=await draft(page);await page.getByRole('button',{name:'Perpendicular',exact:true}).click();assert.match(await page.locator('#sketch-error').innerText(),/conflict|contradict/i);assert.deepEqual(await draft(page),validPair);
 await page.locator('#sketch-undo').click();await page.locator('#sketch-undo').click();await pair();await page.getByRole('button',{name:'Perpendicular',exact:true}).click();assert.ok((await draft(page)).constraints.some(c=>c.type==='perpendicular'));
 await page.locator('#sketch-undo').click();const separate=await draft(page);
 const ids=[separate.entities[0].b,separate.entities[1].a];await page.locator(`[data-point="${ids[0]}"]`).click();await page.keyboard.down('Shift');await page.locator(`[data-point="${ids[1]}"]`).click();await page.keyboard.up('Shift');
 await page.getByRole('button',{name:'Coincident',exact:true}).click();assert.ok((await draft(page)).constraints.some(c=>c.type==='coincident'));
 await page.locator('#sketch-cancel').click();await page.locator('#sketch-discard-ok').click();
 // Tilted planar-face support: use the existing primitive/Move UI, never injected document state.
 await page.getByRole('button',{name:'Create Box',exact:true}).click();await originPlane(page, 'XY').click();
 await click(page,'XY',[0,0]);await click(page,'XY',[40,40]);await page.keyboard.press('Enter');await ready(page);
 await page.locator('.body-row').click();await page.keyboard.press('m');await page.getByLabel('X Angle',{exact:true}).fill('30');await ready(page);await page.keyboard.press('Enter');await ready(page);
 // Locate a visible tilted top face using projected world coordinates.
 const top=await point(page,'XY',[20,7.5,23.3253175]);
 // Use accurate transformed top-centre: rotate [20,20,25] about [20,20,12.5].
 const project=await createProjector(page);const pick=project([20,13.75,23.325317547]);await page.mouse.click(pick.x,pick.y);
 await page.getByRole('button',{name:'Create Sketch',exact:true}).click();await page.locator('#sketch-panel[data-phase="draw"]').waitFor();
 const tilted=await draft(page);assert.ok(tilted.placement.frame,'moved face is a fixed tilted frame');
 const frame=tilted.placement.frame;
 const centre=toPlaneCoordinates(frame,[20,13.75,23.325317547]);
 const cameraTarget=JSON.parse(await page.locator('canvas').getAttribute('data-camera'))[1];
 [20,13.75,23.325317547].forEach((v,i)=>close(cameraTarget[i],v,.001));
 const origin=await point(page,frame,centre),right=await point(page,frame,[centre[0]+10,centre[1]]),up=await point(page,frame,[centre[0],centre[1]+10]);
 assert.ok(right.x>origin.x&&Math.abs(right.y-origin.y)<.01);assert.ok(up.y<origin.y&&Math.abs(up.x-origin.x)<.01);
 await drawRect(page,frame,[centre[0]-3,centre[1]-3],[centre[0]+3,centre[1]+3]);
 await exerciseTiltedHandles(page,frame,centre);
 await page.screenshot({path:`.cache/${mode}-sketch-palette.png`});
 await finish(page);await extrude(page,frame,centre,4);await volume(page,40000+144);
 await page.screenshot({path:`.cache/${mode}-tilted-sketch.png`});
 // A subsequent face pick owns Extrude, even after a sketch profile was selected.
 await click(page,frame,centre);
 const facePick=(await createProjector(page))([32,13.75,23.325317547]);await page.mouse.click(facePick.x,facePick.y);
 await page.keyboard.press('e');assert.equal(await page.locator('#extrude-panel').isVisible(),true,'face selection supersedes an earlier profile selection');assert.equal(await page.locator('#extrude-panel').getAttribute('data-pick'),'faces');await page.keyboard.press('Escape');
 // Finished sketch fills/strokes must yield to another command's footprint picking.
 await fresh(page);await create(page);await drawRect(page,'XY',[0,0],[20,10]);await finish(page);
 await page.getByRole('button',{name:'Create Box',exact:true}).click();await originPlane(page, 'XY').click();
 await click(page,'XY',[5,5]);assert.equal(await page.locator('#status').getAttribute('data-tool'),'size','finished sketch overlays yield to primitive pointer ownership');
 await click(page,'XY',[15,15]);await page.keyboard.press('Enter');await ready(page);await volume(page,2500);

 console.log(`${mode}: sketch pointer/typed drawing, dimensions/conflict, drag/history, visibility, holes, downstream edits, tilted frame PASS`);
}
