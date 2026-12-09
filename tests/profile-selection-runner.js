// Focused runner: finished-sketch profile selection (or, with PROFILE_DIAGNOSTICS_ONLY=1, profile
// diagnostics); both are also part of tests/sketch-browser-runner.js. Development then production;
// PROFILE_DEV_ONLY=1 skips production.
import {mkdir} from 'node:fs/promises';
import {chromium} from 'playwright';
import {createServer,preview} from 'vite';
import {exerciseProfileSelection} from './profile-selection-browser.js';
import {exerciseProfileDiagnostics} from './profile-diagnostics-browser.js';
import { browserModes } from './browser-modes.js';
await mkdir('.cache',{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',chromiumSandbox:true,headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{
 for(const mode of process.env.PROFILE_DEV_ONLY?['development']:browserModes()){
  const server=mode==='development'?await createServer({server:{host:'127.0.0.1',port:0,hmr:false}}):await preview({preview:{host:'127.0.0.1',port:0}});
  if(mode==='development')await server.listen();
  const page=await browser.newPage({viewport:{width:1400,height:1000}});const errors=[];page.on('pageerror',e=>{errors.push(e.message);console.error(e);});
  try{
   await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);await page.waitForSelector('#status[data-state="ready"]',{timeout:60000});
   await (process.env.PROFILE_DIAGNOSTICS_ONLY?exerciseProfileDiagnostics:exerciseProfileSelection)(page,mode);
   if(errors.length)throw new Error(errors.join('\n'));
  }catch(e){await page.screenshot({path:`.cache/${mode}-profile-selection-failure.png`});console.error('STATE',await page.locator('#status').innerText());console.error('FEATURES',await page.locator('#status').getAttribute('data-features'));throw e;}
  finally{await page.close();await server.close();}
 }
}finally{await browser.close();}
