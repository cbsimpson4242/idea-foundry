
import {test,before} from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';
import {makeBox,makeCylinder} from 'replicad';import {initializeKernel} from '../src/kernel.js';
import {componentGeometry,componentSimilarity,verifyRigidDuplicate,captureLocalComponent,restoreLocalComponent} from '../src/library-geometry.js';
before(async()=>initializeKernel({wasmBinary:await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm')))}));
const near=(a,b,t=1e-6)=>assert.ok(Math.abs(a-b)<t,a+' vs '+b);
test('local descriptors come from solid geometry and ignore component names, translation and rotation',()=>{
 const a=makeBox([0,0,0],[10,20,30]),rotated=a.clone().rotate(37,[0,0,0],[1,2,3]),b=rotated.translate(50,-20,80);rotated.delete();
 try{const x=componentGeometry([a]),y=componentGeometry([b]);near(x.volume,6000);near(x.area,2200);near(y.volume,6000);near(y.area,2200);const match=componentSimilarity(x,y);assert.ok(Math.abs(match.score-1)<1e-6,JSON.stringify({x:{...x,landmarks:undefined},y:{...y,landmarks:undefined},match}));}
 finally{a.delete();b.delete();}
});
test('duplicate status requires an actual rigid solid-overlap verification',()=>{
 const a=makeBox([0,0,0],[10,20,30]),rotated=a.clone().rotate(37,[0,0,0],[1,2,3]),b=rotated.translate(50,-20,80),different=makeBox([0,0,0],[10,20,31]);rotated.delete();
 try{const match=verifyRigidDuplicate([a],[b]);assert.equal(match.duplicate,true);assert.ok(match.testedFrames>0);assert.ok(match.symmetricDifferenceVolume<.001);assert.equal(verifyRigidDuplicate([a],[different]).duplicate,false);}
 finally{a.delete();b.delete();different.delete();}
});
test('same bounds do not imply duplicate geometry and real library capture restores reusable solids',()=>{
 const a=makeBox([0,0,0],[10,10,10]),hole=makeCylinder(2,10,[5,5,0]),b=a.cut(hole);hole.delete();
 try{assert.equal(verifyRigidDuplicate([a],[b]).duplicate,false);const item=captureLocalComponent([b],{name:'Drilled part',project:'Test project'}),restored=restoreLocalComponent(item.geometry);
  try{near(componentGeometry(restored).volume,1000-40*Math.PI);assert.equal(item.name,'Drilled part');assert.equal(verifyRigidDuplicate([b],restored).duplicate,true);}
  finally{restored.forEach(s=>s.delete());}
 }finally{a.delete();b.delete();}
});
