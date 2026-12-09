import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { initializeKernel, evaluateDocument, createDocumentEvaluator } from '../src/kernel.js';
import { resolveFeatures, validateFeature, featureEqual } from '../src/document.js';
import { shellFaceReference } from '../src/shell.js';
import { createEditor } from '../src/editor.js';
before(async () => initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));
const box = {id:'f1',type:'box',operation:'new',placement:{origin:'XY'},u:0,v:0,length:40,width:30,height:20};
const cylinder = {id:'f1',type:'cylinder',operation:'new',placement:{origin:'XY'},u:0,v:0,diameter:30,height:20};
const run = fs => evaluateDocument(resolveFeatures(fs));
const feature = (rest = {}) => ({id:'f2',type:'shell',body:'f1',faces:[],direction:'inside',insideThickness:2,outsideThickness:0,kind:'sharp',tangentChain:false,...rest});
const near = (a,b,t=1e-6) => assert.ok(Math.abs(a-b)<t*Math.max(1,Math.abs(b)),`${a} vs ${b}`);
const cap = (stock, normal='+z') => shellFaceReference(run([stock]).faces.find(f=>f.normal===normal));
for (const kind of ['sharp','rounded']) {
 test(`${kind} inside closed box has an exact cavity`,()=>{ const mesh=run([box,feature({kind})]);near(mesh.volume,24000-36*26*16); assert.equal(mesh.bodies.length,1); });
 test(`${kind} one face removed gives an open box with constant floor and walls`,()=>{near(run([box,feature({kind,faces:[cap(box)]})]).volume,24000-36*26*18);});
 test(`${kind} cylindrical cap removal makes an exact cup`,()=>{near(run([cylinder,feature({kind,faces:[cap(cylinder)]})]).volume,Math.PI*(225*20-169*18));});
}
test('sharp Outside and Both use independent thicknesses on closed body',()=>{
 near(run([box,feature({direction:'outside',outsideThickness:3})]).volume,46*36*26-24000);
 near(run([box,feature({direction:'both',outsideThickness:3,insideThickness:1})]).volume,46*36*26-38*28*18);
});
test('sharp outside open box preserves the original opening plane',()=>{
 const mesh=run([box,feature({direction:'outside',outsideThickness:3,faces:[cap(box)]})]);
 near(mesh.volume,46*36*23-24000);near(Math.max(...mesh.vertices.filter((_,i)=>i%3===2)),20);
});
test('sharp Both open box joins inside and outside at the original walls',()=>{
 near(run([box,feature({direction:'both',outsideThickness:3,insideThickness:1,faces:[cap(box)]})]).volume,46*36*23-38*28*19);
});
test('two opposite faces removed create an exact rectangular tube',()=>{
 near(run([box,feature({faces:[cap(box),cap(box,'-z')]})]).volume,24000-36*26*20);
});
test('rounded outside corners differ from sharp and have the expected analytic volume',()=>{
 const sharp=run([box,feature({direction:'outside',outsideThickness:2})]);
 const rounded=run([box,feature({direction:'outside',outsideThickness:2,kind:'rounded'})]);
 const area=2*(40*30+40*20+30*20);
 near(rounded.volume,area*2+Math.PI*(40+30+20)*4+4/3*Math.PI*8,2e-5);
 assert.ok(sharp.volume>rounded.volume);
});
test('another body is left untouched',()=>{const other={...box,id:'f3',u:100};const mesh=run([box,other,feature()]);assert.deepEqual(mesh.bodies.map(b=>b.id),['f1','f3']);near(mesh.bodies[1].volume,24000);});
test('stale face references and missing bodies refuse instead of hollowing another face',()=>{
 const face=cap(box);delete face.source;assert.throws(()=>run([box,feature({faces:[{...face,center:[999,999,999]}]})]),/selected face no longer/);
 assert.throws(()=>run([box,feature({body:'missing'})]),/no longer exists/);
});
test('invalid and collapsing thicknesses fail with a useful error',()=>{
 for(const value of [0,-1,NaN,Infinity])assert.throws(()=>validateFeature(feature({insideThickness:value})),/Thickness/);
 assert.throws(()=>run([box,feature({insideThickness:30})]),/shell failed/);
});
test('shell is a document edit and equality includes direction, corner type, selection and thickness',()=>{
 const a=feature();assert.equal(resolveFeatures([box,a])[1].plane,undefined);assert.equal(featureEqual(a,structuredClone(a)),true);
 for(const diff of [{kind:'rounded'},{insideThickness:3},{direction:'both',outsideThickness:1},{faces:[cap(box)]}])assert.equal(featureEqual(a,{...a,...diff}),false);
});
test('cached evaluation recovers after refusal without losing accepted geometry',()=>{
 const e=createDocumentEvaluator();near(e.evaluate(resolveFeatures([box,feature()])).volume,9024);
 assert.throws(()=>e.evaluate(resolveFeatures([box,feature({insideThickness:30})])));
 near(e.evaluate(resolveFeatures([box,feature({insideThickness:1})])).volume,24000-38*28*18);e.dispose();
});
test('editor Shell commit, edit, cancel and Undo/Redo preserve exact stock',async()=>{
 const evaluator=createDocumentEvaluator();const editor=createEditor({evaluate:async fs=>evaluator.evaluate(fs)});
 editor.begin(box);assert.equal(await editor.apply(editor.state.draft),true);
 editor.begin(feature({faces:[cap(box)]}));assert.equal(await editor.preview(editor.state.draft),true);assert.equal(editor.state.features.length,1);
 assert.equal(await editor.apply(editor.state.draft),true);assert.equal(editor.state.features.length,2);near(editor.state.mesh.volume,24000-36*26*18);
 assert.equal(await editor.undo(),true);near(editor.state.mesh.volume,24000);assert.equal(await editor.redo(),true);
 editor.begin(null,1);await editor.preview({...editor.state.draft,insideThickness:3});editor.cancel();near(editor.state.mesh.volume,24000-36*26*18);
 evaluator.dispose();
});
test('inside walls cannot invert after passing through a cavity collapse',()=>{
 for(const thickness of [10,10.1,11,15,19,20,21,30,100])assert.throws(()=>run([box,feature({insideThickness:thickness})]),/shell failed/,`closed thickness ${thickness}`);
 for(const thickness of [15,15.1,19,20,30,100])assert.throws(()=>run([box,feature({insideThickness:thickness,faces:[cap(box)]})]),/shell failed/,`open thickness ${thickness}`);
});
test('removing the curved side of a cylinder cannot silently produce disconnected end caps',()=>{
 const side=run([cylinder]).faces.find(f=>!f.plane);
 assert.throws(()=>run([cylinder,feature({faces:[shellFaceReference(side)]})]),/shell failed/);
});
test('shell works after a rigid move on the exact moved input faces',()=>{
 const move={id:'f2',type:'move',bodies:['f1'],t:[60,12,8],r:[0,30,20],pivot:[0,0,0]};
 const mesh=run([box,move]);const face=mesh.faces.find(f=>f.index===5);
 near(run([box,move,feature({id:'f3',faces:[shellFaceReference(face)]})]).volume,24000-36*26*18,1e-5);
});
test('shell depends on its body and participates in rollback, suppress and deletion',async()=>{
 const e=createDocumentEvaluator(),editor=createEditor({evaluate:async fs=>e.evaluate(fs),cancel(){}});
 editor.begin(box);await editor.apply(editor.state.draft);editor.begin(feature());await editor.apply(editor.state.draft);
 assert.equal(await editor.setTimelinePosition(1),true);near(editor.state.mesh.volume,24000);
 await editor.setTimelinePosition(2);near(editor.state.mesh.volume,9024);
 await editor.setFeatureSuppressed(1,true);near(editor.state.mesh.volume,24000);await editor.setFeatureSuppressed(1,false);near(editor.state.mesh.volume,9024);
 assert.equal(editor.deleteImpact(0).dependents[0].feature.type,'shell');await editor.deleteFeature(1);near(editor.state.mesh.volume,24000);e.dispose();
});

test('primitive-owned opening faces follow upstream size and placement edits',()=>{
 const shell=feature({faces:[cap(box)]});
 const bigger={...box,u:12,v:4,height:35,length:50};
 near(run([bigger,shell]).volume,50*30*35-46*26*33);
});
test('Tangent Chain removes the connected fillet and wall; a non-computable tangent boundary is refused safely',()=>{
 const mesh=run([box]);const edge=mesh.edges.find(edge=>Math.abs(edge.m[2]-20)<1e-5 && Math.abs(edge.m[1])<1e-5 && Math.abs(edge.a[0]-edge.b[0])>1);
 assert.ok(edge);const round={id:'f2',type:'round',body:'f1',kind:'fillet',size:3,edges:[edge]};
 const rounded=run([box,round]);const top=rounded.faces.find(face=>face.normal==='+z');assert.ok(top);
 const shell=feature({id:'f3',faces:[shellFaceReference(top)],insideThickness:1,kind:'rounded'});
 const chain=run([box,round,{...shell,tangentChain:true}]);
 near(chain.volume,24000-38*29*19-2*(9-9*Math.PI/4));
 assert.throws(()=>run([box,round,shell]),/shell failed/,'OCCT cannot terminate this offset at the tangent boundary; keep the failure atomic');
});

test('openings on a tilted primitive keep their source normal and follow upstream size', () => {
  const plane = { id: 'p', type: 'plane', method: 'angle', axis: { axis: 'x' }, support: { origin: 'XY' }, angle: 30 };
  const tilted = { id: 'f1', type: 'box', operation: 'new', placement: { construction: 'p' }, u: 0, v: 0, length: 20, width: 20, height: 10 };
  const opening = run([plane, tilted]).faces.find((face) => face.ref?.normal === '+n');
  assert.ok(opening, 'the tilted cap carries a +n source, not a world-axis normal');
  const shell = feature({ faces: [shellFaceReference(opening)], insideThickness: 1 });
  assert.equal(shell.faces[0].source.normal, '+n');
  assert.doesNotThrow(() => validateFeature(shell));
  near(run([plane, tilted, shell]).volume, 4000 - 18 * 18 * 9);
  near(run([plane, { ...tilted, height: 16 }, shell]).volume, 20 * 20 * 16 - 18 * 18 * 15);
  const cylinder = { id: 'f1', type: 'cylinder', operation: 'new', placement: { construction: 'p' }, u: 5, v: 5, diameter: 20, height: 15 };
  const capFace = run([plane, cylinder]).faces.find((face) => face.ref?.normal === '+n');
  assert.ok(capFace);
  const cup = feature({ faces: [shellFaceReference(capFace)], insideThickness: 1 });
  near(run([plane, cylinder, cup]).volume, Math.PI * (100 * 15 - 81 * 14));
  near(run([plane, { ...cylinder, height: 20 }, cup]).volume, Math.PI * (100 * 20 - 81 * 19));
});
