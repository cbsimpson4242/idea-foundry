import assert from 'node:assert/strict';
import {before,test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {initializeKernel,evaluateDocument,createDocumentEvaluator} from '../src/kernel.js';
import {resolveFeatures,validateFeature} from '../src/document.js';
import {patternTransforms,transformPatternPoint,patternInstanceId} from '../src/pattern.js';
import {originPatternReference,vectorPatternReference,sketchPatternReference,edgePatternReference,cylindricalPatternReference,createPatternReferenceResolver} from '../src/pattern-references.js';
import {makeCylinder} from 'replicad';
before(async()=>initializeKernel({wasmBinary:await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm')))}));
const box=(id='a',rest={})=>({id,type:'box',operation:'new',placement:{origin:'XY'},u:0,v:0,length:2,width:3,height:4,...rest});
const rect=(rest={})=>({id:'p',type:'pattern',kind:'rectangular',objectType:'bodies',objects:['a'],directions:[{reference:{origin:'X'},count:3,spacing:10}],...rest});
const run=fs=>evaluateDocument(resolveFeatures(fs));
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} != ${b}`);
const bounds=(m,id)=>{let fs=m.faces.filter(f=>f.body===id);return {min:[0,1,2].map(i=>Math.min(...fs.map(f=>f.bounds.min[i]))),max:[0,1,2].map(i=>Math.max(...fs.map(f=>f.bounds.max[i])))};};
test('reference constructors and authoritative layout provide UI anchors and stable keys',()=>{
 assert.deepEqual(originPatternReference('X'),{origin:'X'});assert.deepEqual(vectorPatternReference([1,2,3],[4,5,6]),{vector:[1,2,3],point:[4,5,6]});assert.deepEqual(sketchPatternReference('s','l'),{sketch:'s',entity:'l'});
 const mesh=run([box()]);const e=mesh.edges[0];assert.deepEqual(edgePatternReference(e),{body:'a',edge:{a:e.a,m:e.m,b:e.b}});
 const moved=run([box(),rect(),{id:'mv',type:'move',bodies:['a','p:1,0:a','p:2,0:a'],t:[0,10,0],r:[0,0,0],pivot:[0,0,0]}]);assert.equal(moved.patterns?.[0].id,'p','layout survives replacement of every body');
 const m=run([box(),rect({suppressed:['1,0']})]);const layout=m.patterns[0];assert.equal(layout.id,'p');assert.equal(layout.instances.length,3);assert.ok(layout.instances[0].seed);assert.ok(layout.instances[1].suppressed);assert.deepEqual(transformPatternPoint(layout.instances[2],[2,3,4]),[22,3,4]);assert.equal(patternInstanceId('p','2,0','a'),'p:2,0:a');
});
test('cylindrical face axis comes from the analytic tilted off-origin cylinder',()=>{
 const shape=makeCylinder(3,10,[20,30,40],[0,Math.SQRT1_2,Math.SQRT1_2]);const faces=shape.faces;const wall=faces.find(f=>f.geomType==='CYLINDRE');assert.ok(wall);
 const ref=cylindricalPatternReference('c',wall.center.toTuple());const resolver=createPatternReferenceResolver([],[{id:'c',shape}]);
 try {const axis=resolver.axis(ref);near(axis.point[0],20);near(axis.point[1],30);near(axis.point[2],40);near(Math.abs(axis.direction[1]),Math.SQRT1_2);near(Math.abs(axis.direction[2]),Math.SQRT1_2);}finally{resolver.dispose();faces.forEach(f=>f.delete());shape.delete();}
});
test('rectangular overall extent and symmetric slots are exact and deterministic',()=>{
 const p=rect({mode:'extent',distribution:'symmetric',directions:[{reference:{vector:[1,1,0]},count:5,spacing:40}]});const m=run([box(),p]);near(bounds(m,'p:3,0:a').min[0],20*Math.SQRT1_2);near(bounds(m,'p:4,0:a').min[0],-20*Math.SQRT1_2);
 const cache=createDocumentEvaluator();try{for(const n of [3,5,4]){const fs=[box(),{...p,directions:[{...p.directions[0],count:n}]}];assert.deepEqual(cache.evaluate(resolveFeatures(fs)),run(fs));}}finally{cache.dispose();}
});
test('feature new body copies exact operation and primitive joins repeat material',()=>{
 const newp=rect({objectType:'features'});const m=run([box(),newp]);assert.equal(m.bodies.length,3);near(m.volume,72);
 const stock=box('stock',{length:40,width:10,height:5});const bump=box('bump',{operation:'join',u:2,v:2,length:2,width:2,height:7});const p=rect({objectType:'features',objects:['bump']});near(run([stock,bump,p]).volume,2024);
});
test('late operation failure is atomic and cache survives suppression edits',()=>{
 const stock=box('stock',{length:20,width:10,height:5}),hole=box('h',{operation:'cut',u:2,v:2,length:2,width:2,height:5});const p=rect({objectType:'features',objects:['h']});const cache=createDocumentEvaluator();try{
 const base=cache.evaluate(resolveFeatures([stock,hole]));assert.throws(()=>cache.evaluate(resolveFeatures([stock,hole,p])),/does not remove/);assert.deepEqual(cache.evaluate(resolveFeatures([stock,hole])),base);
 const fs=[stock,hole,{...p,suppressed:['2,0']}];assert.deepEqual(cache.evaluate(resolveFeatures(fs)),run(fs));near(run(fs).volume,960);
 }finally{cache.dispose();}
});
test('missing/unsupported sources and compute modes are explicit, generated ids collision checked',()=>{
 assert.throws(()=>validateFeature(rect({compute:'optimized'})),/unsupported compute/);
 assert.throws(()=>run([box(),rect({objectType:'features',objects:['later']})]),/no longer exists/);
 const mv={id:'mv',type:'move',bodies:['a'],t:[1,0,0],r:[0,0,0],pivot:[0,0,0]};assert.throws(()=>run([box(),mv,rect({objectType:'features',objects:['mv']})]),/Move alone/);
 assert.throws(()=>run([box(),box('p:1,0:a',{u:99}),rect()]),/already exists/);
 const invalid=[{...rect(),objects:['a','a']},rect({suppressed:['88,0']}),rect({directions:[{reference:{origin:'X'},count:10,spacing:2},{reference:{origin:'Y'},count:11,spacing:2}]})];for(const p of invalid)assert.throws(()=>validateFeature(p));
});
test('path closed symmetric reverse and upstream radius edits match cached full replay',()=>{
 const s=r=>({id:'s',type:'sketch',placement:{origin:'XY'},points:[{id:'o',u:0,v:0}],entities:[{id:'c',kind:'circle',c:'o',r,construction:true}],constraints:[],next:3});
 const p={id:'p',type:'pattern',kind:'path',objectType:'bodies',objects:['a'],path:[{sketch:'s',entity:'c'}],count:3,spacing:Math.PI*5,startPercent:25,distribution:'symmetric',reverse:true,orientation:'path'};
 const cache=createDocumentEvaluator();try{for(const r of [10,15,12]){const fs=[box('a',{u:12}),s(r),p];cache.evaluate(resolveFeatures(fs.slice(0,2)));assert.deepEqual(cache.evaluate(resolveFeatures(fs)),run(fs));}}finally{cache.dispose();}
});
