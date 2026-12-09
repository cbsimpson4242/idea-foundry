import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { browserModes } from './browser-modes.js';
const evidence=process.env.PATTERN_EVIDENCE||'.cache/pattern';await mkdir(evidence,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',chromiumSandbox:true,headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try { for(const mode of process.env.PATTERN_DEV_ONLY?['development']:browserModes()) {
 const {createServer,preview}=await import('vite');const server=mode==='development'?await createServer({optimizeDeps:{include:['replicad','replicad-opencascadejs']},server:{host:'127.0.0.1',port:0,hmr:false}}):await preview({preview:{host:'127.0.0.1',port:0}});if(mode==='development')await server.listen();
 const page=await browser.newPage({viewport:{width:1400,height:1000}});const errors=[];await page.addInitScript(()=>{const NativeResize=window.ResizeObserver;window.ResizeObserver=class extends NativeResize{constructor(cb){super(entries=>window.__delayResize?setTimeout(()=>cb(entries),150):cb(entries));}};const Native=window.Worker;window.Worker=class extends Native{constructor(...a){super(...a);this.addEventListener('message',ev=>{if(window.__holdNext&&ev.data.mesh){ev.stopImmediatePropagation();window.__holdNext=false;window.__held={worker:this,data:ev.data};}});}};});page.on('pageerror',e=>{errors.push(e.message);console.error('PAGE ERROR',e.stack);});
 try {await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);await page.waitForSelector('#status[data-state="ready"]',{timeout:60000});assert.deepEqual(errors,[]);console.log(`PASS ${mode}: real kernel bootstrap`);
 if(!process.env.PATTERN_BOOTSTRAP_ONLY){const pickOnly=Boolean(process.env.PATTERN_FEATURE_PICK_ONLY);const axisOnly=Boolean(process.env.PATTERN_AXIS_ONLY)||pickOnly;const {exercisePatterns}=await import('./patterns-browser.js');if(!process.env.PATTERN_EXTENDED_ONLY&&!axisOnly)await exercisePatterns(page,mode,evidence);const {exercisePatternsExtended}=await import('./patterns-extended-browser.js');if(!axisOnly)await exercisePatternsExtended(page,mode,evidence);
 // The reported cup-and-pin Circular Pattern axis scenario (PATTERN_AXIS_ONLY runs only this part).
 const {exercisePatternAxis}=await import('./pattern-axis-browser.js');if(!pickOnly)await exercisePatternAxis(page,mode,evidence);assert.deepEqual(errors,[]);
 // The reported speaker-baffle Features pick: a hole selected by its wall, patterned 8 times about the disk (PATTERN_FEATURE_PICK_ONLY runs only this part).
 if(!process.env.PATTERN_AXIS_ONLY){const {exercisePatternFeaturePick}=await import('./pattern-feature-pick-browser.js');await exercisePatternFeaturePick(page,mode,evidence);assert.deepEqual(errors,[]);}}
 }catch(e){console.error('STATE',await page.locator('#status').textContent());console.error('DETAIL',await page.locator('#status').evaluate(e=>({...e.dataset})));console.error('NOTE',await page.locator('#pattern-note').textContent());console.error('PATH',await page.locator('#pattern-path-ref').textContent());await page.screenshot({path:`${evidence}/${mode}-failure.png`});throw e;}finally{await page.close();await server.close();}
 }}finally{await browser.close();}
