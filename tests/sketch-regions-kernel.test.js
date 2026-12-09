import assert from 'node:assert/strict';
import {before,test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {initializeKernel,evaluateDocument,createDocumentEvaluator} from '../src/kernel.js';
import {resolveFeatures} from '../src/document.js';
import {analyzeSketch} from '../src/sketch-profiles.js';
import {createEditor} from '../src/editor.js';
import {addConstraint,setDimension} from '../src/sketch-solver.js';
import {extrudeOf,multi,near} from './sketch-fixtures.js';
before(async()=>initializeKernel({wasmBinary:await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm')))}));
const pair=(placement={origin:'XY'})=>multi([{circle:[10,-5,0]},{circle:[10,5,0]}],{id:'f2',placement});
const lens=(r=10,s=10,d=10)=>r*r*Math.acos((d*d+r*r-s*s)/(2*d*r))+s*s*Math.acos((d*d+s*s-r*r)/(2*d*s))-.5*Math.sqrt((-d+r+s)*(d+r-s)*(d-r+s)*(d+r+s));
const base={id:'f1',type:'cylinder',placement:{origin:'XY'},u:0,v:0,diameter:80,height:25,operation:'new'};
const run=features=>evaluateDocument(resolveFeatures(features));
for(const [name,p,area] of [['lens',[0,0],lens()],['left crescent',[-10,0],Math.PI*100-lens()],['right crescent',[10,0],Math.PI*100-lens()]]){
 for(const operation of ['new','join','cut'])for(const distance of [-5,5]){
  test(`OCCT exact ${name}, ${operation}, signed distance ${distance}`,()=>{
   // For either sign, Join grows outward and Cut goes inward at the appropriate cap.
   const z=operation==='cut'?(distance<0?25:0):(distance<0?0:25);
   const s=pair({frame:{axis:'z',sign:1,offset:z}});
   const region=analyzeSketch(s).profiles.find(r=>r.contains(p));assert.ok(region,'required bounded region exists');
   const mesh=run([base,s,extrudeOf(s,[region.key],distance,operation,'f3')]);
   near(assert,mesh.volume,Math.PI*1600*25+(operation==='cut'?-1:1)*area*5,1e-9);
   assert.equal(mesh.bodies.length,operation==='new'?2:1);
   assert.ok(mesh.faces.filter(f=>!f.plane).length>=3,'cylinder and two analytic circular arc walls');
   assert.ok(mesh.vertices.length>0);
  });
 }
}
test('adjacent selected cells extrude exactly their union without double counting',()=>{
 const s=pair({face:{feature:'f1',normal:'+z'}});const profiles=analyzeSketch(s).profiles;
 assert.equal(profiles.length,3);
 for(const operation of ['new','join','cut']){
  const d=operation==='cut'?-5:5;
  const mesh=run([base,s,extrudeOf(s,profiles.map(r=>r.key),d,operation,'f3')]);
  near(assert,mesh.volume,Math.PI*1600*25+(operation==='cut'?-1:1)*(Math.PI*200-lens())*5,1e-9);
  assert.equal(mesh.bodies.length,operation==='new'?4:1);
 }
});
test('region identity survives dimension replay and Undo/Redo; disappearing topology is retained for repair',async()=>{
 const editor=createEditor({evaluate:async f=>evaluateDocument(f),cancel(){}});
 let s=pair({face:{feature:'f1',normal:'+z'}});s=addConstraint(s,{type:'diameter',entity:'s0e',value:20}).sketch;
 const key=analyzeSketch(s).profiles.find(p=>p.contains([0,0])).key;
 for(const f of [base,s,extrudeOf(s,[key],5,'join','f3')]){assert.equal(editor.begin(f),true);assert.equal(await editor.apply({...f,id:editor.state.draft.id}),true,editor.state.error);}
 const initial=editor.state.mesh.volume;
 assert.equal(editor.begin(null,1),true);const dim=editor.state.draft.constraints[0];const resized=setDimension(editor.state.draft,dim.id,24);assert.equal(resized.ok,true);
 assert.equal(await editor.apply(resized.sketch),true,editor.state.error);near(assert,editor.state.mesh.volume,Math.PI*1600*25+lens(12)*5,1e-8);
 await editor.undo();near(assert,editor.state.mesh.volume,initial,1e-10);await editor.redo();const accepted=editor.state.mesh;
 assert.equal(editor.begin(null,1),true);const invalid=structuredClone(editor.state.draft);invalid.points.find(p=>p.id==='s1c').u=40;
 assert.equal(await editor.preview(invalid),true);editor.cancel();assert.equal(editor.state.mesh,accepted);
 editor.begin(null,1);assert.equal(await editor.apply(invalid),true);assert.equal(editor.state.featureStates[2].status,'error');assert.match(editor.state.featureStates[2].error,/no longer exists|profile/i);
 await editor.undo();assert.deepEqual(editor.state.mesh,accepted);
 // Cached and fresh replay agree after resizing and when returning to the old input.
 const evaluator=createDocumentEvaluator();try{for(const sketch of [s,resized.sketch,s]){const f=resolveFeatures([base,sketch,extrudeOf(sketch,[key],5,'join','f3')]);near(assert,evaluator.evaluate(f).volume,evaluateDocument(f).volume,1e-10);}}finally{evaluator.dispose();}
});
test('nested arrangement envelope is one valid OCCT hole',()=>{
 const s=multi([{rect:[60,60,-30,-30]},{circle:[10,-5,0]},{circle:[10,5,0]}],{id:'sk'});
 const p=analyzeSketch(s).profiles.find(q=>q.contains([-28,-28]));assert.ok(p);const mesh=run([s,extrudeOf(s,[p.key],4)]);
 near(assert,mesh.volume,(3600-(Math.PI*200-lens()))*4,1e-9);assert.equal(mesh.bodies.length,1);
});
test('three-circle cells reconstruct each original analytic cylinder without gaps or overlap',()=>{
 const s=multi([{circle:[10,-5,0]},{circle:[10,5,0]},{circle:[10,0,8]}],{id:'sk'});
 const profiles=analyzeSketch(s).profiles;assert.equal(profiles.length,7);
 for(const c of s.points){
  const chosen=profiles.filter(p=>Math.hypot(p.centroid[0]-c.u,p.centroid[1]-c.v)<10);
  const mesh=run([s,extrudeOf(s,chosen.map(p=>p.key),3)]);near(assert,mesh.volume,Math.PI*100*3,1e-9);
 }
});
test('adding a crossing circle invalidates a legacy full-circle extrusion instead of broadening its target',()=>{
 const s=pair();assert.throws(()=>run([s,extrudeOf(s,['s0e'],4)]),/no longer exists/);
});
test('a circular hole and island inside the lens retain exact OCCT topology',()=>{
 const s=multi([{circle:[10,-5,0]},{circle:[10,5,0]},{circle:[1,0,0]},{circle:[.4,0,0]}],{id:'sk'});
 const a=analyzeSketch(s);assert.equal(a.error,null);assert.equal(a.profiles.length,5,'lens with hole, two crescents, the ring and the island');
 const region=a.profiles.find(p=>p.contains([0,2]));assert.equal(region.holes.length,1);
 const mesh=run([s,extrudeOf(s,[region.key,'s3e'],3,'new','ex')]);near(assert,mesh.volume,(lens()-Math.PI+Math.PI*.16)*3,1e-9);assert.equal(mesh.bodies.length,2);
});
