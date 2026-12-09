import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer,preview} from 'vite';
import {exerciseExtrude} from './extrude-browser.js';
import {exerciseFaceEdit} from './face-edit-browser.js';
import {exerciseFaceSelection} from './face-selection-browser.js';
import { browserModes } from './browser-modes.js';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{
 for(const mode of browserModes()){
  const server=mode==='development'?await createServer({server:{host:'127.0.0.1',port:0,hmr:false}}):await preview({preview:{host:'127.0.0.1',port:0}});
  if(mode==='development')await server.listen();
  try{
   for(const exercise of [exerciseFaceSelection,exerciseExtrude,exerciseFaceEdit]){
    const page=await browser.newPage({viewport:{width:1200,height:800}}),errors=[];page.on('pageerror',error=>errors.push(error.message));page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
    try{
     await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);await page.waitForSelector('#status[data-state=ready]',{timeout:90000});
     await exercise(page);assert.deepEqual(errors,[]);console.log(`PASS ${mode} ${exercise.name}`);
    }finally{await page.close();}
   }
  }finally{if(mode==='development')await server.close();else await new Promise(resolve=>server.httpServer.close(resolve));}
 }
}finally{await browser.close();}
