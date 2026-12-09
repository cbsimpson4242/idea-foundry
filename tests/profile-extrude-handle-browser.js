import assert from 'node:assert/strict';
import { createProjector } from './projection.js';
const ready=page=>page.waitForFunction(()=>document.querySelector('#status').dataset.state==='ready');
const features=async page=>JSON.parse(await page.locator('#status').getAttribute('data-features')||'[]');
async function point(page,p){const q=(await createProjector(page))(p);await page.keyboard.down('Alt');await page.mouse.click(q.x,q.y);await page.keyboard.up('Alt');}
const close=(a,b,t=.03)=>assert.ok(Math.abs(a-b)<t,`${a} vs ${b}`);
export async function dragDistance(page,target,{release=true}={}){
 const gizmo=page.locator('#profile-extrude-gizmo');
 const data=await gizmo.evaluate(e=>{
  const r=e.getBoundingClientRect(),path=e.querySelector('.profile-extrude-head'),p=path.getPointAtLength(0);
  const axis=JSON.parse(e.dataset.axis),q={x:r.left+p.x-axis.x*5,y:r.top+p.y-axis.y*5};
  const owner=document.elementFromPoint(q.x,q.y);
  // On failure, name what covers the pixel and where the obstacles sit, so a race and a real overlap read differently.
  const describe=n=>n?`${n.tagName.toLowerCase()}${n.id?'#'+n.id:''}${n.getAttribute('class')?'.'+n.getAttribute('class').split(' ').join('.'):''}`:'none';
  const rect=n=>{const b=n.getBoundingClientRect();return [b.left,b.top,b.right,b.bottom].map(Math.round).join(',');};
  const stack=document.elementsFromPoint(q.x,q.y).slice(0,5).map(describe).join(' > ');
  const boxes=['#extrude-panel','#profile-extrude-label','#viewport','#view-cube'].map(s=>document.querySelector(s)).filter(Boolean).map(n=>`${describe(n)}[${rect(n)}]`).join(' ');
  return {q,axis,start:Number(e.dataset.distance),hit:owner?.closest('[data-handle]')?.dataset.handle,why:`pixel ${Math.round(q.x)},${Math.round(q.y)} owned by ${stack}; ${boxes}; window ${innerWidth}x${innerHeight}; placed for ${e.dataset.layout}`};
 });assert.equal(data.hit,'distance',`real arrow owns tested pixel (${data.why})`);
 const camera=await page.locator('canvas').getAttribute('data-camera');const count=(await features(page)).length;
 await page.keyboard.down('Alt');await page.mouse.move(data.q.x,data.q.y);await page.mouse.down();
 close(Number(await page.locator('#extrude-distance').inputValue()),data.start,1e-8);
 const delta=(target-data.start)*data.axis.scale;
 await page.mouse.move(data.q.x+delta*data.axis.x,data.q.y+delta*data.axis.y,{steps:5});
 if(release)await page.mouse.up();await page.keyboard.up('Alt');
 close(Number(await page.locator('#extrude-distance').inputValue()),target);
 close(Number(await page.locator('#profile-extrude-label input').inputValue()),target);
 assert.equal(await page.locator('canvas').getAttribute('data-camera'),camera,'drag leaves camera fixed');
 assert.equal((await features(page)).length,count,'release never commits');
}
// Resolves once the camera has held still for three drawn frames (a ViewCube move animates one step per frame).
export const viewSettled=page=>page.evaluate(()=>new Promise(resolve=>{let last=null,same=0;const tick=()=>{const c=document.querySelector('canvas').dataset.camera;same=c===last?same+1:0;last=c;if(same>=3)resolve();else requestAnimationFrame(tick);};tick();}));
// Resolves once the canvas arrow was last placed for the canvas's current size.
export const placedForLayout=page=>page.waitForFunction(()=>{const c=document.querySelector('#viewport');return document.querySelector('#profile-extrude-gizmo').dataset.layout===`${c.clientWidth}x${c.clientHeight}`;});
export async function settled(page,distance,operation){
 await page.waitForFunction(({distance,operation})=>{const f=JSON.parse(document.querySelector('#status').dataset.previewFeature||'null');return f&&Math.abs(f.distance-distance)<.03&&f.operation===operation&&document.querySelector('#status').dataset.state==='ready';},{distance,operation});
}
export async function exerciseProfileExtrudeHandle(page,mode){
 await page.addInitScript(()=>{
  if(window.__profileTimingInstalled)return;window.__profileTimingInstalled=true;
  const Native=window.Worker;window.Worker=class extends Native{constructor(...args){super(...args);this.addEventListener('message',event=>{
   if(window.__profileHold&&Object.hasOwn(event.data,'mesh')){window.__profileHold=false;event.stopImmediatePropagation();window.__profileHeld={worker:this,data:event.data};}
  });}};
 });
 await page.reload();await ready(page);
 await page.locator('#create-cylinder').click();await point(page,[27,27,0]);await point(page,[0,0,0]);await point(page,[40,0,0]);await page.keyboard.press('Enter');await page.waitForFunction(()=>document.querySelector('#status').dataset.editing==='false');await ready(page);
 const base=(await features(page))[0];await point(page,[0,0,base.height]);await page.locator('#create-sketch').click();await page.locator('#sketch-panel[data-phase="draw"]').waitFor();
 await page.locator('button[data-sketch-tool="circle"]').click();await point(page,[0,0,base.height]);await point(page,[10,0,base.height]);await page.locator('#sketch-finish').click();await page.waitForFunction(()=>!document.querySelector('#viewport').dataset.sketchPhase);await ready(page);
 await point(page,[0,0,base.height]);await page.keyboard.press('e');await page.locator('#extrude-panel').waitFor({state:'visible'});await ready(page);
 assert.equal(await page.locator('#profile-extrude-gizmo [data-handle="distance"]').count(),1,'profile extrusion must expose a real drag arrow');
 assert.equal(await page.locator('#extrude-operation').inputValue(),'join','touching cap defaults to Join');
 await settled(page,10,'join');
 const volume=Number(await page.locator('#status').getAttribute('data-volume'));
 await dragDistance(page,-5);await settled(page,-5,'cut');
 close(Number(await page.locator('#status').getAttribute('data-preview-volume')),volume-Math.PI*100*5,.1);
 await page.locator('#profile-extrude-label input').fill('12.123456789');await settled(page,12.123456789,'join');
 assert.equal(await page.locator('#extrude-distance').inputValue(),'12.123456789');
 await page.locator('#extrude-operation').selectOption('new');await settled(page,12.123456789,'new');
 await dragDistance(page,-6);await settled(page,-6,'new');
 await page.locator('#extrude-distance').fill('-');assert.equal(await page.locator('#profile-extrude-label input').inputValue(),'-');
 await page.keyboard.press('Enter');assert.equal(await page.locator('#extrude-panel').isVisible(),true);
 await page.locator('#extrude-distance').fill('0');await page.keyboard.press('Enter');assert.equal((await features(page)).length,2);
 await dragDistance(page,8);await settled(page,8,'new');
 // End-on projection retains a usable distance arrow; navigation never commits.
 await page.locator('.viewcube-face[data-face="Top"] [data-key="0,0,1"]').click();
 // The ViewCube move is animated and the view turns orthographic only when it lands; under load that can take longer
 // than a fixed delay, and an arrow read mid-move points along a direction the landed view no longer uses.
 await page.waitForFunction(()=>document.querySelector('canvas').dataset.projection==='orthographic',null,{timeout:10000});await viewSettled(page);
 await dragDistance(page,9);await settled(page,9,'new');
 await page.mouse.move(300,700);await page.keyboard.down('Shift');await page.mouse.down({button:'middle'});await page.mouse.move(350,730,{steps:5});await page.mouse.up({button:'middle'});await page.keyboard.up('Shift');
 await page.mouse.wheel(0,80);await viewSettled(page);await dragDistance(page,8);await settled(page,8,'new');
 // The arrow is re-placed for the narrow layout when the browser reports the resize, which a loaded machine can deliver
 // well after the window changed: wait for that placement rather than for a fixed time.
 await page.setViewportSize({width:598,height:1030});await placedForLayout(page);
 await dragDistance(page,13);await settled(page,13,'new');
 const layout=await page.evaluate(()=>{
  const handle=document.querySelector('#profile-extrude-gizmo [data-handle]').getBoundingClientRect(),label=document.querySelector('#profile-extrude-label').getBoundingClientRect(),area=document.querySelector('#viewport').getBoundingClientRect();
  const boxes=[...document.querySelectorAll('#extrude-panel,#view-cube,#home-view,#nav-bar')].filter(e=>!e.hidden).map(e=>e.getBoundingClientRect());
  const overlaps=(a,b)=>a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top;
  return {clear:boxes.every(b=>!overlaps(handle,b)&&!overlaps(label,b))&&!overlaps(handle,label),inside:[handle,label].every(r=>r.left>=area.left&&r.right<=area.right&&r.top>=area.top&&r.bottom<=area.bottom)};
 });assert.deepEqual(layout,{clear:true,inside:true});
 // Capture loss/blur ends only the gesture; the same session can recover.
 await dragDistance(page,14,{release:false});await page.evaluate(()=>window.dispatchEvent(new Event('blur')));await page.mouse.up();assert.equal(await page.locator('#profile-extrude-gizmo').getAttribute('data-dragging'),null);assert.equal(await page.locator('#extrude-panel').isVisible(),true);
 await dragDistance(page,13,{release:false});
 const cdp=await page.context().newCDPSession(page);await cdp.send('Input.dispatchMouseEvent',{type:'mouseReleased',x:-10,y:-10,button:'left',clickCount:1});await cdp.detach();await page.mouse.up();
 assert.equal(await page.locator('#profile-extrude-gizmo').getAttribute('data-dragging'),null,'outside release drops capture, not session');await settled(page,13,'new');
 await page.screenshot({path:`.cache/${mode}-extrude-handle-compact.png`});
 await page.keyboard.press('Enter');await page.locator('#extrude-panel').waitFor({state:'hidden'});await ready(page);
 assert.equal((await features(page)).length,3);assert.equal(await page.locator('#profile-extrude-gizmo').isHidden(),true);
 await page.locator('#undo').click();await ready(page);assert.equal((await features(page)).length,2);close(Number(await page.locator('#status').getAttribute('data-volume')),volume,.01);
 await page.locator('#redo').click();await ready(page);assert.equal((await features(page)).length,3);
 await page.locator('.timeline-feature').last().dblclick();await page.locator('#extrude-panel').waitFor({state:'visible'});await settled(page,13,'new');
 await dragDistance(page,-7);await settled(page,-7,'new');
 await page.keyboard.press('Escape');await ready(page);close((await features(page)).at(-1).distance,13);
 await page.locator('.timeline-feature').last().dblclick();await page.locator('#extrude-distance').fill('12.123456789');await settled(page,12.123456789,'new');await page.keyboard.press('Enter');await page.locator('#extrude-panel').waitFor({state:'hidden'});await ready(page);
 await page.locator('.timeline-feature').last().dblclick();await settled(page,12.123456789,'new');assert.equal(await page.locator('#extrude-distance').inputValue(),'12.123456789','opening preserves full stored precision');
 // A late automatic guess cannot overwrite explicit intent or the latest geometry.
 await page.keyboard.press('Escape');await ready(page);await page.locator('#undo').click();await ready(page);await page.locator('#undo').click();await ready(page);
 await point(page,[0,0,base.height]);await page.keyboard.press('e');await settled(page,10,'join');
 await page.evaluate(()=>window.__profileHold=true);await page.locator('#extrude-distance').fill('-8');await page.waitForFunction(()=>Boolean(window.__profileHeld));
 await page.locator('#extrude-operation').selectOption('new');await page.locator('#profile-extrude-label input').fill('9');
 await page.evaluate(()=>{const h=window.__profileHeld;window.__profileHeld=null;h.worker.dispatchEvent(new MessageEvent('message',{data:h.data}));});await settled(page,9,'new');
 assert.equal(await page.locator('#extrude-operation').inputValue(),'new');
 await page.evaluate(()=>window.__profileHold=true);await page.locator('#extrude-distance').fill('11');await page.waitForFunction(()=>Boolean(window.__profileHeld));
 await page.keyboard.press('Enter');assert.equal(await page.locator('#extrude-panel').isVisible(),true,'pending Enter waits for coherent candidate');
 await page.evaluate(()=>{const h=window.__profileHeld;window.__profileHeld=null;h.worker.dispatchEvent(new MessageEvent('message',{data:h.data}));});await page.locator('#extrude-panel').waitFor({state:'hidden'});await ready(page);assert.equal((await features(page)).at(-1).distance,11);
 await page.locator('#undo').click();await ready(page);await point(page,[0,0,base.height]);await page.keyboard.press('e');await settled(page,10,'join');
 await page.evaluate(()=>window.__profileHold=true);await page.locator('#extrude-distance').fill('-4');await page.waitForFunction(()=>Boolean(window.__profileHeld));await page.keyboard.press('Escape');await ready(page);
 await page.evaluate(()=>{const h=window.__profileHeld;window.__profileHeld=null;h.worker.dispatchEvent(new MessageEvent('message',{data:h.data}));});assert.equal((await features(page)).length,2);assert.equal(await page.locator('#profile-extrude-gizmo').isHidden(),true);
 await point(page,[0,0,base.height]);await page.keyboard.press('e');await settled(page,10,'join');
 await page.screenshot({path:`.cache/${mode}-extrude-handle.png`});
 await page.keyboard.press('Escape');await ready(page);await page.setViewportSize({width:1400,height:1000});
 console.log(`PASS ${mode}: profile arrow +/- drag, raw/precise fields, compact/end-on/orbit/zoom, capture loss, history, stale replies and pending Enter/Escape`);
}
