import {chromium} from 'playwright';
import {mkdir} from 'node:fs/promises';
import {exerciseSectionMove} from './section-move-browser.js';
import {browserModes} from './browser-modes.js';
// A kept Section Analysis stays on while a body is moved, copied, accepted or cancelled; touching parts' caps are hatched apart
// and outlined (tests/section-move-browser.js). Screenshots go to the ignored .cache/ folder.
await mkdir('.cache',{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',chromiumSandbox:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{
 for(const mode of browserModes()){
  const {createServer,preview}=await import('vite');
  const server=mode==='development'?await createServer({optimizeDeps:{include:['replicad','replicad-opencascadejs']},server:{host:'127.0.0.1',port:0,hmr:false}}):await preview({preview:{host:'127.0.0.1',port:0}});
  if(mode==='development')await server.listen();
  const page=await browser.newPage({viewport:{width:1400,height:1000}}),errors=[];
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.stack);});page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  try{
   await page.addInitScript(()=>{window.__drawnFrames=[];});
   await page.goto('http://127.0.0.1:'+server.httpServer.address().port);
   await exerciseSectionMove(page,{shots:'.cache',mode});
   if(errors.length)throw new Error(errors.join('\n'));
   console.log('PASS '+mode+': a kept section stays on while a body is moved; touching parts are hatched apart');
  }catch(error){
   console.error('ANALYSIS',await page.locator('#viewport').getAttribute('data-solid-analysis').catch(()=>null));
   console.error('CANVAS',await page.locator('canvas').getAttribute('data-analysis').catch(()=>null));
   console.error('STATUS',await page.locator('#status').innerText().catch(()=>null));
   await page.screenshot({path:'.cache/'+mode+'-section-move-failure.png'}).catch(()=>{});throw error;
  }finally{await page.close();if(mode==='development')await server.close();else await new Promise(r=>server.httpServer.close(r));}
 }
}finally{await browser.close();}
