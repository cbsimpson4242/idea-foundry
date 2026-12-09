
import {measureVolume} from 'replicad';
import {readSTEP,validateImported} from './imported-brep.js';
import {captureLocalComponent,restoreLocalComponent,componentGeometry,componentSimilarity,verifyRigidDuplicate} from './library-geometry.js';
import {fastenerStackAnalysis} from './fastener-kernel.js';
import {partCompare,partGeometry} from './part-geometry.js';
const release=shapes=>shapes.forEach(shape=>{try{shape?.delete();}catch{}});
function selected(bodies,ids,{solid=true,hardware=true}={}){
 if(!Array.isArray(ids)||!ids.length||new Set(ids).size!==ids.length)throw new Error('Select different existing bodies.');
 return ids.map(id=>{
  const body=bodies.find(body=>body.id===id);
  if(!body||!body.shape||body.inspectOnly)throw new Error('Body '+id+' is missing or has no exact BRep geometry.');
  if(solid&&body.kind==='surface')throw new Error('Choose solid geometry.');
  if(!hardware&&body.fastener)throw new Error('Fasteners cannot be used as local library similarity sources.');
  return body;
 });
}
function preview(shapes){
 const vertices=[],normals=[],triangles=[];
 for(const shape of shapes){
  const mesh=shape.mesh({tolerance:.1,angularTolerance:.2}),offset=vertices.length/3;
  for(const value of mesh.vertices)vertices.push(value);for(const value of mesh.normals)normals.push(value);for(const index of mesh.triangles)triangles.push(index+offset);
 }
 return {vertices:new Float32Array(vertices),normals:new Float32Array(normals),triangles:new Uint32Array(triangles)};
}
export const ASSET_ANALYSES=Object.freeze(['importSTEP','validateImported','libraryValidate','libraryCapture','librarySearch','libraryPreview','interferenceGeometry','fastenerStack','partGeometry','partCompare']);
export function runAssetAnalysis(bodies,request,progress=()=>{}){
 const op=request?.op;
 if(op==='importSTEP')return readSTEP(request.data);
 if(op==='validateImported'){
  const [body]=selected(bodies,[request.body],{solid:false});
  if(!body.source)throw new Error('Validate requires an imported BRep body.');
  return validateImported(body.shape.serialize(),{level:request.level,tolerance:request.tolerance,repair:Boolean(request.repair)});
 }
 if(op==='fastenerStack'){
  const chosen=request.bodies?selected(bodies,request.bodies):bodies.filter(body=>body.shape&&body.kind!=='surface'&&!body.inspectOnly);
  if(chosen.length>200)throw new Error('Select at most200 solid parts for Fastener Stack.');
  if(!chosen.some(body=>body.fastener?.kind==='bolt'))throw new Error('Insert a custom bolt before analyzing a fastener stack.');
  return fastenerStackAnalysis(chosen,{engagementDistance:request.engagementDistance??1},progress);
 }
 if(op==='interferenceGeometry'){
  if(!Array.isArray(request.pairs)||!request.pairs.length||request.pairs.length>1000)throw new Error('Choose between one and1000 overlapping pairs.');
  const geometry=[];
  for(const pair of request.pairs){
   if(!Array.isArray(pair)||pair.length!==2)throw new Error('Choose two solid bodies per pair.');
   const [a,b]=selected(bodies,pair),common=a.shape.intersect(b.shape);
   try{const solids=common.solids??[];try{if(!solids.length||measureVolume(common)<=1e-9)throw new Error('This pair has no positive overlapping volume.');geometry.push(...solids.map(shape=>shape.serialize()));}finally{release(solids);}}
   finally{common.delete();}
  }
  return {geometry};
 }
 if(op==='libraryValidate'||op==='libraryPreview'){
  const shapes=restoreLocalComponent(request.geometry);
  try{return op==='libraryPreview'?{mesh:preview(shapes)}:captureLocalComponent(shapes);}
  finally{release(shapes);}
 }
 if(op==='libraryCapture')return captureLocalComponent(selected(bodies,request.bodies,{hardware:false}).map(body=>body.shape),{...request,normalize:true});
 if(op==='librarySearch'){
  const chosen=selected(bodies,request.bodies,{hardware:false}),query=componentGeometry(chosen.map(body=>body.shape)),entries=request.entries;
  if(!Array.isArray(entries)||entries.length>100||JSON.stringify(entries).length>50000000)throw new Error('Search at most100 local entries within50 MB.');
  const results=[],errors=[];let checked=0;
  for(const entry of entries){
   let shapes=[];
   try{
    if(typeof entry?.id!=='string'||!Number.isSafeInteger(entry.version))throw new Error('Choose a versioned library entry.');
    shapes=restoreLocalComponent(entry.geometry);
    const descriptor=componentGeometry(shapes),similarity=componentSimilarity(query,descriptor);
    const verification=similarity.score>=.85?verifyRigidDuplicate(chosen.map(body=>body.shape),shapes,{maxFrames:128}):{duplicate:false,testedFrames:0,reason:'Descriptor similarity below exact-verification threshold.'};
    results.push({id:entry.id,version:entry.version,name:String(entry.name??'Component'),project:String(entry.project??'Local library'),type:'library',...similarity,status:verification.duplicate?'duplicate':similarity.status,verification,descriptor});
   }catch(error){errors.push({id:entry?.id??null,error:error.message});}
   finally{release(shapes);progress({phase:'localSimilarity',current:++checked,total:entries.length});}
  }
  results.sort((a,b)=>Number(b.status==='duplicate')-Number(a.status==='duplicate')||b.score-a.score||a.name.localeCompare(b.name));
  return {results,errors,query,method:'Local exact-geometry descriptors with bounded rigid duplicate verification',checked};
 }
 // Linked parts: a document's solids in its own coordinates (never recentred, unlike libraryCapture), and the exact check of a rebuilt part.
 if(op==='partGeometry')return partGeometry(bodies,request);
 if(op==='partCompare')return partCompare(bodies,request);
 throw new Error('Unknown asset analysis.');
}
