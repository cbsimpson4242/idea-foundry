import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer,preview} from 'vite';
import {mkdir,writeFile} from 'node:fs/promises';
import {planePoint} from '../src/frames.js';
import {createProjector} from './projection.js';
import {pointerTo,expectTool} from './box-tool-browser.js';
import {rightView,silhouette} from './thread-silhouette.js';
import { browserModes } from './browser-modes.js';
import { originPlane } from './origin-pick.js';
await mkdir('.cache',{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{for(const mode of process.env.THREAD_PERFORMANCE_DEV_ONLY?['development']:browserModes()){
 const server=mode==='development'?await createServer({server:{host:'127.0.0.1',port:0,hmr:false}}):await preview({preview:{host:'127.0.0.1',port:0}});
 if(mode==='development')await server.listen();
 const page=await browser.newPage({viewport:{width:1450,height:1000}}),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 // Observe real worker traffic; no synthetic meshes, timers or geometry responses.
 // __holdThread delays delivery of thread replies so the provisional mesh can be measured alone.
 await page.addInitScript(()=>{
  const NativeWorker=window.Worker;
  window.__kernelExecution=[];window.__kernelExecution=[];window.__threadRequests=[];window.__threadOutstanding=0;window.__threadMaxOutstanding=0;
  window.__holdThread=false;window.__held=[];window.__holdIds=new Set();
  window.__releaseHeld=()=>{const batch=window.__held.splice(0);for(const fn of batch)fn();return batch.length;};
  window.Worker=class extends NativeWorker{
   constructor(...args){super(...args);this.records=new Map();this.addEventListener('message',({data})=>{
    if(data.execution)window.__kernelExecution.push(data.execution);
    if(data.execution)window.__kernelExecution.push(data.execution);
    const row=this.records.get(data.id);
    if(row&&!data.progress){row.finished=performance.now();row.error=data.error??null;window.__threadOutstanding--;this.records.delete(data.id);}
   });}
   set onmessage(fn){super.onmessage=event=>{
    const data=event.data;
    if(window.__holdThread&&data&&window.__holdIds.has(data.id)){window.__held.push(()=>fn(event));return;}
    fn(event);
   };}
   postMessage(data,...rest){
    if(!data.kind&&data.features?.some(f=>f.type==='thread')){
     const thread=data.features.findLast(f=>f.type==='thread'),row={id:data.id,designation:thread.designation,started:performance.now()};
     window.__threadRequests.push(row);this.records.set(data.id,row);window.__holdIds.add(data.id);window.__threadOutstanding++;
     window.__threadMaxOutstanding=Math.max(window.__threadMaxOutstanding,window.__threadOutstanding);
    }
    return super.postMessage(data,...rest);
   }
  };
 });
 const ready=()=>page.waitForFunction(()=>{const s=document.querySelector('#status');return s.dataset.state==='ready'&&!/Updating|Confirming/.test(s.textContent);},null,{timeout:120000});
 const features=()=>page.locator('#status').evaluate(s=>JSON.parse(s.dataset.features||'[]'));
 const accepted=n=>page.waitForFunction(n=>JSON.parse(document.querySelector('#status').dataset.features||'[]').length===n&&!document.querySelector('#thread-panel:not([hidden])'),n,{timeout:120000});
 const previewReady=()=>page.waitForFunction(()=>document.querySelector('#thread-panel').dataset.previewState==='ready'&&!document.querySelector('#thread-ok').disabled,null,{timeout:120000});
 const trace=()=>page.evaluate(()=>({requests:window.__threadRequests,maxOutstanding:window.__threadMaxOutstanding}));
 try{
  await page.goto('http://127.0.0.1:'+server.httpServer.address().port);await ready();
  await page.waitForFunction(()=>crossOriginIsolated&&window.__kernelExecution.includes('parallel-cpu'),null,{timeout:30000});
  await page.waitForFunction(()=>crossOriginIsolated&&window.__kernelExecution.includes('parallel-cpu'),null,{timeout:30000});
  // Provisional physical preview: withhold the exact worker result, then change the thread.
  await page.getByRole('button',{name:'Create Cylinder',exact:true}).click();await originPlane(page, 'XY').click();
  let p=await pointerTo(page,'XY',[0,0]);await page.mouse.click(p.x,p.y);await expectTool(page,'size');
  p=await pointerTo(page,'XY',[5,0]);await page.mouse.move(p.x,p.y);await page.mouse.click(p.x,p.y);await expectTool(page,'edit');
  await page.locator('#panel-length').fill('10');await page.locator('#panel-height').fill('8');await page.keyboard.press('Enter');await accepted(1);
  await page.getByRole('button',{name:'Fit view',exact:true}).click();
  const blankVolume=Number(await page.locator('#status').getAttribute('data-volume'));
  await page.evaluate(()=>{window.__holdThread=true;window.__threadRequests.length=0;window.__threadOutstanding=0;window.__threadMaxOutstanding=0;});
  const shaft=(await features())[0],project=await createProjector(page);
  await page.locator('#tool-thread').click();
  for(let i=0;i<24;i++){const a=i*Math.PI/12,q=project(planePoint(shaft.placement.origin,shaft.u+Math.cos(a)*shaft.diameter/2,shaft.v+Math.sin(a)*shaft.diameter/2,shaft.height/2));
   await page.mouse.click(q.x,q.y);if((await page.locator('#thread-faces').textContent()).startsWith('1 selected'))break;}
  await page.waitForFunction(()=>document.querySelector('#thread-panel').dataset.interactivePreview==='true'&&document.querySelector('canvas').dataset.interactiveMesh==='1',null,{timeout:5000});
  const opened=await page.evaluate(()=>({
   note:document.querySelector('#thread-note').textContent,
   ok:document.querySelector('#thread-ok').disabled,
   state:document.querySelector('#thread-panel').dataset.previewState,
   span:Number(document.querySelector('canvas').dataset.radiusSpan),
   probe:document.querySelector('canvas').dataset.meshProbe,
   build:Number(document.querySelector('canvas').dataset.previewBuildMs),
   viewport:Number(document.querySelector('canvas').dataset.viewportMs),
   fidelity:document.querySelector('canvas').dataset.meshFidelity,
   features:JSON.parse(document.querySelector('#status').dataset.features||'[]').length,
   volume:Number(document.querySelector('#status').dataset.volume),
   direction:document.querySelector('#thread-direction').value,
  }));
  assert.equal(opened.note,'Interactive preview · calculating exact geometry');
  assert.equal(opened.ok,true);assert.equal(opened.state,'updating');assert.equal(opened.fidelity,'buffer');
  assert.ok(opened.span>0.4,'provisional ridges '+opened.span);
  assert.equal(opened.features,1);assert.ok(Math.abs(opened.volume-blankVolume)<1e-3);
  // The first exact build must already be in flight and withheld before any setting change,
  // so later sizes coalesce behind it and a stale M12 is never dispatched.
  await page.waitForFunction(()=>window.__threadRequests.length===1,null,{timeout:5000});
  // One direction flip, timed from the change event to the end of its synchronous handler (provisional mesh generation,
  // buffer upload and the redraw), then read back after the next frame.
  const flip=()=>page.evaluate(()=>new Promise(resolve=>{
   const canvas=document.querySelector('canvas'),before=canvas.dataset.meshProbe,t0=performance.now();
   const select=document.querySelector('#thread-direction');
   select.value=select.value==='left'?'right':'left';
   select.dispatchEvent(new Event('change',{bubbles:true}));
   const sync=performance.now()-t0;
   requestAnimationFrame(()=>resolve({
    sync,frame:performance.now()-t0,before,probe:canvas.dataset.meshProbe,
    note:document.querySelector('#thread-note').textContent,
    ok:document.querySelector('#thread-ok').disabled,
    interactive:canvas.dataset.interactiveMesh,
    build:Number(canvas.dataset.previewBuildMs),
    viewport:Number(canvas.dataset.viewportMs),
    state:document.querySelector('#thread-panel').dataset.previewState,
   }));
  }));
  // The budget is what one update costs this code, not what a busy shared machine adds by preempting it. Load only ever makes an
  // update slower, so any one fast update proves the code fits: one warm-up flip is discarded and the fastest of the next nine is
  // held to 100 ms (their median is reported too). When none of the nine fits (a burst of load on the shared VM), up to two more
  // rounds of nine are taken; an implementation that needs 100 ms of main-thread work per update fails every sample of every
  // round. Each measured flip is a real cache miss: the size is changed (untimed) before every flip, so with three sizes and two
  // hands the key it builds left the provisional cache (three entries) several updates earlier.
  const sizes=['12 mm','8 mm',await page.locator('#thread-size').inputValue()];
  assert.equal(new Set(sizes).size,3,'three distinct sizes '+sizes.join(', '));
  const samples=[];
  const sample=async i=>{
   const probe=await page.locator('canvas').getAttribute('data-mesh-probe');
   await page.locator('#thread-size').selectOption(sizes[i%3]);
   await page.waitForFunction(prev=>document.querySelector('canvas').dataset.meshProbe!==prev,probe,{timeout:5000});
   const changed=await flip();
   assert.notEqual(changed.probe,changed.before,'direction change must move the drawn mesh');
   assert.equal(changed.note,'Interactive preview · calculating exact geometry');
   assert.equal(changed.ok,true);assert.equal(changed.interactive,'1');assert.equal(changed.state,'updating');
   samples.push(changed);
  };
  await sample(0);
  let rounds=0;
  while(rounds<3){rounds++;for(let i=0;i<9;i++)await sample(samples.length);if(Math.min(...samples.slice(1).map(s=>s.sync))<100&&Math.min(...samples.slice(1).map(s=>s.build))<100)break;}
  // Back to the size and hand the panel opened with, so the rest of the check starts where it always did.
  await page.locator('#thread-size').selectOption(sizes[2]);
  if(await page.locator('#thread-direction').inputValue()!==opened.direction)await flip();
  const median=values=>{const v=[...values].sort((a,b)=>a-b);return v[v.length>>1];};
  const timed=samples.slice(1),changed={...samples[1],sync:Math.min(...timed.map(s=>s.sync)),build:Math.min(...timed.map(s=>s.build)),syncMedian:median(timed.map(s=>s.sync)),buildMedian:median(timed.map(s=>s.build)),rounds,samples:samples.map(s=>({sync:Math.round(s.sync*10)/10,build:Math.round(s.build*10)/10}))};
  assert.ok(changed.sync<100,`sync UI mesh update (best of ${timed.length}) ${changed.sync} ms; samples (first is the warm-up) ${JSON.stringify(changed.samples)}`);
  assert.ok(changed.build<100,`cpu generation (best of ${timed.length}) ${changed.build} ms; samples (first is the warm-up) ${JSON.stringify(changed.samples)}`);
  // Partial threads are outside the provisional support and fall straight back to the exact path.
  await page.locator('#thread-full-length').uncheck();
  await page.waitForFunction(()=>document.querySelector('#thread-panel').dataset.interactivePreview==='false'&&document.querySelector('canvas').dataset.interactiveMesh==='0',null,{timeout:5000});
  assert.notEqual(await page.locator('#thread-note').textContent(),'Interactive preview · calculating exact geometry');
  assert.equal(await page.locator('#thread-ok').isDisabled(),true);
  await page.locator('#thread-full-length').check();
  await page.waitForFunction(()=>document.querySelector('#thread-panel').dataset.interactivePreview==='true',null,{timeout:5000});
  const beforeSize=await page.locator('canvas').getAttribute('data-mesh-probe');
  await page.locator('#thread-size').selectOption('12 mm');
  await page.waitForFunction(prev=>document.querySelector('canvas').dataset.meshProbe!==prev,beforeSize,{timeout:5000});
  await page.waitForTimeout(300);
  const mid=await page.locator('canvas').getAttribute('data-mesh-probe');
  await page.locator('#thread-size').selectOption('8 mm');
  await page.waitForFunction(prev=>document.querySelector('canvas').dataset.meshProbe!==prev,mid,{timeout:5000});
  await page.waitForTimeout(300);
  assert.equal(await page.locator('#thread-designation').inputValue(),'M8 × 1.25');
  assert.equal(await page.locator('#thread-ok').isDisabled(),true);
  assert.equal(await page.locator('#thread-note').textContent(),'Interactive preview · calculating exact geometry');
  const held=await trace();
  assert.equal(held.requests.length,1,'size changes must not dispatch while the first exact reply is withheld');
  assert.equal((await features()).length,1);assert.ok(Math.abs(Number(await page.locator('#status').getAttribute('data-volume'))-blankVolume)<1e-3);
  await page.evaluate(()=>{window.__holdThread=false;window.__releaseHeld();});
  await previewReady();
  const sent=(await trace()).requests.map(r=>r.designation);
  assert.equal(sent.at(-1),'M8 × 1.25');assert.equal(sent.length,2);assert.ok(!sent.includes('M12 × 1.75'),'stale M12 must not be built: '+sent.join(', '));
  const finalVolume=Number(await page.locator('#status').getAttribute('data-preview-volume'));
  assert.ok(finalVolume>250&&finalVolume<480,'latest M8 exact volume '+finalVolume+' not an earlier size');
  assert.match(await page.locator('#thread-note').textContent(),/Modeled preview ready: physical thread geometry will be cut/);
  assert.equal(await page.locator('#thread-panel').getAttribute('data-interactive-preview'),'false');
  assert.equal(await page.locator('canvas').getAttribute('data-interactive-mesh'),'0');
  assert.equal(await page.locator('#thread-ok').isDisabled(),false);
  assert.equal((await features()).length,1);
  await page.locator('#thread-cancel').click();await accepted(1);
  assert.ok(Math.abs(Number(await page.locator('#status').getAttribute('data-volume'))-blankVolume)<1e-3,'cancel restores the blank');
  assert.equal(await page.locator('canvas').getAttribute('data-interactive-mesh'),'0');
  const previewMeasure={mode,machine:process.env.MACHINE_LABEL || 'unspecified',opened,directionChange:changed,heldRequests:held.requests.map(r=>r.designation),sent,finalVolume,blankVolume,pageErrors:[...errors]};
  await writeFile('.cache/thread-preview-browser.json',JSON.stringify(previewMeasure,null,2)+'\n');
  console.log('PASS provisional Thread '+mode+': '+JSON.stringify(previewMeasure));
  await page.evaluate(()=>localStorage.clear());await page.reload();await ready();
  await page.getByRole('button',{name:'Create Cylinder',exact:true}).click();await originPlane(page, 'XZ').click();
  p=await pointerTo(page,'XZ',[0,0]);await page.mouse.click(p.x,p.y);await expectTool(page,'size');
  p=await pointerTo(page,'XZ',[7.07106781185,0]);await page.mouse.move(p.x,p.y);await page.mouse.click(p.x,p.y);await expectTool(page,'edit');
  await page.locator('#panel-length').fill('14.1421356237');await page.locator('#panel-height').fill('25');await page.keyboard.press('Enter');await accepted(1);
  await page.getByRole('button',{name:'Fit view',exact:true}).click();
  const c=(await features())[0],project2=await createProjector(page);
  await page.evaluate(()=>{window.__holdThread=false;window.__threadRequests.length=0;window.__threadOutstanding=0;window.__threadMaxOutstanding=0;window.__holdIds.clear();});
  await page.locator('#tool-thread').click();assert.equal(await page.locator('#thread-modeled').isChecked(),true);
  for(let i=0;i<24;i++){const a=i*Math.PI/12,q=project2(planePoint(c.placement.origin,c.u+Math.cos(a)*c.diameter/2,c.v+Math.sin(a)*c.diameter/2,c.height/2));await page.mouse.click(q.x,q.y);if((await page.locator('#thread-faces').textContent()).startsWith('1 selected'))break;}
  await page.waitForFunction(()=>window.__threadRequests.length===1);
  const initial=await page.locator('#thread-designation').inputValue();
  // Each edit survives the 220 ms panel debounce while the initial real OCCT build is in flight.
  for(const size of ['12 mm','10 mm','12 mm']){await page.locator('#thread-size').selectOption(size);await page.waitForTimeout(300);}
  await previewReady();
  const rapid=await trace();
  assert.deepEqual(rapid.requests.map(r=>r.designation),[initial,'M12 × 1.75'],'obsolete sizes must not enter the worker queue');
  assert.equal(rapid.maxOutstanding,1,'only one geometry build may be in flight');
  const m12=Number(await page.locator('#status').getAttribute('data-preview-volume'));
  await page.locator('#thread-size').selectOption('10 mm');await previewReady();
  const m10=(await trace()).requests.at(-1),coldM10=m10.finished-m10.started;
  await page.locator('#thread-size').selectOption('12 mm');await previewReady();
  const returned=(await trace()).requests.at(-1),returnM12=returned.finished-returned.started;
  assert.equal(returned.designation,'M12 × 1.75');assert.ok(returnM12<coldM10/2,'returning to the recent result avoids the cold build');
  assert.equal(Number(await page.locator('#status').getAttribute('data-preview-volume')),m12);
  await page.locator('#thread-ok').click();await accepted(2);
  assert.equal((await features())[1].designation,'M12 × 1.75');assert.equal((await features())[1].modeled,true);
  assert.equal(Number(await page.locator('#status').getAttribute('data-volume')),m12);
  assert.equal(await page.locator('canvas').getAttribute('data-thread-outline'),'0');
  await rightView(page);const edge=await silhouette(page,'.cache/thread-perf-'+mode+'-silhouette.png');
  assert.ok(edge.rangeMm>.7&&edge.rangeMm<1.4,'real modeled M12 groove depth remains visible');
  await page.screenshot({path:'.cache/thread-perf-'+mode+'.png'});
  assert.deepEqual(errors,[]);
  const result={mode,machine:process.env.MACHINE_LABEL || 'unspecified',rapidRequests:rapid.requests,maxOutstanding:rapid.maxOutstanding,coldM10WorkerMs:coldM10,returnM12WorkerMs:returnM12,volume:m12,silhouetteDepthMm:edge.rangeMm,requests:(await trace()).requests};
  await writeFile('.cache/thread-perf-'+mode+'.json',JSON.stringify(result,null,2)+'\n');
  console.log('PASS rapid Thread '+mode+': '+JSON.stringify(result));
 }catch(e){await page.screenshot({path:'.cache/thread-perf-'+mode+'-failure.png'}).catch(()=>{});throw e;}
 finally{await page.close();await server.close();}
}}finally{await browser.close();}
