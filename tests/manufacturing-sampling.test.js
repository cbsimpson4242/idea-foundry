import {test,before} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {makeBox,makeCylinder} from 'replicad';
import {initializeKernel} from '../src/kernel.js';
import {sampleManufacturingFaces,planManufacturingSamples,sampleManufacturingFacesBudgeted} from '../src/manufacturing-sampling.js';
before(async()=>initializeKernel({wasmBinary:await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm')))}));
test('manufacturing sampling covers face interiors and projects all points onto real trimmed geometry',()=>{
 const shape=makeBox([0,0,0],[10,10,10]);
 try{
  const answer=sampleManufacturingFaces({id:'box',shape},{divisions:4});
  assert.equal(answer.packets.length,6);assert.deepEqual(answer.diagnostics,[]);
  assert.ok(answer.packets.some(p=>p.samples.some(s=>s.point[0]===5&&s.point[1]===5&&s.point[2]===10)),'samples the wall interior, not only the bounding vertices');
  for(const p of answer.packets)for(const s of p.samples){
   const outward=s.point.map(x=>x-5).reduce((sum,x,i)=>sum+x*s.normal[i],0);
   assert.ok(outward>0);
  }
 }finally{shape.delete();}
});
test('sampling retains holes and marks any projected sample outside trimmed faces unclassified',()=>{
 const box=makeBox([0,0,0],[10,10,10]),tool=makeCylinder(2,10,[5,5,0]),shape=box.cut(tool);box.delete();tool.delete();
 try{
  const answer=sampleManufacturingFaces({id:'hollow',shape},{divisions:2});
  for(const p of answer.packets)for(const s of p.samples)if(s.valid&&Math.abs(s.point[2]-10)<1e-6)assert.ok(Math.hypot(s.point[0]-5,s.point[1]-5)>=2-1e-5);
 }finally{shape.delete();}
});
test('sampling refuses work beyond the explicit budget',()=>{
 const shape=makeBox([0,0,0],[10,10,10]);
 try{assert.throws(()=>sampleManufacturingFaces({id:'box',shape},{divisions:4,maxSamples:2}),/sample budget/);}
 finally{shape.delete();}
});

test('sampling density is planned against a bounded budget before derivative work',()=>{
 const shape=makeBox([0,0,0],[10,10,10]);
 try{
  const part={id:'box',shape},plan=planManufacturingSamples(part,{divisions:4,maxSamples:100});
  assert.equal(plan.requestedDivisions,4);assert.equal(plan.effectiveDivisions,3);assert.equal(plan.estimatedSamples,96);
  const result=sampleManufacturingFacesBudgeted(part,{divisions:4,maxSamples:100});
  assert.equal(result.sampleCount,96);assert.equal(result.plan.budgetLimited,true);assert.match(result.diagnostics[0].reason,/budget/);
  assert.throws(()=>planManufacturingSamples(part,{divisions:4,maxSamples:2}),/minimum density/);
 }finally{shape.delete();}
});
