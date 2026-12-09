
import {getOC,makeCompound,makeVertex,measureShapeVolumeProperties,measureShapeSurfaceProperties,measureVolume,deserializeShape} from 'replicad';
const dot=(a,b)=>a.reduce((n,x,i)=>n+x*b[i],0),sub=(a,b)=>a.map((x,i)=>x-b[i]),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],unit=v=>v.map(x=>x/Math.hypot(...v));
const free=items=>items.forEach(item=>item?.delete());
const quantiles=values=>{const sorted=[...values].sort((a,b)=>a-b);return Array.from({length:9},(_,i)=>{if(!sorted.length)return 0;const at=i*(sorted.length-1)/8,lo=Math.floor(at),hi=Math.ceil(at);return sorted[lo]+(sorted[hi]-sorted[lo])*(at-lo);});};
function onFace(face,point){
 const vertex=makeVertex(point),tool=new (getOC()).BRepExtrema_DistShapeShape();
 try{tool.LoadS1(vertex.wrapped);tool.LoadS2(face.wrapped);return tool.Perform()&&tool.NbSolution()&&tool.Value()<=1e-6;}
 finally{tool.delete();vertex.delete();}
}
export function componentGeometry(shapes,{maxFaces=2000,maxLandmarks=128}={}){
 if(!Number.isInteger(maxFaces)||maxFaces<1||maxFaces>10000||!Number.isInteger(maxLandmarks)||maxLandmarks<3||maxLandmarks>256)throw new Error('Choose bounded component descriptor budgets.');
 if(!Array.isArray(shapes)||!shapes.length||shapes.length>1000)throw new Error('Select a leaf component with solid geometry.');
 for(const shape of shapes){
  const solids=shape.solids??[],checker=new (getOC()).BRepCheck_Analyzer(shape.wrapped,true,false,true);
  try{if(!solids.length||!checker.IsValid())throw new Error('Local similarity requires valid solid bodies.');}
  finally{free(solids);checker.delete();}
 }
 const compound=makeCompound(shapes.map(shape=>shape.clone())),properties=measureShapeVolumeProperties(compound),surface=measureShapeSurfaceProperties(compound);
 const points=[],faceAreas=[],edgeLengths=[],types={};let pointTolerance=1e-8;let facesCount=0,edgesCount=0;
 const add=p=>{if(points.length<maxLandmarks&&!points.some(q=>Math.hypot(...sub(q,p))<=pointTolerance))points.push([...p]);};
 try{
  const volume=Math.abs(properties.volume),area=surface.area,center=properties.centerOfMass,size=Math.cbrt(volume);
  pointTolerance=Math.max(1e-8,size*1e-10);
  if(!(volume>0&&area>0&&Number.isFinite(size)))throw new Error('The component has no finite solid geometry.');
  for(const shape of shapes){
   const faces=shape.faces,edges=shape.edges;facesCount+=faces.length;edgesCount+=edges.length;
   try{
    if(edgesCount>20000)throw new Error('Component similarity exceeds its curve budget.');
    if(facesCount>maxFaces)throw new Error('Component similarity exceeds its face budget.');
    for(const edge of edges){
     edgeLengths.push(edge.length);const curve=edge.curve,start=curve.startPoint,end=curve.endPoint;
     try{add(start.toTuple());add(end.toTuple());}finally{start.delete();end.delete();curve.delete();}
    }
    for(const face of faces){
     const p=measureShapeSurfaceProperties(face);let value;try{value=p.area;}finally{p.delete();}
     faceAreas.push(value);const type=face.geomType;types[type]=(types[type]??0)+value;
     if(points.length<maxLandmarks)for(const [u,v]of [[.25,.5],[.5,.5],[.75,.5],[.5,.25],[.5,.75]]){
      if(points.length>=maxLandmarks)break;const point=face.pointOnSurface(u,v);let p;try{p=point.toTuple();}finally{point.delete();}
      if(onFace(face,p))add(p);
     }
    }
   }finally{free(faces);free(edges);}
  }
  const radii=points.map(p=>Math.hypot(...sub(p,center))),pairDistances=[];
  for(let i=0;i<points.length;i++)for(let j=i+1;j<points.length;j++)pairDistances.push(Math.hypot(...sub(points[i],points[j]))/size);
  return {version:1,bodyCount:shapes.length,faces:facesCount,edges:edgesCount,volume,area,center,size,faceAreas:quantiles(faceAreas.map(a=>a/size**2)),edgeLengths:quantiles(edgeLengths.map(l=>l/size)),radii:quantiles(radii.map(r=>r/size)),pairDistances:quantiles(pairDistances),surfaceTypes:Object.fromEntries(Object.entries(types).map(([k,v])=>[k,v/area])),landmarks:points,method:'exact solid volume/surface area/curve lengths and bounded geometric landmarks'};
 }finally{properties.delete();surface.delete();compound.delete();}
}
export function componentSimilarity(a,b){
 const fields=['faceAreas','edgeLengths','radii','pairDistances'];let sum=0,count=0;
 const compare=(x,y,weight=1)=>{sum+=(Math.log((Math.abs(x)+1e-10)/(Math.abs(y)+1e-10))*weight)**2;count++;};
 compare(a.area/a.size**2,b.area/b.size**2,2);
 for(const field of fields)for(let i=0;i<9;i++)compare(a[field][i],b[field][i],field==='pairDistances'?1.5:1);
 for(const type of new Set([...Object.keys(a.surfaceTypes),...Object.keys(b.surfaceTypes)])){sum+=4*((a.surfaceTypes[type]??0)-(b.surfaceTypes[type]??0))**2;count++;}
 const shapeScore=Math.exp(-Math.sqrt(sum/Math.max(1,count))),sizeScore=Math.exp(-Math.abs(Math.log(a.size/b.size))),score=.85*shapeScore+.15*sizeScore;
 return {score,shapeScore,sizeScore,status:score>=.9?'highlySimilar':'similar',method:'local geometric descriptor similarity; exact duplicate verification is separate'};
}
function basis(a,b){const x=unit(a),projection=b.map((v,i)=>v-x[i]*dot(b,x)),length=Math.hypot(...projection);if(length<1e-9)return null;const y=unit(projection);return [x,y,cross(x,y)];}
function rotation(query,candidate){return Array.from({length:3},(_,i)=>Array.from({length:3},(_,j)=>query.reduce((n,axis,k)=>n+axis[i]*candidate[k][j],0)));}
function axisAngle(r){
 const cosine=Math.max(-1,Math.min(1,(r[0][0]+r[1][1]+r[2][2]-1)/2)),angle=Math.acos(cosine);if(angle<1e-10)return null;
 let axis;
 if(Math.PI-angle<1e-6){const diagonal=[0,1,2].map(i=>Math.max(0,(r[i][i]+1)/2)),i=diagonal.indexOf(Math.max(...diagonal)),scale=Math.sqrt(diagonal[i]);axis=[0,1,2].map(j=>j===i?scale:(r[i][j]+r[j][i])/(4*scale));}
 else axis=[r[2][1]-r[1][2],r[0][2]-r[2][0],r[1][0]-r[0][1]].map(x=>x/(2*Math.sin(angle)));
 return {angle:angle*180/Math.PI,axis:unit(axis)};
}
function transform(shape,from,to,r){
 let result=shape.clone();
 const step=fn=>{const next=fn(result);result.delete();result=next;};
 try{step(s=>s.translate(...from.map(x=>-x)));const aa=axisAngle(r);if(aa)step(s=>s.rotate(aa.angle,[0,0,0],aa.axis));step(s=>s.translate(...to));return result;}
 catch(error){result.delete();throw error;}
}
export function verifyRigidDuplicate(queryShapes,candidateShapes,{maxFrames=128,relativeTolerance=1e-7}={}){
 if(!Number.isInteger(maxFrames)||maxFrames<1||maxFrames>512||!Number.isFinite(relativeTolerance)||relativeTolerance<=0||relativeTolerance>1e-3)throw new Error('Choose bounded geometric verification tolerances.');
 const q=componentGeometry(queryShapes),c=componentGeometry(candidateShapes),epsilon=Math.max(1e-7,relativeTolerance*q.volume);
 if(Math.abs(q.volume-c.volume)>epsilon||Math.abs(q.area-c.area)>Math.max(1e-7,relativeTolerance*q.area))return {duplicate:false,testedFrames:0,reason:'Exact volume or area differs.'};
 const query=makeCompound(queryShapes.map(s=>s.clone())),candidate=makeCompound(candidateShapes.map(s=>s.clone())),frames=[[[1,0,0],[0,1,0],[0,0,1]]],keys=new Set();let tested=0;
 const qVectors=q.landmarks.map(p=>sub(p,q.center)),cVectors=c.landmarks.map(p=>sub(p,c.center)),q1=[...qVectors].sort((a,b)=>Math.hypot(...b)-Math.hypot(...a))[0];
 if(q1&&Math.hypot(...q1)>1e-9){
  const q2=[...qVectors].sort((a,b)=>Math.hypot(...cross(q1,b))-Math.hypot(...cross(q1,a)))[0],qb=q2?basis(q1,q2):null;
  if(qb)for(const c1 of cVectors){
   if(frames.length>=maxFrames)break;if(Math.abs(Math.hypot(...c1)-Math.hypot(...q1))>1e-6*Math.max(1,q.size))continue;
   for(const c2 of cVectors){
    if(frames.length>=maxFrames)break;if(Math.abs(Math.hypot(...c2)-Math.hypot(...q2))>1e-6*Math.max(1,q.size)||Math.abs(dot(c1,c2)-dot(q1,q2))>1e-6*Math.max(1,q.size**2))continue;
    const cb=basis(c1,c2);if(!cb)continue;const r=rotation(qb,cb),key=r.flat().map(x=>x.toFixed(8)).join('|');if(keys.has(key))continue;keys.add(key);frames.push(r);
   }
  }
 }
 try{
  for(const r of frames){
   let moved,intersection;try{
    moved=transform(candidate,c.center,q.center,r);intersection=query.intersect(moved);const solids=intersection.solids??[];let common=0;
    try{if(solids.length)common=Math.abs(measureVolume(intersection));}finally{free(solids);}
    tested++;const difference=Math.abs(q.volume+c.volume-2*common);
    if(difference<=epsilon)return {duplicate:true,testedFrames:tested,symmetricDifferenceVolume:difference,relativeTolerance,rotation:r,from:c.center,to:q.center};
   }finally{moved?.delete();intersection?.delete();}
  }
  return {duplicate:false,testedFrames:tested,frameBudgetReached:frames.length>=maxFrames,reason:'No verified rigid alignment in the bounded geometric frame search.'};
 }finally{query.delete();candidate.delete();}
}
export function captureLocalComponent(shapes,metadata={}){
 const source=componentGeometry(shapes);let local=[];
 try{
  local=metadata.normalize?shapes.map(shape=>shape.clone().translate(...source.center.map(v=>-v))):shapes.map(shape=>shape.clone());
  const descriptor=metadata.normalize?componentGeometry(local):source;
  return {name:String(metadata.name??'Component'),project:String(metadata.project??'Local library'),type:'library',geometry:local.map(shape=>shape.serialize()),descriptor,sourceCenter:source.center};
 }finally{free(local);}
}
export function restoreLocalComponent(geometry){
 if(!Array.isArray(geometry)||!geometry.length||geometry.length>1000||geometry.some(s=>typeof s!=='string'||!s.length)||geometry.reduce((n,s)=>n+s.length,0)>50000000)throw new Error('The component library entry has no serialized solid geometry.');
 const shapes=[];try{geometry.forEach(s=>shapes.push(deserializeShape(s)));componentGeometry(shapes);return shapes;}catch(error){free(shapes);throw error;}
}
