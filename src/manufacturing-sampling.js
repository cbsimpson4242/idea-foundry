import {getOC,makeVertex} from 'replicad';
import {differentialSurface} from './surface-math.js';
const tuple=p=>[p.X(),p.Y(),p.Z()];
function boundedDistance(face,position){
 const oc=getOC(),vertex=makeVertex(position),distance=new oc.BRepExtrema_DistShapeShape();
 try{distance.LoadS1(vertex.wrapped);distance.LoadS2(face.wrapped);if(!distance.Perform()||!distance.NbSolution())return Infinity;return distance.Value();}
 finally{distance.delete();vertex.delete();}
}
export function sampleManufacturingFaces(body,{divisions=4,maxSamples=20000}={},progress=()=>{}){
 if(!Number.isInteger(divisions)||divisions<1||divisions>16)throw new Error('Choose a sampling density between 1 and 16.');
 const faces=body.shape.faces,packets=[],diagnostics=[];
 let total=0;
 try{for(let faceIndex=0;faceIndex<faces.length;faceIndex++){
  const face=faces[faceIndex],source=face.mesh({tolerance:.06,angularTolerance:.12}),surface=face.surface;
  const samples=[],triangles=[],lookup=new Map(),edgeUses=new Map();
  const edgeKey=(a,b)=>a<b?a+','+b:b+','+a;
  for(let at=0;at<source.triangles.length;at+=3){
   const ids=source.triangles.slice(at,at+3);
   for(let i=0;i<3;i++){const key=edgeKey(ids[i],ids[(i+1)%3]);edgeUses.set(key,(edgeUses.get(key)??0)+1);}
  }
  try{
   const add=(position,boundary)=>{
    const key=position.map(x=>x.toFixed(8)).join('|');if(lookup.has(key)){const index=lookup.get(key);samples[index].boundary ||= boundary;return index;}
    if(++total>maxSamples)throw new Error('Manufacturing analysis exceeds its '+maxSamples+'-sample budget. Select fewer bodies or lower quality.');
    const index=samples.length;let derivatives;
    try{
     const [u,v]=face.uvCoordinates(position);derivatives=surface.wrapped.EvalD2(u,v);
     const point=tuple(derivatives.Point),d=differentialSurface({du:tuple(derivatives.D1U),dv:tuple(derivatives.D1V),duu:tuple(derivatives.D2U),dvv:tuple(derivatives.D2V),duv:tuple(derivatives.D2UV)},face.orientation==='backward'?-1:1);
     const valid=Boolean(d)&&boundedDistance(face,point)<=1e-5;
     samples.push({body:body.id,face:faceIndex,boundary,point,normal:d?.normal??null,minimum:d?.minimum??null,maximum:d?.maximum??null,valid,uv:[u,v]});
    }catch(error){samples.push({body:body.id,face:faceIndex,boundary,point:[...position],normal:null,minimum:null,maximum:null,valid:false,reason:String(error.message??error)});}
    finally{if(derivatives)Object.values(derivatives).forEach(p=>p.delete());}
    lookup.set(key,index);return index;
   };
   for(let at=0;at<source.triangles.length;at+=3){
    const original=source.triangles.slice(at,at+3),[a,b,c]=original.map(index=>source.vertices.slice(index*3,index*3+3)),ids=new Map();
    for(let i=0;i<=divisions;i++)for(let j=0;j<=divisions-i;j++){
      const position=a.map((x,axis)=>x+(b[axis]-x)*i/divisions+(c[axis]-x)*j/divisions);
      const boundary=(j===0&&edgeUses.get(edgeKey(original[0],original[1]))===1)||(i===0&&edgeUses.get(edgeKey(original[0],original[2]))===1)||(i+j===divisions&&edgeUses.get(edgeKey(original[1],original[2]))===1);
      ids.set(i+','+j,add(position,boundary));
    }
    for(let i=0;i<divisions;i++)for(let j=0;j<divisions-i;j++){
      triangles.push(ids.get(i+','+j),ids.get((i+1)+','+j),ids.get(i+','+(j+1)));
      if(j<divisions-i-1)triangles.push(ids.get((i+1)+','+j),ids.get((i+1)+','+(j+1)),ids.get(i+','+(j+1)));
    }
   }
   const invalid=samples.filter(p=>!p.valid).length;if(invalid)diagnostics.push({body:body.id,face:faceIndex,unclassified:invalid});
   packets.push({body:body.id,face:faceIndex,samples,triangles:new Uint32Array(triangles)});
  }finally{surface.delete();}
  progress({phase:'sampling',current:faceIndex+1,total:faces.length});
 }}finally{faces.forEach(f=>f.delete());}
 return {packets,diagnostics,sampleCount:total,divisions};
}

export function planManufacturingSamples(body,{divisions=4,maxSamples=3000}={}){
 if(!Number.isInteger(divisions)||divisions<1||divisions>16||!Number.isInteger(maxSamples)||maxSamples<1)throw new Error('Choose a valid manufacturing sampling budget.');
 const faces=body.shape.faces,counts=[];
 try{for(const face of faces){
  const mesh=face.mesh({tolerance:.06,angularTolerance:.12}),vertices=new Set(),edges=new Set();
  const key=i=>mesh.vertices.slice(i*3,i*3+3).map(x=>x.toFixed(8)).join('|');
  for(let at=0;at<mesh.triangles.length;at+=3){
   const ids=mesh.triangles.slice(at,at+3).map(key);
   ids.forEach(id=>vertices.add(id));
   for(let i=0;i<3;i++){const a=ids[i],b=ids[(i+1)%3];edges.add(a<b?a+','+b:b+','+a);}
  }
  counts.push({vertices:vertices.size,edges:edges.size,triangles:mesh.triangles.length/3});
 }}finally{faces.forEach(f=>f.delete());}
 const estimate=d=>counts.reduce((n,c)=>n+c.vertices+(d-1)*c.edges+(d-1)*(d-2)/2*c.triangles,0);
 let effective=divisions;while(effective>1&&estimate(effective)>maxSamples)effective--;
 if(estimate(effective)>maxSamples)throw new Error('Manufacturing analysis exceeds its sample budget even at minimum density. Select fewer or simpler bodies.');
 return {requestedDivisions:divisions,effectiveDivisions:effective,estimatedSamples:estimate(effective),maxSamples,budgetLimited:effective!==divisions};
}
export function sampleManufacturingFacesBudgeted(body,options={},progress=()=>{}){
 const plan=planManufacturingSamples(body,options),result=sampleManufacturingFaces(body,{divisions:plan.effectiveDivisions,maxSamples:plan.maxSamples},progress);
 if(plan.budgetLimited)result.diagnostics.push({body:body.id,reason:'Sampling density was reduced by the explicit sample budget.',...plan});
 return {...result,plan};
}
