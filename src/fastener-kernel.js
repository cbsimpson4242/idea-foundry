
import {makeCylinder,getOC,cast,measureShapeSurfaceProperties,measureVolume} from 'replicad';
import {unitDirection} from './manufacturing-rays.js';
const dot=(a,b)=>a.reduce((n,x,i)=>n+x*b[i],0),sub=(a,b)=>a.map((x,i)=>x-b[i]),add=(a,b)=>a.map((x,i)=>x+b[i]),scaled=(a,t)=>a.map(x=>x*t);
const finite=(value,name,min=0)=>{if(!Number.isFinite(value)||value<=min)throw new Error(name+' must be greater than '+min+'.');return value;};
const release=items=>items.forEach(item=>item?.delete());
export function customFastener(spec){
 if(!['bolt','nut','washer'].includes(spec?.kind))throw new Error('Choose Bolt, Nut or Washer.');
 const diameter=finite(spec.diameter,'Nominal diameter'),origin=spec.origin??[0,0,0],axis=unitDirection(spec.axis??[0,0,1]);
 if(!Array.isArray(origin)||origin.length!==3||!origin.every(Number.isFinite))throw new Error('Choose a finite fastener origin.');
 const common={kind:spec.kind,diameter,origin:[...origin],axis,hand:spec.hand??'right'};
 if(!['right','left'].includes(common.hand))throw new Error('Choose a right- or left-hand thread.');
 let shape;
 if(spec.kind==='bolt'){
  const length=finite(spec.length,'Under-head length'),threadLength=finite(spec.threadLength,'Thread length'),pitch=finite(spec.pitch,'Thread pitch'),headDiameter=finite(spec.headDiameter,'Head diameter',diameter),headHeight=finite(spec.headHeight,'Head height'),minimumEngagement=finite(spec.minimumEngagement,'Required engagement');
  if(threadLength>length)throw new Error('The threaded length exceeds the under-head length.');
  const minimumProtrusion=spec.minimumProtrusion??0;if(!Number.isFinite(minimumProtrusion)||minimumProtrusion<0)throw new Error('Required protrusion cannot be negative.');
  const shaft=makeCylinder(diameter/2,length,origin,axis),head=makeCylinder(headDiameter/2,headHeight,add(origin,scaled(axis,-headHeight)),axis);
  try{shape=shaft.fuse(head);}finally{shaft.delete();head.delete();}
  return {shape,fastener:{...common,length,threadLength,pitch,headDiameter,headHeight,minimumEngagement,minimumProtrusion,geometry:'round head and nominal cylindrical thread envelope; cosmetic thread metadata'}};
 }
 const height=finite(spec.height,'Thickness'),outerDiameter=finite(spec.outerDiameter,'Outside diameter',diameter),boreDiameter=spec.kind==='nut'?diameter:finite(spec.boreDiameter,'Bore diameter');
 if(boreDiameter>=outerDiameter)throw new Error('The bore must fit inside the outside diameter.');
 if(spec.kind==='washer'&&boreDiameter<diameter)throw new Error('The washer bore must clear its nominal fastener.');
 const nutPitch=spec.kind==='nut'?finite(spec.pitch,'Thread pitch'):null;
 const outside=makeCylinder(outerDiameter/2,height,origin,axis),hole=makeCylinder(boreDiameter/2,height,origin,axis);
 try{shape=outside.cut(hole);}finally{outside.delete();hole.delete();}
 return {shape,fastener:{...common,height,outerDiameter,boreDiameter,...(spec.kind==='nut'?{pitch:nutPitch}:{ }),geometry:spec.kind==='nut'?'annular nut with nominal cylindrical thread envelope; cosmetic thread metadata':'annular washer'}};
}
function planeFaces(body,origin,axis){
 const all=body.shape.faces,result=[];
 try{for(let index=0;index<all.length;index++){
  const face=all[index];if(face.geomType!=='PLANE')continue;
  const center=face.center;let point;try{point=center.toTuple();}finally{center.delete();}
  const normal=face.normalAt(point);let n;try{n=unitDirection(normal.toTuple());}finally{normal.delete();}
  const sign=dot(n,axis);if(Math.abs(sign)<1-1e-7)continue;
  result.push({body:body.id,index,face:face.clone(),z:dot(sub(point,origin),axis),normal:n,sign});
 }}finally{release(all);}
 return result;
}
function bearingContacts(bodies,origin,axis,{tolerance=1e-6,maxPairs=10000}={}){
 const packets=bodies.flatMap(body=>planeFaces(body,origin,axis)),contacts=[],uncertain=[];let checked=0;
 try{for(let a=0;a<packets.length;a++)for(let b=a+1;b<packets.length;b++){
  const one=packets[a],two=packets[b];if(one.body===two.body||Math.abs(one.z-two.z)>tolerance||dot(one.normal,two.normal)>-.999999)continue;
  if(++checked>maxPairs)throw new Error('Fastener bearing contacts exceed their candidate-pair budget. Select fewer parts.');
  let operation,common,properties;
  try{
   operation=new (getOC()).BRepAlgoAPI_Common(one.face.wrapped,two.face.wrapped);common=cast(operation.Shape());
   const faces=common.faces;let area=0;try{for(const face of faces){properties=measureShapeSurfaceProperties(face);area+=properties.area;properties.delete();properties=null;}}finally{release(faces);}
   if(area>tolerance**2)contacts.push({a:one.body,b:two.body,faces:[one.index,two.index],z:(one.z+two.z)/2,area});
  }catch(error){uncertain.push({bodies:[one.body,two.body],reason:error.message});}
  finally{properties?.delete();common?.delete();operation?.delete();}
 }}finally{release(packets.map(p=>p.face));}
 return {contacts,uncertain,checkedPairs:checked};
}
function bearingPath(contacts,bolt,nut,seat,tolerance){
 const queue=[{body:bolt,z:0,path:[bolt]}],seen=new Set();
 for(let at=0;at<queue.length;at++){
  const entry=queue[at],key=entry.body+'|'+entry.z.toFixed(7);if(seen.has(key))continue;seen.add(key);
  for(const contact of contacts){
   if(contact.z<entry.z-tolerance||contact.z>seat+tolerance)continue;
   if(entry.body===bolt&&Math.abs(contact.z)>tolerance)continue;
   const next=contact.a===entry.body?contact.b:contact.b===entry.body?contact.a:null;if(!next||entry.path.includes(next))continue;
   const path=[...entry.path,next];
   if(next===nut){if(Math.abs(contact.z-seat)<=tolerance)return path;continue;}
   queue.push({body:next,z:contact.z,path});
  }
 }
 return null;
}
export function fastenerStackAnalysis(bodies,{engagementDistance=1,axisTolerance=1e-5,tolerance=1e-6}={},progress=()=>{}){
 if(!Number.isFinite(engagementDistance)||engagementDistance<0||!Number.isFinite(axisTolerance)||axisTolerance<=0||!Number.isFinite(tolerance)||tolerance<=0)throw new Error('Choose finite engagement and alignment tolerances.');
 const bolts=bodies.filter(b=>b.fastener?.kind==='bolt'),nuts=bodies.filter(b=>b.fastener?.kind==='nut'),stacks=[],usedNuts=new Set();
 for(let index=0;index<bolts.length;index++){
  const bolt=bolts[index],f=bolt.fastener,axis=unitDirection(f.axis),origin=f.origin,thread=[f.length-f.threadLength,f.length],issues=[],unknown=[],mating=[];
  for(const nut of nuts){
   const n=nut.fastener,offset=sub(n.origin,origin),along=dot(offset,axis),lateral=Math.hypot(...sub(offset,scaled(axis,along)));
   if(lateral>axisTolerance||Math.abs(dot(unitDirection(n.axis),axis))<1-1e-8)continue;
   const ends=[along,along+dot(n.axis,axis)*n.height].sort((a,b)=>a-b),gap=Math.max(0,ends[0]-thread[1],thread[0]-ends[1]);
   if(ends[1]<0||gap>engagementDistance*f.diameter)continue;
   mating.push({body:nut,ends});usedNuts.add(nut.id);
  }
  if(!mating.length)issues.push({kind:'missingNut',message:'No coaxial mating nut was found within the engagement detection distance.'});
  const relevant=bodies.filter(body=>body.id===bolt.id||body.fastener?.kind!=='bolt'),contacts=bearingContacts(relevant,origin,axis,{tolerance});
  unknown.push(...contacts.uncertain);
  const members=new Set([bolt.id]),engagement=[];
  for(const {body:nut,ends} of mating){
   members.add(nut.id);const n=nut.fastener,overlap=Math.max(0,Math.min(thread[1],ends[1])-Math.max(thread[0],ends[0])),protrusion=f.length-ends[1];
   const path=bearingPath(contacts.contacts,bolt.id,nut.id,ends[0],tolerance);
   if(path)path.forEach(id=>members.add(id));else issues.push({kind:'bearingGap',nut:nut.id,message:'No continuous bearing-contact path connects the bolt seat to this nut seat.'});
   if(Math.abs(n.diameter-f.diameter)>tolerance||Math.abs(n.pitch-f.pitch)>tolerance||n.hand!==f.hand)issues.push({kind:'threadMismatch',nut:nut.id,message:'Nominal diameter, pitch or thread hand does not match.'});
   if(overlap<f.minimumEngagement-tolerance)issues.push({kind:'insufficientEngagement',nut:nut.id,value:overlap,required:f.minimumEngagement,message:'Thread overlap is below the explicitly specified engagement.'});
   if(protrusion<f.minimumProtrusion-tolerance)issues.push({kind:'shortBolt',nut:nut.id,value:protrusion,required:f.minimumProtrusion,message:'Tip protrusion is below the explicitly specified requirement.'});
   engagement.push({nut:nut.id,range:ends,engagement:overlap,threads:overlap/f.pitch,grip:ends[0],protrusion,bearingPath:path});
  }
  // Exact solid intersections catch a shaft/head cutting through a grip part;
  // an axis ray alone would run through the hole and miss all clamped material.
  for(const part of bodies.filter(body=>!body.fastener)){
   let overlap;
   try{overlap=bolt.shape.intersect(part.shape);const solids=overlap.solids??[];try{if(solids.length){const volume=Math.abs(measureVolume(overlap));if(volume>tolerance**3)issues.push({kind:'interference',body:part.id,volume,message:'The bolt intersects clamped-part material.'});}}finally{release(solids);}}
   catch(error){unknown.push({body:part.id,reason:error.message});}
   finally{overlap?.delete();}
  }
  stacks.push({bolt:bolt.id,origin,axis,members:[...members],engagement,contacts:contacts.contacts,issues,unknown,status:issues.length?'issues':unknown.length?'unclassified':'ok'});
  progress({phase:'fastenerStacks',current:index+1,total:bolts.length});
 }
 return {stacks,stackCount:stacks.length,issueCount:stacks.filter(s=>s.issues.length).length,unclassifiedCount:stacks.filter(s=>s.status==='unclassified').length,unpairedNuts:nuts.filter(n=>!usedNuts.has(n.id)).map(n=>n.id),engagementDistance,units:'mm',criteria:'user-specified cosmetic-thread engagement/protrusion; exact bounded bearing contacts and solid interference'};
}
