import assert from 'node:assert/strict';
import {test} from 'node:test';
import {dividedTrayStl} from './asset-fixtures.js';
import {featureFromStl} from '../src/stl-transfer.js';
import {evaluateDocument} from '../src/kernel.js';
import {resolveFeatures,validateFeature,featureEqual} from '../src/document.js';
import {faceKey,resolveSelection} from '../src/face-selection.js';
import {exactFaceReference} from '../src/face-reference.js';
import {validateProjectDocument} from '../src/project.js';
const run=features=>evaluateDocument(resolveFeatures(features));
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-4,`${a} vs ${b}`);
async function fixture(){
 const {feature}=featureFromStl(await dividedTrayStl(),{name:'Divided tray'});
 const prefix=[{...feature,id:'f1'},{id:'f2',type:'mesh-convert',body:'f1',tolerance:1e-6}];
 const mesh=run(prefix),floors=mesh.faces.filter(face=>face.plane?.axis==='z'&&face.plane.sign===1&&Math.abs(face.center[2]-2)<1e-5).sort((a,b)=>a.center[0]-b.center[0]);
 assert.equal(floors.length,2);
 return {prefix,mesh,floors};
}
function extrude(face,rest={}){return {id:'f3',type:'extrude',body:face.body,plane:face.plane,pivot:face.center,faceRef:exactFaceReference(face),distance:3,operation:'join',...rest};}

test('separate coplanar STL faces have distinct selection keys and each extrudes independently',async()=>{
 const {prefix,mesh,floors}=await fixture();
 near(mesh.volume,4928);
 assert.notEqual(faceKey(floors[0]),faceKey(floors[1]));
 assert.deepEqual(resolveSelection([faceKey(floors[1])],mesh.faces),[floors[1]]);
 for(let i=0;i<2;i++){
  const result=run([...prefix,extrude(floors[i])]);near(result.volume,6254);
  const other=result.faces.find(face=>face.plane?.axis==='z'&&face.plane.sign===1&&Math.abs(face.center[2]-2)<1e-5);
  assert.ok(other);near(other.center[0],floors[1-i].center[0]);
  const raised=result.faces.find(face=>face.plane?.axis==='z'&&face.plane.sign===1&&Math.abs(face.center[2]-5)<1e-5);
  assert.ok(raised);near(raised.center[0],floors[i].center[0]);
 }
});

test('coplanar Cut, New Body and Move Face retain the chosen exact face',async()=>{
 const {prefix,floors}=await fixture(),face=floors[1];
 near(run([...prefix,extrude(face,{operation:'cut',distance:-1})]).volume,4486);
 const newBody=run([...prefix,extrude(face,{operation:'new'})]);assert.equal(newBody.bodies.length,2);near(newBody.volume,6254);
 const edit={...extrude(face,{distance:1}),type:'face',tilt:[0,0]};delete edit.operation;
 near(run([...prefix,edit]).volume,5370);
});

test('exact face identity persists and stale references refuse rather than retarget a coplanar face',async()=>{
 const {prefix,floors}=await fixture(),feature=extrude(floors[0]),wrong={...feature,faceRef:{...feature.faceRef,index:floors[1].index}};
 assert.equal(featureEqual(feature,extrude(floors[1])),false);
 assert.throws(()=>run([...prefix,wrong]),/selected face no longer matches/);
 assert.throws(()=>validateFeature({...feature,faceRef:{index:-1,center:[0,0,0]}}),/face reference/);
 const legacy={...feature};delete legacy.faceRef;
 assert.throws(()=>run([...prefix,legacy]),/Several separate faces/);
 const saved=JSON.parse(JSON.stringify(validateProjectDocument({features:[...prefix,feature],metadata:{},timelinePosition:3})));
 near(run(saved.features).volume,6254);
});
