// Serializable solid-pattern recipe and rigid instance layout. Geometry references are
// resolved by the exact kernel adapter; this module also runs in the main thread.
import { geometryOfRef, validateRef } from './move-refs.js';
import { validFaceName } from './face-names.js';
import { validEdgeName } from './topology-names.js';
export const MAX_PATTERN_INSTANCES = 100;
export const MAX_COMPONENT_PATTERN_BODIES = 256;
export const isComponentPattern = f => f?.type === 'pattern' && f.objectType === 'components';
export const isPattern = f => f?.type === 'pattern';
export const patternInstanceId = (pattern, key, object) => `${typeof pattern === 'string' ? pattern : pattern.id}:${key}:${object}`;
const fail = message => { throw new Error(`Pattern: ${message}`); };
const finite = (x, what) => { if (!Number.isFinite(x)) fail(`${what} must be finite.`); };
const count = x => { if (!Number.isInteger(x) || x < 1 || x > MAX_PATTERN_INSTANCES) fail(`quantity must be 1–${MAX_PATTERN_INSTANCES}.`); };
export const add3 = (a,b) => a.map((v,i)=>v+b[i]);
export const sub3 = (a,b) => a.map((v,i)=>v-b[i]);
export const mul3 = (a,s) => a.map(v=>v*s);
export const dot3 = (a,b) => a.reduce((s,v,i)=>s+v*b[i],0);
export const cross3 = (a,b) => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
export const unit3 = a => { const l=Math.hypot(...a); if (!(l>1e-9)) fail('reference has no direction.'); return mul3(a,1/l); };
// A parametric topology axis (move-refs.js LineRef: a straight or circular body edge, the axis of a cylindrical, conical or toroidal
// face, an origin or construction axis), which follows its body through upstream edits; `reversed` may flip it.
export const isLinePatternReference = r => Boolean(r) && typeof r === 'object' && Object.hasOwn(r,'kind');
// The UI stores a picked body face or edge in the older shapes `{body, face:{center}}` / `{body, edge:{a,m,b}}`, extended with the
// guarded topology of a LineRef: `index` (into the body's exact face or edge list at the step), `n` (that list's length) and `axis`
// ({point, dir}: the line when picked). Such a reference follows its body through upstream edits (resolved as the LineRef below);
// one without `index` is the older exact-geometry selector. An older app reads the extended shape by its centre or coordinates, so
// it builds the same pattern while the geometry is unchanged and refuses (a repairable error) once it has moved; never a guess.
// A Pattern's pick also stores the face's or edge's persistent name, `name` beside `index` (docs/TOPOLOGY_NAMING.md): the kernel
// finds the face or edge by it first and brings `index`, `n`, `axis` and the centre or ends up to date (face-names.js
// namedReferences), so they always describe it. No released version reads or checks that field (validatePatternReference ignores a
// field it does not know there), so it needs no file version.
export const isParametricBodyReference = r => Boolean(r?.body) && Number.isInteger((r.face ?? r.edge)?.index);
export function asLineReference(r) {
 if (!isParametricBodyReference(r)) return r;
 const t=r.face??r.edge,line=r.face?{kind:'face-axis',body:r.body,face:t.index,n:t.n,at:{point:[...t.axis.point],dir:[...t.axis.dir]}}:{kind:'edge',body:r.body,edge:t.index,n:t.n,at:{point:[...t.axis.point],dir:[...t.axis.dir]}};
 return r.reversed===undefined?line:{...line,reversed:r.reversed};
}
export function validatePatternReference(r) {
 if (!r || typeof r !== 'object') fail('a reference is required.');
 if (isLinePatternReference(r)) {
  const {reversed,...line}=r;
  if(geometryOfRef(line)!=='line')fail('the axis reference must be an edge, a face axis or an axis.');
  try{validateRef(line,'line','axis');}catch(error){fail(error.message.replace(/^The axis/,'the axis'));}
  if(reversed!==undefined&&typeof reversed!=='boolean')fail('invalid reference reversal.');
  return;
 }
 const vector = a => Array.isArray(a) && a.length===3 && a.every(Number.isFinite);
 const variants = ['origin','vector','sketch','body','construction'].filter(k=>Object.hasOwn(r,k));
 if (variants.length!==1) fail('reference must have exactly one source.');
 if (r.origin!==undefined && !['X','Y','Z'].includes(r.origin)) fail('unknown origin axis.');
 if (r.construction!==undefined && (typeof r.construction!=='string'||!r.construction||Object.keys(r).some(k=>k!=='construction'&&k!=='reversed'))) fail('invalid construction axis reference.');
 if (r.vector!==undefined && (!vector(r.vector)||Math.hypot(...r.vector)<1e-9||(r.point!==undefined&&!vector(r.point)))) fail('invalid world axis.');
 if (r.sketch!==undefined && (typeof r.sketch!=='string'||!r.sketch||typeof r.entity!=='string'||!r.entity)) fail('invalid sketch reference.');
 if (r.body!==undefined && (typeof r.body!=='string'||!r.body||Boolean(r.edge)===Boolean(r.face))) fail('invalid body reference.');
 if (r.edge && !['a','m','b'].every(k=>vector(r.edge[k]))) fail('invalid edge reference.');
 if (r.face && !vector(r.face.center)) fail('invalid cylindrical face reference.');
 const t=r.face??r.edge;
 if (t && ['index','n','axis'].some(k=>t[k]!==undefined)) {
  if(!Number.isInteger(t.index)||t.index<0||!Number.isInteger(t.n)||t.n<=t.index||!t.axis||!vector(t.axis.point)||!vector(t.axis.dir)||Math.hypot(...t.axis.dir)<1e-9)fail(`invalid ${r.face?'face':'edge'} topology reference.`);
 }
 if (t?.name!==undefined&&(!Number.isInteger(t.index)||!(r.face?validFaceName(t.name,{body:false}):validEdgeName(t.name))))fail(`invalid ${r.face?'face':'edge'} name.`);
 if (r.reversed!==undefined&&typeof r.reversed!=='boolean') fail('invalid reference reversal.');
}
export function patternKeys(f) {
 if (f.kind==='rectangular') return Array.from({length:f.directions[0].count},(_,i)=>Array.from({length:f.directions[1]?.count??1},(_,j)=>`${i},${j}`)).flat();
 return Array.from({length:f.count},(_,i)=>String(i));
}
export function validatePattern(f) {
 if(typeof f.id!=='string'||!f.id) fail('feature needs an id.');
 if(!['rectangular','circular','path'].includes(f.kind)) fail('unknown kind.');
 if(!['bodies','features','components'].includes(f.objectType)) fail('object type must be bodies, features or components.');
 if(!Array.isArray(f.objects)||!f.objects.length||f.objects.length>256||f.objects.some(id=>typeof id!=='string'||!id)||new Set(f.objects).size!==f.objects.length||f.objects.includes(f.id)) fail('select distinct earlier objects (maximum 256).');
 // Components (component-pattern.js; docs/INSTANCES.md, A2): `objects` are the components picked, `bodies` the bodies they own at
 // the step (what the engine places again; it never reads components), as Move's `components` beside its `bodies`.
 if(f.objectType==='components'){if(!Array.isArray(f.bodies)||!f.bodies.length||f.bodies.length>MAX_COMPONENT_PATTERN_BODIES||f.bodies.some(id=>typeof id!=='string'||!id||id.length>160)||new Set(f.bodies).size!==f.bodies.length)fail(`a Components pattern needs the distinct bodies of its components (maximum ${MAX_COMPONENT_PATTERN_BODIES}).`);}
 else if(f.bodies!==undefined) fail('only a Components pattern lists bodies.');
 if(f.compute!==undefined&&f.compute!=='identical') fail('unsupported compute mode; only identical is supported.');
 // Features: 'combined' applies all the instances that change a body in one Boolean (kernel.js combinedPatternBodies): faster, the
 // same solid, its faces numbered differently. Absent: one Boolean per instance.
 if(f.booleans!==undefined&&f.booleans!=='combined') fail('unsupported Boolean mode; only combined is supported.');
 if(f.booleans!==undefined&&f.objectType!=='features') fail('combined Booleans apply to a Features pattern only.');
 if(f.distribution!==undefined&&!['one-direction','symmetric'].includes(f.distribution)) fail('unsupported distribution.');
 if(f.mode!==undefined&&!['spacing','extent'].includes(f.mode)) fail('unsupported distance mode.');
 if(f.kind==='rectangular') {
  if(!Array.isArray(f.directions)||!f.directions.length||f.directions.length>2) fail('one or two directions required.');
  let total=1;
  for(const d of f.directions){validatePatternReference(d.reference);count(d.count);total*=d.count;finite(d.spacing,'distance');if(d.count>1&&Math.abs(d.spacing)<1e-7)fail('distance cannot be zero.');if(d.mode!==undefined&&!['spacing','extent'].includes(d.mode))fail('unsupported direction distance mode.');if(d.distribution!==undefined&&!['one-direction','symmetric'].includes(d.distribution))fail('unsupported direction distribution.');}
  if(total>MAX_PATTERN_INSTANCES)fail('too many instances.');
 } else {
  count(f.count);
  if(f.kind==='circular'){validatePatternReference(f.axis);finite(f.angle,'angle');if(Math.abs(f.angle)<1e-7||Math.abs(f.angle)>360)fail('angle must be nonzero and at most 360 degrees.');}
  else {if(!Array.isArray(f.path)||!f.path.length||f.path.length>100)fail('select a bounded path.');f.path.forEach(validatePatternReference);finite(f.spacing,'path distance');if(f.spacing<=1e-7)fail('path distance must be positive.');if(f.startOffset!==undefined){finite(f.startOffset,'start offset');if(f.startOffset<0)fail('start offset cannot be negative.');}if(f.startPercent!==undefined){finite(f.startPercent,'start percentage');if(f.startPercent<0||f.startPercent>100)fail('start percentage must be 0–100.');if(f.startOffset!==undefined)fail('use start offset or percentage, not both.');}if(f.reverse!==undefined&&typeof f.reverse!=='boolean')fail('invalid path reversal.');if(f.orientation!==undefined&&!['identical','path'].includes(f.orientation))fail('unsupported path orientation.');}
 }
 const keys=patternKeys(f),seed=keys[0];
 if(f.suppressed!==undefined&&(!Array.isArray(f.suppressed)||new Set(f.suppressed).size!==f.suppressed.length||f.suppressed.some(k=>k===seed||!keys.includes(k))))fail('invalid suppression key; original cannot be suppressed.');
}
export const patternEqual = (a,b) => JSON.stringify(a)===JSON.stringify(b);
export const describePattern = f => `${f.kind[0].toUpperCase()+f.kind.slice(1)} Pattern · ${f.objectType} · ${patternKeys(f).length} instances`;
const indexAt = (i,symmetric) => symmetric ? (i%2 ? (i+1)/2 : -i/2) : i;
export function transformPatternPoint(t,p) {
 const {degrees,axis,point}=t.rotation; const v=sub3(p,point),a=degrees*Math.PI/180;
 return add3(add3(point,add3(add3(mul3(v,Math.cos(a)),mul3(cross3(axis,v),Math.sin(a))),mul3(axis,dot3(axis,v)*(1-Math.cos(a))))),t.translation);
}
const align = (a,b,point) => {let axis=cross3(a,b),s=Math.hypot(...axis),c=Math.max(-1,Math.min(1,dot3(a,b)));if(s<1e-9){axis=c<0?unit3(cross3(a,Math.abs(a[0])<.9?[1,0,0]:[0,1,0])):[0,0,1];}else axis=mul3(axis,1/s);return {degrees:Math.atan2(s,c)*180/Math.PI,axis,point};};
// context: { axis(reference)->{point,direction}, path(references,reverse)->{length,closed,sample(distance)->{point,tangent}} }
export function patternTransforms(f,context) {
 validatePattern(f);const symmetric=f.distribution==='symmetric';let result=[];
 const make=(key,translation,rotation,anchor=[0,0,0],tangent=null)=>({key,seed:key===(f.kind==='rectangular'?'0,0':'0'),suppressed:(f.suppressed??[]).includes(key),translation,rotation,anchor,point:transformPatternPoint({translation,rotation},anchor),tangent});
 const identity={degrees:0,axis:[0,0,1],point:[0,0,0]};
 if(f.kind==='rectangular'){
  const ds=f.directions.map(d=>unit3(context.axis(d.reference,'direction').direction));
  if(ds.length===2&&Math.abs(dot3(ds[0],ds[1]))>1-1e-8)fail('rectangular directions are parallel and produce coincident instances.');
  result=patternKeys(f).map(key=>{const indices=key.split(',').map(Number);let t=[0,0,0];f.directions.forEach((d,i)=>{const step=d.spacing/((d.mode??f.mode)==='extent'?Math.max(1,d.count-1):1);t=add3(t,mul3(ds[i],indexAt(indices[i],(d.distribution??f.distribution)==='symmetric')*step));});return make(key,t,identity);});
 } else if(f.kind==='circular'){
  const a=context.axis(f.axis,'axis');const full=Math.abs(Math.abs(f.angle)-360)<1e-8,step=f.angle/Math.max(1,full?f.count:f.count-1);
  result=patternKeys(f).map((key,i)=>make(key,[0,0,0],{degrees:indexAt(i,symmetric)*step,axis:unit3(a.direction),point:a.point},a.point));
 } else {
  const path=context.path(f.path,f.reverse===true);const offset=f.startPercent!==undefined?path.length*f.startPercent/100:(f.startOffset??0);const step=f.spacing/(f.mode==='extent'?Math.max(1,f.count-1):1);
  if(offset>path.length+1e-7)fail('start offset is outside the path.');
  const at=d=>{if(path.closed){d=((d%path.length)+path.length)%path.length;}else if(d< -1e-7||d>path.length+1e-7)fail('instances extend beyond the open path.');return path.sample(Math.max(0,Math.min(path.length,d)));};
  if(path.closed&&step*(f.count-1)>=path.length-1e-7)fail('instances duplicate the closed path seam.');
  const start=at(offset);
  result=patternKeys(f).map((key,i)=>{const sample=at(offset+indexAt(i,symmetric)*step);return make(key,sub3(sample.point,start.point),f.orientation==='path'?align(start.tangent,sample.tangent,start.point):identity,start.point,sample.tangent);});
 }
 // Different parameters may place equivalent copies; reject duplicate rigid transforms (each instance's probe points made once).
 const probed=result.map(t=>[[0,0,0],[1,0,0],[0,1,0]].map(p=>transformPatternPoint(t,p)));
 for(let i=0;i<result.length;i++)for(let j=0;j<i;j++){
  if(probed[i].every((p,k)=>Math.hypot(...sub3(p,probed[j][k]))<1e-7))fail('coincident instances.');
 }
 return result;
}
