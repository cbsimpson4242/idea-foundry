import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer,preview} from 'vite';
import { browserModes } from './browser-modes.js';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{for(const production of browserModes().map(mode=>mode==='production')){
 const server=production?await preview({preview:{host:'127.0.0.1',port:0}}):await createServer({server:{host:'127.0.0.1',port:0,hmr:false}});
 if(!production)await server.listen();
 try{for(const mode of ['parallel','failed-multi','nonisolated']){
  const page=await browser.newPage();
  await page.addInitScript(()=>{window.executions=[];const Native=Worker;window.Worker=class extends Native{constructor(...args){super(...args);this.addEventListener('message',({data})=>{if(data.execution)window.executions.push(data.execution);});}};});
  if(mode==='failed-multi')await page.route('**/cad/*.js',route=>route.fulfill({status:200,contentType:'text/javascript',headers:{'Cross-Origin-Embedder-Policy':'require-corp'},body:'throw new Error("Deliberate threaded initialization failure");'}));
  if(mode==='nonisolated')await page.route('**/*',async route=>{const response=await route.fetch();const headers=response.headers();delete headers['cross-origin-opener-policy'];await route.fulfill({response,headers});});
  await page.goto('http://127.0.0.1:'+server.httpServer.address().port);
  await page.waitForFunction(()=>document.querySelector('#status').dataset.state==='ready',null,{timeout:45000});
  const execution=await page.evaluate(()=>window.executions);
  assert.equal(execution.at(-1),mode==='parallel'?'parallel-cpu':'single-cpu');
  console.log('PASS kernel initialization',production?'production':'development',mode,execution);
  await page.close();
 }}finally{await server.close();}
}}finally{await browser.close();}
