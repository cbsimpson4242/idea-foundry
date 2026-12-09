import {test,before} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {makeBox,makeCylinder,measureVolume} from 'replicad';
import {initializeKernel} from '../src/kernel.js';
import {materialIntervals,outwardAccessible,normalThickness,signedDraft,createWallThicknessProbe} from '../src/manufacturing-rays.js';
before(async()=>initializeKernel({wasmBinary:await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm')))}));
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,a+' vs '+b);
test('material ray intervals use exact solid geometry and preserve separated material spans',()=>{
 const outer=makeBox([0,0,0],[10,10,10]),inner=makeBox([2,2,2],[8,8,8]),shape=outer.cut(inner);outer.delete();inner.delete();
 try{
  const spans=materialIntervals(shape,[5,5,15],[0,0,-1],30);
  assert.equal(spans.length,2);near(spans[0][0],5);near(spans[0][1],7);near(spans[1][0],13);near(spans[1][1],15);
  near(measureVolume(shape),784);
 }finally{shape.delete();}
});
test('normal thickness chooses the first actual wall rather than overall body extents',()=>{
 const outer=makeBox([0,0,0],[10,10,10]),inner=makeBox([2,2,2],[8,8,8]),shape=outer.cut(inner);outer.delete();inner.delete();
 try{near(normalThickness({shape},[5,5,10],[0,0,1]).value,2);}
 finally{shape.delete();}
});
test('accessibility checks occluding solids and remains independent of surface normal facing alone',()=>{
 const lower={id:'lower',shape:makeBox([0,0,0],[10,10,10])},upper={id:'upper',shape:makeBox([-5,-5,15],[15,15,20])};
 try{
  const answer=outwardAccessible([lower,upper],[5,5,10],[0,0,1],[0,0,1]);
  assert.equal(answer.accessible,false);assert.equal(answer.blocker,'upper');near(answer.entry,5);
  assert.equal(outwardAccessible([lower],[5,5,10],[0,0,1],[0,0,1]).accessible,true);
  assert.equal(outwardAccessible([lower],[5,5,0],[0,0,-1],[0,0,1]).reason,'back-facing-or-tangent');
 }finally{lower.shape.delete();upper.shape.delete();}
});
test('draft uses signed angle against the true pull direction, including zero and reversed directions',()=>{
 near(signedDraft([1,0,0],[0,0,1]),0);near(signedDraft([0,0,1],[0,0,1]),90);near(signedDraft([0,0,-1],[0,0,1]),-90);
 near(signedDraft([0,Math.cos(Math.PI/36),Math.sin(Math.PI/36)],[0,0,1]),5);
 assert.throws(()=>signedDraft([0,0,0],[0,0,1]),/zero/);
});

test('wall probes reject lengthwise rim spans and preserve the actual tube wall',()=>{
 const outer=makeCylinder(5,25),inner=makeCylinder(3,25),shape=outer.cut(inner);outer.delete();inner.delete();
 const probe=createWallThicknessProbe({shape});
 try{
  near(probe.measure([5,0,12],[1,0,0]).value,2);
  near(probe.measure([3,0,12],[-1,0,0]).value,2);
  const rim=probe.measure([4,0,25],[0,0,1]);assert.equal(rim.value,null);assert.ok(rim.normalSpan>24.99);assert.match(rim.reason,/ambiguous/);
  near(measureVolume(shape),Math.PI*16*25);
 }finally{probe.dispose();shape.delete();}
});
test('wall midpoint checks use boundary distance and do not classify an interior point as zero clearance',()=>{
 const shape=makeBox([0,0,0],[10,10,10]),probe=createWallThicknessProbe({shape});
 try{near(probe.measure([5,5,10],[0,0,1]).value,10);assert.equal(probe.measure([.1,5,10],[0,0,1]).value,null);}
 finally{probe.dispose();shape.delete();}
 assert.throws(()=>probe.measure([5,5,10],[0,0,1]),/disposed/);
});
