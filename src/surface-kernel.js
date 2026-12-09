import {getOC,cast} from 'replicad';
import {differentialSurface,differentialCurve} from './surface-math.js';
const tuple=p=>[p.X(),p.Y(),p.Z()];
const finite=(value,min,max,label)=>{if(!Number.isFinite(value)||value<min||value>max)throw new Error(label+' is outside its supported range.');return value;};
function bodiesOf(bodies,ids){
 const chosen=ids??bodies.map(b=>b.id);if(!Array.isArray(chosen)||!chosen.length||new Set(chosen).size!==chosen.length)throw new Error('Select one or more different bodies.');
 return chosen.map(id=>{const b=bodies.find(b=>b.id===id&&!b.inspectOnly);if(!b)throw new Error('A selected body is missing.');return b;});
}
function sampleSurface(face,adaptor,u,v){
 let d;
 try{d=adaptor.EvalD2(u,v);return differentialSurface({du:tuple(d.D1U),dv:tuple(d.D1V),duu:tuple(d.D2U),dvv:tuple(d.D2V),duv:tuple(d.D2UV)},face.orientation==='backward'?-1:1);}
 catch{return null;}
 finally{if(d)Object.values(d).forEach(p=>p.delete());}
}
export function surfaceMesh(bodies,request,progress=()=>{}){
 const selected=bodiesOf(bodies,request.bodies),packets=[],diagnostics=[];
 let totalVertices=0,done=0;
 for(const body of selected){
  const faces=body.shape.faces;
  try{for(let index=0;index<faces.length;index++){
   const face=faces[index];
   if(request.faces&&!request.wholeBodies?.includes(body.id)&&!request.faces.some(r=>r.body===body.id&&r.index===index))continue;
   const mesh=face.mesh(request.highQuality?{tolerance:.015,angularTolerance:.04}:{tolerance:.06,angularTolerance:.12});
   const count=mesh.vertices.length/3;totalVertices+=count;if(totalVertices>750000)throw new Error('Surface analysis exceeds the 750,000-vertex display budget. Select fewer faces.');
   const adaptor=face.surface,minimum=new Float64Array(count),maximum=new Float64Array(count),gaussian=new Float64Array(count),valid=new Uint8Array(count),normals=new Float32Array(mesh.normals);
   let skipped=0;
   try{for(let at=0;at<count;at++){
    try{
     const p=mesh.vertices.slice(at*3,at*3+3),[u,v]=face.uvCoordinates(p),d=sampleSurface(face,adaptor.wrapped,u,v);
     if(!d){skipped++;continue;}
     minimum[at]=d.minimum;maximum[at]=d.maximum;gaussian[at]=d.gaussian;normals.set(d.normal,at*3);valid[at]=1;
    }catch{skipped++;}
   }}finally{adaptor.delete();}
   if(skipped)diagnostics.push({body:body.id,face:index,unsupportedSamples:skipped,reason:'Undefined or unavailable surface derivatives; these samples are unclassified.'});
   packets.push({body:body.id,face:index,vertices:new Float32Array(mesh.vertices),triangles:new Uint32Array(mesh.triangles),normals,minimum,maximum,gaussian,valid});
  }}finally{faces.forEach(f=>f.delete());}
  progress({phase:'surface',current:++done,total:selected.length});
 }
 if(request.faces&&request.faces.some(ref=>!packets.some(p=>p.body===ref.body&&p.face===ref.index)))throw new Error('A selected face is missing.');
 return {packets,diagnostics,convention:'positive-convex',curvatureUnits:'1/mm',gaussianUnits:'1/mm²'};
}
function sampledCurve(curve,density,scale){
 const a=curve.FirstParameter(),b=curve.LastParameter(),points=[],teeth=[],envelope=[],curvatures=[];
 const first=curve.Value(a),last=curve.Value(b);
 let closed;
 try{const p=tuple(first),q=tuple(last);closed=Math.hypot(...p.map((x,i)=>x-q[i]))<=1e-7;}finally{first.delete();last.delete();}
 const denominator=closed?density:density-1;

 for(let step=0;step<=Math.max(64,density);step++){
  const p=curve.Value(a+(b-a)*step/Math.max(64,density));points.push(...tuple(p));p.delete();
 }
 let unsupportedSamples=0,lastEnd=null,firstEnd=null;
 for(let step=0;step<density;step++){
  let d;
  try{
   d=curve.EvalD2(a+(b-a)*step/denominator);
   const p=tuple(d.Point),info=differentialCurve(tuple(d.D1),tuple(d.D2));
   if(!info){unsupportedSamples++;lastEnd=null;continue;}
   const end=p.map((x,i)=>x+info.curvatureVector[i]*scale);
   if(info.curvature>1e-12)teeth.push(...p,...end);
   if(lastEnd)envelope.push(...lastEnd,...end);lastEnd=end;if(step===0)firstEnd=end;curvatures.push(info.curvature);
  }catch{unsupportedSamples++;lastEnd=null;}
  finally{if(d)Object.values(d).forEach(p=>p.delete());}
 }
 if(closed&&firstEnd&&lastEnd)envelope.push(...lastEnd,...firstEnd);
 return {points,teeth,envelope,curvatures,unsupportedSamples};
}
export function isocurves(bodies,request,progress=()=>{}){
 const selected=bodiesOf(bodies,request.bodies),oc=getOC(),curves=[],diagnostics=[];
 if(request.faces)for(const ref of request.faces){
   const body=selected.find(b=>b.id===ref.body);
   if(!body)throw new Error('A selected face is missing.');
   const faces=body.shape.faces;
   try{if(!Number.isInteger(ref.index)||ref.index<0||ref.index>=faces.length)throw new Error('A selected face is missing.');}
   finally{faces.forEach(f=>f.delete());}
 }

 const count=finite(request.count??5,1,50,'Isocurve count'),density=finite(request.density??20,2,100,'Comb density'),scale=finite(request.scale??10,0,1e6,'Comb scale'),direction=request.direction??'both';
 if(!Number.isInteger(count)||!Number.isInteger(density)||!['both','u','v'].includes(direction))throw new Error('Choose a valid isocurve direction, count and comb density.');
 let total=0;
 for(const body of selected){
  const faces=body.shape.faces;
  try{for(let index=0;index<faces.length;index++){
   const face=faces[index];if(request.faces&&!request.wholeBodies?.includes(body.id)&&!request.faces.some(r=>r.body===body.id&&r.index===index))continue;
   const b=face.UVBounds,surface=oc.BRep_Tool.Surface(face.wrapped);
   try{for(const axis of direction==='both'?['u','v']:[direction]){
    for(let step=1;step<=count;step++){
     if(++total>3000)throw new Error('This selection exceeds the 3,000-isocurve budget. Select fewer faces or curves.');
     const t=step/(count+1),u=b.uMin+(b.uMax-b.uMin)*t,v=b.vMin+(b.vMax-b.vMin)*t;
     let iso,builder,edge,operation,common;
     try{
      iso=axis==='u'?surface.UIso(u):surface.VIso(v);
      builder=new oc.BRepBuilderAPI_MakeEdge(iso,axis==='u'?b.vMin:b.uMin,axis==='u'?b.vMax:b.uMax);
      edge=builder.Edge();operation=new oc.BRepAlgoAPI_Common(edge,face.wrapped);common=cast(operation.Shape());
      const pieces=common.edges;
      try{for(const piece of pieces){
       const adaptor=piece.curve;
       try{const sampled=sampledCurve(adaptor.wrapped,density,scale);if(!request.combs){sampled.teeth=[];sampled.envelope=[];}curves.push({body:body.id,face:index,direction:axis,...sampled});}
       finally{adaptor.delete();}
      }}finally{pieces.forEach(p=>p.delete());}
     }catch(error){diagnostics.push({body:body.id,face:index,direction:axis,reason:String(error.message??error)});}
     finally{common?.delete();operation?.delete();edge?.delete();builder?.delete();iso?.delete();}
    }
   }}finally{surface.delete();}
  }}finally{faces.forEach(f=>f.delete());}
  progress({phase:'isocurves',current:curves.length,total});
 }
 return {curves,diagnostics};
}
export function edgeCombs(bodies,request){
 const selected=bodiesOf(bodies,request.bodies),curves=[];
 const density=finite(request.density??20,2,100,'Comb density'),scale=finite(request.scale??10,0,1e6,'Comb scale');
 if(!Number.isInteger(density))throw new Error('Comb density must be a whole number.');
 for(const body of selected){
  const edges=body.shape.edges;
  try{for(let index=0;index<edges.length;index++){
   if(request.edges&&!request.edges.some(r=>r.body===body.id&&r.index===index))continue;
   const adaptor=edges[index].curve;
   try{if(edges[index].length<1e-7)continue;curves.push({body:body.id,edge:index,...sampledCurve(adaptor.wrapped,density,scale)});}
   finally{adaptor.delete();}
  }}finally{edges.forEach(e=>e.delete());}
 }
 if(request.edges&&request.edges.some(r=>!curves.some(c=>c.body===r.body&&c.edge===r.index)))throw new Error('A selected edge is missing.');
 return {curves};
}
