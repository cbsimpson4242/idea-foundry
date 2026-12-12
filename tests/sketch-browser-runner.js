import {exerciseProfileExtrudeTargets} from './profile-extrude-targets-browser.js';
import { exerciseProfileExtrudeHandle } from './profile-extrude-handle-browser.js';
import { exerciseProfileSelection } from './profile-selection-browser.js';
import { exerciseProfileDiagnostics } from './profile-diagnostics-browser.js';
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { exerciseSketch } from './sketch-browser.js';
import { exerciseSketchIntegration } from './sketch-integration-browser.js';
import { exerciseSketchMessages } from './sketch-messages-browser.js';
import { browserModes } from './browser-modes.js';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',chromiumSandbox:true,headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
await mkdir('.cache',{recursive:true});
try{
 for(const mode of process.env.SKETCH_DEV_ONLY?['development']:browserModes()){
  const {createServer,preview}=await import('vite');
  const server=mode==='development'?await createServer({optimizeDeps:{include:['replicad','replicad-opencascadejs']},server:{host:'127.0.0.1',port:0,hmr:false}}):await preview({preview:{host:'127.0.0.1',port:0}});
  if(mode==='development')await server.listen();
  const page=await browser.newPage({viewport:{width:1400,height:1000}});const errors=[];page.on('pageerror',e=>{errors.push(e.message);console.error('PAGE ERROR',e.stack);});page.on('crash',()=>console.error(`PAGE CRASHED (${mode})`));
  try{
   await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);await page.waitForSelector('#status[data-state="ready"]',{timeout:60000});
   await exerciseProfileExtrudeHandle(page,mode);
   await exerciseProfileExtrudeTargets(page,mode);
   await exerciseProfileSelection(page,mode);
   await page.setViewportSize({width:1400,height:1000});
   await exerciseProfileDiagnostics(page,mode);
   await exerciseSketchIntegration(page,mode);
   await exerciseSketch(page,mode);
   // A refused sketch command says why in one place (docs/MESSAGES.md), from a new empty document.
   const messages=await browser.newPage({viewport:{width:1400,height:1000}});messages.on('pageerror',e=>{errors.push(e.message);console.error('PAGE ERROR',e.stack);});
   try{await messages.goto(page.url());await messages.waitForSelector('#status[data-state="ready"]',{timeout:60000});await exerciseSketchMessages(messages);}
   finally{await messages.close();}
   if(errors.length)throw new Error(errors.join('\n'));
  }catch(e){
   // Report the original failure first: if the page itself is stuck, the diagnostics below time out and must not replace it.
   console.error(`FAILED ${mode}:`,e.stack||e);
   const probe=async(label,read)=>{try{console.error(label,await read());}catch(error){console.error(label,'unavailable:',error.message.split('\n')[0]);}};
   await probe('STATE',()=>page.locator('#status').innerText({timeout:5000}));
   await probe('DRAFT',()=>page.locator('#viewport').getAttribute('data-sketch-draft',{timeout:5000}));
   await probe('SCREENSHOT',()=>page.screenshot({path:`.cache/${mode}-sketch-failure.png`,timeout:10000}).then(()=>'saved'));
   throw e;
  }
  finally{await page.close();await server.close();}
 }
}finally{await browser.close();}
