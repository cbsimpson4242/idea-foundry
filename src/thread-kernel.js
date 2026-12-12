import {grooveHalfWidth} from './thread-profile.js';
import { makeHelix, makePolygon, makeLine, makeThreePointArc, assembleWire, genericSweep, makeCylinder, measureVolume, measureArea, getOC, cast } from 'replicad';
import { compatibleThread, validateThread } from './thread.js';
import { findNamedFace } from './face-names-kernel.js';
import { namedBoolean, namedRecord, namesOf } from './topology-names-kernel.js';
import { newOnly, publicNames } from './topology-names.js';
const dot=(a,b)=>a.reduce((n,x,i)=>n+x*b[i],0);
const add=(a,b)=>a.map((x,i)=>x+b[i]);
const sub=(a,b)=>a.map((x,i)=>x-b[i]);
const mul=(a,k)=>a.map(x=>x*k);
const tuple=o=>{try{return [o.X(),o.Y(),o.Z()];}finally{o.delete();}};
const unit=v=>mul(v,1/Math.hypot(...v));
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const radialFor=axis=>unit(cross(Math.abs(axis[2])<.9?[0,0,1]:[0,1,0],axis));
export const transformThread=(t,point)=>{
 const origin=point(t.origin),vector=v=>sub(point(add(t.origin,v)),origin);
 return {...t,center:point(t.center),origin,axis:vector(t.axis),radial:vector(t.radial??radialFor(t.axis))};
};
const free=o=>{try{o?.delete();}catch{/* already disposed */}};

// Only whole, unperforated cylindrical walls are valid thread supports.
export function threadCylinder(face) {
 if(face.geomType!=='CYLINDRE')return null;
 const surface=face.surface;
 try {
  const cylinder=surface.wrapped.Cylinder();
  try {
   const axis=cylinder.Axis();
   let origin,direction;
   try{origin=tuple(axis.Location());direction=tuple(axis.Direction());}finally{axis.delete();}
   const radius=cylinder.Radius(),uv=face.UVBounds,length=uv.vMax-uv.vMin;
   if(!(length>1e-6)||Math.abs(uv.uMax-uv.uMin-2*Math.PI)>1e-5)return null;
   if(Math.abs(measureArea(face)-2*Math.PI*radius*length)>1e-5*Math.max(1,2*Math.PI*radius*length))return null;
   const p=face.pointOnSurface(.23,.5);
   try {
    const pt=p.toTuple(),radial=sub(sub(pt,origin),mul(direction,dot(sub(pt,origin),direction)));
    const normal=face.normalAt(p);
    try{return {origin:add(origin,mul(direction,uv.vMin)),axis:direction,radius,length,internal:dot(normal.toTuple(),radial)<0};}
    finally{normal.delete();}
   }finally{p.delete();}
  }finally{cylinder.delete();}
 }finally{surface.delete();}
}
function place(shape,origin,axis) {
 let result=shape;
 const angle=Math.acos(Math.max(-1,Math.min(1,axis[2])))*180/Math.PI;
 if(angle>1e-9){const rotation= Math.abs(axis[2]+1)<1e-9?[1,0,0]:[-axis[1],axis[0],0];const next=result.rotate(angle,[0,0,0],rotation);result.delete();result=next;}
 const next=result.translate(...origin);result.delete();return next;
}
function cutter(c,params,f) {
 const p=params.pitch,d=params.dimensions,major=d.major/2,rp=d.pitchDiameter/2;
 const z0=-p,lo=c.internal?d.minor/2-.04*p:d.minor/2;
 const hi=c.internal?major:major+.04*p,half=r=>grooveHalfWidth(d,r);
 let profile,spine,sweep,clip,tool,compound;const edges=[],turns=[];
 try {
  if(c.internal){
   profile=makePolygon([[lo,0,z0-half(lo)],[hi,0,z0-half(hi)],[hi,0,z0+half(hi)],[lo,0,z0+half(lo)]]).outerWire();
  }else{
   const R=d.rootRadius,tangentR=lo+R/2,tangentZ=R*Math.sqrt(3)/2;
   const a=[tangentR,0,z0-tangentZ],b=[hi,0,z0-half(hi)],c=[hi,0,z0+half(hi)],e=[tangentR,0,z0+tangentZ];
   edges.push(makeLine(a,b),makeLine(b,c),makeLine(c,e),makeThreePointArc(e,[lo,0,z0],a));
   profile=assembleWire(edges);
  }
  spine=makeHelix(p,p,rp,[0,0,z0],[0,0,1],f.direction==='left');
  sweep=genericSweep(profile,spine,{frenet:true});
  // Keep one-turn surface domains. Long periodic pipe faces can pass
  // BRepCheck yet be misclassified by OCCT Boolean cuts at some rotations.
  // Unite matching turns with a small seam tolerance, retaining bounded surface domains.
  for(let turn=0;turn<Math.ceil(params.length/p)+2;turn++)turns.push(sweep.clone().translate(0,0,turn*p));
  const oc=getOC(),args=new oc.NCollection_List_TopoDS_Shape(),tools=new oc.NCollection_List_TopoDS_Shape();
  const fuse=new oc.BRepAlgoAPI_Fuse();
  try{
   args.Append(turns[0].wrapped);for(const t of turns.slice(1))tools.Append(t.wrapped);
   fuse.SetArguments(args);fuse.SetTools(tools);fuse.SetNonDestructive(true);
   // These are translated copies of the SAME complete turn: their end faces fully
   // coincide and their interiors do not intersect. Full glue is valid here only;
   // the later clipping and material-removal Booleans retain normal intersection checks.
   fuse.SetGlue(oc.BOPAlgo_GlueEnum.BOPAlgo_GlueFull);
   fuse.SetFuzzyValue(p*1e-5);fuse.Build();compound=cast(fuse.Shape());
  }finally{fuse.delete();args.delete();tools.delete();}
  clip=makeCylinder(major+.1*p,params.length);
  tool=compound.intersect(clip,{simplify:false});
  if(c.internal){const rotated=tool.rotate(180,[0,0,0],[0,0,1]);tool.delete();tool=rotated;}
  const axis=f.reversed?mul(c.axis,-1):c.axis;
  const origin=add(c.origin,mul(c.axis,f.reversed?c.length-params.offset:params.offset));
  const placed=place(tool,origin,axis);tool=null;return placed;
 }finally{[profile,spine,sweep,clip,tool,compound,...edges,...turns].forEach(free);}
}

// Adjust only the threaded axial region to the nominal shaft / tap-bore envelope.
// The annular edit preserves shoulders and material outside that interval. `names`: the face names of `shape` (or null), carried
// through the Boolean as every Boolean user carries them. -> { shape, names }
function resizeBlank(shape,c,params,f,names=null) {
 const old=c.radius,target=params.blankDiameter/2;
 if(Math.abs(old-target)<1e-7)return {shape,names};
 const axis=f.reversed?mul(c.axis,-1):c.axis;
 const origin=add(c.origin,mul(c.axis,f.reversed?c.length-params.offset:params.offset));
 let outer,inner,shell;
 try {
  outer=makeCylinder(Math.max(old,target),params.length,origin,axis);
  inner=makeCylinder(Math.min(old,target),params.length,origin,axis);
  shell=outer.cut(inner);
  const adding=c.internal?target<old:target>old;
  return namedBoolean(adding?'fuse':'cut',shape,names,shell,null);
 }finally{[outer,inner,shell].forEach(free);}
}

// Is an earlier thread `thread` (a body's thread record) on the face `face` ({ center, radius, faceNames? })? The same exact centre
// and either a face name in common or the same radius (two coaxial walls, a tube's bore and its outside, share their centre but
// not their radius). Names alone cannot say "different": a copy of a threaded body carries the thread's record with the source's
// names while its own faces are renamed with the copy's prefix, and its threaded wall is still that wall.
export function sameThreadFace(thread,face){
 if(!(Math.hypot(...sub(thread.center,face.center))<1e-4))return false;
 if(thread.faceNames&&face.faceNames&&thread.faceNames.some(name=>face.faceNames.includes(name)))return true;
 return !(Number.isFinite(thread.radius)&&Number.isFinite(face.radius))||Math.abs(thread.radius-face.radius)<=1e-6*Math.max(1,face.radius);
}
export function threadBodies(feature,bodies) {
 validateThread(feature);
 const selected=[];
 for(const ref of feature.faces){
  const body=bodies.find(b=>b.id===ref.body);
  if(!body)throw new Error('The thread body no longer exists.');
  const faces=body.shape.faces;
  try {
   const internal=['6H','2B'].includes(feature.class);
   // A face picked with its persistent name (docs/TOPOLOGY_NAMING.md) is found by that name first, on its own body, wherever an
   // earlier step has moved or resized it; a name not found leaves it to the cylinder at the stored centre, as before.
   let named=null;
   if(ref.name){
    let found=null;
    try{found=findNamedFace(bodies,ref.body,ref.name,'face',{center:ref.center});}catch{found=null;}
    const face=found&&found.body===body.id?faces[found.index]:null;
    if(face&&threadCylinder(face)?.internal===internal)named={face,center:found.center};
   }
   const matches=named?[named.face]:faces.filter(face=>{const p=face.center;try{return Math.hypot(...sub(p.toTuple(),ref.center))<1e-4&&threadCylinder(face)?.internal===internal;}finally{p.delete();}});
   if(matches.length!==1)throw new Error('The cylindrical thread face no longer exists or is ambiguous. Reselect it.');
   const c=threadCylinder(matches[0]);if(!c)throw new Error('Select a complete cylindrical wall, without trims or openings.');
   const center=named?named.center:ref.center;
   // Its names as the page sees them (none on an unnamed body), so that a face with the same centre as another (a tube's bore and
   // its outside) is told from it: an earlier thread is on this face when it is at the same centre and, where both have names, on a
   // face of the same names, otherwise on a cylinder of the same radius.
   const faceNames=publicNames(namesOf(body)?.[faces.indexOf(matches[0])]??null);
   if((body.threads??[]).some(t=>sameThreadFace(t,{center,radius:c.radius,faceNames})))throw new Error('This face already has a thread. Edit its existing timeline feature.');
   selected.push({body,c,ref:{...ref,center},faceNames,params:compatibleThread(c,feature)});
  }finally{faces.forEach(free);}
 }
 const replacements=new Map();
 try {
  for(const {body,c,ref,faceNames,params} of selected) {
   let next=replacements.get(body.id)??{...body,threads:[...(body.threads??[])]};
   if(feature.modeled){
    let tool,result,working,names=null;
    const base=next.shape;
    try {
     // The faces the thread does not replace keep their names through its Booleans (OpenCascade's history, as a Join or a Cut
     // carries them); the version before left the threaded body unnamed, so they are of the public view alone (topology-names.js).
     const blank=resizeBlank(base,c,params,feature,namesOf(next));
     working=blank.shape;
     const support={...c,radius:c.internal?params.blankDiameter/2:c.radius};
     tool=cutter(support,params,feature);
     const cut=namedBoolean('cut',working,blank.names,tool,null,{simplify:false});
     result=cut.shape;names=cut.names;
     const solids=result.solids;try{if(solids.length!==1)throw new Error('Thread would split or remove the body.');}finally{solids.forEach(free);}
     const analyzer=new (getOC().BRepCheck_Analyzer)(result.wrapped,true,false);
     try{if(!analyzer.IsValid(result.wrapped))throw new Error('The modeled thread did not produce a valid solid.');}finally{analyzer.delete();}
     if(!(measureVolume(working)-measureVolume(result)>1e-8))throw new Error('The thread does not remove material.');
     if(next.shape!==body.shape)next.shape.delete();
     const named=names?namedRecord(result,names.map(newOnly)):undefined;
     const {names:_stale,...rest}=next;
     next={...rest,shape:result,display:undefined,...(named?{names:named}:{})};result=null;
    }finally{free(tool);free(result);if(working!==base)free(working);}
   }
   const axis=feature.reversed?mul(c.axis,-1):c.axis;
   const origin=add(c.origin,mul(c.axis,feature.reversed?c.length-params.offset:params.offset));
   next={...next,threads:[...next.threads,{id:feature.id,center:ref.center,...(faceNames?{faceNames}:{}),origin,axis,radial:radialFor(axis),radius:c.radius,length:params.length,pitch:params.pitch,direction:feature.direction,modeled:feature.modeled,designation:feature.designation,class:feature.class}]};
   replacements.set(body.id,next);
  }
 }catch(e){for(const [id,b] of replacements)if(b.shape!==bodies.find(b=>b.id===id).shape)free(b.shape);throw e;}
 return bodies.map(body=>{const next=replacements.get(body.id);if(next&&next.shape!==body.shape)body.shape.delete();return next??body;});
}
// Cosmetic helix line segments; depth-tested with the model, never exported as solid geometry.
export function cosmeticThreadSegments(thread) {
 const axis=thread.axis,right=thread.radial??radialFor(axis),up=cross(axis,right);
 const turns=thread.length/thread.pitch,steps=Math.min(16000,Math.max(32,Math.ceil(turns*48))),out=[];
 const point=i=>{const z=thread.length*i/steps,a=z/thread.pitch*2*Math.PI*(thread.direction==='left'?-1:1);return add(thread.origin,add(mul(axis,z),add(mul(right,thread.radius*Math.cos(a)),mul(up,thread.radius*Math.sin(a)))));};
 for(let i=0;i<steps;i++)out.push(...point(i),...point(i+1));
 return out;
}
