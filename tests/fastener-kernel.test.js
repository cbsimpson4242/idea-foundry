
import {test,before} from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';
import {makeBox,makeCylinder,measureVolume} from 'replicad';import {initializeKernel} from '../src/kernel.js';
import {customFastener,fastenerStackAnalysis} from '../src/fastener-kernel.js';
before(async()=>initializeKernel({wasmBinary:await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm')))}));
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,a+' vs '+b),cleanup=bodies=>bodies.forEach(b=>b.shape.delete());
function fixture({length=17,threadLength=length,nutZ=11,pitch=1,washer=true,hole=6.6,axis=[0,0,1]}={}){
 const p=t=>axis.map(x=>x*t),alongX=axis[0]===1,start=washer?1:0,end=start+10;
 const plate=alongX?makeBox([start,-10,-10],[end,10,10]):makeBox([-10,-10,start],[10,10,end]),bore=makeCylinder(hole/2,10,p(start),axis),part=plate.cut(bore);plate.delete();bore.delete();
 const bolt=customFastener({kind:'bolt',diameter:6,pitch:1,length,threadLength,headDiameter:10,headHeight:4,minimumEngagement:3,minimumProtrusion:1,axis});
 const nut=customFastener({kind:'nut',diameter:6,pitch,height:4,outerDiameter:10,origin:p(nutZ),axis}),bodies=[{id:'bolt',...bolt},{id:'plate',shape:part},{id:'nut',...nut}];
 if(washer)bodies.push({id:'washer',...customFastener({kind:'washer',diameter:6,boreDiameter:6.4,height:1,outerDiameter:12,axis})});
 return bodies;
}
test('actual annular bearing contacts produce a valid clamped stack despite the empty hole centerline',()=>{
 const bodies=fixture();try{
  const result=fastenerStackAnalysis(bodies),s=result.stacks[0];assert.equal(result.stackCount,1);assert.equal(s.status,'ok');assert.equal(s.issues.length,0);
  near(s.engagement[0].grip,11);near(s.engagement[0].engagement,4);near(s.engagement[0].protrusion,2);
  assert.deepEqual(s.engagement[0].bearingPath,['bolt','washer','plate','nut']);assert.ok(s.contacts.every(c=>c.area>0));
 }finally{cleanup(bodies);}
});
test('insufficient thread engagement and short bolt are distinct measured issues',()=>{
 const bodies=fixture({length:12});try{
  const s=fastenerStackAnalysis(bodies).stacks[0];assert.equal(s.status,'issues');near(s.engagement[0].engagement,1);near(s.engagement[0].protrusion,-3);
  assert.ok(s.issues.some(i=>i.kind==='insufficientEngagement'));assert.ok(s.issues.some(i=>i.kind==='shortBolt'));assert.ok(!s.issues.some(i=>i.kind==='bearingGap'));
 }finally{cleanup(bodies);}
});
test('pitch mismatch and missing bearing contact cannot look like passing stacks',()=>{
 const wrong=fixture({pitch:2}),gap=fixture({nutZ:12});
 try{assert.ok(fastenerStackAnalysis(wrong).stacks[0].issues.some(i=>i.kind==='threadMismatch'));assert.ok(fastenerStackAnalysis(gap).stacks[0].issues.some(i=>i.kind==='bearingGap'));}
 finally{cleanup(wrong);cleanup(gap);}
});
test('stack calculations work on a rotated axis and detect real shaft interference',()=>{
 const rotated=fixture({axis:[1,0,0]}),collision=fixture({hole:5});
 try{const a=fastenerStackAnalysis(rotated).stacks[0];assert.equal(a.status,'ok');near(a.engagement[0].grip,11);assert.ok(fastenerStackAnalysis(collision).stacks[0].issues.some(i=>i.kind==='interference'&&i.volume>0));}
 finally{cleanup(rotated);cleanup(collision);}
});
test('no candidate nut is reported as an issue and invalid custom geometry is rejected before construction',()=>{
 const bodies=fixture();const nut=bodies.find(b=>b.id==='nut');bodies.splice(bodies.indexOf(nut),1);nut.shape.delete();
 try{const result=fastenerStackAnalysis(bodies);assert.ok(result.stacks[0].issues.some(i=>i.kind==='missingNut'));assert.equal(result.issueCount,1);}
 finally{cleanup(bodies);}
 assert.throws(()=>customFastener({kind:'nut',diameter:6,height:4,outerDiameter:10,pitch:0}),/pitch/i);
 assert.throws(()=>customFastener({kind:'washer',diameter:6,boreDiameter:8,height:1,outerDiameter:7}),/inside/);
});
