import {getOC,cast,makeSphere,measureVolume,makeVertex} from 'replicad';
import {materialIntervals,unitDirection} from './manufacturing-rays.js';
const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0),tuple=p=>p.toTuple();
const difference=(a,b)=>a.map((x,i)=>x-b[i]);
function normalAt(face,position){const n=face.normalAt(position);try{return unitDirection(tuple(n));}finally{n.delete();}}
function pointOnCurve(curve,t){const p=curve.pointAt(t);try{return tuple(p);}finally{p.delete();}}
function closest(first,second){
 const oc=getOC(),tool=new oc.BRepExtrema_DistShapeShape();
 try{
  tool.LoadS1(first.wrapped);tool.LoadS2(second.wrapped);if(!tool.Perform()||tool.NbSolution()<1)return [];
  const solutions=[];
  for(let i=1;i<=tool.NbSolution();i++){
   const a=tool.PointOnShape1(i),b=tool.PointOnShape2(i);
   try{solutions.push({distance:tool.Value(),points:[[a.X(),a.Y(),a.Z()],[b.X(),b.Y(),b.Z()]]});}finally{a.delete();b.delete();}
  }
  return solutions;
 }finally{tool.delete();}
}
export function sharpConcaveEdges(body){
 const edges=body.shape.edges,faces=body.shape.faces,adjacent=edges.map(()=>new Set()),result=[],diagnostics=[];
 try{
  for(let at=0;at<faces.length;at++){
   const own=faces[at].edges;
   try{for(const edge of own){const index=edges.findIndex(e=>e.isSame(edge));if(index>=0)adjacent[index].add(at);}}
   finally{own.forEach(e=>e.delete());}
  }
  const bounds=body.shape.boundingBox;let diagonal;
  try{const [lo,hi]=bounds.bounds;diagonal=Math.hypot(...difference(hi,lo));}finally{bounds.delete();}
  for(let index=0;index<edges.length;index++){
   const connected=[...adjacent[index]];if(connected.length!==2||edges[index].length<1e-6)continue;
   const curve=edges[index].curve;
   try{
    const center=pointOnCurve(curve,.5),a=normalAt(faces[connected[0]],center),b=normalAt(faces[connected[1]],center);
    const angle=Math.acos(Math.max(-1,Math.min(1,dot(a,b))))*180/Math.PI;
    if(angle<.01)continue;
    const radius=Math.max(1e-4,Math.min(edges[index].length*.01,diagonal*.001)),sphere=makeSphere(radius).translate(...center);
    let common;
    try{
     common=body.shape.intersect(sphere);
     const fraction=Math.abs(measureVolume(common))/(4*Math.PI*radius**3/3);
     if(fraction>.501){
      const points=[];for(let i=0;i<=48;i++)points.push(...pointOnCurve(curve,i/48));
      result.push({body:body.id,edge:index,faces:connected,radius:0,interiorAngle:180+angle,points});
     }else if(fraction>=.499)diagnostics.push({body:body.id,edge:index,reason:'The sharp-edge material side could not be classified reliably.'});
    }finally{common?.delete();sphere.delete();}
   }catch(error){diagnostics.push({body:body.id,edge:index,reason:String(error.message??error)});}
   finally{curve.delete();}
  }
 }finally{edges.forEach(e=>e.delete());faces.forEach(f=>f.delete());}
 return {edges:result,diagnostics};
}
export function narrowVoidGaps(body,threshold,{maxPairs=10000}={}){
 const faces=body.shape.faces,alerts=[],diagnostics=[];let checked=0;
 const classify=(a,b,p,q,distance)=>{
   if(!(distance>1e-6&&distance<threshold))return null;
   const direction=unitDirection(difference(q,p));
   if(dot(normalAt(a,p),direction)<.25||dot(normalAt(b,q),direction.map(x=>-x))<.25)return null;
   const epsilon=Math.min(1e-5,distance/100),start=p.map((x,i)=>x+direction[i]*epsilon);
   if(materialIntervals(body.shape,start,direction,distance-2*epsilon).some(span=>span[1]-span[0]>epsilon))return null;
   return {distance,points:[p,q]};
 };
 try{
  const bounds=faces.map(face=>{const box=face.boundingBox;try{return box.bounds;}finally{box.delete();}});
  const separation=(a,b)=>Math.hypot(...a[0].map((lo,i)=>Math.max(0,lo-b[1][i],b[0][i]-a[1][i])));
  for(let a=0;a<faces.length;a++)for(let b=a+1;b<faces.length;b++){
   if(separation(bounds[a],bounds[b])>=threshold)continue;
   if(++checked>maxPairs)throw new Error('Knife-edge analysis exceeds its nearby face-pair budget. Select a simpler body.');
   try{
    const solutions=closest(faces[a],faces[b]);let found=null;
    if(!solutions.length||solutions[0].distance>=threshold)continue;
    for(const solution of solutions){found=classify(faces[a],faces[b],...solution.points,solution.distance);if(found)break;}
    // A minimum-distance solution may run on a pocket floor. A bounded face-center projection
    // supplies a second, genuine interior-gap candidate instead of mistaking floor material for a void.
    if(!found){
      const center=faces[a].center;let p;try{p=tuple(center);}finally{center.delete();}
      const vertex=makeVertex(p);
      try{
       if(closest(vertex,faces[a])[0]?.distance<=1e-5){
        const candidate=closest(vertex,faces[b])[0];if(candidate)found=classify(faces[a],faces[b],...candidate.points,candidate.distance);
       }
      }finally{vertex.delete();}
    }
    if(found)alerts.push({body:body.id,faces:[a,b],...found});
   }catch(error){diagnostics.push({body:body.id,faces:[a,b],reason:String(error.message??error)});}
  }

  // A round hole can be bounded by one periodic face. Face-pair tests alone
  // would miss its thin void. Probe bounded interior UV samples and require
  // the opposite hit to lie on that same face with facing outward normals.
  for(let index=0;index<faces.length;index++){
   if(faces[index].geomType==='PLANE')continue;
   let best=null;
   try{
    for(const u of [.25,.5,.75])for(const v of [.25,.5,.75]){
     const point=faces[index].pointOnSurface(u,v);let p;
     try{p=tuple(point);}finally{point.delete();}
     const vertex=makeVertex(p);
     try{if((closest(vertex,faces[index])[0]?.distance??Infinity)>1e-5)continue;}
     finally{vertex.delete();}
     const direction=normalAt(faces[index],p),epsilon=1e-5,start=p.map((x,i)=>x+direction[i]*epsilon);
     const span=materialIntervals(body.shape,start,direction,threshold)[0];
     if(!span||span[0]<epsilon)continue;
     const distance=span[0]+epsilon,q=p.map((x,i)=>x+direction[i]*distance),opposite=makeVertex(q);
     try{if((closest(opposite,faces[index])[0]?.distance??Infinity)>1e-5)continue;}
     finally{opposite.delete();}
     const candidate=classify(faces[index],faces[index],p,q,distance);
     if(candidate&&(!best||candidate.distance<best.distance))best=candidate;
    }
    if(best)alerts.push({body:body.id,faces:[index,index],...best});
   }catch(error){diagnostics.push({body:body.id,face:index,reason:String(error.message??error)});}
  }
 }finally{faces.forEach(f=>f.delete());}
 return {alerts,diagnostics,checkedPairs:checked};
}
