// The exact worker's side of linked parts (part-model.js has the rules): a document's plain solids as one save's geometry document,
// in the project's own coordinates (no recentring: a part's origin is its project's origin), and the exact comparison Save Component
// as Part uses to trust a rebuilt part. Runs in the analysis worker (asset-analysis.js), on the exact bodies it holds.
import {deserializeShape,measureShapeVolumeProperties,measureVolume} from 'replicad';
const BUDGET=50000000;
const free=items=>items.forEach(item=>{try{item?.delete();}catch{/* already freed */}});
function facts(shape){
 const props=measureShapeVolumeProperties(shape),box=shape.boundingBox,faces=shape.faces;
 try{return {volume:Math.abs(props.volume),center:[...props.centerOfMass],min:[...box.bounds[0]],max:[...box.bounds[1]],faces:faces.length};}
 finally{props.delete();box.delete?.();free(faces);}
}
// One solid per string: the string read back must hold exactly one solid and nothing else, so the host's import makes exactly one
// body of it (asset-kernel.js importedParts makes one body per solid and one more for loose faces).
export function oneSolid(brep,name){
 const shape=deserializeShape(brep),solids=shape.solids??[],faces=shape.faces??[];
 try{
  let own=0;for(const solid of solids){const list=solid.faces;try{own+=list.length;}finally{free(list);}}
  if(solids.length!==1||faces.length!==own)throw new Error(name+' did not serialise as exactly one solid.');
 }finally{free(solids);free(faces);shape.delete();}
}
// `chosen`: the worker's bodies in document order; `plan`: [{ id, name, component, appearance?, material? }] (part-model.js
// geometryPlan, made on the page). A body that holds several solids gives one entry per solid ("Name (2)" ...), and each entry's
// string is checked to read back as exactly one solid, so the host's import makes exactly one body per entry. `source` ({ sha256 })
// and `failed` (steps of the part that failed) are the page's to say. -> the geometry document, its members in the order the store
// checks (part-model.js validateGeometry, geometryDocument).
export function partGeometry(bodies,request){
 const plan=Array.isArray(request?.bodies)?request.bodies:[];
 if(!plan.length)throw new Error('The project has no solid bodies to insert.');
 if(plan.length>1000)throw new Error('The project has more than 1000 solid bodies.');
 const project=request.project;
 if(!project||typeof project.id!=='string'||!Number.isSafeInteger(project.save)||typeof project.name!=='string')throw new Error('Say which project and save the geometry is of.');
 const out=[];let size=0,faces=0,volume=0;const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
 for(const item of plan){
  const body=bodies.find(candidate=>candidate.id===item.id);
  if(!body||!body.shape||body.inspectOnly||body.kind==='surface'||body.kind==='mesh'||body.fastener)throw new Error('Body '+item.id+' is not a plain solid of this document.');
  const solids=body.shape.solids??[];
  try{
   if(!solids.length)throw new Error(item.name+' has no solid.');
   solids.forEach((solid,index)=>{
    const brep=solid.serialize(),info=facts(solid);
    oneSolid(brep,item.name);
    size+=brep.length;
    if(size>BUDGET)throw new Error('The project\'s solids are more than 50 MB of exact geometry, over what an inserted part may carry. Simplify the part or insert fewer bodies.');
    faces+=info.faces;volume+=info.volume;
    for(let axis=0;axis<3;axis++){lo[axis]=Math.min(lo[axis],info.min[axis]);hi[axis]=Math.max(hi[axis],info.max[axis]);}
    out.push({name:index?`${item.name} (${index+1})`.slice(0,160):item.name,component:item.component,brep,volume:info.volume,faces:info.faces,...(item.appearance?{appearance:item.appearance}:{}),...(item.material?{material:item.material}:{})});
   });
  }finally{free(solids);}
 }
 const failed=Number.isSafeInteger(request.failed)&&request.failed>=0?request.failed:0;
 return {format:'idea-foundry-part-geometry',project:{id:project.id,save:project.save,name:project.name},version:2,source:{sha256:typeof request.source?.sha256==='string'?request.source.sha256:null},failed,units:'mm',bodies:out,
  summary:{bodies:out.length,faces,volume,bounds:{min:lo,max:hi}},skipped:request.skipped??{meshes:0,surfaces:0,fasteners:0,inspectOnly:0}};
}
// Whether `geometry` (a rebuilt part's BRep strings) is exactly the solids of `ids` (this document's bodies) where they are: each body
// matched to one solid by volume, centre of mass, bounding box and face count, then confirmed by the exact symmetric difference of the
// pair at identity placement (no rigid motion allowed). -> { match, order: [geometry index per body], reason? }
export function partCompare(bodies,request,{relativeTolerance=1e-7}={}){
 const ids=request?.bodies,geometry=request?.geometry;
 if(!Array.isArray(ids)||!ids.length||!Array.isArray(geometry)||geometry.length>1000)throw new Error('Choose the bodies and the part to compare.');
 const own=ids.map(id=>{const body=bodies.find(item=>item.id===id);if(!body?.shape)throw new Error('Body '+id+' is missing.');return body.shape;});
 if(own.length!==geometry.length)return {match:false,order:[],reason:`the part rebuilt ${geometry.length} ${geometry.length===1?'body':'bodies'}, the component has ${own.length}`};
 const theirs=[];
 try{
  for(const text of geometry)theirs.push(deserializeShape(text));
  const a=own.map(facts),b=theirs.map(facts),used=new Set(),order=[];
  const near=(x,y,scale)=>Math.abs(x-y)<=Math.max(1e-6,relativeTolerance*scale);
  for(let i=0;i<own.length;i++){
   const size=Math.cbrt(a[i].volume)||1;
   const j=b.findIndex((item,index)=>!used.has(index)&&item.faces===a[i].faces&&near(item.volume,a[i].volume,a[i].volume)&&[0,1,2].every(axis=>near(item.center[axis],a[i].center[axis],size)&&near(item.min[axis],a[i].min[axis],size)&&near(item.max[axis],a[i].max[axis],size)));
   if(j<0)return {match:false,order:[],reason:`body ${i+1} of the component has no rebuilt solid with the same volume, centre, extent and faces`};
   used.add(j);order.push(j);
   let common=null;
   try{
    common=own[i].intersect(theirs[j]);const solids=common.solids??[];let shared=0;
    try{if(solids.length)shared=Math.abs(measureVolume(common));}finally{free(solids);}
    const difference=Math.abs(a[i].volume+b[j].volume-2*shared);
    if(difference>Math.max(1e-7,relativeTolerance*a[i].volume))return {match:false,order:[],reason:`body ${i+1} differs from the rebuilt solid by ${difference.toExponential(2)} mm³`};
   }finally{common?.delete();}
  }
  return {match:true,order};
 }finally{free(theirs);}
}
