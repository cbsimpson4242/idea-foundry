import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { initializeKernel, evaluateDocument, createDocumentEvaluator } from '../src/kernel.js';
import { resolveFeatures, validateFeature, featureEqual, describeFeature, featureName, isEdit } from '../src/document.js';
before(async () => initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));
const box = (id='a',rest={}) => ({id,type:'box',operation:'new',placement:{origin:'XY'},u:0,v:0,length:2,width:3,height:4,...rest});
const rect = (rest={}) => ({id:'p',type:'pattern',kind:'rectangular',objectType:'bodies',objects:['a'],directions:[{reference:{origin:'X'},count:3,spacing:10}],...rest});
const run = fs => evaluateDocument(resolveFeatures(fs));
const ids = m => m.bodies.map(b=>b.id);
const near = (a,b) => assert.ok(Math.abs(a-b)<1e-5, `${a} != ${b}`);
const bounds = (m,id) => {const fs=m.faces.filter(f=>f.body===id);return {min:[0,1,2].map(i=>Math.min(...fs.map(f=>f.bounds.min[i]))),max:[0,1,2].map(i=>Math.max(...fs.map(f=>f.bounds.max[i])))};};
test('pattern document validation, edit classification, equality and naming',()=>{
 validateFeature(rect()); assert.ok(isEdit(rect())); assert.ok(featureEqual(rect(),rect()));
 assert.equal(featureEqual(rect(),rect({suppressed:['1,0']})),false);
 assert.match(describeFeature(rect()),/Rectangular.*3/);assert.equal(featureName([rect()],'p'),'Pattern 1');
 for(const p of [rect({compute:'adjust'}),rect({objects:[]}),rect({directions:[{reference:{origin:'X'},count:101,spacing:1}]}),rect({directions:[{reference:{origin:'X'},count:3,spacing:0}]}),rect({suppressed:['0,0']})]) assert.throws(()=>validateFeature(p));
 const s={id:'s',type:'sketch',placement:{origin:'XY'},points:[],entities:[],constraints:[]};
 assert.equal(featureEqual(s,{...s,patterns:[{id:'sp'}]}),false);
});
test('rectangular exact bodies, stable suppression, upstream edits and two directions',()=>{
 const p=rect(); const m=run([box(),p]);assert.deepEqual(ids(m),['a','p:1,0:a','p:2,0:a']);near(m.volume,72);near(bounds(m,'p:2,0:a').min[0],20);
 const sup=run([box('a',{length:4}),rect({suppressed:['1,0']})]);assert.deepEqual(ids(sup),['a','p:2,0:a']);near(sup.volume,96);
 const grid=run([box(),rect({directions:[...p.directions,{reference:{origin:'Y'},count:2,spacing:7}]})]); assert.equal(grid.bodies.length,6);near(bounds(grid,'p:2,1:a').min[1],7);
 assert.throws(()=>run([box(),rect({directions:[p.directions[0],{reference:{origin:'X'},count:3,spacing:10}]})]),/coincident|parallel/i);
});
test('circular off-origin, partial and symmetric distributions preserve exact geometry',()=>{
 const p={id:'p',type:'pattern',kind:'circular',objectType:'bodies',objects:['a'],axis:{vector:[0,0,1],point:[10,0,0]},count:4,angle:360};
 const m=run([box('a',{u:12,v:0}),p]); assert.equal(m.bodies.length,4);near(m.volume,96);near(bounds(m,'p:2:a').max[0],8);
 const partial=run([box('a',{u:12}),{...p,count:3,angle:90}]);near(bounds(partial,'p:2:a').min[1],2);
 const sym=run([box('a',{u:12}),{...p,count:3,angle:180,distribution:'symmetric'}]);near(bounds(sym,'p:2:a').max[1],-2);
});
test('feature cuts repeat tools, not cut stock, and cached prefix replay is equivalent',()=>{
 const stock=box('stock',{length:40,width:10,height:5}); const hole=box('hole',{operation:'cut',u:2,v:2,length:2,width:2,height:5});
 const p=rect({objectType:'features',objects:['hole']}); const fs=[stock,hole,p]; const m=run(fs);
 assert.deepEqual(ids(m),['stock']);near(m.volume,1940);
 const cache=createDocumentEvaluator();try { cache.evaluate(resolveFeatures([stock,hole]));assert.deepEqual(cache.evaluate(resolveFeatures(fs)),m); assert.deepEqual(cache.evaluate(resolveFeatures(fs)),m);
 assert.throws(()=>cache.evaluate(resolveFeatures([...fs,{...rect(),id:'bad',objects:['gone']}])),/no longer exists|missing/i);assert.deepEqual(cache.evaluate(resolveFeatures(fs)),m);
 const edited=[{...stock,height:7},{...hole,height:7},p];assert.deepEqual(cache.evaluate(resolveFeatures(edited)),run(edited));
 } finally {cache.dispose();}
});
export {box,rect,run,near,bounds,ids};
