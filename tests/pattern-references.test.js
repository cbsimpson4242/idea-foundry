import assert from 'node:assert/strict';
import {before,test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {initializeKernel,evaluateDocument,createDocumentEvaluator} from '../src/kernel.js';
import {resolveFeatures} from '../src/document.js';
import {planeFromNormal,planePoint} from '../src/frames.js';
before(async()=>initializeKernel({wasmBinary:await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm')))}));
const box=(id='a',rest={})=>({id,type:'box',operation:'new',placement:{origin:'XY'},u:0,v:0,length:2,width:3,height:4,...rest});
const run=fs=>evaluateDocument(resolveFeatures(fs));
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-4,`${a} != ${b}`);
const bounds=(m,id)=>{let fs=m.faces.filter(f=>f.body===id);return {min:[0,1,2].map(i=>Math.min(...fs.map(f=>f.bounds.min[i]))),max:[0,1,2].map(i=>Math.max(...fs.map(f=>f.bounds.max[i])))};};
test('mixed line/arc chains on a tilted plane use exact cumulative arc length',()=>{
 const plane=planeFromNormal([1,1,1],[10,20,30]);const s={id:'s',type:'sketch',placement:{frame:plane},points:[{id:'o',u:0,v:0},{id:'s',u:10,v:0},{id:'c',u:10,v:10},{id:'e',u:20,v:10}],entities:[{id:'l',kind:'line',a:'o',b:'s',construction:true},{id:'arc',kind:'arc',c:'c',s:'s',e:'e',ccw:true,construction:true}],constraints:[],next:9};
 const p={id:'p',type:'pattern',kind:'path',objectType:'bodies',objects:['a'],path:[{sketch:'s',entity:'l'},{sketch:'s',entity:'arc'}],count:2,spacing:10+5*Math.PI,orientation:'identical'};
 const m=run([box(),s,p]);const from=planePoint(plane,0,0),to=planePoint(plane,20,10);for(let i=0;i<3;i++)near(bounds(m,'p:1:a').min[i],to[i]-from[i]);
 const reversed=run([box(),s,{...p,reverse:true}]);for(let i=0;i<3;i++)near(bounds(reversed,'p:1:a').min[i],from[i]-to[i]);
});
test('cylindrical face references evaluate patterns end-to-end and refuse missing faces',()=>{
 const cylinder={id:'c',type:'cylinder',operation:'new',placement:{origin:'XY'},u:20,v:30,diameter:10,height:10};const p={id:'p',type:'pattern',kind:'circular',objectType:'bodies',objects:['a'],axis:{body:'c',face:{center:[20,30,5]}},count:2,angle:360};const fs=[box('a',{u:27,v:30}),cylinder,p];const m=run(fs);near(bounds(m,'p:1:a').max[0],13);near(bounds(m,'p:1:a').max[1],30);
 const cache=createDocumentEvaluator();try{cache.evaluate(resolveFeatures(fs.slice(0,2)));assert.deepEqual(cache.evaluate(resolveFeatures(fs)),m);assert.throws(()=>cache.evaluate(resolveFeatures([...fs.slice(0,2),{...p,axis:{body:'c',face:{center:[20,30,99]}}}])),/no longer exists|ambiguous/);assert.deepEqual(cache.evaluate(resolveFeatures(fs)),m);}finally{cache.dispose();}
});
test('selected straight body edge supplies a rectangular direction without moving its reference body',()=>{
 const reference=box('reference',{length:10,width:10,height:10}),a=box('a',{u:30});const seed=run([reference,a]);const edge=seed.edges.find(e=>e.body==='reference'&&Math.abs(e.a[2]-e.b[2])>9);assert.ok(edge);const p={id:'p',type:'pattern',kind:'rectangular',objectType:'bodies',objects:['a'],directions:[{reference:{body:'reference',edge:{a:edge.a,m:edge.m,b:edge.b}},count:2,spacing:15}]};const m=run([reference,a,p]);near(m.bodies.find(b=>b.id==='reference').volume,1000);near(Math.abs(bounds(m,'p:1,0:a').min[2]),15);
});
