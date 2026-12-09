import { getOC, makeCircle, makeLine, makeThreePointArc } from 'replicad';
import { frameOf, planePoint } from './frames.js';
import { curveOf } from './sketch-model.js';
import { arcMiddle } from './sketch-geometry.js';
import { edgeMatches, orderedEnds } from './round.js';
import { add3, sub3, mul3, unit3, validatePatternReference, isLinePatternReference, asLineReference } from './pattern.js';
import { resolveRefGeometry } from './move-kernel.js';

// Constructors return plain JSON, safe to store in history or pass to a worker.
export const originPatternReference = origin => ({origin});
export const vectorPatternReference = (vector,point=[0,0,0]) => ({vector:[...vector],point:[...point]});
export const sketchPatternReference = (sketch,entity) => ({sketch,entity});
export const edgePatternReference = edge => ({body:edge.body,edge:{a:[...edge.a],m:[...edge.m],b:[...edge.b]}});
export const cylindricalPatternReference = (body,center) => ({body,face:{center:[...center]}});
const fail = m => {throw new Error(`Pattern reference: ${m}`);};
const tuple = obj => {try{return [obj.X(),obj.Y(),obj.Z()];}finally{obj.delete();}};
const axisData = axis => {try{return {point:tuple(axis.Location()),direction:unit3(tuple(axis.Direction()))};}finally{axis.delete();}};

// Own all temporary edges and adapters; caller must dispose once layout is complete.
export function createPatternReferenceResolver(features,bodies) {
 const owned=[];const keep=e=>{owned.push(e);return e;};
 const edgeFor = r => {
  if(r.sketch){
   const sketch=features.find(f=>f.id===r.sketch&&f.type==='sketch');const entity=sketch?.entities.find(e=>e.id===r.entity);
   if(!entity)fail('the sketch entity no longer exists.');
   const curve=curveOf(sketch,entity);if(!curve)fail('the sketch geometry no longer exists.');
   if(curve.kind==='ellipse')fail('a sketch ellipse cannot be used as a pattern reference yet.');
   const world=p=>planePoint(sketch.plane,p[0],p[1],0);
   let edge;
   if(curve.kind==='line')edge=makeLine(world(curve.a),world(curve.b));
   else if(curve.kind==='circle')edge=makeCircle(curve.r,world(curve.c),frameOf(sketch.plane).normal);
   else edge=makeThreePointArc(world(curve.s),world(arcMiddle(curve.c,curve.s,curve.e,curve.ccw)),world(curve.e));
   return keep(edge);
  }
  const body=bodies.find(b=>b.id===r.body);if(!body)fail(`Body ${r.body} no longer exists.`);
  const edges=body.shape.edges;owned.push(...edges);
  const matches=edges.filter(edge=>{const [a,b]=orderedEnds(edge.startPoint.toTuple(),edge.endPoint.toTuple());return edgeMatches({a,m:edge.pointAt(.5).toTuple(),b},r.edge);});
  if(matches.length!==1)fail('the selected edge no longer exists or is ambiguous.');
  return matches[0];
 };
 const axis=(r,mode='axis')=>{
  validatePatternReference(r);let a;
  if(isLinePatternReference(asLineReference(r))){
   // The shared parametric axis resolver (move-kernel.js): the same code resolves Move's rotate axis and joint axes.
   const {reversed,...line}=asLineReference(r);const g=resolveRefGeometry(line,bodies,features);
   if(mode==='direction'&&!['line','construction',undefined].includes(g.source))fail(g.source==='surface'?'rectangular direction needs a line, not a cylindrical face.':'select a straight direction.');
   a={point:[...g.point],direction:unit3(g.dir)};
  }
  else if(r.origin)a={point:[0,0,0],direction:[r.origin==='X'?1:0,r.origin==='Y'?1:0,r.origin==='Z'?1:0]};
  else if(r.construction){
   // A construction axis, resolved by the document before the kernel runs (construction-axes.js).
   const owner=features.find(f=>f.id===r.construction);
   if(!owner)fail('the construction axis no longer exists.');
   if(owner.type!=='axis'||!owner.line)fail('the reference is not a construction axis.');
   a={point:[...owner.line.point],direction:unit3(owner.line.dir)};
  }
  else if(r.vector)a={point:r.point??[0,0,0],direction:unit3(r.vector)};
  else if(r.face){
   if(mode==='direction')fail('rectangular direction needs a line, not a cylindrical face.');
   const body=bodies.find(b=>b.id===r.body);if(!body)fail(`Body ${r.body} no longer exists.`);
   const faces=body.shape.faces;owned.push(...faces);
   const facesHere=faces.filter(f=>f.geomType==='CYLINDRE'&&Math.hypot(...sub3(f.center.toTuple(),r.face.center))<1e-4);
   if(facesHere.length!==1)fail('the selected cylindrical face no longer exists or is ambiguous.');
   const surface=facesHere[0].surface;
   try {const cylinder=surface.wrapped.Cylinder();try{a=axisData(cylinder.Axis());}finally{cylinder.delete();}}finally{surface.delete();}
  } else {
   const e=edgeFor(r);
   if(e.geomType==='LINE')a={point:e.startPoint.toTuple(),direction:unit3(sub3(e.endPoint.toTuple(),e.startPoint.toTuple()))};
   else if(mode==='axis'&&e.geomType==='CIRCLE'){
    const adaptor=new (getOC().BRepAdaptor_Curve)(e.wrapped);
    try{const circle=adaptor.Circle();try{a=axisData(circle.Axis());}finally{circle.delete();}}finally{adaptor.delete();}
   }else fail(mode==='direction'?'select a straight direction.':'select a straight line, circular rim, or cylindrical face.');
  }
  return r.reversed?{...a,direction:mul3(a.direction,-1)}:a;
 };
 const path=(references,reverse)=>{
  let segments=references.map(r=>{
   if(isLinePatternReference(r)||(!r.sketch&&!r.edge))fail('a path needs sketch curves or body edges.');
   const edge=edgeFor(r);if(!['LINE','CIRCLE'].includes(edge.geomType))fail('only exact line/arc/circle paths are supported.');
   const length=edge.length;if(!(length>1e-7))fail('zero length path segment.');
   return {edge,length,reversed:r.reversed===true};
  });
  const sampleSegment=(s,t)=>{const p=s.reversed?1-t:t;return {point:s.edge.pointAt(p).toTuple(),tangent:mul3(unit3(s.edge.tangentAt(p).toTuple()),s.reversed?-1:1)};};
  // The first segment owns start orientation. Subsequent segments may be flipped
  // automatically only when exactly their far endpoint joins the preceding end.
  for(let i=1;i<segments.length;i++){
   const prev=sampleSegment(segments[i-1],1).point,s=segments[i],start=sampleSegment(s,0).point,end=sampleSegment(s,1).point;
   if(Math.hypot(...sub3(prev,start))<1e-5)continue;
   if(Math.hypot(...sub3(prev,end))<1e-5){s.reversed=!s.reversed;continue;}
   fail('the selected path is disconnected or not ordered.');
  }
  // Reverse the resolved chain, after its native edge orientations have been reconciled.
  if(reverse)segments=segments.reverse().map(s=>({...s,reversed:!s.reversed}));
  const length=segments.reduce((sum,s)=>sum+s.length,0);
  const closed=Math.hypot(...sub3(sampleSegment(segments[0],0).point,sampleSegment(segments.at(-1),1).point))<1e-5;
  return {length,closed,sample(distance){let d=distance;for(let i=0;i<segments.length;i++){const s=segments[i];if(d<s.length-1e-8||i===segments.length-1)return sampleSegment(s,Math.min(1,Math.max(0,d/s.length)));d-=s.length;}fail('outside path.');}};
 };
 return {axis,path,edge:edgeFor,dispose(){owned.forEach(e=>{try{e.delete();}catch{/* already freed */}});}};
}
