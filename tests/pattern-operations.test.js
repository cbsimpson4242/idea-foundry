import assert from 'node:assert/strict';
import {before,test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {initializeKernel,evaluateDocument,createDocumentEvaluator} from '../src/kernel.js';
import {resolveFeatures} from '../src/document.js';
import {analyzeSketch} from '../src/sketch-profiles.js';
import {multi,extrudeOf} from './sketch-fixtures.js';
before(async()=>initializeKernel({wasmBinary:await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm')))}));
const box=(id='a',rest={})=>({id,type:'box',operation:'new',placement:{origin:'XY'},u:0,v:0,length:2,width:3,height:4,...rest});
const rect=(rest={})=>({id:'p',type:'pattern',kind:'rectangular',objectType:'bodies',objects:['a'],directions:[{reference:{origin:'X'},count:3,spacing:10}],...rest});
const run=fs=>evaluateDocument(resolveFeatures(fs));
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-4,`${a} != ${b}`);
test('geometrically coincident body instances are rejected, but can be suppressed',()=>{
 const a=box('a',{u:-1,v:-1,width:2});const p={id:'p',type:'pattern',kind:'circular',objectType:'bodies',objects:['a'],axis:{origin:'Z'},count:2,angle:360};
 assert.throws(()=>run([a,p]),/coincident/);assert.equal(run([a,{...p,suppressed:['1']}]).bodies.length,1);
});
test('round features pattern their exact material delta, not the whole owner',()=>{
 const stock=box('stock',{length:40,width:10,height:5});const bumps=[2,12,22].map((u,i)=>box('b'+i,{operation:'join',u,v:2,length:2,width:2,height:7}));const fs=[stock,...bumps],before=run(fs);
 const edge=before.edges.find(e=>Math.abs(e.m[0]-2)<1e-6&&Math.abs(e.m[2]-7)<1e-6);assert.ok(edge);
 const round={id:'r',type:'round',body:'stock',edges:[edge],kind:'fillet',size:.3};const once=run([...fs,round]);const p=rect({objectType:'features',objects:['r']});const all=run([...fs,round,p]);near(before.volume-all.volume,3*(before.volume-once.volume));assert.equal(all.bodies.length,1);
 const cache=createDocumentEvaluator();try{cache.evaluate(resolveFeatures([...fs,round]));assert.deepEqual(cache.evaluate(resolveFeatures([...fs,round,p])),all);}finally{cache.dispose();}
});
test('face edits repeat their exact added material as operations',()=>{
 const stock=box('stock',{length:40,width:10,height:5});const face={id:'face',type:'face',body:'stock',plane:{axis:'z',sign:1,offset:5},pivot:[20,5,5],distance:2,tilt:[0,0]};const p=rect({objectType:'features',objects:['face'],directions:[{reference:{origin:'Z'},count:2,spacing:2}]});near(run([stock,face,p]).volume,3600);
});
test('Combine Intersect repeats the transformed Boolean operation, with atomic empty refusal',()=>{
 const stock=box('stock',{length:40,width:10,height:5}),tool=box('tool',{length:30,width:10,height:5});const intersect={id:'k',type:'combine',target:'stock',tools:['tool'],operation:'intersect',keep:false};const p=rect({objectType:'features',objects:['k']});const fs=[stock,tool,intersect,p];const m=run(fs);near(m.volume,500);assert.equal(m.bodies.length,1);const cache=createDocumentEvaluator();try{cache.evaluate(resolveFeatures(fs.slice(0,3)));assert.deepEqual(cache.evaluate(resolveFeatures(fs)),m);assert.throws(()=>cache.evaluate(resolveFeatures([...fs.slice(0,3),{...p,directions:[{reference:{origin:'X'},count:3,spacing:30}]}])),/Intersect.*overlap/);assert.deepEqual(cache.evaluate(resolveFeatures(fs)),m);}finally{cache.dispose();}
});
test('Combine Join transforms the tool union atomically, including a late bridge',()=>{
 const stock=box('stock',{length:40,width:10,height:5});const far=box('far',{u:2,v:2,length:2,width:2,lift:8,height:2});const bridge=box('bridge',{u:2,v:2,length:2,width:2,lift:4,height:5});const combine={id:'k',type:'combine',target:'stock',tools:['far','bridge'],operation:'join',keep:false};
 const p=rect({objectType:'features',objects:['k']});const all=run([stock,far,bridge,combine,p]);near(all.volume,2060);assert.equal(all.bodies.length,1);
});
test('feature patterns replay a multi-profile Cut atomically, including missed tools and cached recovery',()=>{
 const stock=box('stock',{length:40,width:10,height:5});
 const sketch=multi([{circle:[1,2,2]},{circle:[1,2,20]}],{id:'sk'});
 const cut=extrudeOf(sketch,analyzeSketch(sketch).profiles.map(p=>p.key),5,'cut','cut');
 const pattern=rect({objectType:'features',objects:['cut'],directions:[{reference:{origin:'X'},count:2,spacing:10}]});
 const prefix=[stock,sketch,cut],features=[...prefix,pattern],fresh=run(features);
 near(fresh.volume,2000-2*Math.PI*5);assert.equal(fresh.bodies.length,1);
 const cache=createDocumentEvaluator();try{
  cache.evaluate(resolveFeatures(prefix));assert.deepEqual(cache.evaluate(resolveFeatures(features)),fresh);
  const missed={...pattern,directions:[{reference:{origin:'X'},count:2,spacing:50}]};
  assert.throws(()=>cache.evaluate(resolveFeatures([...prefix,missed])),/does not remove/);
  assert.deepEqual(cache.evaluate(resolveFeatures(features)),fresh);
 }finally{cache.dispose();}
});
