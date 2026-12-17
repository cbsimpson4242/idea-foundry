
import {test} from 'node:test';import assert from 'node:assert/strict';
import {parseSTL,validateTriangleMesh,generateMeshFaceGroups,meshDisplay} from '../src/mesh-import.js';
const cube=()=>({vertices:[0,0,0,1,0,0,1,1,0,0,1,0,0,0,1,1,0,1,1,1,1,0,1,1],triangles:[0,2,1,0,3,2,4,5,6,4,6,7,0,1,5,0,5,4,1,2,6,1,6,5,2,3,7,2,7,6,3,0,4,3,4,7]});
const ascii='solid Triangle\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid Triangle\n';
function binary(){const bytes=new Uint8Array(134),view=new DataView(bytes.buffer);bytes.set(new TextEncoder().encode('solid binary header'));view.setUint32(80,1,true);const p=[0,0,0,1,0,0,0,1,0];for(let i=0;i<9;i++)view.setFloat32(96+i*4,p[i],true);return bytes;}
test('ASCII and binary STL import actual triangles, including binary headers beginning solid',()=>{
 const a=parseSTL(ascii),b=parseSTL(binary());assert.deepEqual(a.vertices,b.vertices);assert.deepEqual(a.triangles,b.triangles);assert.equal(b.sourceFormat,'binary');
 const inches=parseSTL(ascii,{units:'in'});assert.equal(inches.vertices[3],25.4);assert.deepEqual(a.normals,[[0,0,1]]);
});
test('mesh import rejects corrupt facets, invalid coordinates, degeneracy and explicit budgets',()=>{
 assert.throws(()=>parseSTL(ascii.replace('vertex 1 0 0','vertex NaN 0 0')),/invalid/);
 assert.throws(()=>parseSTL(ascii.replace('endfacet','')),/unexpected|incomplete/);
 assert.throws(()=>parseSTL(ascii,{maxTriangles:0}),/budget/);assert.throws(()=>parseSTL(ascii,{maxBytes:2}),/budget/);
 assert.throws(()=>validateTriangleMesh({vertices:[0,0,0,1,0,0,2,0,0],triangles:[0,1,2]}),/degenerate/);
});
test('closed cube gets six geometric face groups and display preserves original winding and triangle count',()=>{
 const input=cube(),result=generateMeshFaceGroups(input),display=meshDisplay(input,result.groups);
 assert.equal(result.groupCount,6);assert.equal(result.boundaryEdges,0);assert.equal(result.nonManifoldEdges,0);assert.equal(result.inconsistentEdges,0);
 assert.equal(display.triangles.length,36);assert.equal(display.faceGroups.length,6);assert.equal(display.volume,null);
 for(const face of display.faceGroups)assert.equal(face.count,2);
 const source=validateTriangleMesh(input);
 for(let out=0;out<display.sourceTriangles.length;out++)assert.deepEqual([...display.normals.slice(out*9,out*9+3)],source.normals[display.sourceTriangles[out]]);
});
test('empty files, a leading BOM and a truncated binary STL fail clearly',()=>{
 assert.throws(()=>parseSTL(new Uint8Array()),/The STL file is empty/);
 assert.throws(()=>parseSTL(''),/The STL file is empty/);
 assert.throws(()=>parseSTL('solid empty\nendsolid empty\n'),/no triangles/);
 const bom=Buffer.concat([Buffer.from([0xEF,0xBB,0xBF]),Buffer.from(ascii)]);
 const parsed=parseSTL(bom);assert.equal(parsed.sourceFormat,'ascii');assert.equal(parsed.triangles.length,3);
 assert.throws(()=>parseSTL(binary().slice(0,100)),/neither a binary|unexpected|incomplete|no triangles/);
});
test('angle threshold changes real connected groups while open and inconsistent edges remain explicit',()=>{
 const input=cube();assert.equal(generateMeshFaceGroups(input,{angle:100}).groupCount,1);
 const open={vertices:[0,0,0,1,0,0,0,1,0],triangles:[0,1,2]};assert.equal(generateMeshFaceGroups(open).boundaryEdges,3);
 const reversed={vertices:[0,0,0,1,0,0,0,1,0,1,1,0],triangles:[0,1,2,1,2,3]};assert.equal(generateMeshFaceGroups(reversed).inconsistentEdges,1);
});

test('recipe-only mesh checks validate the same buffers without materializing a display mesh',()=>{
 const valid=cube();
 assert.equal(validateTriangleMesh(valid,{checkOnly:true}),undefined);
 const full=validateTriangleMesh(valid);
 assert.notEqual(valid.vertices,full.vertices);
 assert.notEqual(valid.triangles,full.triangles);
 assert.deepEqual(full.areas,Array(12).fill(0.5));
 for(const checkOnly of [false,true]){
  const sparse=cube();delete sparse.vertices[5];
  assert.throws(()=>validateTriangleMesh(sparse,{checkOnly}),/finite/);
  assert.throws(()=>validateTriangleMesh({...valid,triangles:[0,1,8]},{checkOnly}),/indexed/);
  assert.throws(()=>validateTriangleMesh({...valid,triangles:[0,1,1]},{checkOnly}),/degenerate/);
  assert.throws(()=>validateTriangleMesh(valid,{checkOnly,maxTriangles:11}),/budget/);
 }
});
