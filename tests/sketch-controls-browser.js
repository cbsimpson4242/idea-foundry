import assert from 'node:assert/strict';
import { createProjector } from './projection.js';
import { planePoint } from '../src/frames.js';
const read=page=>page.locator('#viewport').getAttribute('data-sketch-draft').then(JSON.parse);
const near=(a,b,t=.025)=>assert.ok(Math.abs(a-b)<t,`${a} != ${b}`);
const ready=page=>page.waitForSelector('#status[data-state="ready"]',{timeout:60000});
const circle=s=>s.entities.find(e=>e.kind==='circle');
const center=(s,e)=>s.points.find(p=>p.id===e.c);
async function clickPoint(page,plane,p){const q=(await createProjector(page))(planePoint(plane,...p));await page.keyboard.down('Alt');await page.mouse.click(q.x,q.y);await page.keyboard.up('Alt');}
async function moveHandle(page,label,delta,{alt=true,release=true}={}){
 const h=page.getByRole('button',{name:label,exact:true}).first(),box=await h.boundingBox();assert.ok(box,`${label} visible`);
 const camera=await page.locator('canvas').getAttribute('data-camera');const before=await read(page);
 await page.mouse.move(box.x+box.width/2+2,box.y+box.height/2+1);if(alt)await page.keyboard.down('Alt');await page.mouse.down();
 assert.deepEqual(await read(page),before,'press does not jump');
 await page.mouse.move(box.x+box.width/2+2+delta[0],box.y+box.height/2+1+delta[1],{steps:6});
 assert.equal(await page.locator('canvas').getAttribute('data-camera'),camera,'handles never move camera');
 if(release)await page.mouse.up();if(alt)await page.keyboard.up('Alt');
}
async function assertRibbon(page,on){
 assert.equal(await page.locator('#sketch-tab').isVisible(),on);
 assert.equal(await page.locator('#solid-tab').getAttribute('aria-pressed'),String(!on));
 assert.equal(await page.locator('#solid-ribbon').isVisible(),!on);
 assert.equal(await page.locator('#sketch-ribbon').isVisible(),on);
 assert.match(await page.locator('.workspace-button').innerText(),/DESIGN/);
 if(on){assert.equal(await page.locator('#sketch-ribbon #sketch-finish').isVisible(),true);assert.equal(await page.locator('#sketch-panel [data-sketch-tool]').count(),0);}
}
export async function exerciseSketchControls(page,mode){
 await page.getByRole('button',{name:'Create Sketch',exact:true}).click();await assertRibbon(page,true);
 await page.locator('.plane-row[data-plane="XY"]').click();
 await page.getByRole('button',{name:'Circle',exact:true}).click();await clickPoint(page,'XY',[0,0]);
 const rim=(await createProjector(page))(planePoint('XY',12,0));await page.mouse.move(rim.x,rim.y);
 assert.equal(await page.getByLabel('Drawing diameter',{exact:true}).isVisible(),true,'live drawing size');
 await clickPoint(page,'XY',[12,0]);
 let s=await read(page),e=circle(s);near(e.r,12);assert.equal(s.entities.length,1);
 assert.equal(await page.getByRole('button',{name:'Move circle center',exact:true}).isVisible(),true,'new geometry is selected');
 await moveHandle(page,'Move circle center',[32,-18]);s=await read(page);near(circle(s).r,12);assert.ok(Math.abs(center(s,e).u)>1);
 const moved=s;
 await moveHandle(page,'Resize circle radius',[28,0]);s=await read(page);assert.ok(circle(s).r>12);assert.deepEqual(center(s,e),center(moved,e));assert.equal(s.entities.length,1);
 const grown=await read(page);await moveHandle(page,'Resize circle radius',[-12,0]);assert.ok(circle(await read(page)).r<circle(grown).r);assert.deepEqual(center(await read(page),e),center(grown,e));
 await page.locator('#sketch-undo').click();assert.deepEqual(await read(page),grown);
 await page.locator('#sketch-undo').click();assert.deepEqual(await read(page),moved);
 await page.locator('#sketch-redo').click();assert.ok(circle(await read(page)).r>12);
 // Re-select the circle after draft undo clears selection, using real entity picking.
 s=await read(page);e=circle(s);const c=center(s,e);await clickPoint(page,'XY',[c.u-e.r,c.v]);
 const size=page.getByLabel('Sketch diameter',{exact:true});await size.fill('36');await size.press('Enter');near(circle(await read(page)).r,18);assert.equal(await page.locator('#sketch-tab').isVisible(),true,'dimension Enter does not Finish');
 await page.locator('#sketch-dimension').fill('36');await page.locator('#sketch-set-dimension').click();
 const locked=await read(page);await moveHandle(page,'Resize circle radius',[30,0]);assert.deepEqual(await read(page),locked);assert.match(await page.locator('#sketch-error').innerText(),/locked|constraint/i);
 await size.fill('40');await size.press('Enter');s=await read(page);near(circle(s).r,20);assert.equal(s.constraints.find(c=>c.type==='diameter').value,40);assert.deepEqual(center(s,e),center(locked,e));
 // Escape cancels an in-flight gesture, not the whole sketch; Enter cannot finish it.
 const beforeDrag=await read(page);await moveHandle(page,'Move circle center',[-20,10],{release:false});await page.keyboard.press('Enter');await assertRibbon(page,true);await page.keyboard.press('Escape');await page.mouse.up();assert.deepEqual(await read(page),beforeDrag);
 await page.locator('#sketch-finish').click();await page.locator('#sketch-tab').waitFor({state:'hidden'});await ready(page);await assertRibbon(page,false);
 await page.getByRole('button',{name:'Edit Sketch 1',exact:true}).click();await assertRibbon(page,true);assert.equal(await size.isVisible(),true,'reopening restores handles');
 await size.fill('42');await size.press('Enter');await page.locator('#sketch-cancel').click();await page.locator('#sketch-discard-ok').click();await assertRibbon(page,false);
 await page.getByRole('button',{name:'Edit Sketch 1',exact:true}).click();near(circle(await read(page)).r,20);await page.locator('#sketch-cancel').click();
 await page.reload();await ready(page);
 // Rectangles retain rectangular intent with corner, edge and exact width/height controls.
 await page.getByRole('button',{name:'Create Sketch',exact:true}).click();await page.locator('.plane-row[data-plane="XY"]').click();await page.getByRole('button',{name:'Rectangle',exact:true}).click();
 await clickPoint(page,'XY',[-15,-10]);await clickPoint(page,'XY',[15,10]);
 const corners=page.getByRole('button',{name:'Resize rectangle corner',exact:true});assert.equal(await corners.count(),4);
 const b=await corners.nth(2).boundingBox();await page.keyboard.down('Alt');await page.mouse.move(b.x+b.width/2,b.y+b.height/2);await page.mouse.down();await page.mouse.move(b.x+b.width/2+24,b.y+b.height/2-16,{steps:5});await page.mouse.up();await page.keyboard.up('Alt');
 s=await read(page);assert.equal(new Set(s.points.map(p=>p.u)).size,2);assert.equal(new Set(s.points.map(p=>p.v)).size,2);near(s.points[0].u,-15);near(s.points[0].v,-10);
 const width=page.getByLabel('Sketch width',{exact:true}),height=page.getByLabel('Sketch height',{exact:true});await width.fill('40');await width.press('Enter');await height.fill('25');await height.press('Enter');
 s=await read(page);near(Math.max(...s.points.map(p=>p.u))-Math.min(...s.points.map(p=>p.u)),40);near(Math.max(...s.points.map(p=>p.v))-Math.min(...s.points.map(p=>p.v)),25);
 await moveHandle(page,'Resize rectangle width edge',[18,0]);s=await read(page);assert.ok(Math.max(...s.points.map(p=>p.u))-Math.min(...s.points.map(p=>p.u))>40);near(Math.max(...s.points.map(p=>p.v))-Math.min(...s.points.map(p=>p.v)),25);
 await page.setViewportSize({width:820,height:650});
 await page.mouse.move(350,330);await page.mouse.wheel(0,-160);await page.waitForTimeout(250);
 const fields=await page.locator('.sk-live-dimension').evaluateAll(nodes=>nodes.map(n=>{const r=n.getBoundingClientRect();return {x:r.x,y:r.y,right:r.right,bottom:r.bottom};}));
 const panel=await page.locator('#sketch-panel').boundingBox();for(const f of fields){assert.ok(f.x>=0&&f.y>=0&&f.right<=820&&f.bottom<=650);assert.ok(f.right<=panel.x||f.x>=panel.x+panel.width||f.bottom<=panel.y||f.y>=panel.y+panel.height,'dimension avoids properties panel');}
 for(const handle of await page.locator('[data-sketch-handle]').all()){
  const h=await handle.boundingBox();assert.ok(h.x>=0&&h.y>=0&&h.x+h.width<=820&&h.y+h.height<=650,'compact handle stays on canvas');
  assert.ok(h.x+h.width<=panel.x||h.x>=panel.x+panel.width||h.y+h.height<=panel.y||h.y>=panel.y+panel.height,'compact handle avoids properties panel');
 }
 const compactBefore=await read(page);await moveHandle(page,'Resize rectangle width edge',[-14,0]);
 const compactAfter=await read(page);near(compactAfter.points[0].u,compactBefore.points[0].u);near(compactAfter.points[0].v,compactBefore.points[0].v);assert.ok(compactAfter.points[1].u<compactBefore.points[1].u,'offset compact handle resizes without jumping');
 await page.screenshot({path:`.cache/${mode}-sketch-controls-compact.png`});
 await page.locator('#sketch-cancel').click();await page.locator('#sketch-discard-ok').click();await assertRibbon(page,false);await page.setViewportSize({width:1400,height:1000});await page.reload();await ready(page);

 // Line endpoints and exact length remain live without implicitly finishing the sketch.
 await page.getByRole('button',{name:'Create Sketch',exact:true}).click();await page.locator('.plane-row[data-plane="YZ"]').click();
 await page.getByRole('button',{name:'Line',exact:true}).click();await clickPoint(page,'YZ',[-10,0]);await clickPoint(page,'YZ',[10,0]);
 await page.getByRole('button',{name:'Select',exact:true}).click();
 await moveHandle(page,'Move line end',[20,-15]);s=await read(page);assert.equal(s.entities.length,1);near(s.points[0].u,-10);near(s.points[0].v,0);
 // Select the line body; endpoint dragging keeps the entity selected.
 const length=page.getByLabel('Sketch length',{exact:true});await length.fill('30');await length.press('Enter');
 s=await read(page);near(Math.hypot(s.points[1].u-s.points[0].u,s.points[1].v-s.points[0].v),30);
 await page.locator('#sketch-cancel').click();await page.locator('#sketch-discard-ok').click();
 await page.getByRole('button',{name:'Create Sketch',exact:true}).click();await page.locator('.plane-row[data-plane="XY"]').click();await page.getByRole('button',{name:'3-point arc',exact:true}).click();
 await clickPoint(page,'XY',[-12,0]);await clickPoint(page,'XY',[0,12]);await clickPoint(page,'XY',[12,0]);
 await moveHandle(page,'Move arc end',[8,-15]);s=await read(page);assert.equal(s.entities.length,1);
 const arc=s.entities[0],get=(s,id)=>s.points.find(p=>p.id===id),savedCenter=get(s,arc.c);
 const radius=page.getByLabel('Sketch radius',{exact:true});await radius.fill('16');await radius.press('Enter');s=await read(page);assert.deepEqual(get(s,arc.c),savedCenter);near(Math.hypot(get(s,arc.s).u-savedCenter.u,get(s,arc.s).v-savedCenter.v),16);
 const endpoints=[get(s,arc.s),get(s,arc.e)];await moveHandle(page,'Resize arc curvature',[0,-14]);s=await read(page);assert.deepEqual([get(s,arc.s),get(s,arc.e)],endpoints);
 await page.screenshot({path:`.cache/${mode}-sketch-arc-handles.png`});await page.locator('#sketch-cancel').click();await page.locator('#sketch-discard-ok').click();await page.reload();await ready(page);
 console.log(`${mode}: contextual ribbon, live circle/rectangle/line/arc handles, exact sizes, locks, undo/redo, gesture cancellation, re-edit and compact layout PASS`);
}
export async function exerciseTiltedHandles(page,frame,centre){
 await page.getByRole('button',{name:'Circle',exact:true}).click();await clickPoint(page,frame,centre);await clickPoint(page,frame,[centre[0]+2,centre[1]]);
 // Orbit away from square-on: handles still edit in the tilted support's local plane.
 const q=(await createProjector(page))(planePoint(frame,...centre));
 await page.keyboard.down('Shift');await page.mouse.move(q.x+35,q.y+35);await page.mouse.down({button:'middle'});await page.mouse.move(q.x+75,q.y+55,{steps:5});await page.mouse.up({button:'middle'});await page.keyboard.up('Shift');
 let s=await read(page),e=circle(s),c=center(s,e);await moveHandle(page,'Resize circle radius',[18,0]);s=await read(page);assert.ok(circle(s).r>2);assert.deepEqual(center(s,e),c);
 await moveHandle(page,'Move circle center',[12,-8]);near(circle(await read(page)).r,circle(s).r);
 // Remove the temporary circle via draft history, retaining the pre-existing rectangle.
 await page.locator('#sketch-undo').click();await page.locator('#sketch-undo').click();await page.locator('#sketch-undo').click();assert.equal((await read(page)).entities.some(e=>e.kind==='circle'),false);
}
