
import {test,before} from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';
import {makeBox,makePolygon,makeCompound,measureVolume,deserializeShape} from 'replicad';
import {initializeKernel} from '../src/kernel.js';import {readSTEP,importedSummary,validateImported} from '../src/imported-brep.js';
before(async()=>initializeKernel({wasmBinary:await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm')))}));
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,a+' vs '+b);
test('STEP imports real geometry and malformed input fails without leaving worker files',async()=>{
 const shape=makeBox([0,0,0],[10,10,10]);try{
  const blob=shape.blobSTEP(),bytes=new Uint8Array(await blob.arrayBuffer()),result=readSTEP(bytes);assert.equal(result.summary.solids,1);near(result.summary.volume,1000);assert.equal(result.units,'mm');
  assert.throws(()=>readSTEP('not STEP'),/could not read|no usable/);assert.throws(()=>readSTEP(bytes,{maxBytes:1}),/budget/);
 }finally{shape.delete();}
});
test('validation checks an open quilt and repair preserves it instead of inventing a closing face',()=>{
 const box=makeBox([0,0,0],[10,10,10]),faces=box.faces,open=makeCompound(faces.slice(0,5));faces[5].delete();
 try{const result=validateImported(open.serialize(),{repair:true});assert.equal(result.after.solids,0);assert.ok(result.after.freeEdges>0);assert.equal(result.after.faces,5);assert.equal(result.after.volume,null);near(measureVolume(box),1000);}
 finally{open.delete();box.delete();}
});
test('six closed surface faces promote to an exact solid without mutating their source',()=>{
 const box=makeBox([0,0,0],[10,10,10]),surfaces=makeCompound(box.faces),before=surfaces.serialize();
 try{const result=validateImported(before,{repair:true}),solid=deserializeShape(result.serialized);
  try{assert.equal(result.before.solids,0);assert.equal(result.after.solids,1);assert.equal(result.after.freeEdges,0);near(measureVolume(solid),1000);assert.equal(surfaces.serialize(),before);}
  finally{solid.delete();}
 }finally{box.delete();surfaces.delete();}
});
test('nested closed shells retain their actual cavity rather than becoming two filled solids',()=>{
 const a=makeBox([0,0,0],[10,10,10]),b=makeBox([2,2,2],[8,8,8]),shells=makeCompound([...a.faces,...b.faces]);
 try{const result=validateImported(shells.serialize(),{repair:true});assert.equal(result.after.solids,1);near(result.after.volume,784);assert.equal(result.after.valid,true);}
 finally{a.delete();b.delete();shells.delete();}
});
test('disconnected closed shells remain separate solid bodies and valid solids need no repair',()=>{
 const a=makeBox([0,0,0],[10,10,10]),b=makeBox([20,0,0],[30,10,10]),shells=makeCompound([...a.faces,...b.faces]);
 try{const result=validateImported(shells.serialize(),{repair:true});assert.equal(result.after.solids,2);near(result.after.volume,2000);assert.equal(validateImported(a.serialize(),{repair:true}).changed,false);}
 finally{a.delete();b.delete();shells.delete();}
});

test('standard checking detects intersecting and overlapping faces and excludes shared cube boundaries',()=>{
 const a=makePolygon([[-2,-2,0],[2,-2,0],[2,2,0],[-2,2,0]]),b=makePolygon([[-1,0,-1],[1,0,-1],[1,0,1],[-1,0,1]]),c=makePolygon([[-1,-1,0],[3,-1,0],[3,3,0],[-1,3,0]]),box=makeBox([0,0,0],[10,10,10]);
 const crossing=makeCompound([a.clone(),b.clone()]),overlap=makeCompound([a.clone(),c.clone()]);
 try{
  const basic=validateImported(crossing.serialize());assert.equal(basic.before.valid,true);
  const standard=validateImported(crossing.serialize(),{level:'standard'});assert.equal(standard.before.valid,false);assert.ok(standard.before.intersections.issues.some(issue=>issue.kind==='intersecting'));
  const mapped=validateImported(overlap.serialize(),{level:'standard'});assert.ok(mapped.before.intersections.issues.some(issue=>issue.kind==='overlapping'));
  const regular=validateImported(box.serialize(),{level:'standard'});assert.equal(regular.before.valid,true);assert.equal(regular.before.intersections.issues.length,0);
 }finally{a.delete();b.delete();c.delete();box.delete();crossing.delete();overlap.delete();}
});


test('planar separation retains exact checks for transverse and coplanar face overlaps',()=>{
 const a=makePolygon([[-2,-2,0],[2,-2,0],[2,2,0],[-2,2,0]]);
 const crossing=makePolygon([[-1,0,-1],[1,0,-1],[1,0,1],[-1,0,1]]);
 const overlapping=makePolygon([[-1,-1,0],[3,-1,0],[3,3,0],[-1,3,0]]);
 const distant=makePolygon([[-1,-1,2],[1,-1,2],[1,1,2],[-1,1,2]]);
 try{
  for(const [face,kind] of [[crossing,'intersecting'],[overlapping,'overlapping']]){
   const compound=makeCompound([a.clone(),face.clone()]);
   try{
    const report=importedSummary(compound,{level:'standard',intersectionOptions:{planarSeparation:true}});
    assert.equal(report.valid,false);
    assert.ok(report.intersections.checkedPairs>0);
    assert.ok(report.intersections.issues.some(issue=>issue.kind===kind));
   }finally{compound.delete();}
  }
  const compound=makeCompound([a.clone(),distant.clone()]);
  try{assert.equal(importedSummary(compound,{level:'standard',intersectionOptions:{planarSeparation:true,maxPairs:0}}).valid,true);}
  finally{compound.delete();}
 }finally{a.delete();crossing.delete();overlapping.delete();distant.delete();}
});
