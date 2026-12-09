import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { makeBox } from 'replicad';
import { initializeKernel, evaluateDocument, createDocumentEvaluator } from '../src/kernel.js';
import { resolveFeatures, validateFeature, featureName } from '../src/document.js';
import { parseSTL } from '../src/mesh-import.js';
import { stlFeature } from '../src/asset-model.js';
import { asciiStl, cubeTriangles } from './asset-fixtures.js';
import { meshToSolid } from '../src/mesh-solid.js';
import { createEditor } from '../src/editor.js';
import { buildBinarySTL } from '../src/stl-transfer.js';
import { validateProjectDocument } from '../src/project.js';
import { deletionImpact } from '../src/timeline.js';

before(async () => initializeKernel({ wasmBinary: await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm'))) }));
const near = (a,b) => assert.ok(Math.abs(a-b) < 1e-4 * Math.max(1,Math.abs(b)), `${a} vs ${b}`);
const imported = (triangles = cubeTriangles()) => ({ id:'f1', ...stlFeature(parseSTL(asciiStl(triangles)), { name:'Imported part', angle:30 }) });
const conversion = { id:'f2', type:'mesh-convert', body:'f1', tolerance:1e-6 };
const run = features => evaluateDocument(resolveFeatures(features));
const bounds = mesh => [0,1,2].map(axis => [Math.min(...mesh.faces.map(f=>f.bounds.min[axis])),Math.max(...mesh.faces.map(f=>f.bounds.max[axis]))]);

test('a closed STL becomes an editable solid with six unified planar faces, stable id and name', () => {
  const mesh = run([imported(),conversion]);
  assert.equal(mesh.bodies[0].kind,'solid');
  assert.equal(mesh.bodies[0].id,'f1'); assert.equal(mesh.bodies[0].name,'Imported part');
  assert.equal(mesh.faces.length,6); assert.ok(mesh.faces.every(face=>face.plane && Number.isInteger(face.index) && !face.ref));
  near(mesh.volume,1000);
  assert.equal(featureName([imported(),conversion],'f2'),'Convert Mesh to Solid');
});

test('conversion follows prior placement and accepts a globally reversed closed shell', () => {
  const move = {id:'f3',type:'move',bodies:['f1'],t:[40,20,7],r:[0,0,0],pivot:[0,0,0]};
  const mesh=run([imported(cubeTriangles().map(tri=>tri.slice().reverse())),move,conversion]);
  near(mesh.volume,1000); near(bounds(mesh)[2][0],7); near(bounds(mesh)[0][1],50);
});

test('hollow STL can split, move, extend its cut face and recombine without filling the through hole', () => {
  const outer=makeBox([0,0,0],[20,20,10]),hole=makeBox([5,5,-1],[15,15,11]);
  const hollow=outer.cut(hole);
  let feature;
  try { const mesh=hollow.mesh(); feature={id:'f1',type:'mesh',name:'Hollow part',vertices:Array.from(mesh.vertices),triangles:Array.from(mesh.triangles),groupAngle:30}; }
  finally { hollow.delete(); outer.delete(); hole.delete(); }
  const plane={id:'f3',type:'plane',method:'offset',support:{origin:'XY'},distance:5};
  const split={id:'f4',type:'split',body:'f1',tool:{kind:'plane',ref:{construction:'f3'}},extend:true};
  const move={id:'f5',type:'move',bodies:['f1.2'],t:[0,0,20],r:[0,0,0],pivot:[0,0,0]};
  const prefix=[feature,conversion,plane,split,move];
  const separated=run(prefix);
  assert.equal(separated.bodies.length,2); near(separated.volume,3000);
  const face=separated.faces.find(f=>f.body==='f1' && f.plane && Math.abs(f.center[2]-5)<1e-5);
  assert.ok(face,'one unified annular cut face is selectable');
  const extrude={id:'f6',type:'extrude',body:'f1',plane:face.plane,pivot:face.center,distance:20,operation:'new'};
  const combine={id:'f7',type:'combine',target:'f1',tools:['f6','f1.2'],operation:'join',keep:false};
  const document=[...prefix,extrude,combine];
  const mesh=run(document);
  assert.equal(mesh.bodies.length,1); near(mesh.volume,9000); near(bounds(mesh)[2][1],30);
  // The new middle section has a 20x20 outer profile and 10x10 opening, not a filled block.
  const bore={id:'f8',type:'box',operation:'cut',placement:{origin:'XY'},u:6,v:6,length:8,width:8,height:40};
  assert.throws(()=>run([...document,bore]), /does not remove material/, 'the bore is already empty after extension');
  const exported=buildBinarySTL(mesh);
  const reopened=imported();
  const parsed=parseSTL(exported.bytes);
  reopened.vertices=parsed.vertices; reopened.triangles=parsed.triangles;
  near(run([reopened,conversion]).volume,9000);
  const saved=validateProjectDocument({features:document,metadata:{},timelinePosition:document.length});
  near(run(JSON.parse(JSON.stringify(saved)).features).volume,9000);
  assert.ok(deletionImpact(document,1).dependents.some(({feature})=>feature.id==='f4'));
});

test('converted STL accepts added features and planar face extrusion through existing tools', () => {
  const prefix=[imported(),conversion];
  const mesh=run(prefix),face=mesh.faces.find(f=>f.plane && Math.abs(f.center[2]-10)<1e-6);
  near(run([...prefix,{id:'f3',type:'extrude',body:'f1',plane:face.plane,pivot:face.center,distance:5,operation:'join'}]).volume,1500);
  const boss={id:'f3',type:'box',operation:'join',placement:{origin:'XY'},u:2,v:2,length:4,width:4,height:5,lift:10};
  near(run([...prefix,boss]).volume,1080);
});

test('bad topology, disconnected solids and excessive meshes are refused without altering cached import', () => {
  const evaluator=createDocumentEvaluator();
  try {
    for(const [triangles,pattern] of [
      [cubeTriangles().slice(1),/open boundary/],
      [[...cubeTriangles(),cubeTriangles()[0]],/non-manifold/],
      [cubeTriangles().map((tri,i)=>i===0?tri.slice().reverse():tri),/inconsistent/],
      [[...cubeTriangles(),...cubeTriangles(10,[20,0,0])],/separate solid parts/],
    ]) {
      const source=imported(triangles),before=JSON.stringify(source);
      evaluator.evaluate(resolveFeatures([source]));
      assert.throws(()=>evaluator.evaluate(resolveFeatures([source,conversion])),pattern);
      assert.equal(evaluator.evaluate(resolveFeatures([source])).bodies[0].kind,'mesh');
      assert.equal(JSON.stringify(source),before);
    }
    const mesh=imported();mesh.triangles=Array.from({length:1667},()=>mesh.triangles).flat();
    assert.throws(()=>meshToSolid(mesh),/20,000 triangles/);
    assert.throws(()=>validateFeature({...conversion,tolerance:100}),/tolerance/);
  } finally { evaluator.dispose(); }
});

test('conversion is one undoable step and failure preserves the accepted document', async () => {
  const evaluator=createDocumentEvaluator(),editor=createEditor({evaluate:async features=>evaluator.evaluate(features),cancel(){}});
  try {
    editor.begin(imported()); assert.equal(await editor.apply(editor.state.draft),true);
    editor.begin(conversion); assert.equal(await editor.apply(editor.state.draft),true);
    assert.equal(editor.state.mesh.bodies[0].kind,'solid');
    await editor.undo(); assert.equal(editor.state.mesh.bodies[0].kind,'mesh');
    await editor.redo(); assert.equal(editor.state.mesh.bodies[0].kind,'solid');
    near(editor.state.mesh.volume,1000);
  } finally { evaluator.dispose(); }
});

test('nested closed shells retain internal cavities and reject ambiguous shell orientation', () => {
  const shell=[...cubeTriangles(10),...cubeTriangles(4,[3,3,3]).map(tri=>tri.slice().reverse())];
  near(run([imported(shell),conversion]).volume,936);
  assert.throws(()=>run([imported([...cubeTriangles(10),...cubeTriangles(4,[3,3,3])]),conversion]),/volume|orientation/);
});

test('intersecting closed shells are rejected rather than fused or silently discarded', () => {
  assert.throws(()=>run([imported([...cubeTriangles(10),...cubeTriangles(10,[5,5,5])]),conversion]),/intersect|ambiguous|valid solid/);
});

test('dense rounded tray converts without exhausting the old adjacent-face budget', async () => {
  const {roundedTrayTriangles}=await import('./mesh-solid-fixtures.js');
  const {importedSummary}=await import('../src/imported-brep.js');
  const source=imported(roundedTrayTriangles());
  const shape=meshToSolid(source);
  try {
    const summary=importedSummary(shape,{level:'standard',intersectionOptions:{planarSeparation:true,maxPairs:2000}});
    assert.equal(summary.valid,true);
    assert.ok(summary.intersections.candidatePairs>2000,'the original checker charged every candidate to its 2,000-pair budget');
    assert.ok(summary.intersections.separatedPairs>2000);
    assert.ok(summary.intersections.checkedPairs<2000);
    assert.equal(summary.solids,1);
  } finally {shape.delete();}
});
