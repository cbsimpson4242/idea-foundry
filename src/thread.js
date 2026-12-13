import {threadDimensions} from './thread-profile.js';
import {checkFaceName,storedFaceName} from './face-names.js';
// A face reference is { body, center, name? }: the cylindrical face's exact centre and, when it was picked on a named face, its
// persistent name (face-names.js, docs/TOPOLOGY_NAMING.md). The kernel finds the face by its name first and brings the stored body
// and centre up to date with it; without a name it is found by its cylinder at the stored centre, as before.
export const threadFaceReference = face => ({body:face.body,center:[...face.center],...(face.name?{name:storedFaceName(face.name)}:{})});
// All catalogue dimensions are millimetres, including inch-series threads.
export const THREAD_TYPES = ['ISO Metric profile', 'Unified Screw Threads'];
const metric = [[2,[.4,.25]],[2.5,[.45,.35]],[3,[.5,.35]],[4,[.7,.5]],[5,[.8,.5]],[6,[1,.75,.5]],[8,[1.25,1,.75]],[10,[1.5,1.25,1]],[12,[1.75,1.5,1.25]],[16,[2,1.5]],[20,[2.5,2]],[24,[3,2]],[27,[3,2]],[30,[3.5,3,2]],[33,[3.5,3,2]],[36,[4,3,2]],[39,[4,3,2]],[42,[4.5,4,3,2]],[45,[4.5,4,3,2]],[48,[5,4,3,2]],[52,[5,4,3,2]],[56,[5.5,4,3,2]],[60,[5.5,4,3,2]],[64,[6,4,3,2]]];
const unified = [['#4',.112,[40,48]],['#6',.138,[32,40]],['#8',.164,[32,36]],['#10',.19,[24,32]],['1/4',.25,[20,28]],['5/16',.3125,[18,24]],['3/8',.375,[16,24]],['1/2',.5,[13,20]]];
export const THREAD_CATALOG = [
 ...metric.map(([diameter,pitches])=>({type:THREAD_TYPES[0],size:diameter+' mm',diameter,designations:pitches.map(pitch=>({label:'M'+diameter+' × '+pitch,pitch}))})),
 ...unified.map(([name,inch,tpis])=>({type:THREAD_TYPES[1],size:name+' in',diameter:inch*25.4,designations:tpis.map((tpi,i)=>({label:name+'-'+tpi+' '+(i?'UNF':'UNC'),pitch:25.4/tpi}))})),
];
export const isThread = f => f?.type === 'thread';
export const threadEntry = f => THREAD_CATALOG.find(e=>e.type===f.threadType && e.size===f.size);
export const threadDefinition = f => threadEntry(f)?.designations.find(d=>d.label===f.designation);
export const threadClasses = (type,internal) => type===THREAD_TYPES[0] ? [internal?'6H':'6g'] : [internal?'2B':'2A'];
export const threadEqual = (a,b) => JSON.stringify(a)===JSON.stringify(b);
export function validateThread(f) {
 if(!f || !Array.isArray(f.faces) || !f.faces.length || f.faces.length>8)throw new Error('Select 1–8 cylindrical faces.');
 const seen=new Set();
 for(const ref of f.faces){
  if(typeof ref.body!=='string'||!ref.body||!Array.isArray(ref.center)||ref.center.length!==3||!ref.center.every(Number.isFinite))throw new Error('Invalid cylindrical face reference.');
  checkFaceName(ref.name,'thread face',{body:false});
  // Two faces at one centre (a tube's bore and its outside) are told apart by their names where they have them.
  const key=JSON.stringify([ref.body,ref.center,ref.name?.faces??null]);if(seen.has(key))throw new Error('A face can only be selected once.');seen.add(key);
 }
 if(!threadDefinition(f))throw new Error('Choose a supported thread type, size and designation.');
 if(!['6g','6H','2A','2B'].includes(f.class))throw new Error('Choose a thread class.');
 if(!['right','left'].includes(f.direction))throw new Error('Choose right- or left-hand threads.');
 if(typeof f.modeled!=='boolean'||typeof f.fullLength!=='boolean'||typeof f.reversed!=='boolean')throw new Error('Invalid thread options.');
 if(!Number.isFinite(f.offset)||f.offset<0||!Number.isFinite(f.length)||f.length<=0)throw new Error('Offset must be nonnegative and length must be positive.');
}
export function compatibleThread(cylinder,f) {
 const entry=threadEntry(f),definition=threadDefinition(f);if(!entry||!definition)throw new Error('Choose a supported thread definition.');
 if(!threadClasses(f.threadType,cylinder.internal).includes(f.class))throw new Error('Select the '+threadClasses(f.threadType,cylinder.internal)[0]+' class for this '+(cylinder.internal?'internal':'external')+' face.');
 const diameter=cylinder.radius*2;
 const dimensions=threadDimensions({diameter:entry.diameter,pitch:definition.pitch,standard:f.threadType},cylinder.internal);
 const expected=cylinder.internal?dimensions.minor:dimensions.major;
 // Like Fusion, the selected nominal size defines the modeled thread envelope.
 // Cosmetic threads remain an annotation on the original geometry.
 if(!(expected>0))throw new Error('The thread minor diameter must be positive.');
 const offset=f.fullLength?0:f.offset,length=f.fullLength?cylinder.length:f.length;
 if(offset+length>cylinder.length+1e-6)throw new Error('Thread offset and length exceed the cylindrical face.');
 if(f.modeled&&length/definition.pitch>80)throw new Error('Modeled threads support at most 80 turns per face; shorten the length or use cosmetic threads.');
 return {offset,length,diameter:entry.diameter,pitch:definition.pitch,dimensions,blankDiameter:expected,resizeDiameter:f.modeled?expected:diameter};
}
export function defaultThread(cylinder=null,threadType=THREAD_TYPES[0]) {
 let entry=THREAD_CATALOG.find(e=>e.type===threadType)??THREAD_CATALOG[5],designation=entry.designations[0];
 if(cylinder){let best=Infinity;for(const e of THREAD_CATALOG.filter(e=>e.type===threadType))for(const d of e.designations){const expected=cylinder.internal?e.diameter-1.082532*d.pitch:e.diameter;const score=Math.abs(expected-cylinder.radius*2);if(score<best){best=score;entry=e;designation=d;}}}
 return {type:'thread',faces:[],threadType:entry.type,size:entry.size,designation:designation.label,class:threadClasses(entry.type,cylinder?.internal??false)[0],direction:'right',modeled:false,fullLength:true,reversed:false,offset:0,length:cylinder?.length??10};
}
export const describeThread = f => 'Thread · '+f.designation+' · '+f.class+' · '+f.direction+' hand · '+(f.modeled?'Modeled':'Cosmetic');


// Resolve supports from the input mesh, including concentric annular nut faces
// whose centers coincide. Keep the same gender distinction used by the kernel.
// Where several faces are at a reference's centre, the one of its stored name.
export function threadSupportFaces(feature,mesh) {
 const internal=['6H','2B'].includes(feature.class);
 const same=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((name,i)=>name===b[i]);
 return feature.faces.map(ref=>{
  const found=(mesh?.faces??[]).filter(face=>face.body===ref.body&&
   face.cylinder?.internal===internal&&Array.isArray(face.center)&&
   Math.hypot(...face.center.map((v,i)=>v-ref.center[i]))<1e-4);
  // Among the faces at the stored centre: the one whose names are exactly the stored ones, in the names the stored name was stored
  // against (topology-names.js resolveEdge): all of the names (a record's name) for a name marked `full`, else the names the release
  // gives (a record's priorName, where they differ); for a name marked `full: true`, the names version 22 gives (a record's mainName,
  // where they differ) and for `full: 23` all of them; else the first. A Thread face has no partial match and no order to go by.
  const view=face=>(ref.name?.full===23?face.name:ref.name?.full?(face.mainName===undefined?face.name:face.mainName):(face.priorName===undefined?face.name:face.priorName));
  const given=face=>view(face)?.faces;
  return (found.length>1&&ref.name?found.find(face=>same(given(face),ref.name.faces)):null)??found[0];
 }).filter(Boolean);
}
