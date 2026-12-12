import { textOfLine } from './sketch-text-model.js';
import { allocate, constraintRefs, coordinates, curveOf, entityOf, entityPointIds, mapEntityPoints, MIN_SIZE, pointOf } from './sketch-model.js';
import { solveSketch, validateSketch } from './sketch-solver.js';

// Recipes own reserved IDs; the solver eliminates their dependent variables exactly.
const clone = value => structuredClone(value);
const error = message => { throw new Error(message); };
const failure = e => ({ok:false,code:'pattern',error:e.message});
const pair = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
const close = (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1]) < 1e-6;
const count = n => { if(!Number.isInteger(n)||n<1||n>100) error('Pattern quantity must be an integer from 1 to 100.'); return n; };
const indices = d => Array.from({length:d.symmetric?2*d.count-1:d.count},(_,i)=>i-(d.symmetric?d.count-1:0));
const bool = v => { if(v!==undefined && typeof v!=='boolean') error('Symmetric must be true or false.'); return v??false; };

export function normalizeSketchPattern(spec) {
 if(!spec || !['rectangular','circular'].includes(spec.kind)) error('Choose a rectangular or circular sketch pattern.');
 if(!Array.isArray(spec.entities)||!spec.entities.length||spec.entities.length>100||new Set(spec.entities).size!==spec.entities.length||spec.entities.some(id=>typeof id!=='string')) error('Select one to 100 different sketch entities.');
 const p={kind:spec.kind,entities:[...spec.entities],suppressed:clone(spec.suppressed??[])};
 if(!Array.isArray(p.suppressed)||p.suppressed.some(k=>typeof k!=='string')||new Set(p.suppressed).size!==p.suppressed.length) error('Suppression must contain distinct instance keys.');
 if(p.kind==='rectangular') {
  if(!Array.isArray(spec.directions)||!spec.directions.length||spec.directions.length>2) error('Rectangular patterns need one or two directions.');
  p.directions=spec.directions.map(d=>{
   if(!d||!pair(d.vector)||Math.hypot(...d.vector)<MIN_SIZE) error('A pattern direction needs a nonzero finite vector.');
   const n=count(d.count),mode=d.mode??'spacing',distance=d.distance;
   if(!['spacing','extent'].includes(mode)||!Number.isFinite(distance)||(n>1&&Math.abs(distance)<=MIN_SIZE)) error('Pattern spacing/extent must be finite and nonzero.');
   const norm=Math.hypot(...d.vector);return {vector:d.vector.map(v=>v/norm),count:n,distance,mode,symmetric:bool(d.symmetric)};
  });
 } else {
  if(!pair(spec.center)) error('Circular pattern needs a finite sketch center.');
  p.center=[...spec.center];p.count=count(spec.count);p.mode=spec.mode??'full';p.angle=spec.angle??360;p.symmetric=bool(spec.symmetric);
  if(!['full','angle'].includes(p.mode)||!Number.isFinite(p.angle)||Math.abs(p.angle)<=MIN_SIZE) error('Circular pattern needs a nonzero finite angle.');
  if(p.mode==='full'&&p.symmetric) error('Symmetric is available for angle distribution, not full circles.');
  if(p.mode==='full') p.angle=p.angle<0?-360:360;
 }
 const slots=patternSlots(p);
 if(slots.length<2||slots.length>100) error('A pattern needs 2 to 100 total instances.');
 if(slots.length*p.entities.length>1000)error('A sketch pattern is limited to 1000 materialized entities.');
 if(slots.some(t=>![t.cos,t.sin,t.du,t.dv].every(Number.isFinite)))error('Pattern transforms must have finite coordinates.');
 const original=p.kind==='rectangular'?'0,0':'0';
 if(p.suppressed.some(k=>k===original||!slots.some(s=>s.key===k))) error('Only existing non-original instances can be suppressed.');
 for(let i=0;i<slots.length;i++)for(let j=0;j<i;j++){
  const a=slots[i],b=slots[j];
  if(Math.max(Math.abs(a.cos-b.cos),Math.abs(a.sin-b.sin),Math.abs(a.du-b.du),Math.abs(a.dv-b.dv))<1e-7) error('Pattern instances would coincide.');
 }
 return p;
}

export function patternSlots(p) {
 if(p.kind==='rectangular') {
  const dirs=p.directions, first=indices(dirs[0]),second=dirs[1]?indices(dirs[1]):[0];
  const step=d=>d.distance/(d.mode==='extent'&&d.count>1?d.count-1:1);
  return first.flatMap(i=>second.map(j=>({key:`${i},${j}`,cos:1,sin:0,du:i*step(dirs[0])*dirs[0].vector[0]+(dirs[1]?j*step(dirs[1])*dirs[1].vector[0]:0),dv:i*step(dirs[0])*dirs[0].vector[1]+(dirs[1]?j*step(dirs[1])*dirs[1].vector[1]:0)})));
 }
 const step=(p.mode==='full'?p.angle/p.count:p.angle/Math.max(1,p.count-1))*Math.PI/180;
 return indices(p).map(i=>{const cos=Math.cos(i*step),sin=Math.sin(i*step),[u,v]=p.center;return {key:String(i),cos,sin,du:u-cos*u+sin*v,dv:v-sin*u-cos*v};});
}
export const transformPatternPoint=(t,[u,v])=>[t.cos*u-t.sin*v+t.du,t.sin*u+t.cos*v+t.dv];
export const inversePatternPoint=(t,[u,v])=>[t.cos*(u-t.du)+t.sin*(v-t.dv),-t.sin*(u-t.du)+t.cos*(v-t.dv)];

export function patternRelations(sketch) {
 const points=new Map(),entities=new Map();
 for(const p of sketch.patterns??[]) {
  const slots=new Map(patternSlots(p).map(t=>[t.key,t]));
  for(const i of p.instances??[]) {
   if(!i.active||i.suppressed)continue;
   const t=slots.get(i.key);if(!t)error('Pattern instance has no transform.');
   for(const [source,id] of Object.entries(i.points))points.set(id,{source,...t});
   for(const [source,id] of Object.entries(i.entities))entities.set(id,{source,...t});
  }
 }
 return {points,entities};
}
const sourcePointIds=(s,p)=>[...new Set(p.entities.flatMap(id=>entityPointIds(entityOf(s,id))))];
const centerOf=(s,p)=>{const ids=sourcePointIds(s,p);return ids.reduce((a,id)=>{const q=pointOf(s,id);return [a[0]+q.u/ids.length,a[1]+q.v/ids.length];},[0,0]);};
const refs=c=>constraintRefs(c);
const generatedIds=p=>p.instances.flatMap(i=>[...Object.values(i.points),...Object.values(i.entities)]);
export function patternOwnedIds(sketch) {return new Set((sketch.patterns??[]).flatMap(p=>[p.id,...p.entities,...sourcePointIds(sketch,p),...generatedIds(p)]));}

function discard(sketch,ids) {
 const gone=new Set(ids);
 if(sketch.constraints.some(c=>refs(c).some(id=>gone.has(id))))error('Remove constraints on disappearing pattern instances first.');
 if(sketch.entities.some(e=>!gone.has(e.id)&&entityPointIds(e).some(id=>gone.has(id))))error('Other geometry uses these pattern points; remove that geometry first.');
 sketch.points=sketch.points.filter(q=>!gone.has(q.id));sketch.entities=sketch.entities.filter(e=>!gone.has(e.id));
}
function reserve(sketch,p) {
 const slots=patternSlots(p),original=p.kind==='rectangular'?'0,0':'0';
 const points=sourcePointIds(sketch,p);
 p.instances??=[];
 for(const t of slots) {
  if(t.key===original)continue;
  if(!p.instances.some(i=>i.key===t.key)) {
   const i={key:t.key,points:{},entities:{}};
   for(const id of points)i.points[id]=allocate(sketch,'p');
   for(const id of p.entities)i.entities[id]=allocate(sketch,'e');
   p.instances.push(i);
  }
 }
 const active=new Set(slots.map(t=>t.key));
 for(const i of p.instances){i.active=active.has(i.key);i.suppressed=p.suppressed.includes(i.key);}
}
// Copies remain ordinary entities; call after a source edit/solve and before publication.
export function synchronizeSketchPatterns(sketch) {
 for(const p of sketch.patterns??[]) {
  const anchor=centerOf(sketch,p);p.glyph={point:anchor};
  const slots=new Map(patternSlots(p).map(t=>[t.key,t]));
  for(const i of p.instances) {
   const t=slots.get(i.key);
   if(t)i.anchor=transformPatternPoint(t,anchor);
   if(!i.active||i.suppressed)continue;
   for(const [source,id] of Object.entries(i.points)) {
    const [u,v]=transformPatternPoint(t,coordinates(sketch,source));
    const point=pointOf(sketch,id);if(point)Object.assign(point,{u,v});else sketch.points.push({id,u,v});
   }
   for(const [source,id] of Object.entries(i.entities)) {
    const e=clone(entityOf(sketch,source));e.id=id;
    mapEntityPoints(e,id=>i.points[id]);delete e.projected;
    if(e.tangents)e.tangents=Object.fromEntries(Object.entries(e.tangents).map(([k,v])=>[k,v&&[t.cos*v[0]-t.sin*v[1],t.sin*v[0]+t.cos*v[1]]]));
    const old=entityOf(sketch,id);if(old)Object.assign(old,e);else sketch.entities.push(e);
   }
  }
 }
 return sketch;
}

function sameCurve(a,b) {
 if(!a||!b||a.kind!==b.kind)return false;
 if(a.kind==='spline')return a.points.length===b.points.length&&a.points.every((p,i)=>close(p,b.points[i]));
 if(a.kind==='ellipseArc')return close(a.c,b.c)&&close(a.m,b.m)&&Math.abs(a.r-b.r)<1e-6&&close(a.s,b.s)&&close(a.e,b.e);
 if(a.kind==='ellipse')return close(a.c,b.c)&&Math.abs(a.r-b.r)<1e-6&&(close(a.m,b.m)||close(a.m,[2*a.c[0]-b.m[0],2*a.c[1]-b.m[1]]));
 if(a.kind==='line')return (close(a.a,b.a)&&close(a.b,b.b))||(close(a.a,b.b)&&close(a.b,b.a));
 if(a.kind==='circle')return close(a.c,b.c)&&Math.abs(a.r-b.r)<1e-6;
 return close(a.c,b.c)&&((close(a.s,b.s)&&close(a.e,b.e)&&a.ccw===b.ccw)||(close(a.s,b.e)&&close(a.e,b.s)&&a.ccw!==b.ccw));
}
export function validateSketchPatterns(sketch,{geometry=true}={}) {
 if(sketch.patterns===undefined)return;
 if(!Array.isArray(sketch.patterns))error('Sketch patterns must be an array.');
 if(!sketch.patterns.length)return;
 const claimed=new Set([...sketch.points,...sketch.entities,...sketch.constraints].map(x=>x.id));
 const allGenerated=new Set();
 for(const p of sketch.patterns) {
  const normalized=normalizeSketchPattern(p);
  // Stored recipes are normalized, not raw command inputs. Do not validate a
  // normalized temporary while evaluating the different, unnormalized record.
  if(p.kind==='rectangular') {
   if(p.directions.some((d,index)=>d.mode!==normalized.directions[index].mode||d.symmetric!==normalized.directions[index].symmetric||d.vector.some((v,k)=>Math.abs(v-normalized.directions[index].vector[k])>1e-10)))error('Pattern directions must be normalized canonical recipes.');
  } else if(p.mode!==normalized.mode||p.symmetric!==normalized.symmetric||p.angle!==normalized.angle)error('Pattern distribution must be a normalized canonical recipe.');
  if(JSON.stringify(p.suppressed)!==JSON.stringify(normalized.suppressed))error('Pattern suppression must be a normalized canonical recipe.');
  if(typeof p.id!=='string'||!p.id||claimed.has(p.id))error('Pattern ID is missing or collides with sketch geometry.');claimed.add(p.id);
  if(!Array.isArray(p.instances))error('Pattern instances are missing.');
  for(const i of p.instances) { if(!i || typeof i!=='object')error('Pattern instance data is invalid.'); }
  for(const i of p.instances)for(const id of [...Object.values(i.points??{}),...Object.values(i.entities??{})]) {
   if(typeof id!=='string'||!id||allGenerated.has(id))error('Pattern generated IDs must be unique.');allGenerated.add(id);
  }
 }
 const reserved=new Set();
 for(const p of sketch.patterns) {
  for(const id of p.entities)if(!entityOf(sketch,id)||allGenerated.has(id))error('Pattern source is missing or is generated by another pattern.');
  const sources=sourcePointIds(sketch,p);
  if(sources.some(id=>!pointOf(sketch,id)))error('Pattern source point is missing.');
  if(sources.some(id=>allGenerated.has(id)))error('Pattern source points cannot depend on another pattern.');
  const slots=patternSlots(p).filter(t=>t.key!==(p.kind==='rectangular'?'0,0':'0'));
  const keys=new Set();
  for(const i of p.instances) {
   if(typeof i.key!=='string'||keys.has(i.key))error('Pattern slot keys must be unique.');keys.add(i.key);
   const parts=i.key.split(',');
   if(parts.length!==(p.kind==='rectangular'?2:1)||parts.some(k=>!Number.isInteger(Number(k))||String(Number(k))!==k||Math.abs(Number(k))>99)||parts.every(k=>Number(k)===0))error('Pattern slot key is invalid.');
   if(!pair(i.anchor))error('Pattern instance anchor is missing.');
   const active=slots.some(t=>t.key===i.key), suppressed=p.suppressed.includes(i.key);
   if(i.active!==active||i.suppressed!==suppressed)error('Pattern slot state does not match its recipe.');
   for(const [map,sourceList,kind] of [[i.points,sources,'point'],[i.entities,p.entities,'entity']]) {
    if(!map||Object.keys(map).length!==sourceList.length||sourceList.some(id=>!Object.hasOwn(map,id)))error('Pattern source mapping is incomplete.');
    for(const id of Object.values(map)) {
     if(reserved.has(id))error('Pattern generated ID is reserved twice.');reserved.add(id);
     if(active&&!suppressed) {if(kind==='point'?!pointOf(sketch,id):!entityOf(sketch,id))error('Pattern copy geometry is missing.');}
     else if(claimed.has(id))error('Inactive pattern ID collides with sketch geometry.');
    }
   }
  }
  if(slots.some(t=>!keys.has(t.key)))error('Pattern instance is missing.');
 }
 if(!geometry)return;
 const expected=synchronizeSketchPatterns(clone(sketch));
 for(let n=0;n<sketch.patterns.length;n++){const p=sketch.patterns[n],want=expected.patterns[n];if(!pair(p.glyph?.point)||!close(p.glyph.point,want.glyph.point))error('Pattern glyph is not linked to its source.');for(let j=0;j<p.instances.length;j++)if(p.instances[j].active&&!close(p.instances[j].anchor,want.instances[j].anchor))error('Pattern instance anchor is not linked to its source.');}
 for(const id of allGenerated) {
  const actual=pointOf(sketch,id),want=pointOf(expected,id);
  if(actual&&(!close([actual.u,actual.v],[want.u,want.v])))error('Pattern copy position is not linked to its source.');
  const e=entityOf(sketch,id),w=entityOf(expected,id);
  if(e&&(e.kind!==w.kind||e.construction!==w.construction||entityPointIds(e).some((p,i)=>p!==entityPointIds(w)[i])||((e.kind==='circle'||e.kind==='ellipse'||e.kind==='ellipseArc')&&Math.abs(e.r-w.r)>1e-6)||(e.kind==='arc'&&e.ccw!==w.ccw)))error('Pattern copy shape is not linked to its source.');
 }
 const items=sketch.entities.map(e=>({e,c:curveOf(sketch,e)}));
 for(let i=0;i<items.length;i++)for(let j=0;j<i;j++)if((allGenerated.has(items[i].e.id)||allGenerated.has(items[j].e.id))&&sameCurve(items[i].c,items[j].c))error('Pattern would create coincident geometry.');
}

function run(sketch,edit) {
 try {
  validateSketch(sketch);
  const s=clone(sketch);s.patterns??=[];
  const id=edit(s);
  synchronizeSketchPatterns(s);
  const r=solveSketch(s);if(!r.ok)return r;
  validateSketch(r.sketch);
  return {...r,...(id?{pattern:r.sketch.patterns.find(p=>p.id===id)}:{})};
 }catch(e){return failure(e);}
}
export function createSketchPattern(sketch,spec) {
 return run(sketch,s=>{
  const p=normalizeSketchPattern(spec);
  for(const id of p.entities)if(!entityOf(s,id))error('Selected pattern source no longer exists.');
  if(p.entities.some(id=>entityOf(s,id).projected!==undefined))error('Projected geometry follows its source body and cannot be patterned; pattern sketch geometry instead.');
  if(p.entities.some(id=>entityOf(s,id).kind==='text'||textOfLine(s,id)))error('Sketch text cannot be patterned: copy it with Move/Copy instead.');
  const generated=new Set(s.patterns.flatMap(generatedIds));
  if(p.entities.some(id=>generated.has(id)||entityPointIds(entityOf(s,id)).some(q=>generated.has(q))))error('Generated geometry cannot be a pattern source.');
  p.id=allocate(s,'pattern');p.instances=[];s.patterns.push(p);reserve(s,p);return p.id;
 });
}
export function updateSketchPattern(sketch,id,changes) {
 return run(sketch,s=>{
  const old=s.patterns.find(p=>p.id===id);if(!old)error('This sketch pattern no longer exists.');
  if(!changes||typeof changes!=='object'||Array.isArray(changes)||Object.keys(changes).some(k=>!['directions','count','angle','mode','symmetric','center','suppressed'].includes(k)))error('Pattern sources, identity and kind cannot be changed.');
  const raw={...old,...clone(changes)};
  if(!Object.hasOwn(changes,'suppressed')) { const checked=normalizeSketchPattern({...raw,suppressed:[]}); raw.suppressed=old.suppressed.filter(k=>patternSlots(checked).some(t=>t.key===k)); }
  const p={...normalizeSketchPattern(raw),id,instances:clone(old.instances)};
  s.patterns[s.patterns.indexOf(old)]=p;reserve(s,p);
  const active=new Set(p.instances.filter(i=>i.active&&!i.suppressed).flatMap(i=>[...Object.values(i.points),...Object.values(i.entities)]));
  discard(s,generatedIds(old).filter(id=>!active.has(id)));return id;
 });
}
export function removeSketchPattern(sketch,id) {
 return run(sketch,s=>{const p=s.patterns.find(p=>p.id===id);if(!p)error('This sketch pattern no longer exists.');discard(s,generatedIds(p));s.patterns=s.patterns.filter(p=>p.id!==id);});
}

// Handles preserve their anchors. Refuse generated handles; refresh source-driven materialization
// and let normal validation reject any conflicting user constraints, without a partial accept.
export function reconcileSketchPatternEdit(before,after) {
 try {
  const rel=patternRelations(before);
  for(const [id] of rel.points)if(JSON.stringify(pointOf(before,id))!==JSON.stringify(pointOf(after,id)))error('Edit the pattern source or pattern settings, not a generated handle.');
  for(const [id] of rel.entities)if(JSON.stringify(entityOf(before,id))!==JSON.stringify(entityOf(after,id)))error('Edit the pattern source or pattern settings, not a generated handle.');
  after.patterns=clone(before.patterns??[]);synchronizeSketchPatterns(after);validateSketch(after);
  return {ok:true,sketch:after};
 }catch(e){return failure(e);}
}
