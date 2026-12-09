
import assert from 'node:assert/strict';
import {before,test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {makeBox,makeCompound} from 'replicad';
import {initializeKernel,createDocumentEvaluator} from '../src/kernel.js';
import {resolveFeatures} from '../src/document.js';
import {createEditor} from '../src/editor.js';
before(async()=>initializeKernel({wasmBinary:await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm')))}));
const box={id:'f1',type:'box',operation:'new',placement:{origin:'XY'},u:0,v:0,length:10,width:10,height:10};
const triangle={id:'f2',type:'mesh',name:'Triangle',vertices:[0,0,20,10,0,20,0,10,20],triangles:[0,1,2],groupAngle:30};
const move={id:'f3',type:'move',bodies:['f2'],t:[5,0,0],r:[0,0,0],pivot:[0,0,0]};
test('typed mesh import, rigid Move and grouping survive evaluator caches without pretending solid volume',()=>{
 const evaluator=createDocumentEvaluator();
 try{
  const initial=resolveFeatures([box,triangle]),a=evaluator.evaluate(initial);
  assert.equal(a.bodies.length,2);assert.equal(a.bodies.find(b=>b.id==='f2').kind,'mesh');assert.equal(a.bodies.find(b=>b.id==='f2').volume,null);assert.equal(Math.round(a.volume),1000);
  assert.equal(evaluator.evaluate(initial).triangles.length,a.triangles.length);
  const moved=evaluator.evaluate(resolveFeatures([box,triangle,move]));
  const face=moved.faces.find(f=>f.body==='f2');assert.equal(face.bounds.min[0],5);assert.equal(face.meshGroup,1);
  const grouped=evaluator.evaluate(resolveFeatures([box,triangle,{id:'f3',type:'mesh-groups',body:'f2',angle:100}]));
  assert.equal(grouped.bodies.find(b=>b.id==='f2').grouping.angle,100);
  assert.throws(()=>evaluator.evaluate(resolveFeatures([box,triangle,{id:'f3',type:'combine',target:'f1',tools:['f2'],operation:'join',keep:true}])),/exact solid/);
  assert.equal(Math.round(evaluator.evaluate(initial).volume),1000);
 }finally{evaluator.dispose();}
});
test('imported surfaces display as surfaces and repair does not invent missing material',()=>{
 const solid=makeBox([0,0,0],[10,10,10]),faces=solid.faces,surface=makeCompound(faces.slice(0,5).map(f=>f.clone()));let serialized;
 try{serialized=surface.serialize();}finally{surface.delete();faces.forEach(f=>f.delete());solid.delete();}
 const feature={id:'f1',type:'import',name:'Open quilt',geometry:[serialized],source:{format:'STEP'}},evaluator=createDocumentEvaluator();
 try{
  const mesh=evaluator.evaluate(resolveFeatures([feature]));
  assert.equal(mesh.bodies.length,1);assert.equal(mesh.bodies[0].kind,'surface');assert.equal(mesh.bodies[0].volume,null);assert.ok(mesh.triangles.length);
  const repaired=evaluator.evaluate(resolveFeatures([feature,{id:'f2',type:'validate',body:'f1',level:'basic',tolerance:1e-6}]));
  assert.equal(repaired.bodies[0].kind,'surface');assert.equal(repaired.bodies[0].volume,null);
 }finally{evaluator.dispose();}
});
test('custom fastener physical placement transports actual thread metadata',()=>{
 const feature={id:'f1',type:'fastener',name:'Custom M4 bolt',spec:{kind:'bolt',diameter:4,pitch:.7,length:12,threadLength:10,headDiameter:8,headHeight:3,minimumEngagement:3,minimumProtrusion:1}};
 const evaluator=createDocumentEvaluator();
 try{
  const moved=evaluator.evaluate(resolveFeatures([feature,{...move,bodies:['f1'],t:[10,20,30],r:[0,90,0]}]));
  const f=moved.bodies[0].fastener;assert.deepEqual(f.origin,[10,20,30]);assert.ok(Math.abs(f.axis[0]-1)<1e-8);assert.ok(moved.volume>0);
 }finally{evaluator.dispose();}
});
test('a solid library reference can replace real geometry in one global history step',async()=>{
 const solid=makeBox([0,0,0],[3,4,5]);let serialized;try{serialized=solid.serialize();}finally{solid.delete();}
 const evaluator=createDocumentEvaluator(),editor=createEditor({evaluate:async features=>evaluator.evaluate(features),cancel(){}});
 try{
  editor.begin(box);await editor.apply(editor.state.draft);editor.setMetadata({assembly:{owners:[{body:'f1',component:'part'}]}});
  editor.begin({type:'import',name:'Library part',geometry:[serialized],targets:['f1'],link:{id:'local-part',version:1}});
  assert.equal(await editor.apply(editor.state.draft,{metadata:editor.state.metadata}),true);
  assert.equal(Math.round(editor.state.mesh.volume),60);assert.equal(editor.state.mesh.bodies[0].id,'f1');
  await editor.undo();assert.equal(Math.round(editor.state.mesh.volume),1000);assert.equal(editor.state.metadata.assembly.owners[0].component,'part');
  await editor.redo();assert.equal(Math.round(editor.state.mesh.volume),60);
 }finally{evaluator.dispose();}
});

test('hardware pattern instances carry independently transformed thread metadata',()=>{
 const feature={id:'f1',type:'fastener',name:'Custom bolt',spec:{kind:'bolt',diameter:4,pitch:.7,length:12,threadLength:10,headDiameter:8,headHeight:3,minimumEngagement:3}};
 const evaluator=createDocumentEvaluator();
 try{
  const pattern={id:'p',type:'pattern',kind:'rectangular',objectType:'bodies',objects:['f1'],directions:[{reference:{origin:'X'},count:2,spacing:20}]};
  const mesh=evaluator.evaluate(resolveFeatures([feature,pattern]));assert.equal(mesh.bodies.length,2);
  assert.deepEqual(mesh.bodies[0].fastener.origin,[0,0,0]);assert.deepEqual(mesh.bodies[1].fastener.origin,[20,0,0]);assert.equal(mesh.bodies[1].fastener.pitch,.7);
 }finally{evaluator.dispose();}
});
test('a Boolean edit invalidates cosmetic hardware identity while untouched hardware remains identifiable',()=>{
 const feature={id:'f1',type:'fastener',name:'Custom bolt',spec:{kind:'bolt',diameter:4,pitch:.7,length:12,threadLength:10,headDiameter:8,headHeight:3,minimumEngagement:3}};
 const evaluator=createDocumentEvaluator();
 try{
  const mesh=evaluator.evaluate(resolveFeatures([feature,{...box,id:'cut',operation:'cut',u:-10,v:-10,length:20,width:20,height:1}]));
  assert.equal(mesh.bodies[0].fastener,undefined);
 }finally{evaluator.dispose();}
});
test('solid cuts and feature patterns preserve unrelated typed meshes',()=>{
 const evaluator=createDocumentEvaluator();
 try{
  const cut={...box,id:'cut',operation:'cut',u:0,v:0,length:2,width:2,height:10};
  const result=evaluator.evaluate(resolveFeatures([triangle,{...box,id:'f1'},cut]));
  assert.equal(result.bodies.find(b=>b.id==='f2').kind,'mesh');assert.equal(Math.round(result.volume),960);
  const pattern={id:'p',type:'pattern',kind:'rectangular',objectType:'features',objects:['f1'],directions:[{reference:{origin:'X'},count:2,spacing:30}]};
  const patterned=evaluator.evaluate(resolveFeatures([triangle,box,pattern]));assert.equal(patterned.bodies.filter(b=>b.kind==='mesh').length,1);assert.equal(Math.round(patterned.volume),2000);
 }finally{evaluator.dispose();}
});

test('versioned library replacement preserves the full rigid placement after later Moves',()=>{
 const first=makeBox([0,0,0],[3,4,5]),second=makeBox([0,0,0],[6,4,5]);let a,b;
 try{a=first.serialize();b=second.serialize();}finally{first.delete();second.delete();}
 const imported={id:'f1',type:'import',name:'Library v1',geometry:[a],link:{id:'part',version:1},transform:{t:[10,0,0],r:[0,0,0],pivot:[0,0,0]}},moved={id:'f2',type:'move',bodies:['f1'],t:[0,0,0],r:[0,0,90],pivot:[0,0,0]},evaluator=createDocumentEvaluator();
 try{
  const mesh=evaluator.evaluate(resolveFeatures([imported,moved])),transforms=mesh.bodies[0].link.transforms;
  assert.equal(transforms.length,2);
  const updated=evaluator.evaluate(resolveFeatures([imported,moved,{id:'f3',type:'import',name:'Library v2',targets:['f1'],geometry:[b],transforms,link:{id:'part',version:2}}]));
  const faces=updated.faces.filter(f=>f.body==='f1');assert.ok(Math.abs(Math.min(...faces.map(f=>f.bounds.min[0]))+4)<1e-6);
  assert.ok(Math.abs(Math.min(...faces.map(f=>f.bounds.min[1]))-10)<1e-6);assert.equal(Math.round(updated.volume),120);assert.equal(updated.bodies[0].link.version,2);
 }finally{evaluator.dispose();}
});
