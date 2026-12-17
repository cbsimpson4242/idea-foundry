
export const STL_UNIT_TO_MM=Object.freeze({mm:1,cm:10,m:1000,in:25.4,ft:304.8});
const UNITS=STL_UNIT_TO_MM;
const dot=(a,b)=>a.reduce((n,x,i)=>n+x*b[i],0);
// Recipe checks need the same geometric validation as import, but no copied buffers, normals or areas.
// Index the buffers directly so even a sparse entry is checked, and keep the same cross product and tolerance.
export function validateTriangleMesh(input,{maxTriangles=250000,checkOnly=false}={}){
 const buffer=value=>checkOnly&&Array.isArray(value)?value:Array.from(value??[]);
 const vertices=buffer(input?.vertices),triangles=buffer(input?.triangles);
 const invalidVertices='Mesh vertices must be finite XYZ coordinates.',invalidTriangles='Choose valid indexed triangles within the mesh budget.';
 if(!vertices.length||vertices.length%3)throw new Error(invalidVertices);
 for(let i=0;i<vertices.length;i++)if(!Number.isFinite(vertices[i]))throw new Error(invalidVertices);
 if(!triangles.length||triangles.length%3||triangles.length/3>maxTriangles)throw new Error(invalidTriangles);
 for(let i=0;i<triangles.length;i++){
  const index=triangles[i];
  if(!Number.isInteger(index)||index<0||index>=vertices.length/3)throw new Error(invalidTriangles);
 }
 const normals=[],areas=[];
 for(let at=0;at<triangles.length;at+=3){
  const a=3*triangles[at],b=3*triangles[at+1],c=3*triangles[at+2];
  const bx=vertices[b]-vertices[a],by=vertices[b+1]-vertices[a+1],bz=vertices[b+2]-vertices[a+2];
  const cx=vertices[c]-vertices[a],cy=vertices[c+1]-vertices[a+1],cz=vertices[c+2]-vertices[a+2];
  const x=by*cz-bz*cy,y=bz*cx-bx*cz,z=bx*cy-by*cx,length=Math.hypot(x,y,z);
  if(length<1e-15)throw new Error('The mesh contains a degenerate triangle at '+(at/3+1)+'.');
  if(!checkOnly){normals.push([x/length,y/length,z/length]);areas.push(length/2);}
 }
 if(!checkOnly)return {vertices,triangles,normals,areas};
}
export function parseSTL(data,{units='mm',maxTriangles=250000,maxBytes=100000000}={}){
 const scale=UNITS[units];if(!scale)throw new Error('Choose mm, cm, m, in or ft for the unitless STL.');
 const bytes=typeof data==='string'?new TextEncoder().encode(data):data instanceof ArrayBuffer?new Uint8Array(data):ArrayBuffer.isView(data)?new Uint8Array(data.buffer,data.byteOffset,data.byteLength):null;
 if(!bytes?.length||bytes.length>maxBytes)throw new Error(bytes?.length>maxBytes?'Choose an STL file within the byte budget.':'The STL file is empty.');
 const vertices=[],triangles=[];let format='ascii',sourceGroups=[];
 const add=points=>{if(triangles.length/3>=maxTriangles)throw new Error('The mesh exceeds its triangle budget.');const offset=vertices.length/3;vertices.push(...points.flat().map(x=>x*scale));triangles.push(offset,offset+1,offset+2);};
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),count=bytes.length>=84?view.getUint32(80,true):0;
 if(bytes.length>=84&&84+count*50===bytes.length){
  format='binary';if(count>maxTriangles)throw new Error('The mesh exceeds its triangle budget.');
  for(let i=0;i<count;i++){const offset=84+i*50+12;add([0,1,2].map(p=>[0,1,2].map(axis=>view.getFloat32(offset+p*12+axis*4,true))));}
 }else{
  let text;try{text=new TextDecoder('utf-8',{fatal:true}).decode(bytes).replace(/^\uFEFF/,"");}catch{throw new Error('The STL is neither a binary file of the expected length nor valid ASCII.');}let phase='outside',points=[],group='Mesh';
  for(const raw of text.split(/\r?\n/)){
   const line=raw.trim();if(!line)continue;
   if(/^solid(?:\s|$)/i.test(line)&&phase==='outside'){group=line.slice(5).trim()||'Mesh';continue;}
   if(/^endsolid(?:\s|$)/i.test(line)&&phase==='outside')continue;
   if(/^facet\s+normal\s+/i.test(line)&&phase==='outside'){phase='loop';points=[];continue;}
   if(/^outer\s+loop$/i.test(line)&&phase==='loop'){phase='vertices';continue;}
   if(/^vertex\s+/i.test(line)&&phase==='vertices'){
    const p=line.split(/\s+/).slice(1).map(Number);if(p.length!==3||!p.every(Number.isFinite)||points.length>=3)throw new Error('The STL facet has invalid vertex coordinates.');points.push(p);continue;
   }
   if(/^endloop$/i.test(line)&&phase==='vertices'&&points.length===3){phase='facetEnd';continue;}
   if(/^endfacet$/i.test(line)&&phase==='facetEnd'){add(points);sourceGroups.push(group);phase='outside';continue;}
   throw new Error('The ASCII STL contains an unexpected or incomplete facet.');
  }
  if(phase!=='outside')throw new Error('The ASCII STL facet is incomplete.');
 }
 if(!triangles.length)throw new Error('The STL file has no triangles.');
 const mesh=validateTriangleMesh({vertices,triangles},{maxTriangles});
 return {...mesh,sourceFormat:format,sourceUnits:units,scale,sourceGroups};
}
function connectivity(mesh,tolerance=0){
 if(!Number.isFinite(tolerance)||tolerance<0)throw new Error('Connectivity tolerance cannot be negative.');
 const key=p=>p.map(x=>tolerance?Math.round(x/tolerance):x).join('|'),edges=new Map();
 for(let t=0;t<mesh.triangles.length/3;t++){
  const points=mesh.triangles.slice(t*3,t*3+3).map(i=>key(mesh.vertices.slice(i*3,i*3+3)));
  for(let i=0;i<3;i++){const a=points[i],b=points[(i+1)%3],edge=a<b?a+','+b:b+','+a;if(!edges.has(edge))edges.set(edge,[]);edges.get(edge).push({triangle:t,from:a,to:b});}
 }
 return edges;
}
export function generateMeshFaceGroups(input,{angle=30,connectivityTolerance=0}={}){
 if(!Number.isFinite(angle)||angle<0||angle>180)throw new Error('Face group angle must be between0 and180 degrees.');
 const mesh=validateTriangleMesh(input),n=mesh.triangles.length/3,parent=Array.from({length:n},(_,i)=>i),edges=connectivity(mesh,connectivityTolerance),cosine=Math.cos(angle*Math.PI/180);
 const find=i=>{let p=i;while(parent[p]!==p)p=parent[p];while(parent[i]!==i){const next=parent[i];parent[i]=p;i=next;}return p;};
 let boundaryEdges=0,nonManifoldEdges=0,inconsistentEdges=0;
 for(const connected of edges.values()){
  if(connected.length===1){boundaryEdges++;continue;}if(connected.length!==2){nonManifoldEdges++;continue;}
  const [a,b]=connected;if(a.from===b.from){inconsistentEdges++;continue;}
  if(dot(mesh.normals[a.triangle],mesh.normals[b.triangle])>=cosine-1e-12){const one=find(a.triangle),two=find(b.triangle);if(one!==two)parent[Math.max(one,two)]=Math.min(one,two);}
 }
 const roots=[...new Set(parent.map((_,i)=>find(i)))].sort((a,b)=>a-b),ids=new Map(roots.map((r,i)=>[r,i+1])),groups=new Uint32Array(parent.map((_,i)=>ids.get(find(i))));
 return {groups,groupCount:roots.length,boundaryEdges,nonManifoldEdges,inconsistentEdges,angle,connectivityTolerance,method:'connected triangle normals'};
}
export function meshDisplay(input,groupIds=null){
 const mesh=validateTriangleMesh(input),count=mesh.triangles.length/3,groups=groupIds?Array.from(groupIds):Array(count).fill(1);
 if(groups.length!==count||groups.some(g=>!Number.isInteger(g)||g<1))throw new Error('Each mesh triangle needs one positive face-group ID.');
 const order=Array.from({length:count},(_,i)=>i).sort((a,b)=>groups[a]-groups[b]||a-b),vertices=[],normals=[],triangles=[],faceGroups=[];
 for(const t of order){
  if(faceGroups.at(-1)?.group!==groups[t])faceGroups.push({group:groups[t],start:triangles.length/3,count:0});
  faceGroups.at(-1).count++;
  for(const index of mesh.triangles.slice(t*3,t*3+3)){triangles.push(vertices.length/3);vertices.push(...mesh.vertices.slice(index*3,index*3+3));normals.push(...mesh.normals[t]);}
 }
 return {vertices:new Float32Array(vertices),normals:new Float32Array(normals),triangles:new Uint32Array(triangles),faceGroups,sourceTriangles:new Uint32Array(order),kind:'mesh',volume:null};
}
