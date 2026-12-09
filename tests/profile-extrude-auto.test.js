import assert from 'node:assert/strict';
import {before,test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {initializeKernel,createDocumentEvaluator} from '../src/kernel.js';
import {analyzeSketch} from '../src/sketch-profiles.js';
import {resolveFeatures} from '../src/document.js';
import {extrudeOf,multi,near} from './sketch-fixtures.js';
before(async()=>initializeKernel({wasmBinary:await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm')))}));
const box=(id,u=0,z=0)=>({id,type:'box',placement:{frame:{axis:'z',sign:1,offset:z}},u,v:0,length:20,width:20,height:20,operation:'new'});
const sketch=(z=20)=>multi([{rect:[10,10,5,5]}],{id:'sk',placement:{frame:{axis:'z',sign:1,offset:z}}});
function infer(prefix,s,d){const e=createDocumentEvaluator();try{const f=extrudeOf(s,analyzeSketch(s).profiles.map(p=>p.key),d,'new','ex');return e.evaluate(resolveFeatures([...prefix,s,f]),{inferProfileOperation:'ex'});}finally{e.dispose();}}
for(const [name,prefix,z,d,op,vol] of [
 ['outward contact',[box('b')],20,5,'join',8500],
 ['inward overlap',[box('b')],20,-5,'cut',7500],
 ['negative detached',[],20,-5,'new',500],
 ['positive adjacent overlap',[box('b'),box('adj',0,30),box('far',60)],20,15,'cut',23500],
 ['mere adjacent touching',[box('adj',0,30)],20,10,'join',9000],
 ['detached with bodies',[box('far',60)],20,5,'new',8500],
 ])test(`profile default: ${name}`,()=>{const r=infer(prefix,sketch(z),d);assert.equal(r.operation,op);near(assert,r.mesh.volume,vol,1e-8);});
test('whole-body inferred Cut is authoritative null; explicit New remains separate',()=>{
 const s=multi([{rect:[20,20,0,0]}],{id:'sk',placement:{origin:'XY'}});const e=createDocumentEvaluator();
 try{const f=extrudeOf(s,analyzeSketch(s).profiles.map(p=>p.key),20,'new','ex'),fs=resolveFeatures([box('b'),s,f]);
 const r=e.evaluate(fs,{inferProfileOperation:'ex'});assert.equal(r.operation,'cut');assert.equal(r.mesh,null);
 assert.equal(e.evaluate(fs).bodies.length,2,'auto query does not poison exact replay cache');
 }finally{e.dispose();}
});

test('classification uses curved solids, not overlapping bounding boxes',()=>{
 const cylinder={id:'b',type:'cylinder',placement:{origin:'XY'},u:0,v:0,diameter:20,height:20,operation:'new'};
 const s=multi([{rect:[1,1,8,8]}],{id:'sk',placement:{origin:'XY'}});
 const r=infer([cylinder],s,5);assert.equal(r.operation,'new');assert.equal(r.mesh.bodies.length,2);
});
test('tilted profile classification is normal-relative, not world down',()=>{
 const frame={origin:[0,0,0],right:[1,0,0],up:[0,.8,.6]};
 const b={...box('b'),placement:{frame}};
 const s=multi([{rect:[10,10,5,5]}],{id:'sk',placement:{frame:{...frame,origin:[0,-12,16]}}});
 for(const [d,op,v]of [[5,'join',8500],[-5,'cut',7500]]){const r=infer([b],s,d);assert.equal(r.operation,op);near(assert,r.mesh.volume,v);}
});
test('inference evaluates at extrusion prefix, not sketch position or final body list',()=>{
 const s=sketch(0),f=extrudeOf(s,analyzeSketch(s).profiles.map(p=>p.key),5,'new','ex');const e=createDocumentEvaluator();
 try{
  let fs=resolveFeatures([s,box('b'),f,box('later',60)]);
  let r=e.evaluate(fs,{inferProfileOperation:'ex'});assert.equal(r.operation,'cut');near(assert,r.mesh.volume,15500);
  near(assert,e.evaluate(fs).volume,16500); // inferred prefix must not contaminate explicit New replay
  fs=resolveFeatures([s,f,box('later')]);r=e.evaluate(fs,{inferProfileOperation:'ex'});assert.equal(r.operation,'new');near(assert,r.mesh.volume,8500);
 }finally{e.dispose();}
});
test('multi-profile Cut ignores missed profiles and unrelated bodies, and explicit no-op refuses',()=>{
 const s=multi([{rect:[10,10,5,5]},{rect:[10,10,40,40]}],{id:'sk',placement:{origin:'XY'}});
 const e=createDocumentEvaluator();try{
  const f=extrudeOf(s,analyzeSketch(s).profiles.map(p=>p.key),5,'cut','ex');
  const r=e.evaluate(resolveFeatures([box('b'),box('far',60),s,f]));near(assert,r.volume,15500);assert.equal(r.bodies.length,2);
  assert.throws(()=>e.evaluate(resolveFeatures([s,f])),/does not remove/);
  assert.throws(()=>e.evaluate(resolveFeatures([s,{...f,operation:'join'}])),/touch or overlap/);
 }finally{e.dispose();}
});
