
import {deserializeShape,makeCompound} from 'replicad';
import {applyMove,eulerFromMatrix} from './move-math.js';
import {generateMeshFaceGroups,meshDisplay,validateTriangleMesh} from './mesh-import.js';
import {meshToSolid} from './mesh-solid.js';
import {validateImported} from './imported-brep.js';
import {customFastener} from './fastener-kernel.js';
const release=items=>items.forEach(item=>{try{item?.delete();}catch{}});
export const isSolidBody=body=>body.kind!=='mesh'&&body.kind!=='surface';
export function transformFastener(metadata,transformPoint){
 if(!metadata)return undefined;
 const origin=transformPoint(metadata.origin),tip=transformPoint(metadata.origin.map((v,i)=>v+metadata.axis[i])),axis=tip.map((v,i)=>v-origin[i]),length=Math.hypot(...axis);
 return {...metadata,origin,axis:axis.map(v=>v/length)};
}
export function pointTransformMove(transformPoint){
 const origin=transformPoint([0,0,0]),axes=[[1,0,0],[0,1,0],[0,0,1]].map(p=>transformPoint(p).map((v,i)=>v-origin[i]));
 const matrix=[0,1,2].map(row=>axes.map(axis=>axis[row]));
 return {t:origin,r:eulerFromMatrix(matrix),pivot:[0,0,0]};
}
export function transformLibraryLink(link,transformPoint){
 if(!link)return undefined;
 if((link.transforms?.length??0)>=1000)throw new Error('The library reference exceeds its rigid placement budget.');
 return {...link,transforms:[...(link.transforms??[]),pointTransformMove(transformPoint)]};
}
export function moveMeshBody(body,move){
 const vertices=[];
 for(let i=0;i<body.meshData.vertices.length;i+=3)vertices.push(...applyMove(move,body.meshData.vertices.slice(i,i+3)));
 return {...body,meshData:{...body.meshData,vertices},moved:true,display:undefined};
}
function transformShape(shape,move){
 let current=shape;
 try{
  for(let axis=0;axis<3;axis++)if(move.r[axis]){
   const direction=[0,0,0];direction[axis]=1;
   const next=current.rotate(move.r[axis],move.pivot,direction);current.delete();current=next;
  }
  if(move.t.some(Boolean)){const next=current.translate(...move.t);current.delete();current=next;}
  return current;
 }catch(error){current.delete();throw error;}
}
function importedParts(serialized){
 const source=deserializeShape(serialized),solids=source.solids??[],parts=[];
 try{
  const owned=new Set();
  for(const solid of solids){const faces=solid.faces;try{faces.forEach(face=>owned.add(face.hashCode));}finally{release(faces);}parts.push({shape:solid.clone(),kind:'solid'});}
  const faces=source.faces,loose=[];
  try{for(const face of faces)if(!owned.has(face.hashCode))loose.push(face.clone());}finally{release(faces);}
  if(loose.length)parts.push({shape:loose.length===1?loose.pop():makeCompound(loose.splice(0)),kind:'surface'});
  if(!parts.length)throw new Error('Imported geometry contains no solid or surface bodies.');
  return parts;
 }catch(error){release(parts.map(p=>p.shape));throw error;}
 finally{release(solids);source.delete();}
}
export function applyAssetFeature(feature,bodies){
 if(feature.type==='mesh'){
  const meshData=validateTriangleMesh(feature),grouping=generateMeshFaceGroups(meshData,{angle:feature.groupAngle??30});
  return [...bodies,{id:feature.id,kind:'mesh',meshData:{vertices:meshData.vertices,triangles:meshData.triangles},grouping,source:{feature:feature.id,format:'STL'},name:feature.name}];
 }
 if(feature.type==='mesh-convert'){
  const target=bodies.find(body=>body.id===feature.body);
  if(!target||target.kind!=='mesh')throw Object.assign(new Error('Select an imported mesh body to convert to a solid.'),{featureId:feature.id});
  try{
   let conversion;
   const shape=meshToSolid(target.meshData,{tolerance:feature.tolerance,simplification:feature.simplification,report:stats=>{conversion=stats;}});
   return bodies.map(body=>body===target?{id:body.id,kind:'solid',shape,conversion,name:body.name,source:{...body.source,conversion:feature.id},moved:true,lineage:body.lineage}:body);
  }catch(error){error.featureId=feature.id;throw error;}
 }
 if(feature.type==='mesh-groups'){
  const selected=bodies.find(b=>b.id===feature.body);if(!selected||selected.kind!=='mesh')throw new Error('Select an imported mesh body to generate face groups.');
  const grouping=generateMeshFaceGroups(selected.meshData,{angle:feature.angle,connectivityTolerance:feature.connectivityTolerance??0});
  return bodies.map(body=>body===selected?{...body,grouping,display:undefined}:body);
 }
 if(feature.type==='fastener'){
  const made=customFastener(feature.spec);
  return [...bodies,{id:feature.id,kind:'solid',shape:made.shape,fastener:made.fastener,name:feature.name}];
 }
 let parts=[],targets=feature.targets??[],source=feature.source??{format:feature.link?(feature.link.kind==='project'?'Linked part':'Local library'):'BRep',feature:feature.id};
 if(feature.type==='validate'){
  const body=bodies.find(b=>b.id===feature.body);
  if(!body?.source||body.kind==='mesh')throw new Error('Validate requires an imported BRep body.');
  const result=validateImported(body.shape.serialize(),{level:feature.level,tolerance:feature.tolerance,repair:true});
  parts=importedParts(result.serialized);targets=[body.id];source=body.source;
 }else{
  try{for(const serialized of feature.geometry)parts.push(...importedParts(serialized));}
  catch(error){release(parts.map(p=>p.shape));throw error;}
 }
 try{
  if(targets.some(id=>!bodies.some(b=>b.id===id)))throw new Error('A replacement body no longer exists.');
  if(parts.length>1000)throw new Error('The import exceeds1000 bodies.');
  const transforms=[...(feature.transforms??[]),...(feature.transform?[feature.transform]:[])];
  for(const transform of transforms)for(const part of parts){part.shape=transformShape(part.shape,transform);}
  const used=new Set([...bodies.filter(b=>!targets.includes(b.id)).map(b=>b.id)]),created=[];
  for(let i=0;i<parts.length;i++){
   let id=targets[i]??(i===0?feature.id:feature.id+'.'+(i+1));
   if(used.has(id))throw new Error('The imported body identifier already exists.');
   used.add(id);
   created.push({...parts[i],id,source:{...source,feature:source.feature??feature.id},link:feature.link?{...structuredClone(feature.link),transforms:structuredClone(transforms)}:undefined,name:feature.bodyNames?.[i]??feature.name??bodies.find(b=>b.id===targets[0])?.name,moved:Boolean(feature.transform)});
  }
  release(bodies.filter(b=>targets.includes(b.id)).map(b=>b.shape));
  return [...bodies.filter(b=>!targets.includes(b.id)),...created];
 }catch(error){release(parts.map(p=>p.shape));throw error;}
}
export function meshAssetDisplay(body){
 const display=body.display??={};if(display.mesh)return display;
 const mesh=meshDisplay(body.meshData,body.grouping.groups);
 const faces=mesh.faceGroups.map(group=>{
  const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity],sum=[0,0,0];let count=0;
  for(let at=group.start*3;at<(group.start+group.count)*3;at++){
   const index=mesh.triangles[at];count++;
   for(let axis=0;axis<3;axis++){const v=mesh.vertices[index*3+axis];lo[axis]=Math.min(lo[axis],v);hi[axis]=Math.max(hi[axis],v);sum[axis]+=v;}
  }
  return {...group,index:null,plane:null,normal:null,bounds:{min:lo,max:hi},center:sum.map(v=>v/count),meshGroup:group.group};
 });
 Object.assign(display,{mesh,volume:null,faces,edges:[]});return display;
}
