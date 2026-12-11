// Section Analysis opens waiting for its base plane: the origin is enlarged and follows the zoom, hovering pre-selects the origin
// plane or flat face a click would choose, a click chooses it and ends picking, Pick re-arms it, and Edit opens with its plane.
// The plane patches are drawn through bodies, so a patch under the pointer wins over the body in front of it (a cylinder centred
// on the origin); Shift ignores the patches so a flat face a patch covers can still be chosen.
import assert from 'node:assert/strict';
import {box} from './solid-analysis-browser.js';
import {expectTool} from './box-tool-browser.js';
import {createProjector} from './projection.js';
import { originPlane } from './origin-pick.js';
const ready=page=>page.waitForSelector('#status[data-state="ready"]',{timeout:60000});
const snapshot=page=>page.locator('#viewport').evaluate(e=>JSON.parse(e.dataset.solidAnalysis||'null'));
// The viewport sets data-plane-picking at once but applies the origin size when it next draws (a requestAnimationFrame), so
// read after two frames: a read right after picking turns on or off can otherwise see the previous size on a slow host.
const compactOrigin=page=>page.evaluate(()=>{const c=document.querySelector('canvas'),[p,t]=JSON.parse(c.dataset.camera),e=Number(c.dataset.originExtent);return e>0&&e<.15*Math.hypot(...p.map((v,i)=>v-t[i]))*.75;});
const canvasData=page=>page.locator('canvas').evaluate(async c=>{await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));return {picking:c.dataset.planePicking,extent:Number(c.dataset.originExtent),plane:c.dataset.planeHighlight??'',face:c.dataset.faceHighlight??''};});
const distance=async page=>{const [p,t]=JSON.parse(await page.locator('canvas').getAttribute('data-camera'));return Math.hypot(...p.map((v,i)=>v-t[i]));};
const open=async page=>{await page.locator('#inspect-menu-button').click();await page.locator('#inspect-menu-section').click();};
const picking=(page,on)=>page.waitForFunction(on=>{
 const c=document.querySelector('canvas'),v=document.querySelector('#viewport'),s=JSON.parse(v.dataset.solidAnalysis||'null');
 return c.dataset.planePicking===String(on)&&(v.dataset.sectionPicking==='true')===on&&(!s||s.picking===on);
},on,{timeout:10000});
const hover=(page,want)=>page.waitForFunction(want=>(JSON.parse(document.querySelector('#viewport').dataset.solidAnalysis||'null')?.hover??null)===want,want,{timeout:10000});
const complete=page=>page.waitForFunction(()=>{const s=JSON.parse(document.querySelector('#viewport').dataset.solidAnalysis||'null');return s&&!s.busy&&!s.error&&!document.querySelector('#solid-analysis-ok').disabled;},null,{timeout:60000});
const faceHover=page=>page.waitForFunction(()=>/^face:/.test(JSON.parse(document.querySelector('#viewport').dataset.solidAnalysis).hover??''),null,{timeout:10000});
// A ViewCube face view; Front is out of reach on the cube from Top, so it is chosen with its key (Numpad 1).
const view=async(page,face,key)=>{
 const want=key.split(',').map(Number);
 if(face==='Front'){await page.mouse.move(8,8);await page.evaluate(()=>document.activeElement?.blur?.());await page.keyboard.press('Numpad1');}
 else await page.locator(`.viewcube-face[data-face=${face}] [data-key="${key}"]`).click();
 await page.waitForFunction(want=>{const c=document.querySelector('canvas'),[p,t]=JSON.parse(c.dataset.camera),d=p.map((v,i)=>v-t[i]),n=Math.hypot(...d);return c.dataset.projection==='orthographic'&&d.every((v,i)=>Math.abs(v/n-want[i])<1e-3);},want,{timeout:10000});
 await page.waitForTimeout(200);
};
// A cylinder of diameter 20 and height 25 centred on the origin.
async function centredCylinder(page){
 await page.getByRole('button',{name:'Create Cylinder',exact:true}).click();await expectTool(page,'plane');
 await originPlane(page, 'XY').click();await expectTool(page,'corner');
 const project=await createProjector(page),a=project([0,0,0]),b=project([10,0,0]);
 await page.mouse.click(a.x,a.y);await expectTool(page,'size');
 await page.mouse.move(b.x,b.y,{steps:3});await page.mouse.click(b.x,b.y);await expectTool(page,'edit');
 for(const [id,value] of [['panel-x',0],['panel-y',0],['panel-z',-12.5]]){await page.locator('#'+id).fill(String(value));await page.locator('#'+id).blur();await ready(page);}
 await page.waitForFunction(()=>{const p=JSON.parse(document.querySelector('#status').dataset.previewFeature||'null');return p?.u===0&&p?.v===0;});
 await page.keyboard.press('Enter');
 await page.waitForFunction(()=>{const s=document.querySelector('#status');return s.dataset.state==='ready'&&s.dataset.editing==='false'&&JSON.parse(s.dataset.features||'[]').length===1;},null,{timeout:30000});
 await page.mouse.move(8,8);
}
// 7. A body centred on the origin: the origin plane patches inside its silhouette are picked through it (the curved wall of the
// cylinder in front of XZ, its flat top cap over XY); Shift picks the top cap the XY patch covers; where no patch lies the cap is picked.
async function throughBodies(page){
 await page.reload();await ready(page);
 await centredCylinder(page);
 const feature=JSON.parse(await page.locator('#status').getAttribute('data-features'))[0];
 assert.equal(feature.diameter,20,'the cylinder is 20 across: '+JSON.stringify(feature));
 const cancel=async()=>{await page.locator('#solid-analysis-cancel').click();await picking(page,false);};
 // Top view: the XY patch (x, y >= 0) covers a quarter of the top cap, drawn on top of it.
 await open(page);await picking(page,true);await view(page,'Top','0,0,1');
 assert.ok((await canvasData(page)).extent>8,'the enlarged origin reaches past the cap');
 await at(page,[5,5,12.5]);await hover(page,'origin:XY');
 assert.equal((await canvasData(page)).plane,'XY','the covered quarter highlights the XY plane, not the cap');
 await page.keyboard.down('Shift');await faceHover(page);
 assert.equal((await canvasData(page)).plane,'','Shift: the cap behind the patch');
 await page.keyboard.up('Shift');await hover(page,'origin:XY');
 // Shift held while moving and clicking chooses the covered cap.
 await page.keyboard.down('Shift');await at(page,[6,4,12.5]);await faceHover(page);
 let p=await at(page,[5,5,12.5]);await faceHover(page);await page.mouse.click(p.x,p.y);await page.keyboard.up('Shift');await picking(page,false);
 let s=await snapshot(page);assert.equal(s.refs[0].kind,'face');assert.ok(Math.abs(s.refs[0].pivot[2]-12.5)<1e-6,'the top cap: '+JSON.stringify(s.refs[0]));
 await cancel();
 // Where no patch lies over the cap the cap is chosen without Shift.
 await open(page);await picking(page,true);
 p=await at(page,[-5,-5,12.5]);await faceHover(page);
 assert.ok((await canvasData(page)).face,'the uncovered cap is tinted');
 await page.mouse.click(p.x,p.y);await picking(page,false);
 s=await snapshot(page);assert.equal(s.refs[0].kind,'face');assert.ok(Math.abs(s.refs[0].pivot[2]-12.5)<1e-6);
 await cancel();
 // Front view: the XZ patch (x, z >= 0) lies behind the curved wall, which used to swallow the click.
 await open(page);await picking(page,true);await view(page,'Front','0,-1,0');
 p=await at(page,[5,0,5]);await hover(page,'origin:XZ');
 await page.waitForFunction(()=>document.querySelector('canvas').dataset.planeHighlight==='XZ');
 await page.keyboard.down('Shift');await hover(page,null);
 assert.equal((await snapshot(page)).hover,null,'Shift: a curved face is never a section plane');
 await page.keyboard.up('Shift');await hover(page,'origin:XZ');
 await page.mouse.click(p.x,p.y);await picking(page,false);
 assert.deepEqual((await snapshot(page)).refs,[{kind:'origin',name:'XZ'}]);
 await complete(page);s=await snapshot(page);
 assert.equal(s.section.length,1);assert.ok(Math.abs(s.section[0].area-20*25)<1e-4,'the cylinder is cut through its axis: '+s.section[0].area);
 await cancel();
}
async function at(page,point){const p=(await createProjector(page))(point);await page.mouse.move(p.x,p.y,{steps:2});return p;}
export async function exerciseSectionPick(page,mode='development'){
 await page.reload();await ready(page);
 await box(page,0,20,1);
 let c=await canvasData(page);assert.ok(await compactOrigin(page),'outside picking the origin is its compact size: '+c.extent);
 // 1. A new Section Analysis waits for a plane straight away: no panel control has to be touched first.
 await open(page);await picking(page,true);
 assert.equal((await snapshot(page)).refs.length,0);
 assert.equal(await page.locator('#section-pick').getAttribute('aria-pressed'),'true');
 assert.match(await page.locator('#section-prompt').textContent(),/Click an origin plane or a flat face of a body/);
 assert.match(await page.locator('#status').textContent(),/Section Analysis · Click an origin plane or a flat face of a body · Shift: pick a face behind a plane · Esc: Close/);
 assert.match(await page.locator('#section-prompt').textContent(),/Hold Shift for a face behind a plane\./);
 assert.equal(await page.locator('canvas').evaluate(e=>getComputedStyle(e).cursor),'crosshair','the canvas cursor says a click picks');
 const near=await distance(page);
 // The picking origin is drawn on the next frame: wait for it rather than reading it once.
 await page.waitForFunction(near=>Math.abs(Number(document.querySelector('canvas').dataset.originExtent)-Math.max(6,near*.15))<0.01,near,{timeout:5000}).catch(()=>{});
 c=await canvasData(page);
 assert.ok(Math.abs(c.extent-Math.max(6,near*.15))<0.01,'the picking origin is 15% of the camera distance: '+c.extent+' at '+near);
 // The origin follows the zoom while picking.
 for(let step=0;step<20&&await distance(page)<near*1.8;step++){await page.mouse.move(600,420);await page.mouse.wheel(0,400);await page.waitForTimeout(120);}
 assert.ok(await distance(page)>near*1.5,'zoomed out');
 await page.waitForFunction(()=>{const c=document.querySelector('canvas'),[p,t]=JSON.parse(c.dataset.camera);return Math.abs(Number(c.dataset.originExtent)-.15*Math.hypot(...p.map((v,i)=>v-t[i])))<0.01;});
 await page.mouse.move(8,8);
 await page.screenshot({path:'.cache/'+mode+'-section-pick-zoomed-out.png'});
 // 2. Hover pre-selects what a click would choose (Top view: the XY plane faces the camera, XZ and YZ are edge-on).
 await page.locator('.viewcube-face[data-face=Top] [data-key="0,0,1"]').click();
 await page.waitForFunction(()=>document.querySelector('canvas').dataset.projection==='orthographic');await page.waitForTimeout(450);
 const extent=(await canvasData(page)).extent;assert.ok(extent>35,'the enlarged origin reaches past the box: '+extent);
 await at(page,[30,10,0]);await hover(page,'origin:XY');
 await page.waitForFunction(()=>document.querySelector('canvas').dataset.planeHighlight==='XY');
 assert.equal((await canvasData(page)).face,'');
 // The box's top face lies over the XY patch, which is drawn on top of it: the patch wins; Shift (pressed while still) shows the face.
 await at(page,[10,10,25]);await hover(page,'origin:XY');
 await page.keyboard.down('Shift');await faceHover(page);
 c=await canvasData(page);assert.ok(c.face,'the flat face under the pointer is tinted');assert.equal(c.plane,'');
 await page.keyboard.up('Shift');await hover(page,'origin:XY');
 await at(page,[-10,-10,0]);await hover(page,null);
 c=await canvasData(page);assert.equal(c.plane,'');assert.equal(c.face,'');
 const empty=await at(page,[-10,-10,0]);await page.mouse.click(empty.x,empty.y);await page.waitForTimeout(150);
 assert.equal((await snapshot(page)).refs.length,0,'a click on empty space chooses nothing');
 await picking(page,true);
 // 3. A click on the XY origin plane chooses it; picking ends and the origin is compact again.
 const xy=await at(page,[30,10,0]);await hover(page,'origin:XY');await page.mouse.click(xy.x,xy.y);
 await picking(page,false);
 let s=await snapshot(page);assert.deepEqual(s.refs,[{kind:'origin',name:'XY'}]);assert.equal(s.hover,null);
 assert.equal(await page.locator('#section-support').inputValue(),'origin:XY');
 // Compact again: the 64 px origin is well under the picking size (15% of the camera distance).
 await page.waitForFunction(()=>{const c=document.querySelector('canvas'),[p,t]=JSON.parse(c.dataset.camera),e=Number(c.dataset.originExtent);return e>0&&e<.15*Math.hypot(...p.map((v,i)=>v-t[i]))*.75&&!c.dataset.planeHighlight&&!c.dataset.faceHighlight;});
 assert.notEqual(await page.locator('canvas').evaluate(e=>getComputedStyle(e).cursor),'crosshair');
 await page.locator('#section-offset').fill('12');await page.locator('#section-offset').blur();await complete(page);
 s=await snapshot(page);assert.equal(s.section.length,1);assert.ok(Math.abs(s.section[0].area-400)<1e-5,'the 20 x 20 box is cut at z = 12');
 // Flip keeps the half above the cut, so the box's top face is drawn (a clipped-away face cannot be picked).
 await page.locator('#section-flip').check();await complete(page);
 // Once chosen, a stray canvas click (no Pick) never replaces the plane, and hovering highlights nothing.
 const top=await at(page,[10,10,25]);await page.mouse.click(top.x,top.y);await page.waitForTimeout(150);
 s=await snapshot(page);assert.deepEqual(s.refs,[{kind:'origin',name:'XY'}]);assert.equal(s.hover,null);
 // Pick re-arms picking; a click on the box's top face replaces the plane and ends picking again.
 await page.locator('#section-pick').click();await picking(page,true);
 // The enlarged origin is drawn on the next frame, so wait for it rather than reading it once.
 await page.waitForFunction(()=>Number(document.querySelector('canvas').dataset.originExtent)>35,null,{timeout:5000}).catch(()=>{});
 assert.ok((await canvasData(page)).extent>35,'re-armed picking enlarges the origin again');
 await page.keyboard.down('Shift');await at(page,[10,10,25]);await faceHover(page);
 await page.mouse.click(top.x,top.y);await page.keyboard.up('Shift');await picking(page,false);
 s=await snapshot(page);assert.equal(s.refs[0].kind,'face');assert.equal(await page.locator('#section-support').inputValue(),'face');
 // Choosing from the select still works, and ends picking too.
 await page.locator('#section-pick').click();await picking(page,true);
 await page.locator('#section-support').selectOption('origin:XY');await picking(page,false);
 await complete(page);assert.deepEqual((await snapshot(page)).refs,[{kind:'origin',name:'XY'}]);
 await page.locator('#solid-analysis-ok').click();
 await page.waitForFunction(()=>!document.querySelector('#viewport').dataset.sectionPicking&&document.querySelector('canvas').dataset.planePicking==='false');
 assert.equal(await page.locator('.analysis-row').count(),1);
 // 4. Edit opens with its plane chosen and not picking.
 await page.locator('.analysis-row .analysis-name').first().click();
 await page.waitForFunction(()=>JSON.parse(document.querySelector('#viewport').dataset.solidAnalysis||'null')?.picking===false);
 await complete(page);c=await canvasData(page);assert.equal(c.picking,'false');assert.ok(await compactOrigin(page),'the origin is compact again: '+c.extent);
 assert.equal(await page.locator('#section-pick').getAttribute('aria-pressed'),'false');
 // 5. Esc while picking turns picking and every highlight off.
 await page.locator('#section-pick').click();await picking(page,true);
 await at(page,[30,10,0]);await hover(page,'origin:XY');
 await page.keyboard.press('Escape');await picking(page,false);
 c=await canvasData(page);assert.ok(await compactOrigin(page),'the origin is compact again: '+c.extent);assert.equal(c.plane,'');assert.equal(c.face,'');
 assert.equal(await page.locator('#solid-analysis-panel').isVisible(),false);
 assert.match(await page.locator('#status').textContent(),/^(?!Section Analysis)/);
 // 6. With the origin hidden from its Browser row, picking still shows it (the prompt offers it) and a click chooses it; then it
 // hides again.
 await page.locator('#toggle-origin').click();
 await page.waitForFunction(()=>document.querySelector('canvas').dataset.originDrawn==='false');
 await open(page);await picking(page,true);
 assert.equal(await page.locator('canvas').getAttribute('data-origin-drawn'),'true','a hidden origin shows for the pick');
 assert.match(await page.locator('#section-prompt').textContent(),/Click an origin plane or a flat face of a body/);
 const hidden=await at(page,[30,10,0]);await hover(page,'origin:XY');
 await page.mouse.click(hidden.x,hidden.y);await picking(page,false);
 assert.deepEqual((await snapshot(page)).refs,[{kind:'origin',name:'XY'}],'the hidden origin plane is picked while it shows');
 await page.waitForFunction(()=>document.querySelector('canvas').dataset.originDrawn==='false');
 assert.equal(await page.locator('#toggle-origin').getAttribute('aria-pressed'),'false','the eye stays off');
 await page.locator('#toggle-origin').click();
 await page.waitForFunction(()=>document.querySelector('canvas').dataset.originDrawn==='true');
 await page.locator('#solid-analysis-cancel').click();await picking(page,false);
 assert.equal(await page.locator('.analysis-row').count(),1,'Cancel saves nothing');
 await throughBodies(page);
 console.log('PASS '+mode+': Section Analysis plane picking');
}
