import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { initializeKernel, evaluateDocument, createDocumentEvaluator } from '../src/kernel.js';
import { resolveFeatures, featureEqual, matchFaceRef } from '../src/document.js';
import { createEditor } from '../src/editor.js';
import { rectangle, extrudeOf, boxFeature } from './sketch-fixtures.js';
before(async () => initializeKernel({ wasmBinary: await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))) }));
const plane = (distance=5) => ({id:'f2',type:'plane',method:'offset',support:{origin:'XY'},distance});
const sketch = () => rectangle(20,20,{id:'f3',placement:{construction:'f2'}});
const history = (distance=5) => [boxFeature({id:'f1',length:20,width:20,height:10}),plane(distance),sketch(),extrudeOf(sketch(),['e1+e2+e3+e4'],20,'new','f4'),{id:'f5',type:'combine',target:'f1',tools:['f4'],operation:'cut',keep:false}];
const fresh = doc => evaluateDocument(resolveFeatures(doc));

test('sketch integration: planes and sketches are reference-only; primitive face matching skips both', () => {
 const doc=[plane(),sketch()];
 assert.equal(fresh(doc),null);
 const primitive=boxFeature({id:'b'});const mesh=fresh([primitive,...doc]);
 assert.ok(matchFaceRef(mesh.faces.find(f=>f.plane),resolveFeatures([primitive,...doc])));
 assert.equal(featureEqual(plane(),sketch()),false);
 assert.equal(featureEqual(sketch(),plane()),false);
});

test('sketch integration: cached construction-supported profile solids and Combine match fresh replay after upstream edits', () => {
 const evaluator=createDocumentEvaluator();
 try {
  for(const distance of [5,2,0,8,5]) {
   const result=evaluator.evaluate(resolveFeatures(history(distance)));
   assert.deepEqual(result,fresh(history(distance)));
   if(distance===0)assert.equal(result,null);
   else assert.ok(Math.abs(result.volume-400*distance)<1e-6);
  }
  const modified=history(5);modified[2].points.filter(p=>p.u===20).forEach(p=>p.u=25);
  assert.deepEqual(evaluator.evaluate(resolveFeatures(modified)),fresh(modified));
 } finally {evaluator.dispose();}
});

test('sketch integration: plane edits propagate through sketch extrusion and consuming Combine; Cancel and history remain atomic', async () => {
 const evaluator=createDocumentEvaluator();
 const editor=createEditor({evaluate:async doc=>evaluator.evaluate(doc),cancel(){}});
 try {
  for(const seed of history()) {assert.equal(editor.begin(seed),true);assert.equal(await editor.apply(editor.state.draft),true,editor.state.error);}
  const accepted=editor.state.mesh;assert.ok(Math.abs(accepted.volume-2000)<1e-6);
  editor.begin(null,1);assert.equal(await editor.preview({...editor.state.draft,distance:0}),true);
  assert.equal(editor.state.previewMesh,null);assert.equal(editor.state.previewFeature.distance,0);
  editor.cancel();assert.equal(editor.state.mesh,accepted);
  editor.begin(null,1);assert.equal(await editor.apply({...editor.state.draft,distance:0}),true);assert.equal(editor.state.mesh,null);
  await editor.undo();assert.ok(Math.abs(editor.state.mesh.volume-2000)<1e-6);
  await editor.redo();assert.equal(editor.state.mesh,null);
 } finally {evaluator.dispose();}
});

test('sketch integration: later reference plane retains accepted sketch solid during preview without kernel replay',async()=>{
 const evaluator=createDocumentEvaluator();let calls=0;
 const editor=createEditor({evaluate:async doc=>{calls++;return evaluator.evaluate(doc);},cancel(){}});
 try {
  const s=rectangle(20,20,{id:'f1'});
  for(const seed of [s,extrudeOf(s,['e1+e2+e3+e4'],10,'new','f2')]){editor.begin(seed);assert.equal(await editor.apply(editor.state.draft),true);}
  const accepted=editor.state.mesh,n=calls;editor.begin(plane(30));
  assert.equal(await editor.preview(editor.state.draft),true);assert.equal(calls,n);assert.equal(editor.state.previewMesh,accepted);
  editor.cancel();assert.equal(editor.state.mesh,accepted);
 }finally{evaluator.dispose();}
});
