import { frameOf } from './frames.js';
import { componentRows } from './component-model.js';
const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
export function sectionPlane(support, {offset=0,tilt0=0,tilt1=0,flip=false,pivot=null}={}) {
  if (![offset,tilt0,tilt1].every(Number.isFinite) || Math.abs(tilt0)>180 || Math.abs(tilt1)>180) throw new Error('Enter a finite offset and angles between −180° and 180°.');
  const f=frameOf(support);
  const rotate=(v,axis,degrees)=>{const t=degrees*Math.PI/180,c=Math.cos(t),s=Math.sin(t),p=cross(axis,v);return v.map((x,i)=>x*c+p[i]*s+axis[i]*dot(axis,v)*(1-c));};
  const n=rotate(rotate(f.normal,f.right,tilt0),f.up,tilt1);
  const base=Array.isArray(pivot)&&pivot.length===3&&pivot.every(Number.isFinite)?pivot:f.origin;
  return {origin:base.map((x,i)=>x+f.normal[i]*offset),normal:n.map(x=>x*(flip?-1:1))};
}
export function pointSurvives(point, planes, tolerance=1e-6) {
  return planes.every(p=>dot(point.map((x,i)=>x-p.origin[i]),p.normal)<=tolerance);
}
// Face references deliberately retain their complete source revision. Until persistent B-rep naming exists,
// an upstream edit invalidates the reference; Undo restores it. No face index or nearby plane is guessed.
export function resolveAnalysisReference(ref, {features, bodies, document, assembly = null, hardware = null}) {
  // A fastener reference stays valid only while that body is still the same kind of inserted hardware.
  if(ref.kind==='fastener') {
    const kind=hardware?.get(ref.id);
    return kind===ref.hardware?{status:'ok',ref}:{status:'missing',reason:kind?'A fastener this stack analyzed was edited into a different part.':'Inserted hardware this stack analyzed no longer exists.'};
  }
  // A component reference resolves to the solid bodies the component owns right now (nested components included).
  if(ref.kind==='component') {
    if(!assembly)return {status:'missing',reason:'Components are unavailable.'};
    const row=componentRows(assembly,bodies).find(r=>r.id===ref.id);
    if(!row)return {status:'missing',reason:'A selected component is missing.'};
    return row.bodies.length?{status:'ok',ref:{...ref,bodies:row.bodies}}:{status:'missing',reason:'A selected component owns no body.'};
  }
  if(ref.kind==='axis')return ['x','y','z'].includes(ref.axis)?{status:'ok',ref}:{status:'missing',reason:'The origin axis is invalid.'};
  if(ref.kind==='origin') return {status:'ok',ref};
  if(ref.kind==='construction') {
    const f=features.find(f=>f.id===ref.id && f.type==='plane');
    return f?.plane ? {status:'ok',ref:{...ref,plane:f.plane}} : {status:'missing',reason:'The construction plane is missing.'};
  }
  if(ref.kind==='body') return bodies.includes(ref.id)?{status:'ok',ref}:{status:'missing',reason:'A selected body is missing.'};
  if(ref.kind==='face'||ref.kind==='edge') return document===ref.document && bodies.includes(ref.body)?{status:'ok',ref}:{status:'missing',reason:'The source geometry changed. Edit this analysis and select its face or edge again, or Undo.'};
  return {status:'missing',reason:'Unsupported analysis reference.'};
}
