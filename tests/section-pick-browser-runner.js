import {chromium} from 'playwright';
import {mkdir} from 'node:fs/promises';
import {exerciseSectionPick} from './section-pick-browser.js';
import {browserModes} from './browser-modes.js';
await mkdir('.cache',{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',chromiumSandbox:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{
 for(const mode of browserModes()){
  const {createServer,preview}=await import('vite');
  const server=mode==='development'?await createServer({optimizeDeps:{include:['replicad','replicad-opencascadejs']},server:{host:'127.0.0.1',port:0,hmr:false}}):await preview({preview:{host:'127.0.0.1',port:0}});
  if(mode==='development')await server.listen();
  const page=await browser.newPage({viewport:{width:1200,height:800}}),errors=[];
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.stack);});page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  try{await page.goto('http://127.0.0.1:'+server.httpServer.address().port);await page.waitForSelector('#status[data-state=ready]',{timeout:60000});await exerciseSectionPick(page,mode);if(errors.length)throw new Error(errors.join('\n'));}
  catch(error){console.error('ANALYSIS',await page.locator('#viewport').getAttribute('data-solid-analysis'));console.error('CANVAS',await page.locator('canvas').evaluate(c=>({planePicking:c.dataset.planePicking,originExtent:c.dataset.originExtent,planeHighlight:c.dataset.planeHighlight,faceHighlight:c.dataset.faceHighlight,camera:c.dataset.camera})));console.error('STATUS',await page.locator('#status').textContent());await page.screenshot({path:'.cache/'+mode+'-section-pick-failure.png'});throw error;}
  finally{await page.close();if(mode==='development')await server.close();else await new Promise(r=>server.httpServer.close(r));}
 }
}finally{await browser.close();}
