import {resolveFeatures} from '../src/document.js';

import {test,before} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {makeBox,makeCylinder,measureVolume} from 'replicad';
import {initializeKernel,createDocumentEvaluator} from '../src/kernel.js';
import {sharpConcaveEdges,narrowVoidGaps} from '../src/manufacturing-details.js';
import {draftAnalysis,minimumRadiusAnalysis,accessibilityAnalysis,designAdviceAnalysis} from '../src/manufacturing-kernel.js';
before(async()=>initializeKernel({wasmBinary:await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm')))}));
const near=(a,b,t=1e-5)=>assert.ok(Math.abs(a-b)<t,a+' vs '+b);
const body=shape=>({id:'part',shape});
test('sharp curves classify a recessed corner while convex box edges remain unmarked',()=>{
 const box=makeBox([0,0,0],[10,10,10]),tool=makeBox([3,3,5],[7,7,12]),shape=box.cut(tool);tool.delete();
 try{
  assert.equal(sharpConcaveEdges(body(box)).edges.length,0);
  const answer=sharpConcaveEdges(body(shape));assert.ok(answer.edges.length>=4);
  assert.ok(answer.edges.every(e=>e.radius===0&&e.interiorAngle>180));
  near(measureVolume(shape),920);
 }finally{box.delete();shape.delete();}
});
test('knife-edge gap is an actual thin void and a thin material wall does not trigger it',()=>{
 const outer=makeBox([0,0,0],[10,10,10]),slot=makeBox([4.5,2,5],[5.5,8,12]),shape=outer.cut(slot);outer.delete();slot.delete();
 const thin=makeBox([0,0,0],[1,10,10]);
 try{
  const gaps=narrowVoidGaps(body(shape),1.5);assert.ok(gaps.alerts.some(a=>Math.abs(a.distance-1)<1e-5));
  assert.equal(narrowVoidGaps(body(thin),1.5).alerts.length,0);
 }finally{shape.delete();thin.delete();}
});
test('draft values retain pull-axis sign and concave minimum radius measures the hole',()=>{
 const outer=makeBox([0,0,0],[10,10,10]),tool=makeCylinder(2,10,[5,5,0]),shape=outer.cut(tool);tool.delete();
 try{
  const draft=draftAnalysis([body(outer)],{direction:[0,0,1]});
  const values=draft.packets.flatMap(p=>[...p.values]);assert.ok(values.some(v=>Math.abs(v-90)<1e-6));assert.ok(values.some(v=>Math.abs(v+90)<1e-6));assert.ok(values.some(v=>Math.abs(v)<1e-6));
  const radius=minimumRadiusAnalysis([body(shape)],{minimumRadius:2.5,maximumToolRadius:5});
  near(radius.sampledMinimum,2);assert.ok(radius.packets.some(p=>p.alerts.some(Boolean)));
  const flat=minimumRadiusAnalysis([body(outer)],{minimumRadius:1,maximumToolRadius:5});assert.equal(flat.sampledMinimum,null);
 }finally{outer.delete();shape.delete();}
});
test('accessibility includes occluders outside the selected target body',()=>{
 const lower=body(makeBox([0,0,0],[10,10,10])),upper={id:'blocker',shape:makeBox([-5,-5,15],[15,15,20])};
 try{
  const clear=accessibilityAnalysis([lower],{bodies:['part'],direction:[0,0,1]});
  const blocked=accessibilityAnalysis([lower,upper],{bodies:['part'],direction:[0,0,1]});
  assert.ok(clear.accessibleSamples>0);assert.equal(blocked.accessibleSamples,0);
  assert.ok(blocked.packets.every(p=>p.body==='part'));
 }finally{lower.shape.delete();upper.shape.delete();}
});
test('Design Advice uses assigned physical criteria and marks ambiguous samples rather than invented wall values',()=>{
 const shape=makeBox([0,0,0],[10,10,10]);
 const rule={id:'example-only',name:'Explicit test rule',material:'Test material',nominalThickness:10,minThickness:9,maxThickness:11,maxVariationPct:20,minDraft:2,knifeGap:.5};
 try{
  const result=designAdviceAnalysis([body(shape)],{bodies:['part'],direction:[0,0,1],rule});
  near(result.sampling.minimumThickness,10);near(result.sampling.maximumThickness,10);
  assert.ok(result.sampling.classifiedThicknessSamples>0);assert.ok(result.sampling.unclassifiedSamples>0);
  assert.equal(result.summary.thickness,0);assert.ok(result.summary.draft>0);
  assert.equal(result.summary.undercuts,0);assert.equal(result.summary.knifeEdges,0);
  assert.equal(result.rule.name,'Explicit test rule');
  assert.match(result.sampling.thicknessMethod,/ambiguous/);
  near(measureVolume(shape),1000);
 }finally{shape.delete();}
});

test('a narrow round void on one periodic face is not missed by knife-gap analysis',()=>{
 const outer=makeBox([0,0,0],[10,10,10]),tool=makeCylinder(.5,10,[5,5,0]),shape=outer.cut(tool);outer.delete();tool.delete();
 try{const result=narrowVoidGaps(body(shape),1.5);assert.ok(result.alerts.some(a=>a.faces[0]===a.faces[1]&&Math.abs(a.distance-1)<1e-5));}
 finally{shape.delete();}
});

test('manufacturing queries batch on read-only snapshots without changing modeling checkpoints',()=>{
 const evaluator=createDocumentEvaluator(),feature={id:'f1',type:'box',operation:'new',placement:{origin:'XY'},u:0,v:0,length:10,width:10,height:10};
 const original=resolveFeatures([feature]),changed=resolveFeatures([{...feature,length:20}]);
 const rule={name:'Explicit test rule',material:'Test material',nominalThickness:10,minThickness:9,maxThickness:11,maxVariationPct:20,minDraft:1,knifeGap:.5};
 try{
  near(evaluator.evaluate(original).volume,1000);
  const result=evaluator.analyze(original,{op:'batch',queries:[
   {id:'draft',op:'draft',direction:[0,0,1]},
   {id:'radius',op:'minimumRadius',minimumRadius:1,maximumToolRadius:5},
   {id:'access',op:'accessibility',direction:[0,0,1]},
   {id:'advice',op:'designAdvice',direction:[0,0,1],rule},
   {id:'invalid',op:'accessibility',direction:[0,0,1],occluders:'invalid'},
  ]});
  for(const item of result.results.slice(0,4))assert.ok(item.result&&!item.error,item.id+': '+item.error);
  assert.match(result.results[4].error,/occluder/i);
  assert.equal(result.results[3].result.summary.thickness,0);
  assert.ok(evaluator.analyze(changed,{op:'draft',direction:[1,0,0]}).packets.length);
  near(evaluator.evaluate(original).volume,1000);near(evaluator.evaluate(changed).volume,2000);
 }finally{evaluator.dispose();}
});
