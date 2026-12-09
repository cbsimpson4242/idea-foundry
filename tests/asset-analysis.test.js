
import assert from 'node:assert/strict';import {before,test} from 'node:test';import {readFile} from 'node:fs/promises';import {makeBox} from 'replicad';
import {initializeKernel,createDocumentEvaluator} from '../src/kernel.js';import {resolveFeatures} from '../src/document.js';import {runAssetAnalysis} from '../src/asset-analysis.js';import {runSolidAnalysis} from '../src/solid-analysis.js';import {runInspect} from '../src/inspect-kernel.js';
before(async()=>initializeKernel({wasmBinary:await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm')))}));
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,a+' vs '+b);
test('local capture, validation, search and preview use actual reusable solid geometry',()=>{
 const shape=makeBox([0,0,0],[10,20,30]),body={id:'a',shape};
 try{
  const record=runAssetAnalysis([body],{op:'libraryCapture',bodies:['a'],name:'Bracket',project:'Fixtures'});
  const validated=runAssetAnalysis([],{op:'libraryValidate',geometry:record.geometry});near(validated.descriptor.volume,6000);
  const result=runAssetAnalysis([body],{op:'librarySearch',bodies:['a'],entries:[{...record,id:'lib-a',version:1,descriptor:{volume:999}},{id:'bad',version:1,geometry:['invalid']}]});
  assert.equal(result.results[0].status,'duplicate');assert.equal(result.errors.length,1);
  const preview=runAssetAnalysis([],{op:'libraryPreview',geometry:record.geometry});assert.ok(preview.mesh.triangles.length);
  assert.throws(()=>runAssetAnalysis([{...body,fastener:{kind:'bolt'}}],{op:'libraryCapture',bodies:['a']}),/Fasteners/);
 }finally{shape.delete();}
});
test('material Center of Mass uses explicit physical densities and refuses missing data',()=>{
 const a={id:'a',shape:makeBox([0,0,0],[10,10,10])},b={id:'b',shape:makeBox([20,0,0],[30,10,10])};
 try{
  const result=runSolidAnalysis([a,b],{op:'centerOfMass',massMode:'material',densities:{a:1,b:3}});
  near(result.mass,4);near(result.center[0],20);assert.equal(result.massUnits,'g');assert.equal(result.density,'material');
  assert.throws(()=>runSolidAnalysis([a,b],{op:'centerOfMass',massMode:'material',densities:{a:1}}),/every selected/);
  near(runSolidAnalysis([a,b],{op:'centerOfMass'}).center[0],15);
 }finally{a.shape.delete();b.shape.delete();}
});
test('component Measure reports exact compound properties and bounded minimum distance',()=>{
 const a={id:'a',shape:makeBox([0,0,0],[10,10,10])},b={id:'b',shape:makeBox([20,0,0],[30,10,10])},c={id:'c',shape:makeBox([40,0,0],[50,10,10])};
 try{
  const result=runInspect([a,b,c],{op:'measure',entities:[{type:'component',component:'part',bodies:['a','b']},{type:'body',body:'c'}]});
  assert.equal(result.details[0].kind,'component');near(result.details[0].volume,2000);near(result.details[0].area,1200);near(result.distance.value,10);
  assert.throws(()=>runInspect([a],{op:'measure',entities:[{type:'component',component:'part',bodies:['gone']}]}),/no longer exists/);
 }finally{a.shape.delete();b.shape.delete();c.shape.delete();}
});
test('interference component creation returns real overlapping BRep while preserving sources',()=>{
 const a={id:'a',shape:makeBox([0,0,0],[10,10,10])},b={id:'b',shape:makeBox([5,0,0],[15,10,10])};
 try{const result=runAssetAnalysis([a,b],{op:'interferenceGeometry',pairs:[['a','b']]});const validated=runAssetAnalysis([],{op:'libraryValidate',geometry:result.geometry});near(validated.descriptor.volume,500);}
 finally{a.shape.delete();b.shape.delete();}
});
test('mesh bodies are excluded from exact analysis and Fastener Stack refuses an empty hardware result',()=>{
 const evaluator=createDocumentEvaluator(),features=resolveFeatures([{id:'f1',type:'mesh',name:'Triangle',vertices:[0,0,0,1,0,0,0,1,0],triangles:[0,1,2]}]);
 try{evaluator.evaluate(features);assert.throws(()=>evaluator.analyze(features,{op:'centerOfMass'}),/Select at least/);assert.throws(()=>evaluator.analyze(features,{op:'fastenerStack'}),/custom bolt/);assert.equal(evaluator.inspect(features,{op:'topology'}).bodies.length,0);}
 finally{evaluator.dispose();}
});
