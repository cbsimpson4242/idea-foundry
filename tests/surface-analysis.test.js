import {resolveFeatures} from '../src/document.js';
import assert from 'node:assert/strict';
import {test,before} from 'node:test';
import {readFile} from 'node:fs/promises';
import {initializeKernel,createDocumentEvaluator} from '../src/kernel.js';
import {makeBox,makeCylinder,makeSphere,measureVolume} from 'replicad';
import {surfaceMesh,isocurves,edgeCombs} from '../src/surface-kernel.js';
before(async()=>initializeKernel({wasmBinary:await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm')))}));
const near=(a,b,t=1e-6)=>assert.ok(Math.abs(a-b)<=t,a+' vs '+b);
test('curvature samples use analytic derivatives on planes, cylinders and spheres',()=>{
 const shapes=[makeBox([0,0,0],[10,10,10]),makeCylinder(5,10),makeSphere(5)];
 try{
  const flat=surfaceMesh([{id:'a',shape:shapes[0]}],{});for(const p of flat.packets)for(let i=0;i<p.minimum.length;i++){near(p.minimum[i],0);near(p.maximum[i],0);}
  const cyl=surfaceMesh([{id:'a',shape:shapes[1]}],{});const side=cyl.packets.find(p=>p.maximum.some(k=>k>.1));
  for(let i=0;i<side.valid.length;i++)if(side.valid[i]){near(side.minimum[i],0);near(side.maximum[i],.2);near(side.gaussian[i],0);}
  const sphere=surfaceMesh([{id:'a',shape:shapes[2]}],{highQuality:true});for(const p of sphere.packets)for(let i=0;i<p.valid.length;i++)if(p.valid[i]){near(p.minimum[i],.2);near(p.maximum[i],.2);near(p.gaussian[i],.04);}
 }finally{shapes.forEach(s=>s.delete());}
});
test('isocurves are trimmed by the real face region, preserving a through hole',()=>{
 const box=makeBox([0,0,0],[10,10,10]),hole=makeCylinder(2,10,[5,5,0]),shape=box.cut(hole),faces=shape.faces;
 box.delete();hole.delete();
 try{
  const top=faces.findIndex(face=>{const c=face.center;try{return Math.abs(c.toTuple()[2]-10)<1e-6&&face.geomType==='PLANE';}finally{c.delete();}});
  const answer=isocurves([{id:'a',shape}],{faces:[{body:'a',index:top}],count:1,direction:'u',combs:true});
  assert.deepEqual(answer.diagnostics,[]);assert.equal(answer.curves.length,2);
  for(const curve of answer.curves)for(let i=0;i<curve.points.length;i+=3)assert.ok(Math.hypot(curve.points[i]-5,curve.points[i+1]-5)>=2-1e-6);
  near(measureVolume(shape),1000-40*Math.PI);
 }finally{faces.forEach(f=>f.delete());shape.delete();}
});
test('curvature combs report true circle curvature and zero on lines',()=>{
 const shape=makeCylinder(5,10);
 try{
  const result=edgeCombs([{id:'a',shape}],{density:10,scale:20});
  assert.ok(result.curves.some(c=>c.curvatures.every(k=>Math.abs(k-.2)<1e-6)));
  assert.ok(result.curves.some(c=>c.curvatures.every(k=>k===0)));
  for(const c of result.curves){assert.equal(c.unsupportedSamples,0);assert.equal(c.curvatures.length,10);}
 }finally{shape.delete();}
});
test('face and edge filters refuse stale references instead of measuring another entity',()=>{
 const shape=makeBox([0,0,0],[10,10,10]),bodies=[{id:'a',shape}];
 try{
 assert.throws(()=>surfaceMesh(bodies,{faces:[{body:'a',index:999}]}),/missing/);
 assert.throws(()=>edgeCombs(bodies,{edges:[{body:'a',index:999}]}),/missing/);
 assert.throws(()=>isocurves(bodies,{count:0}),/supported/);
 assert.throws(()=>isocurves(bodies,{faces:[{body:'a',index:999}]}),/missing/);
 assert.throws(()=>surfaceMesh(bodies,{bodies:['missing']}),/missing/);
 }finally{shape.delete();}
});

test('concave cylindrical holes have negative principal curvature and fine sampling increases resolution',()=>{
 const box=makeBox([0,0,0],[10,10,10]),tool=makeCylinder(2,10,[5,5,0]),shape=box.cut(tool);box.delete();tool.delete();
 try{
  const standard=surfaceMesh([{id:'a',shape}],{}),fine=surfaceMesh([{id:'a',shape}],{highQuality:true});
  const concave=fine.packets.find(p=>p.minimum.some(k=>k<-.1));assert.ok(concave);
  for(let i=0;i<concave.valid.length;i++)if(concave.valid[i]){near(concave.minimum[i],-.5);near(concave.maximum[i],0);}
  assert.ok(fine.packets.reduce((n,p)=>n+p.valid.length,0)>standard.packets.reduce((n,p)=>n+p.valid.length,0));
 }finally{shape.delete();}
});
test('mixed whole-body and face-only isocurve selection includes all intended faces',()=>{
 const a=makeBox([0,0,0],[10,10,10]),b=makeBox([20,0,0],[30,10,10]);
 try{
  const r=isocurves([{id:'a',shape:a},{id:'b',shape:b}],{bodies:['a','b'],wholeBodies:['a'],faces:[{body:'b',index:0}],count:1,direction:'u'});
  assert.deepEqual(r.diagnostics,[]);assert.equal(new Set(r.curves.filter(c=>c.body==='a').map(c=>c.face)).size,6);
  assert.deepEqual([...new Set(r.curves.filter(c=>c.body==='b').map(c=>c.face))],[0]);
 }finally{a.delete();b.delete();}
});
test('two teeth on a closed circle occupy distinct sample points without duplicate endpoints',()=>{
 const shape=makeCylinder(5,10);
 try{
  const r=edgeCombs([{id:'a',shape}],{density:2,scale:10});
  const circle=r.curves.find(c=>c.curvatures.every(k=>Math.abs(k-.2)<1e-6));
  assert.equal(circle.teeth.length,12);
  assert.ok(Math.hypot(...circle.teeth.slice(0,3).map((x,i)=>x-circle.teeth[6+i]))>9.99);
 }finally{shape.delete();}
});

test('surface queries share the exact read-only document snapshot without changing the model result',()=>{
 const evaluator=createDocumentEvaluator();
 const document=resolveFeatures([{id:'f1',type:'cylinder',operation:'new',placement:{origin:'XY'},u:10,v:10,diameter:10,height:25}]);
 try{
   const before=evaluator.evaluate(document),result=evaluator.analyze(document,{op:'surfaceMesh',bodies:['f1']});
   assert.ok(result.packets.some(p=>p.maximum.some(k=>Math.abs(k-.2)<1e-6)));
   const after=evaluator.evaluate(document);near(before.volume,after.volume);assert.deepEqual(before.bodies,after.bodies);
 }finally{evaluator.dispose();}
});
