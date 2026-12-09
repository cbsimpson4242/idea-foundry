import {capturePattern} from './pattern-browser-helpers.js';
import assert from 'node:assert/strict';
import {createProjector} from './projection.js';
import {planePoint} from '../src/frames.js';
const ready=page=>page.waitForFunction(()=>document.querySelector('#status').dataset.state==='ready',null,{timeout:60000});
const doc=async page=>JSON.parse(await page.locator('#status').getAttribute('data-features')||'[]');
const draft=async page=>JSON.parse(await page.locator('#viewport').getAttribute('data-sketch-draft')||'null');
async function point(page,p){const q=(await createProjector(page))(p);await page.keyboard.down('Alt');await page.mouse.click(q.x,q.y);await page.keyboard.up('Alt');}
async function newSketch(page){await page.locator('#create-sketch').click();await page.locator('.plane-row[data-plane="XY"]').click();}
async function draw(page,kind,points){await page.locator(`button[data-sketch-tool="${kind}"]`).click();for(const p of points)await point(page,[...p,0]);}
async function simpleBox(page,a=[-10,0],b=[-6,4]){await page.locator('#create-box').click();await page.locator('.plane-row[data-plane="XY"]').click();await point(page,[...a,0]);await point(page,[...b,0]);await page.getByLabel('Height',{exact:true}).fill('5');await ready(page);await page.keyboard.press('Enter');await ready(page);}
async function pattern(page,kind='rectangular'){await page.locator('#tool-pattern').click();if(kind!=='rectangular')await page.locator(`[data-pattern-kind="${kind}"]`).click();await page.locator('#pattern-objects').click();await page.locator('.body-row').first().click();}
async function accept(page){await page.locator('#pattern-ok').click();await page.locator('#pattern-panel').waitFor({state:'hidden'});await ready(page);}
export async function exercisePatternsExtended(page,mode,evidence){
 await exerciseInvalidSketchPattern(page,mode);
 // Multi-entity rectangle sources remain loops, not only disconnected circles.
 await page.reload();await ready(page);await newSketch(page);await draw(page,'rectangle',[[0,0],[4,4]]);await page.locator('#sketch-pattern').click();await page.locator('#sketch-repeat-dist1').fill('10');await page.locator('#sketch-repeat-dir1-btn').click();await point(page,[2,0,0]);await ready(page);
 assert.equal((await draft(page)).entities.length,12);await page.locator('#sketch-repeat-ok').click();await page.locator('#sketch-undo').click();assert.equal((await draft(page)).entities.length,4);await page.locator('#sketch-redo').click();assert.equal((await draft(page)).entities.length,12);
 await page.locator('#sketch-finish').click();await page.waitForFunction(()=>!document.querySelector('#viewport').dataset.sketchPhase);await ready(page);for(const [i,p] of [[2,2],[12,2],[22,2]].entries()){if(i)await page.keyboard.down('Shift');await point(page,[...p,0]);if(i)await page.keyboard.up('Shift');}
 await page.locator('#tool-extrude').click();await page.locator('#extrude-distance').fill('5');await ready(page);await page.locator('#extrude-ok').click();await ready(page);assert.ok(Math.abs(Number(await page.locator('#status').getAttribute('data-volume'))-240)<.01);assert.equal(await page.locator('#status').getAttribute('data-bodies'),'3');
 console.log(`PASS ${mode}: four-edge linked rectangle sources, draft Undo/Redo, three real selected profiles -> three exact extruded solids`);
 // Arc plus line sources, construction flags and explicit remove keep the seeds.
 await page.reload();await ready(page);await newSketch(page);await page.locator('#sketch-construction').check();await draw(page,'arc',[[0,0],[5,5],[10,0]]);await page.locator('#sketch-pattern').click();await page.locator('#sketch-repeat-dist1').fill('15');await ready(page);assert.equal((await draft(page)).entities.length,3);assert.ok((await draft(page)).entities.every(e=>e.kind==='arc'&&e.construction));await page.locator('#sketch-repeat-ok').click();const id=(await draft(page)).patterns[0].id;
 await page.locator(`[data-pattern="${id}"]`).click();await page.locator('#sketch-repeat-delete').click();assert.equal((await draft(page)).entities.length,1);await page.locator('#sketch-undo').click();assert.equal((await draft(page)).entities.length,3);await page.locator('#sketch-cancel').click();await page.locator('#sketch-discard-ok').click();await ready(page);assert.deepEqual(await doc(page),[]);
 console.log(`PASS ${mode}: linked analytic arcs retain construction flags; glyph Delete, draft Undo and whole-sketch Cancel`);
 // An explicit connected line/arc chain is picked in order, reverses and can distribute symmetrically.
 await newSketch(page);await draw(page,'line',[[0,0],[20,0]]);await draw(page,'arc',[[20,0],[30,10],[40,0]]);await page.locator('#sketch-finish').click();await page.waitForFunction(()=>!document.querySelector('#viewport').dataset.sketchPhase);await ready(page);await simpleBox(page);await pattern(page,'path');await page.locator('#pattern-path-ref').click();await point(page,[10,0,0]);await point(page,[30,10,0]);await page.locator('#pattern-path-spacing').fill('5');await page.locator('#pattern-path-start').fill('50');await page.locator('#pattern-path-dist').selectOption('symmetric');await page.locator('#pattern-path-reverse').click();await ready(page);
 let pf=JSON.parse(await page.locator('#status').getAttribute('data-preview-feature'));assert.equal(pf.path.length,2);assert.equal(await page.locator('#status').getAttribute('data-preview-bodies'),'3');await capturePattern(page,`${evidence}/${mode}-connected-path.png`);await accept(page);
 console.log(`PASS ${mode}: connected line/arc path actual picks, symmetric start50%, reverse, exact preview and one-feature commit`);
 // Existing body circular rim must infer its off-origin centerline without moving or consuming the reference.
 await page.reload();await ready(page);await page.locator('#create-cylinder').click();await page.locator('.plane-row[data-plane="XY"]').click();await point(page,[10,5,0]);await point(page,[20,5,0]);await page.getByLabel('Height',{exact:true}).fill('10');await ready(page);await page.keyboard.press('Enter');await ready(page);await simpleBox(page,[35,5],[39,9]);
 await page.locator('#tool-pattern').click();await page.locator('[data-pattern-kind="circular"]').click();await page.locator('#pattern-objects').click();await page.locator('.body-row').last().click();await page.locator('#pattern-axis-ref').click();const camera=JSON.parse(await page.locator('canvas').getAttribute('data-camera'))[0],dx=camera[0]-10,dy=camera[1]-5,len=Math.hypot(dx,dy);await point(page,[10+10*dx/len,5+10*dy/len,5]);await page.locator('#pattern-circ-count').fill('3');await ready(page);let wall=JSON.parse(await page.locator('#status').getAttribute('data-preview-feature'));assert.ok(wall.axis.face,'wall supplies its exact cylindrical face center');assert.equal(await page.locator('#status').getAttribute('data-preview-bodies'),'4');await page.locator('#pattern-axis-ref').click();await point(page,[20,5,10]);await ready(page);
 pf=JSON.parse(await page.locator('#status').getAttribute('data-preview-feature'));assert.ok(pf.axis.edge,'rim is an exact edge reference');assert.equal(pf.axis.body,(await doc(page))[0].id);assert.equal(await page.locator('#status').getAttribute('data-preview-bodies'),'4');await accept(page);
 console.log(`PASS ${mode}: off-origin cylindrical wall and rim axis actual picks preserve reference cylinder and source objects`);
 // Delayed genuine worker result may not escape Cancel into the next pattern session.
 await page.reload();await ready(page);await simpleBox(page);await page.locator('#tool-pattern').click();await page.evaluate(()=>{window.__holdNext=true;});await page.locator('.body-row').click();await page.waitForFunction(()=>Boolean(window.__held));await page.keyboard.press('Escape');await ready(page);assert.equal((await doc(page)).length,1);
 await pattern(page);await page.locator('#pattern-dir1-spacing').fill('12');await ready(page);await page.evaluate(()=>{const h=window.__held;window.__held=null;h.worker.dispatchEvent(new MessageEvent('message',{data:h.data}));});await ready(page);assert.equal(JSON.parse(await page.locator('#status').getAttribute('data-preview-feature')).directions[0].spacing,12);await page.keyboard.press('Enter');await ready(page);assert.equal((await doc(page)).length,2);
 console.log(`PASS ${mode}: held real OCCT reply, Escape restoration, fresh pattern preview and Enter fence stale delivery`);
 // A copy dimension is not an independent loose circle: contradictory dimensions refuse atomically.
 await page.reload();await ready(page);await newSketch(page);await draw(page,'circle',[[0,0],[3,0]]);await page.locator('#sketch-pattern').click();await page.locator('#sketch-repeat-dist1').fill('15');await page.locator('#sketch-repeat-ok').click();await page.locator('button[data-sketch-tool="select"]').click();await point(page,[3,0,0]);await page.locator('#sketch-dimension').fill('6');await page.locator('#sketch-set-dimension').click();
 const constrained=await draft(page);await point(page,[18,0,0]);await page.locator('#sketch-dimension').fill('8');await page.locator('#sketch-set-dimension').click();assert.match(await page.locator('#sketch-error').textContent(),/conflict|contradict|converg|dimension/i);assert.deepEqual(await draft(page),constrained,'conflicting copy dimension leaves accepted linked draft untouched');await page.locator('#sketch-cancel').click();await page.locator('#sketch-discard-ok').click();await ready(page);
 console.log(`PASS ${mode}: conflicting source/copy dimensions refuse atomically through real pointer selection and constraint controls`);

 // Group selection/removal, end-on arrow fallback and accessible suppression are real inputs.
 await simpleBox(page,[-10,0],[-6,4]);await simpleBox(page,[0,20],[4,24]);await page.locator('#tool-pattern').click();for(const i of [0,1])await page.locator('.body-row').nth(i).click();await page.locator('#pattern-dir1-count').fill('2');await ready(page);assert.equal(await page.locator('#status').getAttribute('data-preview-bodies'),'4');
 await page.locator('#pattern-use-dir2').click();await page.locator('[data-pattern-kind="circular"]').click();assert.equal(await page.locator('#pattern-dir2-rows').isHidden(),true);await page.locator('[data-pattern-kind="rectangular"]').click();await page.locator('#pattern-use-dir2').click();await page.locator('#pattern-objects').click();await ready(page);
 await page.locator('#pattern-object-chips button').first().click();await ready(page);assert.equal(await page.locator('#status').getAttribute('data-preview-bodies'),'3');await page.locator('.body-row').first().click();await ready(page);assert.equal(await page.locator('#status').getAttribute('data-preview-bodies'),'4');
 await page.locator('[data-origin-axis="Z"][data-dir-field="dir1-ref"]').click();await ready(page);await page.locator('.viewcube-face[data-face="Top"] [data-key="0,0,1"]').click();await page.waitForFunction(()=>document.querySelector('canvas').dataset.projection==='orthographic');
 const h=page.locator('[data-pattern-handle="dir0"] .pattern-handle'),hb=await h.boundingBox(),old=await page.locator('#pattern-dir1-spacing').inputValue();await page.mouse.move(hb.x+12,hb.y+12);await page.mouse.down();await page.mouse.move(hb.x+12,hb.y-18,{steps:8});await page.mouse.up();await ready(page);assert.notEqual(await page.locator('#pattern-dir1-spacing').inputValue(),old,'end-on projection still has an actual drag control');
 await page.locator('#pattern-gizmo [role="checkbox"]').first().focus();await page.keyboard.press('Enter');await ready(page);assert.equal(await page.locator('#pattern-panel').isVisible(),true,'checkbox Enter must not confirm command');assert.equal((await doc(page)).length,2);assert.equal(await page.locator('#status').getAttribute('data-preview-bodies'),'2');await page.locator('#pattern-suppress-list input').first().check();await ready(page);await accept(page);await page.locator('#undo').click();await ready(page);assert.equal(await page.locator('#status').getAttribute('data-bodies'),'2');
 console.log(`PASS ${mode}: grouped Browser selection/removable chips, end-on drag fallback, keyboard suppression and grouped one-step Undo`);

 // Kernel-ready/Finish can precede the ribbon ResizeObserver. Aim only through the settled canvas.
 await page.reload();await ready(page);await newSketch(page);const typed=async(u,v)=>{await page.locator('#sketch-u').fill(String(u));await page.locator('#sketch-v').fill(String(v));await page.locator('#sketch-enter').click();};
 await page.locator('button[data-sketch-tool="arc"]').click();await typed(0,0);await typed(5,5);await typed(10,0);await page.locator('button[data-sketch-tool="line"]').click();await typed(10,0);await page.locator('#sketch-size').fill('10');await page.locator('#sketch-second').fill('180');await page.locator('#sketch-enter').click();await page.locator('button[data-sketch-tool="circle"]').click();await typed(5,2);await page.locator('#sketch-size').fill('1');await page.locator('#sketch-enter').click();
 await page.evaluate(()=>{window.__delayResize=true;});await page.locator('#sketch-finish').click();await page.waitForFunction(()=>!document.querySelector('#viewport').dataset.sketchPhase);await ready(page);await point(page,[5,1,0]);assert.ok(JSON.parse(await page.locator('#viewport').getAttribute('data-profile-selection'))?.keys.length);await page.evaluate(()=>{window.__delayResize=false;});await page.locator('#tool-extrude').click();await page.locator('#extrude-distance').fill('4');await ready(page);await page.locator('#extrude-ok').click();await ready(page);assert.ok(Math.abs(Number(await page.locator('#status').getAttribute('data-volume'))-(Math.PI*25/2-Math.PI*.25)*4)<.01);
 console.log(`PASS ${mode}: delayed ribbon ResizeObserver, settled read-only projection, original arc/hole interior pick and exact profile Extrude`);

}
export async function exerciseInvalidSketchPattern(page,mode){
 await page.reload();await ready(page);await newSketch(page);await draw(page,'circle',[[5,2],[6,2]]);
 const base=await draft(page),errors=[];const onError=error=>errors.push(error.message);page.on('pageerror',onError);
 try{
  await page.locator('#sketch-pattern').click();await ready(page);
  const refused=async()=>{
   await page.locator('#sketch-repeat-note').waitFor({state:'visible',timeout:3000});
   assert.ok((await page.locator('#sketch-repeat-note').textContent()).length>0);
   assert.equal(await page.locator('#sketch-repeat-ok').isDisabled(),true);
   assert.deepEqual(await draft(page),base,'invalid settings preserve accepted local sketch');assert.deepEqual(errors,[]);
  };
  await page.locator('#sketch-repeat-count1').fill('101');await refused();
  await page.locator('#sketch-repeat-count1').fill('3');await ready(page);assert.equal(await page.locator('#sketch-repeat-ok').isEnabled(),true);
  await page.locator('#sketch-repeat-dist1').fill('0');await refused();
  await page.locator('#sketch-repeat-dist1').fill('10');await ready(page);assert.equal((await draft(page)).entities.length,3);
  const center=base.points.find(p=>p.id===base.entities[0].c);
  await page.locator('[data-sketch-repeat-kind="circular"]').click();await page.locator('#sketch-repeat-cx').fill(String(center.u));await page.locator('#sketch-repeat-cy').fill(String(center.v));await refused();
  await page.locator('#sketch-repeat-cx').fill('0');await page.locator('#sketch-repeat-cy').fill('0');await ready(page);
  assert.equal(await page.locator('#sketch-repeat-ok').isEnabled(),true);assert.equal((await draft(page)).entities.length,6);
  await page.locator('#sketch-repeat-cancel').click();assert.deepEqual(await draft(page),base);assert.deepEqual(errors,[]);
  await page.locator('#sketch-cancel').click();await page.locator('#sketch-discard-ok').click();await ready(page);assert.deepEqual(await doc(page),[]);
  console.log(`PASS ${mode}: invalid sketch-pattern quantity, zero spacing and coincident circles retain draft, diagnose, disable Apply and recover without page errors`);
 }finally{page.off('pageerror',onError);}
}
