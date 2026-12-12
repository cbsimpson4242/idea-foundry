import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer,preview} from 'vite';
import {mkdir} from 'node:fs/promises';
import {planePoint} from '../src/frames.js';
import {createProjector} from './projection.js';
import {pickPlane,pointerTo,expectTool} from './box-tool-browser.js';
import {rightView,silhouette} from './thread-silhouette.js';
import { browserModes } from './browser-modes.js';
import { originPlane } from './origin-pick.js';
import { exerciseThreadNaming, shellThreadNamingProjects } from './shell-thread-naming-browser.js';
await mkdir('.cache',{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
// Development, then production (`npm run build` first); THREAD_BROWSER_DEV_ONLY=1 skips production.
const modes=process.env.THREAD_BROWSER_DEV_ONLY?['development']:browserModes();
const namingProjects=await shellThreadNamingProjects();
try{for(const mode of modes){
 const server=mode==='development'?await createServer({server:{host:'127.0.0.1',port:0,hmr:false}}):await preview({preview:{host:'127.0.0.1',port:0}});
 if(mode==='development')await server.listen();
 const page=await browser.newPage({viewport:{width:1280,height:850}}),errors=[];
 page.on('pageerror',e=>{errors.push(e.message);console.error(e.stack);});
 const features=()=>page.locator('#status').evaluate(el=>JSON.parse(el.dataset.features||'[]'));
 const ready=()=>page.waitForFunction(()=>{const s=document.querySelector('#status');return s.dataset.state==='ready'&&!s.textContent.includes('Updating')&&!s.textContent.includes('Confirming');},null,{timeout:90000});
 const accepted=n=>page.waitForFunction(n=>JSON.parse(document.querySelector('#status').dataset.features||'[]').length===n&&!document.querySelector('#thread-panel:not([hidden])'),n,{timeout:90000});
 const modeKey='idea-foundry.thread-mode.v1',sizeKey='idea-foundry.thread-settings.v1';
 const pref=()=>page.evaluate(k=>localStorage.getItem(k),modeKey),legacy=()=>page.evaluate(k=>localStorage.getItem(k),sizeKey);
 const setPref=modeled=>page.evaluate(([k,m])=>localStorage.setItem(k,JSON.stringify({version:1,modeled:m})),[modeKey,modeled]);
 const previewReady=()=>page.waitForFunction(()=>document.querySelector('#thread-panel').dataset.previewState==='ready'&&!document.querySelector('#thread-ok').disabled,null,{timeout:120000});
 const volume=async(name='data-volume')=>Number(await page.locator('#status').getAttribute(name));
 const statusText=()=>page.locator('#status').textContent();
 const title=id=>page.locator('.timeline-feature[data-id="'+id+'"]').getAttribute('title');
 async function pickCylinder(c){
  const project=await createProjector(page);
  for(let i=0;i<24;i++){const a=2*Math.PI*i/24,pt=project(planePoint(c.placement.origin,c.u+Math.cos(a)*c.diameter/2,c.v+Math.sin(a)*c.diameter/2,c.height/2));
   await page.mouse.click(pt.x,pt.y);
   if((await page.locator('#thread-faces').textContent()).startsWith('1 selected'))return;
  }assert.fail('could not pick cylinder side');
 }
 try{
  await page.goto('http://127.0.0.1:'+server.httpServer.address().port);await ready();
  assert.equal(await page.locator('#tool-thread').isDisabled(),true);
  await page.getByRole('button',{name:'Create Cylinder',exact:true}).click();await pickPlane(page,'XY');
  const centre=await pointerTo(page,'XY',[0,0]);await page.mouse.click(centre.x,centre.y);await expectTool(page,'size');
  const rim=await pointerTo(page,'XY',[3,0]);await page.mouse.move(rim.x,rim.y);await page.mouse.click(rim.x,rim.y);await expectTool(page,'edit');
  await page.locator('#panel-length').fill('6');await page.locator('#panel-height').fill('4');await page.keyboard.press('Enter');await accepted(1);
  await page.getByRole('button',{name:'Fit view',exact:true}).click();
  const c=(await features())[0],whole=Number(await page.locator('#status').getAttribute('data-volume'));
  await page.locator('#create-menu-button').click();await page.locator('#create-menu-thread').click();
  assert.equal(await page.locator('#thread-panel').isVisible(),true);assert.equal(await page.locator('#thread-ok').isDisabled(),true);
  // A fresh profile starts physical. The readout states the mode before any face is chosen, without claiming a result.
  assert.equal(await pref(),null);assert.equal(await page.locator('#thread-modeled').isChecked(),true,'fresh sessions default to Modeled');
  assert.equal(await page.locator('#thread-panel').getAttribute('data-mode'),'modeled');
  assert.match(await page.locator('#thread-mode').textContent(),/^Modeled — physical geometry: real thread grooves are cut into the solid/);
  assert.doesNotMatch(await page.locator('#thread-note').textContent(),/preview ready/i);
  assert.equal(await page.locator('label[for="thread-modeled"]').textContent(),'Modeled (physical)');
  // A success message may only ever appear together with a matching worker result.
  await page.evaluate(()=>{const panel=document.querySelector('#thread-panel');window.__threadReadyViolations=[];
   new MutationObserver(()=>{const note=document.querySelector('#thread-note').textContent;if(/preview ready/i.test(note)&&panel.dataset.previewState!=='ready')window.__threadReadyViolations.push(note+' @'+panel.dataset.previewState);})
    .observe(panel,{subtree:true,childList:true,characterData:true,attributes:true});});
  // Before any face is picked the panel already reports the actual profile of the default (smallest) size.
  assert.match(await page.locator('#thread-dimensions').textContent(),/M2 × 0\.4 6g \(external\).*major Ø1\.981/);
  assert.equal(await page.locator('#thread-panel').getAttribute('data-basis'),'basic-clearance');
  await pickCylinder(c);await ready();
  assert.equal(await page.locator('#thread-modeled').isChecked(),true,'picking the first face preserves the Modeled default');
  assert.equal(await page.locator('#thread-designation').inputValue(),'M6 × 1');
  assert.equal(await page.locator('#thread-class').inputValue(),'6g');
  // The published M6 x 1 6g record: actual major/pitch/minor differ from the nominal 6 mm.
  const dimensions=await page.locator('#thread-dimensions').textContent(),basis=await page.locator('#thread-basis').textContent();
  assert.match(dimensions,/M6 × 1 6g \(external\): major Ø5\.884 · pitch Ø5\.268 · minor Ø4\.74[34] mm · pitch 1 mm · 60°/);
  assert.equal(await page.locator('#thread-panel').getAttribute('data-basis'),'reference-dimensions');
  assert.match(basis,/Reference dimensions.*published Fusion thread-library record.*not the current library/);
  assert.match(await page.locator('#thread-panel').textContent(),/not the full Fusion thread library or a certified class-fit calculation/);
  await previewReady();
  assert.match(await page.locator('#thread-note').textContent(),/Modeled preview ready: physical thread geometry will be cut/);
  // Explicitly choose Cosmetic: the readout must plainly say there are no physical grooves.
  await page.locator('#thread-modeled').uncheck();
  assert.equal(await page.locator('#thread-panel').getAttribute('data-mode'),'cosmetic');
  assert.match(await page.locator('#thread-mode').textContent(),/^Cosmetic — appearance only: no physical grooves/);
  await previewReady();
  assert.match(await page.locator('#thread-note').textContent(),/Cosmetic preview ready: no physical grooves, solid unchanged/);
  await page.screenshot({path:'.cache/thread-'+mode+'-cosmetic-panel.png'});
  assert.equal(await pref(),null,'Cancel/preview never writes the preference');
  await page.locator('#thread-ok').click();await accepted(2);assert.equal((await features())[1].modeled,false);
  assert.ok(Math.abs(Number(await page.locator('#status').getAttribute('data-volume'))-whole)<1e-4);
  // After commit the mode is visible: status line, timeline title and its accessible text.
  assert.match(await statusText(),/threads: 1 cosmetic \(appearance only, no grooves\)/);
  assert.match(await title('f2'),/Cosmetic/);assert.match(await page.locator('.timeline-feature[data-id="f2"] .sr-only').textContent(),/Cosmetic/);
  assert.equal(await pref(),JSON.stringify({version:1,modeled:false}),'the applied choice is remembered');
  assert.equal(await legacy(),null,'Remember Size is off, so no size record exists');
  // The explicit choice is respected by the next session, independently of Remember Size; Cancel leaves it alone.
  await page.locator('#tool-thread').click();
  assert.equal(await page.locator('#thread-modeled').isChecked(),false,'explicit Cosmetic is respected');
  assert.equal(await page.locator('#thread-remember').isChecked(),false);
  await page.locator('#thread-modeled').check();await page.locator('#thread-cancel').click();
  assert.equal(await pref(),JSON.stringify({version:1,modeled:false}));
  // Editing always shows the feature's own stored mode, whatever the new-thread preference is; Cancel changes nothing.
  await setPref(true);
  await page.locator('.timeline-feature[data-id="f2"]').dblclick();
  assert.equal(await page.locator('#thread-modeled').isChecked(),false,'editing shows the stored Cosmetic value');
  assert.equal(await page.locator('#thread-panel').getAttribute('data-mode'),'cosmetic');
  await page.locator('#thread-modeled').check();await previewReady();
  await page.locator('#thread-cancel').click();await accepted(2);
  assert.equal((await features())[1].modeled,false);assert.equal(await pref(),JSON.stringify({version:1,modeled:true}),'Cancel keeps the committed feature and preference');
  assert.ok(Math.abs(await volume()-whole)<1e-4);
  await setPref(false);
  await page.locator('.timeline-feature[data-id="f2"]').dblclick();
  await page.locator('#thread-modeled').check();
  await page.locator('#thread-full-length').uncheck();
  await page.locator('#thread-offset').fill('3');await page.locator('#thread-length').fill('2');
  assert.equal(await page.locator('#thread-ok').isDisabled(),true);
  assert.match(await page.locator('#thread-note').textContent(),/exceed/);
  await page.locator('#thread-offset').fill('1');
  await page.locator('#thread-direction').selectOption('left');
  await page.waitForFunction(()=>document.querySelector('#thread-ok').disabled===false,null,{timeout:90000});
  const pv=Number(await page.locator('#status').getAttribute('data-preview-volume'));assert.ok(pv<whole-1);
  await page.screenshot({path:'.cache/thread-'+mode+'-preview.png'});
  await page.keyboard.press('Enter');await accepted(2);
  assert.equal((await features())[1].modeled,true);assert.equal((await features())[1].direction,'left');
  assert.equal(await pref(),JSON.stringify({version:1,modeled:true}),'converting an existing feature records the applied mode');
  assert.match(await statusText(),/threads: 1 modeled \(physical\)/);assert.match(await title('f2'),/Modeled/);
  await page.locator('#undo').click();await ready();assert.equal((await features())[1].modeled,false);
  assert.equal(await pref(),JSON.stringify({version:1,modeled:true}),'undo does not rewrite the preference');
  await page.locator('#redo').click();await ready();assert.equal((await features())[1].modeled,true);
  await page.locator('.timeline-feature[data-id="f2"]').dblclick();await page.locator('#thread-length').fill('1');await page.keyboard.press('Escape');
  await accepted(2);assert.equal((await features())[1].length,2);
  await page.setViewportSize({width:560,height:780});await page.locator('.timeline-feature[data-id="f2"]').dblclick();await ready();
  const bounds=await page.locator('#thread-panel').boundingBox();assert.ok(bounds.x>=0&&bounds.x+bounds.width<=560);
  await page.keyboard.press('Escape');assert.deepEqual(errors,[]);
  assert.deepEqual(await page.evaluate(()=>window.__threadReadyViolations),[],'no success message without a matching result');
  console.log('PASS '+mode+': fresh Modeled default, pick preserves mode, explicit cosmetic remembered, edit/cancel/undo/redo, real face pick, cosmetic, modeled left-hand partial preview, validation/recovery, edit, cancel, undo/redo, narrow panel');
  // Reproduce the user's drawn, nonstandard horizontal shaft and a stale M3 browser preference.
  await page.setViewportSize({width:1450,height:1000});
  await page.reload();await ready();
  await page.evaluate(()=>localStorage.setItem('idea-foundry.thread-settings.v1',JSON.stringify({remember:true,settings:{threadType:'ISO Metric profile',size:'3 mm',designation:'M3 × 0.35',class:'6g',direction:'right',modeled:false}})));
  await page.getByRole('button',{name:'Create Cylinder',exact:true}).click();
  await originPlane(page, 'XZ').click();
  const largeCentre=await pointerTo(page,'XZ',[0,0]);await page.mouse.click(largeCentre.x,largeCentre.y);await expectTool(page,'size');
  const largeRim=await pointerTo(page,'XZ',[22.360679775,0]);await page.mouse.move(largeRim.x,largeRim.y);await page.mouse.click(largeRim.x,largeRim.y);await expectTool(page,'edit');
  await page.locator('#panel-length').fill('44.72135955');await page.locator('#panel-height').fill('25');
  await page.keyboard.press('Enter');await accepted(1);
  await page.getByRole('button',{name:'Fit view',exact:true}).click();
  const large=(await features())[0],oldVolume=Number(await page.locator('#status').getAttribute('data-volume')),oldTriangles=Number(await page.locator('canvas').getAttribute('data-triangles'));
  // The legacy Remember Size record above says modeled:false. It must not set the mode: no mode preference exists, so Modeled.
  await page.evaluate(k=>localStorage.removeItem(k),modeKey);
  await page.locator('#tool-thread').click();
  assert.equal(await page.locator('#thread-modeled').isChecked(),true,'a legacy modeled:false must not silently select Cosmetic');
  assert.equal(await page.locator('#thread-remember').isChecked(),true);
  await pickCylinder(large);
  assert.equal(await page.locator('#thread-modeled').isChecked(),true,'picking the first face preserves Modeled');
  assert.equal(await page.locator('#thread-designation').inputValue(),'M45 × 4.5','a stale remembered M3 must not hijack the face recommendation');
  await page.waitForFunction(()=>document.querySelector('#thread-panel').dataset.previewState==='ready'&&!document.querySelector('#thread-ok').disabled,null,{timeout:120000});
  // Nominal M45 is a different number from the actual external major of the published 6g record.
  assert.match(await page.locator('#thread-note').textContent(),/Resizing threaded region: Ø44\.721 → Ø44\.687 mm \(actual major diameter for nominal M45\)/);
  assert.match(await page.locator('#thread-dimensions').textContent(),/M45 × 4\.5 6g \(external\): major Ø44\.687 · pitch Ø41\.896 · minor Ø39\.536 mm · pitch 4\.5 mm · 60°/);
  assert.equal(await page.locator('#thread-panel').getAttribute('data-basis'),'reference-dimensions');
  assert.match(await page.locator('#thread-basis').textContent(),/Reference dimensions/);
  const largePreview=Number(await page.locator('#status').getAttribute('data-preview-volume')),threadTriangles=Number(await page.locator('canvas').getAttribute('data-triangles'));
  assert.ok(Math.abs(largePreview-oldVolume)>100,'modeled solid must change');
  assert.ok(threadTriangles>oldTriangles*2,'rendered helical surfaces must replace the smooth wall');
  await page.mouse.move(12,12);
  await page.screenshot({path:'.cache/thread-'+mode+'-large-modeled.png'});
  // Explicit size changes reshape the region rather than blocking on the old blank diameter.
  await page.locator('#thread-size').selectOption('42 mm');
  await page.waitForFunction(()=>document.querySelector('#thread-panel').dataset.previewState==='ready'&&!document.querySelector('#thread-ok').disabled,null,{timeout:120000});
  const smaller=Number(await page.locator('#status').getAttribute('data-preview-volume'));
  // M42 x 4.5 has no referenced record: it is honestly labelled a basic profile with clearance.
  assert.equal(await page.locator('#thread-panel').getAttribute('data-basis'),'basic-clearance');
  assert.match(await page.locator('#thread-dimensions').textContent(),/M42 × 4\.5 6g \(external\): major Ø41\.9\d+ · pitch Ø.* · minor Ø.* mm · pitch 4\.5 mm/);
  assert.match(await page.locator('#thread-basis').textContent(),/Basic profile with standard clearance.*label only.*not a certified fit/);
  assert.match(await page.locator('#thread-note').textContent(),/Resizing threaded region: Ø44\.721 → Ø41\.9\d+ mm \(actual major diameter for nominal M42\)/);
  assert.ok(smaller<largePreview-100);
  await page.keyboard.press('Enter');await accepted(2);
  assert.equal((await features())[1].size,'42 mm');
  // Remember Size saved the size without any mode, and the mode preference was written on its own.
  assert.equal('modeled' in JSON.parse(await legacy()).settings,false);assert.equal(await pref(),JSON.stringify({version:1,modeled:true}));
  assert.deepEqual(errors,[]);
  console.log('PASS '+mode+': drawn 44.721 mm horizontal shaft auto-M45, stale M3 recovery, Modeled preserved before pick, real helical rendered mesh, selected size resizes to M42');

  // ---- The user's confirmed case with real pointer events: a drawn Ø10 × 25 mm XZ shaft, M10 × 1.5, both modes.
  await page.evaluate(()=>localStorage.clear());await page.reload();await ready();
  await page.getByRole('button',{name:'Create Cylinder',exact:true}).click();await originPlane(page, 'XZ').click();
  const m0=await pointerTo(page,'XZ',[0,0]);await page.mouse.click(m0.x,m0.y);await expectTool(page,'size');
  const m1=await pointerTo(page,'XZ',[5,0]);await page.mouse.move(m1.x,m1.y);await page.mouse.click(m1.x,m1.y);await expectTool(page,'edit');
  await page.locator('#panel-length').fill('10');await page.locator('#panel-height').fill('25');await page.keyboard.press('Enter');await accepted(1);
  await page.getByRole('button',{name:'Fit view',exact:true}).click();
  const shaft=(await features())[0],smooth=await volume();
  await page.locator('#tool-thread').click();
  assert.equal(await page.locator('#thread-modeled').isChecked(),true,'a fresh session starts Modeled');
  await pickCylinder(shaft);
  assert.equal(await page.locator('#thread-modeled').isChecked(),true);assert.equal(await page.locator('#thread-designation').inputValue(),'M10 × 1.5');
  await previewReady();
  const modeledPreview=await volume('data-preview-volume');
  await page.locator('#thread-remember').check();
  await page.locator('#thread-ok').click();await accepted(2);
  assert.equal((await features())[1].modeled,true);
  const physical=await volume();
  assert.equal(physical,modeledPreview,'the accepted modeled volume is the matching preview, so it persists past OK');
  assert.ok(physical<smooth-100,'modeled grooves remove material: '+physical+' vs '+smooth);
  // Basic geometry bounds: not below an Ø8 root cylinder, not above the drawn Ø10 shaft.
  assert.ok(physical>Math.PI*16*25&&physical<smooth);
  assert.equal(await page.locator('canvas').getAttribute('data-thread-outline'),'0','a modeled thread has no cosmetic overlay');
  assert.match(await statusText(),/threads: 1 modeled \(physical\)/);assert.match(await title('f2'),/· Modeled$/);
  assert.equal('modeled' in JSON.parse(await legacy()).settings,false);assert.equal(await pref(),JSON.stringify({version:1,modeled:true}));
  await rightView(page);
  const saw=await silhouette(page,'.cache/thread-'+mode+'-M10-modeled-silhouette.png');
  assert.ok(saw.rangeMm>0.5&&saw.rangeMm<1.3,'the top edge of the modeled shaft oscillates by about a thread depth: '+saw.rangeMm+' mm');
  await page.screenshot({path:'.cache/thread-'+mode+'-M10-modeled.png'});
  await page.locator('#undo').click();await ready();assert.equal((await features()).length,1);assert.equal(await volume(),smooth);
  await page.locator('#redo').click();await ready();assert.equal(await volume(),physical);assert.equal((await features())[1].modeled,true);
  // Convert the same feature to Cosmetic: identical solid, continuous silhouette, overlay present, status says so.
  await page.locator('.timeline-feature[data-id="f2"]').dblclick();
  assert.equal(await page.locator('#thread-modeled').isChecked(),true,'editing shows the stored value');
  await page.locator('#thread-modeled').uncheck();await previewReady();
  assert.equal(await volume('data-preview-volume'),smooth,'cosmetic preview is the exact smooth solid');
  await page.locator('#thread-ok').click();await accepted(2);
  assert.equal((await features())[1].modeled,false);assert.equal(await volume(),smooth,'cosmetic keeps exactly the same volume');
  assert.ok(Number(await page.locator('canvas').getAttribute('data-thread-outline'))>0,'cosmetic threads are drawn as an overlay');
  assert.match(await statusText(),/threads: 1 cosmetic \(appearance only, no grooves\)/);assert.match(await title('f2'),/· Cosmetic$/);
  assert.equal(await pref(),JSON.stringify({version:1,modeled:false}));
  const smoothSilhouette=await silhouette(page,'.cache/thread-'+mode+'-M10-cosmetic-silhouette.png');
  assert.ok(smoothSilhouette.rangeMm<0.15,'cosmetic silhouette is continuous: '+smoothSilhouette.rangeMm+' mm');
  assert.ok(Math.abs(smoothSilhouette.shaftMm-10)<0.1,'the drawn Ø10 is not inflated: '+smoothSilhouette.shaftMm);
  await page.screenshot({path:'.cache/thread-'+mode+'-M10-cosmetic.png'});
  // Cancelling a conversion leaves both the committed Cosmetic feature and the preference unchanged.
  await page.locator('.timeline-feature[data-id="f2"]').dblclick();
  assert.equal(await page.locator('#thread-modeled').isChecked(),false);
  await page.locator('#thread-modeled').check();await previewReady();await page.locator('#thread-cancel').click();await accepted(2);
  assert.equal((await features())[1].modeled,false);assert.equal(await volume(),smooth);assert.equal(await pref(),JSON.stringify({version:1,modeled:false}));
  // And converting back is a real edit again.
  await page.locator('.timeline-feature[data-id="f2"]').dblclick();await page.locator('#thread-modeled').check();await previewReady();
  await page.locator('#thread-ok').click();await accepted(2);
  assert.equal((await features())[1].modeled,true);assert.ok(Math.abs(await volume()-physical)<1e-6);
  assert.equal(await page.locator('canvas').getAttribute('data-thread-outline'),'0');assert.equal(await pref(),JSON.stringify({version:1,modeled:true}));
  // A thread on a named cylinder face follows the cylinder made taller (shell-thread-naming-browser.js), in a fresh page.
  await page.goto('http://127.0.0.1:'+server.httpServer.address().port);await ready();
  await exerciseThreadNaming(page,namingProjects);
  assert.deepEqual(errors,[]);
  console.log('PASS '+mode+': confirmed Ø10×25 XZ M10×1.5 — default Modeled '+physical.toFixed(3)+' mm³ (silhouette oscillates '+saw.rangeMm.toFixed(2)+' mm, no overlay); cosmetic '+smooth.toFixed(3)+' mm³ exactly unchanged (silhouette '+smoothSilhouette.rangeMm.toFixed(2)+' mm, overlay drawn); edit conversion, cancel, undo/redo; a thread picked on a named cylinder follows it made taller');

 }catch(e){console.error('STATUS',await page.locator('#status').textContent());await page.screenshot({path:'.cache/thread-'+mode+'-failure.png'}).catch(()=>{});throw e;}
 finally{await page.close();await server.close();}
}}finally{await browser.close();await namingProjects.cleanup();}
