import {chromium} from 'playwright';
import {mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {exerciseSectionLive,instrument} from './section-live-browser.js';
import {browserModes} from './browser-modes.js';
// Section Analysis follows the pointer: the plane and a filled cut are drawn at once, the exact caps follow; drags snap to whole
// millimetres; a burst ends with the last plane only; missed bodies are not cut; OK and Cancel (tests/section-live-browser.js).
await mkdir('.cache',{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',chromiumSandbox:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{
 for(const mode of browserModes()){
  const {createServer,preview}=await import('vite');
  const server=mode==='development'?await createServer({optimizeDeps:{include:['replicad','replicad-opencascadejs']},server:{host:'127.0.0.1',port:0,hmr:false}}):await preview({preview:{host:'127.0.0.1',port:0}});
  if(mode==='development')await server.listen();
  const page=await browser.newPage({viewport:{width:1280,height:860}}),errors=[];
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.stack);});page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  try{
   await page.addInitScript(instrument);
   await page.goto('http://127.0.0.1:'+server.httpServer.address().port);
   await exerciseSectionLive(page,{file:resolve('.cache/section-live-drilled-blocks.foundry.json'),shots:'.cache',mode});
   if(errors.length)throw new Error(errors.join('\n'));
   console.log('PASS '+mode+': Section Analysis follows the pointer');
  }catch(error){
   console.error('ANALYSIS',await page.locator('#viewport').getAttribute('data-solid-analysis').catch(()=>null));
   console.error('CANVAS',await page.locator('canvas').getAttribute('data-analysis').catch(()=>null));
   console.error('POSTS',JSON.stringify(await page.evaluate(()=>window.__posts.filter(p=>p.kind!=='evaluate')).catch(()=>null)));
   console.error('STATUS',await page.locator('#status').textContent().catch(()=>null));
   await page.screenshot({path:'.cache/'+mode+'-section-live-failure.png'});throw error;
  }finally{await page.close();if(mode==='development')await server.close();else await new Promise(r=>server.httpServer.close(r));}
 }
}finally{await browser.close();}
