import assert from 'node:assert/strict';
import {before,test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {initializeKernel,createDocumentEvaluator} from '../src/kernel.js';
import {prepareConversionMesh} from '../src/mesh-simplify.js';
import {MESH_DETAIL_PRESETS,meshDetailOf,validateMeshSimplification} from '../src/mesh-convert-settings.js';
import {resolveFeatures,validateFeature} from '../src/document.js';
import {validateProjectDocument} from '../src/project.js';
import {createEditor} from '../src/editor.js';
import {exactFaceReference} from '../src/face-reference.js';
import {roundedTrayTriangles} from './mesh-solid-fixtures.js';
import {cubeTriangles} from './asset-fixtures.js';

before(async()=>initializeKernel({wasmBinary:await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm')))}));
const meshOf=triangles=>{const vertices=triangles.flat(2);return {vertices,triangles:Array.from({length:vertices.length/3},(_,i)=>i)};};
const source=()=>({id:'f1',type:'mesh',name:'Rounded tray',...meshOf(roundedTrayTriangles())});
const convert=(simplification,rest={})=>({id:'f2',type:'mesh-convert',body:'f1',tolerance:1e-6,...(simplification?{simplification}:{}),...rest});
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-4*Math.max(1,Math.abs(b)),`${a} vs ${b}`);

test('preserve is backward compatible; saved presets and custom settings are validated',()=>{
 const mesh=meshOf(cubeTriangles()),prepared=prepareConversionMesh(mesh);
 assert.deepEqual(prepared.mesh.vertices,mesh.vertices);assert.deepEqual(prepared.mesh.triangles,mesh.triangles);
 assert.equal(prepared.stats.estimatedErrorMm,0);assert.equal(prepared.stats.simplified,false);
 assert.equal(meshDetailOf(undefined),'preserve');assert.equal(meshDetailOf(MESH_DETAIL_PRESETS.fast),'fast');
 assert.equal(meshDetailOf({maxErrorMm:.03,targetTriangles:800}),'custom');
 for(const settings of [{maxErrorMm:0,targetTriangles:100},{maxErrorMm:NaN,targetTriangles:100},{maxErrorMm:6,targetTriangles:100},{maxErrorMm:.1,targetTriangles:2},{maxErrorMm:.1,targetTriangles:500.5},{maxErrorMm:.1,targetTriangles:20001}]){
  assert.throws(()=>validateMeshSimplification(settings));assert.throws(()=>validateFeature(convert(settings)));
 }
});

test('balanced and fast reduce real triangles within their error estimate without mutating the import',()=>{
 const input=meshOf(roundedTrayTriangles()),original=JSON.stringify(input);
 const balanced=prepareConversionMesh(input,MESH_DETAIL_PRESETS.balanced),fast=prepareConversionMesh(input,MESH_DETAIL_PRESETS.fast);
 assert.ok(fast.stats.outputTriangles<balanced.stats.outputTriangles);assert.ok(balanced.stats.outputTriangles<input.triangles.length/3);
 assert.ok(balanced.stats.estimatedErrorMm<=.05);assert.ok(fast.stats.estimatedErrorMm<=.2);
 assert.ok(Math.abs(fast.stats.volumeChangePercent)<1);
 assert.equal(JSON.stringify(input),original);
 const small=prepareConversionMesh(input,{maxErrorMm:1e-7,targetTriangles:12});
 assert.ok(small.stats.outputTriangles>12,'an error limit may stop simplification before the requested triangle target');
});

test('invalid input is refused before simplification, with no silent hole filling',()=>{
 const open=meshOf(cubeTriangles().slice(1));
 assert.throws(()=>prepareConversionMesh(open,MESH_DETAIL_PRESETS.fast),/open boundary/);
 const reversed=cubeTriangles();reversed[0]=reversed[0].slice().reverse();
 assert.throws(()=>prepareConversionMesh(meshOf(reversed),MESH_DETAIL_PRESETS.fast),/inconsistent/);
});

test('simplified conversion has fewer exact faces and supports cached face extrusion and project replay',()=>{
 const imported=source(),original=JSON.stringify(imported),feature=convert(MESH_DETAIL_PRESETS.fast),evaluator=createDocumentEvaluator();
 try{
  const prefix=[imported,feature],mesh=evaluator.evaluate(resolveFeatures(prefix)),body=mesh.bodies[0];
  assert.equal(body.kind,'solid');assert.equal(body.id,'f1');assert.equal(body.name,'Rounded tray');
  assert.ok(body.conversion.solidFaces<400);assert.equal(body.conversion.outputTriangles,500);
  assert.ok(body.conversion.elapsedMs>0);assert.ok(body.conversion.estimatedErrorMm<=.2);
  near(body.conversion.convertedVolumeMm3,mesh.volume);
  const face=mesh.faces.find(face=>face.plane?.axis==='z'&&face.plane.sign===1&&Math.abs(face.center[2]-25)<1e-5);
  const extrude={id:'f3',type:'extrude',body:'f1',plane:face.plane,pivot:face.center,faceRef:exactFaceReference(face),distance:5,operation:'join'};
  const result=evaluator.evaluate(resolveFeatures([...prefix,extrude]));assert.equal(result.bodies.length,1);assert.ok(result.volume>mesh.volume);
  const saved=JSON.parse(JSON.stringify(validateProjectDocument({features:[...prefix,extrude],metadata:{},timelinePosition:3})));
  near(evaluator.evaluate(resolveFeatures(saved.features)).volume,result.volume);
  assert.equal(JSON.stringify(imported),original);
 }finally{evaluator.dispose();}
});

test('a mesh over the exact-conversion budget can be reduced before constructing the solid',()=>{
 const imported={id:'f1',type:'mesh',name:'Dense rounded tray',...meshOf(roundedTrayTriangles(700))},evaluator=createDocumentEvaluator();
 try{
  assert.ok(imported.triangles.length/3>20000);
  assert.throws(()=>evaluator.evaluate(resolveFeatures([imported,convert()])),/20,000 triangles/);
  const mesh=evaluator.evaluate(resolveFeatures([imported,convert(MESH_DETAIL_PRESETS.fast)]));
  assert.equal(mesh.bodies[0].kind,'solid');assert.ok(mesh.bodies[0].conversion.outputTriangles<=20000);
 }finally{evaluator.dispose();}
});

test('detail settings are one undoable conversion step and keep the original mesh recipe',async()=>{
 const evaluator=createDocumentEvaluator(),editor=createEditor({evaluate:async features=>evaluator.evaluate(features),cancel(){}});
 try{
  editor.begin(source());assert.equal(await editor.apply(editor.state.draft),true);
  const original=JSON.stringify(editor.state.features[0]);
  editor.begin(convert(MESH_DETAIL_PRESETS.fast));assert.equal(await editor.apply(editor.state.draft),true);
  const count=editor.state.mesh.bodies[0].conversion.solidFaces;
  await editor.undo();assert.equal(editor.state.mesh.bodies[0].kind,'mesh');
  await editor.redo();assert.equal(editor.state.mesh.bodies[0].conversion.solidFaces,count);
  assert.equal(JSON.stringify(editor.state.features[0]),original);
 }finally{evaluator.dispose();}
});

function tube(){
 const n=64,ring=(r,z)=>Array.from({length:n},(_,i)=>[r*Math.cos(i*2*Math.PI/n),r*Math.sin(i*2*Math.PI/n),z]);
 const ob=ring(10,0),ot=ring(10,10),ib=ring(5,0),it=ring(5,10),triangles=[];
 const quad=(a,b,c,d)=>triangles.push([a,b,c],[a,c,d]);
 for(let i=0;i<n;i++){const j=(i+1)%n;quad(ob[i],ob[j],ot[j],ot[i]);quad(ib[i],it[i],it[j],ib[j]);quad(ot[i],ot[j],it[j],it[i]);quad(ob[i],ib[i],ib[j],ob[j]);}
 return meshOf(triangles);
}
test('a simplified hollow tube retains its through opening as a valid solid',()=>{
 const imported={id:'f1',type:'mesh',name:'Hollow tube',...tube()},evaluator=createDocumentEvaluator();
 try{
  const prefix=[imported,convert({maxErrorMm:.1,targetTriangles:100})],mesh=evaluator.evaluate(resolveFeatures(prefix));
  assert.equal(mesh.bodies.length,1);assert.ok(mesh.volume>0);
  const probe={id:'f3',type:'box',operation:'cut',placement:{origin:'XY'},u:-2,v:-2,length:4,width:4,height:12,lift:-1};
  assert.throws(()=>evaluator.evaluate(resolveFeatures([...prefix,probe])),/does not remove material/,'the through opening is still empty');
 }finally{evaluator.dispose();}
});
