import {capturePattern} from './pattern-browser-helpers.js';
import assert from 'node:assert/strict';
import {createProjector} from './projection.js';
import {planePoint} from '../src/frames.js';
import {field,pickPlane,pointerTo,expectTool} from './box-tool-browser.js';
const ready=page=>page.waitForFunction(()=>document.querySelector('#status').dataset.state==='ready',null,{timeout:60000});
const doc=async page=>JSON.parse(await page.locator('#status').getAttribute('data-features')||'[]');
const dataset=async(page,key)=>Number(await page.locator('#status').getAttribute('data-'+key));
async function fresh(page){await page.reload();await ready(page);}
async function point(page,world){const q=(await createProjector(page))(world);await page.keyboard.down('Alt');await page.mouse.click(q.x,q.y);await page.keyboard.up('Alt');}
async function box(page,a=[0,0],b=[10,10],h=10,operation='new'){
 await page.locator('#create-box').click();await page.locator('.plane-row[data-plane="XY"]').click();for(const p of [a,[a[0]+5,a[1]+5]]){const q=await pointerTo(page,'XY',p);await page.keyboard.down('Alt');await page.mouse.click(q.x,q.y);await page.keyboard.up('Alt');}await expectTool(page,'edit');await field(page,'Length').fill(String(b[0]-a[0]));await field(page,'Width').fill(String(b[1]-a[1]));await field(page,'Height').fill(String(h));await page.locator('#panel-operation').selectOption(operation);await ready(page);await page.keyboard.press('Enter');await ready(page);
}
async function start(page,kind='rectangular',objectType='bodies'){
 await page.locator('#tool-pattern').click();await page.locator('#pattern-panel').waitFor({state:'visible'});if(kind!=='rectangular')await page.locator(`[data-pattern-kind="${kind}"]`).click();if(objectType!=='bodies')await page.locator('#pattern-object-type').selectOption(objectType);
}
async function sketchEntity(page,kind,points,plane='XY'){
 await page.locator('#create-sketch').click();await page.locator('.plane-row[data-plane="XY"]').click();await page.locator(`button[data-sketch-tool="${kind}"]`).click();for(const p of points)await point(page,planePoint(plane,...p));
 await page.locator('#sketch-finish').click();await page.waitForFunction(()=>!document.querySelector('#viewport').dataset.sketchPhase);await ready(page);return (await doc(page)).at(-1);
}
async function finishPattern(page){await page.locator('#pattern-ok').click();await page.locator('#pattern-panel').waitFor({state:'hidden'});await ready(page);}
async function drag(page,selector,delta=[40,0]){const e=page.locator(selector).first();await e.waitFor({state:'visible'});const b=await e.locator('.pattern-handle').boundingBox(),camera=await page.locator('canvas').getAttribute('data-camera');const value=await e.getAttribute('aria-valuenow'),vec=JSON.parse(await e.getAttribute('data-pattern-vector')),len=Math.hypot(vec.x,vec.y),sign=(await e.getAttribute('data-pattern-handle')).toLowerCase().includes('angle')?-1:1;delta=[sign*30*vec.x/len,sign*30*vec.y/len];await page.mouse.move(b.x+12,b.y+12);await page.mouse.down();assert.equal(await e.getAttribute('aria-valuenow'),value,'press does not jump');await page.mouse.move(b.x+12+delta[0],b.y+12+delta[1],{steps:8});await page.mouse.up();assert.equal(await page.locator('canvas').getAttribute('data-camera'),camera,'handle owns pointer, not camera');await ready(page);assert.notEqual(await e.getAttribute('aria-valuenow'),value,'real handle changes parameter');}
export async function exercisePatterns(page,mode,evidence){
 if(!process.env.PATTERN_SKETCH_ONLY){
 await fresh(page);await box(page);assert.equal(await dataset(page,'bodies'),1);
 await start(page);await page.locator('.body-row').first().click();await ready(page);assert.equal(await dataset(page,'preview-bodies'),3);
 const v=await page.locator('#pattern-dir1-spacing').inputValue();await drag(page,'[data-pattern-handle="dir0"]',[45,-20]);assert.notEqual(await page.locator('#pattern-dir1-spacing').inputValue(),v,'drag synchronizes distance');
 await page.locator('#pattern-dir1-spacing').fill('25');await ready(page);
 await page.locator('#pattern-dir1-mode').selectOption('extent');await page.locator('#pattern-dir1-dist').selectOption('symmetric');await ready(page);await page.locator('#pattern-dir1-dist').selectOption('one-direction');await page.locator('#pattern-dir1-mode').selectOption('spacing');await page.locator('#pattern-use-dir2').click();await page.locator('#pattern-dir2-count').fill('2');await page.locator('#pattern-dir2-spacing').fill('30');await ready(page);assert.equal(await dataset(page,'preview-bodies'),6);
 await page.locator('#pattern-suppress-list input').first().uncheck();await ready(page);assert.equal(await dataset(page,'preview-bodies'),5);
 await capturePattern(page,`${evidence}/${mode}-rectangular.png`);await page.locator('#pattern-ok').click();await ready(page);assert.equal((await doc(page)).length,2);assert.equal(await dataset(page,'bodies'),5);
 await page.locator('#undo').click();await ready(page);assert.equal(await dataset(page,'bodies'),1);await page.locator('#redo').click();await ready(page);assert.equal(await dataset(page,'bodies'),5);
 await page.locator('.timeline-feature').last().dblclick();await page.locator('#pattern-dir1-spacing').fill('35');await ready(page);await page.keyboard.press('Escape');await ready(page);assert.equal((await doc(page)).at(-1).directions[0].spacing,25);
 await page.locator('.timeline-feature').first().dblclick();await field(page,'Height').fill('12');await ready(page);assert.ok(Math.abs(await dataset(page,'preview-volume')-6000)<.01);await page.keyboard.press('Enter');await ready(page);assert.equal(await dataset(page,'bodies'),5);
 console.log(`PASS ${mode}: rectangular Bodies real OCCT, Browser picks, typed/drag, independent direction2, suppression, one-step Undo/Redo, timeline Cancel`);
 // Circular Bodies: off-origin seed, origin axis, angular drag and canvas suppression.
 await fresh(page);await box(page,[20,0],[24,4]);await start(page,'circular');await page.locator('#pattern-objects').click();await page.locator('.body-row').first().click();await page.locator('#pattern-circ-count').fill('4');await ready(page);
 await page.locator('#pattern-circ-sweep').selectOption('partial');await page.locator('#pattern-circ-angle').fill('-180');await page.locator('#pattern-circ-dist').selectOption('symmetric');await ready(page);assert.equal(await dataset(page,'preview-bodies'),4);await page.locator('#pattern-circ-dist').selectOption('one-direction');await page.locator('#pattern-circ-sweep').selectOption('full');await ready(page);assert.equal(await dataset(page,'preview-bodies'),4);await drag(page,'[data-pattern-handle="angle"]',[0,-20]);await page.locator('#pattern-circ-angle').fill('360');await ready(page);
 const inst=page.locator('#pattern-gizmo [role="checkbox"]').first();await inst.click();await ready(page);assert.equal(await dataset(page,'preview-bodies'),3);await inst.click();await ready(page);assert.equal(await dataset(page,'preview-bodies'),4);
 await capturePattern(page,`${evidence}/${mode}-circular.png`);await finishPattern(page);assert.equal((await doc(page)).at(-1).kind,'circular');
 console.log(`PASS ${mode}: circular Bodies typed/angle drag, actual canvas suppression and OCCT copies`);
 // Exact curved sketch reference for body Pattern on Path; source offset retained.
 await fresh(page);const path=await sketchEntity(page,'circle',[[10,5],[50,5]]);await box(page,[55,5],[59,9]);await start(page,'path');await page.locator('#pattern-objects').click();await page.locator('.body-row').first().click();await page.locator('#pattern-path-ref').click();
 await point(page,[10,45,0]);await page.locator('#pattern-path-count').fill('3');await page.locator('#pattern-path-start').fill('10');await page.locator('#pattern-path-spacing').fill('20');await ready(page);
 await page.locator('#pattern-path-start-mode').selectOption('offset');await ready(page);assert.equal(JSON.parse(await page.locator('#status').getAttribute('data-preview-feature')).startOffset,10);await page.locator('#pattern-path-start-mode').selectOption('percent');await ready(page);assert.equal(await dataset(page,'preview-bodies'),3);assert.equal(JSON.parse(await page.locator('#status').getAttribute('data-preview-feature')).path[0].sketch,path.id);
 await drag(page,'[data-pattern-handle="path"]',[20,-20]);await page.locator('#pattern-path-spacing').fill('20');await page.locator('#pattern-path-mode').selectOption('extent');await page.locator('#pattern-path-orientation').selectOption('path');await page.locator('#pattern-path-reverse').click();await ready(page);assert.equal(await dataset(page,'preview-bodies'),3);
 await capturePattern(page,`${evidence}/${mode}-path.png`);await finishPattern(page);assert.equal((await doc(page)).at(-1).startPercent,10);const pathRecipe=(await doc(page)).at(-1);await page.locator('.timeline-feature').last().dblclick();assert.equal(await page.locator('#pattern-path-start').inputValue(),'10');await page.locator('#pattern-path-start').fill('20');await ready(page);await page.keyboard.press('Escape');await ready(page);assert.deepEqual((await doc(page)).at(-1),pathRecipe);await page.locator('.timeline-feature').last().dblclick();await page.locator('#pattern-path-spacing').fill('24');await ready(page);await page.keyboard.press('Enter');await ready(page);assert.equal((await doc(page)).length,3);await page.locator('#undo').click();await ready(page);assert.equal((await doc(page)).at(-1).spacing,20);await page.locator('#redo').click();await ready(page);
 const oldBounds=await page.locator('#status').getAttribute('data-body-bounds');await page.locator('.timeline-feature').first().dblclick();await page.locator('button[data-sketch-tool="select"]').click();await point(page,[50,5,0]);await page.locator('#sketch-dimension').fill('90');await page.locator('#sketch-set-dimension').click();await page.locator('#sketch-finish').click();await page.waitForFunction(()=>!document.querySelector('#viewport').dataset.sketchPhase);await ready(page);assert.notEqual(await page.locator('#status').getAttribute('data-body-bounds'),oldBounds,'path source edit repositions instances');
 console.log(`PASS ${mode}: curved off-origin sketch path picking, Bodies, arc-length OCCT preview, start percentage, extent/orientation/reversal and drag`);
 // Each feature mode must remove MORE stock, not duplicate the already-cut stock.
 for(const operation of ['cut','join'])for(const kind of ['rectangular','circular','path']){
  await fresh(page);let pathSketch=null;if(kind==='path')pathSketch=await sketchEntity(page,'line',[[0,0],[40,0]]);
  await box(page,[-40,-40],[100,100],operation==='cut'?10:5);await page.locator('#fit').count().catch(()=>0);await page.getByRole('button',{name:'Fit view'}).click();
  await box(page,[10,10],[14,14],10,operation);const before=await dataset(page,'volume'),base=(await doc(page)).length;assert.ok(before>0);
  await start(page,kind,'features');await page.locator('.timeline-feature').nth(base-1).click();
  if(kind==='circular')await page.locator('#pattern-circ-count').fill('4');
  if(kind==='path'){await page.locator('#pattern-path-ref').click();await point(page,[30,0,0]);await page.locator('#pattern-path-spacing').fill('10');}
  await ready(page);const copies=kind==='circular'?3:2;assert.ok(Math.abs(await dataset(page,'preview-volume')-(before+(operation==='cut'?-1:1)*copies*(operation==='cut'?160:80)))<.01,`${kind} repeats actual ${operation} tool`);
  assert.equal(await dataset(page,'preview-bodies'),1);await capturePattern(page,`${evidence}/${mode}-${kind}-features-${operation}.png`);await finishPattern(page);assert.equal((await doc(page)).length,base+1);
  await page.locator('#undo').click();await ready(page);assert.ok(Math.abs(await dataset(page,'volume')-before)<.01);await page.locator('#redo').click();await ready(page);
  const acceptedVolume=await dataset(page,'volume');await page.locator('.timeline-feature').nth(base-1).dblclick();await field(page,'Height').fill(operation==='cut'?'8':'12');await ready(page);await page.keyboard.press('Enter');await ready(page);assert.ok(Math.abs(await dataset(page,'volume')-acceptedVolume-32*(copies+1))<.01,'source tool edit propagates through every repeated operation');
  console.log(`PASS ${mode}: ${kind} Features timeline picking repeats actual ${operation}, one feature and one-step Undo/Redo`);
 }

 }
 // Linked sketch recipes, preview-only nested session and exact downstream profiles.
 for(const kind of ['rectangular','circular']){
  await fresh(page);await page.locator('#create-sketch').click();await page.locator('.plane-row[data-plane="XY"]').click();
  await page.locator('button[data-sketch-tool="circle"]').click();await point(page,[20,0,0]);await point(page,[23,0,0]);await page.locator('#sketch-pattern').click();await page.locator('#sketch-pattern-panel').waitFor({state:'visible'});
  if(kind==='circular')await page.locator('[data-sketch-repeat-kind="circular"]').click();
  if(kind==='rectangular'){await page.locator('#sketch-repeat-count1').fill('3');await page.locator('#sketch-repeat-dist1').fill('15');}
  else {await page.locator('#sketch-repeat-circ-count').fill('4');await page.locator('#sketch-repeat-center-btn').click();await point(page,[5,0,0]);}
  await ready(page);
  if(kind==='rectangular'){
   await page.locator('#sketch-repeat-use-dir2').click();await page.locator('#sketch-repeat-count2').fill('2');await page.locator('#sketch-repeat-dist2').fill('12');await page.locator('#sketch-repeat-mode1').selectOption('extent');await ready(page);assert.equal(JSON.parse(await page.locator('#viewport').getAttribute('data-sketch-draft')).entities.length,6);
   await drag(page,'#sketch-repeat-handles [data-pattern-handle="dist2"]');await page.locator('#sketch-repeat-dist2').fill('12');await page.locator('#sketch-repeat-sym1').check();await ready(page);assert.equal(JSON.parse(await page.locator('#viewport').getAttribute('data-sketch-draft')).entities.length,10,'explicit per-side sketch symmetric quantity');await page.locator('#sketch-repeat-sym1').uncheck();
   await capturePattern(page,`${evidence}/${mode}-sketch-two-directions.png`);await page.locator('[data-sketch-repeat-kind="circular"]').click();assert.equal(await page.locator('#sketch-repeat-dir2-rows').isHidden(),true);await page.locator('[data-sketch-repeat-kind="rectangular"]').click();await page.locator('#sketch-repeat-mode1').selectOption('spacing');await page.locator('#sketch-repeat-use-dir2').click();
  }else{
   await page.locator('#sketch-repeat-sweep').selectOption('angle');await page.locator('#sketch-repeat-circ-angle').fill('90');await page.locator('#sketch-repeat-circ-sym').check();await ready(page);assert.equal(JSON.parse(await page.locator('#viewport').getAttribute('data-sketch-draft')).entities.length,7);await page.locator('#sketch-repeat-circ-sym').uncheck();await page.locator('#sketch-repeat-sweep').selectOption('full');
  }
  await ready(page);const before=await page.locator('#viewport').getAttribute('data-sketch-draft');assert.equal(JSON.parse(before).entities.length,kind==='rectangular'?3:4,'live linked materialized preview');
  await drag(page,kind==='rectangular'?'#sketch-repeat-handles [data-pattern-handle="dist1"]':'#sketch-repeat-handles [data-pattern-handle="circAngle"]',[25,-15]);
  if(kind==='rectangular')await page.locator('#sketch-repeat-dist1').fill('15');else await page.locator('#sketch-repeat-circ-angle').fill('360');await ready(page);
  await page.locator('#sketch-repeat-suppress-list input').first().uncheck();await ready(page);assert.equal(JSON.parse(await page.locator('#viewport').getAttribute('data-sketch-draft')).entities.length,kind==='rectangular'?2:3);
  await capturePattern(page,`${evidence}/${mode}-sketch-${kind}.png`);await page.locator('#sketch-repeat-ok').click();
  const accepted=JSON.parse(await page.locator('#viewport').getAttribute('data-sketch-draft'));assert.equal(accepted.patterns.length,1);const recipe=accepted.patterns[0];
  await page.locator(`[data-pattern="${recipe.id}"]`).click();await page.locator('#sketch-pattern-panel').waitFor({state:'visible'});
  await page.locator(kind==='rectangular'?'#sketch-repeat-dist1':'#sketch-repeat-circ-angle').fill(kind==='rectangular'?'20':'180');await ready(page);await page.keyboard.press('Escape');
  assert.deepEqual(JSON.parse(await page.locator('#viewport').getAttribute('data-sketch-draft')).patterns[0],recipe,'Escape restores nested edit');
  await page.locator('#sketch-finish').click();await page.waitForFunction(()=>!document.querySelector('#viewport').dataset.sketchPhase);await ready(page);assert.equal((await doc(page)).length,1);
  await point(page,[20,0,0]);await page.locator('#tool-extrude').click();await page.locator('#extrude-panel').waitFor({state:'visible'});await page.locator('#extrude-distance').fill('5');await ready(page);await page.locator('#extrude-ok').click();await ready(page);assert.ok(Math.abs(await dataset(page,'volume')-Math.PI*9*5)<.02,'selected seed profile is exact OCCT');
  await page.locator('.timeline-feature').first().dblclick();await page.locator(`[data-pattern="${recipe.id}"]`).click();await page.locator('#sketch-repeat-suppress-list input').first().check();await ready(page);await page.locator('#sketch-repeat-ok').click();await page.locator('#sketch-finish').click();await page.waitForFunction(()=>!document.querySelector('#viewport').dataset.sketchPhase);await ready(page);assert.equal((await doc(page))[0].patterns[0].suppressed.length,0);
  await page.locator('.timeline-feature').first().dblclick();await page.locator('button[data-sketch-tool="select"]').click();await point(page,[23,0,0]);await page.locator('#sketch-dimension').fill('8');await page.locator('#sketch-set-dimension').click();
  const linked=JSON.parse(await page.locator('#viewport').getAttribute('data-sketch-draft'));assert.ok(linked.entities.every(e=>e.kind!=='circle'||Math.abs(e.r-4)<.001),'source dimension updates linked radii');
  await page.locator('#sketch-finish').click();await page.waitForFunction(()=>!document.querySelector('#viewport').dataset.sketchPhase);await ready(page);assert.ok(Math.abs(await dataset(page,'volume')-Math.PI*16*5)<.02,'source radius rebuilds downstream extrusion');
  console.log(`PASS ${mode}: sketch ${kind} linked live preview, numeric and drag, suppression, glyph reopen, nested Cancel, Finish and exact downstream profile Extrude`);
 }

 // Tilted sketch reference, actual canvas axis selection and downstream generated-body Move.
 await fresh(page);await box(page,[0,0],[40,40],25);await page.locator('.body-row').click();await page.keyboard.press('m');await page.getByLabel('X Angle',{exact:true}).fill('30');await ready(page);await page.keyboard.press('Enter');await ready(page);
 await point(page,[20,13.75,23.325317547]);await page.locator('#create-sketch').click();await page.locator('#sketch-panel[data-phase="draw"]').waitFor();
 let sd=JSON.parse(await page.locator('#viewport').getAttribute('data-sketch-draft')),frame=sd.placement.frame;assert.ok(frame);
 await page.locator('button[data-sketch-tool="circle"]').click();await point(page,planePoint(frame,10,10));await point(page,planePoint(frame,12,10));
 await page.locator('#sketch-pattern').click();await page.locator('#sketch-repeat-dist1').fill('8');await ready(page);await drag(page,'#sketch-repeat-handles [data-pattern-handle="dist1"]');await page.locator('#sketch-repeat-dist1').fill('8');await page.locator('#sketch-repeat-ok').click();await page.locator('#sketch-finish').click();await page.waitForFunction(()=>!document.querySelector('#viewport').dataset.sketchPhase);await ready(page);
 const refSketch=(await doc(page)).at(-1);await start(page,'circular');await page.locator('#pattern-objects').click();await page.locator('.body-row').first().click();await page.locator('#pattern-axis-ref').click();await point(page,planePoint(frame,10,12));await page.locator('#pattern-circ-count').fill('3');await page.locator('#pattern-circ-angle').fill('120');await ready(page);
 const axis=JSON.parse(await page.locator('#status').getAttribute('data-preview-feature')).axis;assert.equal(axis.sketch,refSketch.id);assert.equal(await dataset(page,'preview-bodies'),3);await capturePattern(page,`${evidence}/${mode}-tilted-reference.png`);await finishPattern(page);
 await page.locator('.body-row').last().click();await page.keyboard.press('m');await page.getByLabel('X Distance',{exact:true}).fill('5');await ready(page);await page.keyboard.press('Enter');await ready(page);assert.equal((await doc(page)).at(-1).type,'move');
 console.log(`PASS ${mode}: tilted sketch rectangular handles and linked circles, tilted circular axis real pick, downstream Move of generated solid`);
 // Compact re-edit and retryable invalid numeric data must not accept a stale valid value.
 await page.setViewportSize({width:420,height:700});await page.locator('.timeline-feature').nth(3).dblclick();await page.locator('#pattern-circ-count').fill('101');assert.equal(await page.locator('#pattern-ok').isDisabled(),true);await page.locator('#pattern-circ-count').fill('3');await ready(page);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await page.locator('#pattern-cancel').scrollIntoViewIfNeeded();await page.screenshot({path:`${evidence}/${mode}-compact-pattern.png`});await page.locator('#pattern-cancel').click();await ready(page);await page.setViewportSize({width:1400,height:1000});
 console.log(`PASS ${mode}: compact panel, invalid count refusal/retry, Cancel releases commands`);

}
