import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer, preview } from 'vite';
import { exerciseShell, exerciseShellCylinder } from './shell-browser.js';
import { exerciseShellSelectIntegration } from './shell-select-integration-browser.js';
import { exercisePadShell, padProjects } from './pad-browser.js';
import { browserModes } from './browser-modes.js';
import { exerciseShellNaming, shellThreadNamingProjects } from './shell-thread-naming-browser.js';
const pads=await padProjects();
const namingProjects=await shellThreadNamingProjects();
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',chromiumSandbox:true,headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try {
 for (const mode of browserModes()) {
  const server=mode==='development'?await createServer({optimizeDeps:{include:['replicad','replicad-opencascadejs']},server:{host:'127.0.0.1',port:0,hmr:false}}):await preview({preview:{host:'127.0.0.1',port:0}});
  if(mode==='development')await server.listen();
  const page=await browser.newPage({viewport:{width:1400,height:900}});const errors=[];
  // Every exercise opens a fresh page and checks the built-in values (2 mm Inside): what the previous one committed is remembered
  // across page loads (remembered.js), so it is cleared before each load, as in a clean browser profile.
  await page.addInitScript(()=>{try{localStorage.removeItem('idea-foundry.last-values');localStorage.removeItem('idea-foundry.view-preferences');}catch{}});
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.stack);});
  try {await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);await page.waitForSelector('#status[data-state="ready"]',{timeout:60000});await exerciseShell(page);await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);await page.waitForSelector('#status[data-state="ready"]',{timeout:60000});await exerciseShellCylinder(page);await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);await page.waitForSelector('#status[data-state="ready"]',{timeout:60000});await exerciseShellSelectIntegration(page);await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);await page.waitForSelector('#status[data-state="ready"]',{timeout:60000});await exercisePadShell(page,pads);await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);await page.waitForSelector('#status[data-state="ready"]',{timeout:60000});await exerciseShellNaming(page,namingProjects);assert.deepEqual(errors,[]);console.log(`PASS Shell ${mode}: picking, frozen selection, handles, independent thickness, sharp/rounded, cancellation, refusal/retry, commit, Undo/Redo, re-edit, rollback, suppress, delete, closed body, Select integration (pre-selection into Shell, pointer ownership, frozen picking, clean Cancel/OK, filters/menu/Through intact), body on four filleted pads opened from a project file shelled Sharp Inside 5 mm and re-edited to 2 mm Sharp/Rounded at exact volumes, Undo/Redo; a Shell and a push of its rim picked by name follow the block made taller`);}
  catch(e){console.error('STATUS',await page.locator('#status').evaluate(el=>({text:el.textContent,data:{...el.dataset}})));await page.screenshot({path:`.cache/shell-${mode}-failure.png`});throw e;}
  finally {await page.close();await server.close();}
 }
}finally{await browser.close();await namingProjects.cleanup();}
