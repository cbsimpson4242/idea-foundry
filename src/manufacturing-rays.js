import {getOC,cast,makeCompound,makeVertex} from 'replicad';
const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
const point=p=>p.toTuple();
export function unitDirection(direction){
 if(!Array.isArray(direction)||direction.length!==3||!direction.every(Number.isFinite))throw new Error('Choose a finite access direction.');
 const length=Math.hypot(...direction);if(length<1e-12)throw new Error('The direction cannot be zero.');
 return direction.map(x=>x/length);
}
export function rayReach(bodies,origin){
 let reach=1;
 for(const body of bodies){
  const box=body.shape.boundingBox;
  try{const [lo,hi]=box.bounds;for(let mask=0;mask<8;mask++)reach=Math.max(reach,Math.hypot(...origin.map((x,i)=>(mask&(1<<i)?hi[i]:lo[i])-x)));}
  finally{box.delete();}
 }
 return reach*2+1;
}
// Exact intersections of a finite ray with material. Bounding boxes only choose a safe ray length.
export function materialIntervals(shape,origin,direction,length){
 const oc=getOC(),d=unitDirection(direction),end=origin.map((x,i)=>x+d[i]*length),a=new oc.gp_Pnt(...origin),b=new oc.gp_Pnt(...end);
 let builder,edge,operation,common;
 try{
  builder=new oc.BRepBuilderAPI_MakeEdge(a,b);edge=builder.Edge();
  operation=new oc.BRepAlgoAPI_Common(edge,shape.wrapped);common=cast(operation.Shape());
  const pieces=common.edges,intervals=[];
  try{
   for(const piece of pieces){
    const curve=piece.curve,start=curve.startPoint,finish=curve.endPoint;
    try{
      const ts=[point(start),point(finish)].map(p=>dot(p.map((x,i)=>x-origin[i]),d)).sort((x,y)=>x-y);
      if(ts[1]-ts[0]>1e-8)intervals.push(ts);
    }finally{start.delete();finish.delete();curve.delete();}
   }
  }finally{pieces.forEach(p=>p.delete());}
  intervals.sort((x,y)=>x[0]-y[0]);
  const merged=[];
  for(const span of intervals){const last=merged.at(-1);if(last&&span[0]<=last[1]+1e-7)last[1]=Math.max(last[1],span[1]);else merged.push(span);}
  return merged;
 }finally{common?.delete();operation?.delete();edge?.delete();builder?.delete();a.delete();b.delete();}
}
export function outwardAccessible(bodies,position,normal,direction,{epsilon=1e-5}={}){
 const d=unitDirection(direction);
 if(dot(normal,d)<=1e-8)return {accessible:false,reason:'back-facing-or-tangent'};
 const start=position.map((x,i)=>x+d[i]*epsilon),length=rayReach(bodies,start);
 for(const body of bodies){
  const interval=materialIntervals(body.shape,start,d,length).find(span=>span[1]-span[0]>epsilon);
  if(interval)return {accessible:false,reason:'occluded',blocker:body.id,entry:interval[0]+epsilon,exit:interval[1]+epsilon};
 }
 return {accessible:true,reason:'clear'};
}
export function normalThickness(body,position,normal,{epsilon=1e-5}={}){
 const d=unitDirection(normal).map(x=>-x),start=position.map((x,i)=>x+d[i]*epsilon);
 const intervals=materialIntervals(body.shape,start,d,rayReach([body],start)),first=intervals[0];
 if(!first||first[0]>epsilon*2)return {value:null,reason:'No unambiguous material interval from this sample.'};
 return {value:first[1]+epsilon,intervals};
}
export function signedDraft(normal,direction){
 const n=unitDirection(normal),d=unitDirection(direction);
 return Math.asin(Math.max(-1,Math.min(1,dot(n,d))))*180/Math.PI;
}

/**
 * Reuse a compound of boundary faces, rather than measuring against a solid:
 * OCCT reports zero distance for points inside a solid.
 */
export function createWallThicknessProbe(body,{tolerance=1e-4}={}){
 const boundary=makeCompound(body.shape.faces),oc=getOC(),distance=new oc.BRepExtrema_DistShapeShape();
 distance.LoadS2(boundary.wrapped);
 let disposed=false;
 return {
  measure(position,normal){
   if(disposed)throw new Error('The wall-thickness probe has been disposed.');
   const ray=normalThickness(body,position,normal);
   if(ray.value===null)return ray;
   const radius=ray.value/2,d=unitDirection(normal),center=position.map((x,i)=>x-d[i]*radius),vertex=makeVertex(center);
   try{
    distance.LoadS1(vertex.wrapped);
    if(!distance.Perform()||!distance.NbSolution())return {value:null,reason:'The sampled wall midpoint could not be checked against its boundary.'};
    const clearance=distance.Value();
    // A normal chord running lengthwise along a wall is not a local wall width.
    // Require its midpoint ball to fit inside the material. Boundary/rim samples
    // and competing nearby walls are explicitly unclassified, never false alerts.
    if(clearance<radius-tolerance)return {value:null,normalSpan:ray.value,clearance,reason:'The normal span is constrained by a nearer wall or edge; local thickness is ambiguous.'};
    return {value:ray.value,clearance,method:'boundary-validated normal material interval'};
   }finally{vertex.delete();}
  },
  dispose(){if(disposed)return;disposed=true;distance.delete();boundary.delete();}
 };
}
