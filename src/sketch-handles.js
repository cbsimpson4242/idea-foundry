import { coordinates, entityOf, entityPointIds, curveOf, MIN_SIZE } from './sketch-model.js';
import { distance, circumcircle, curveSamples, ellipseAxes } from './sketch-geometry.js';
import { changesSide, constraintResidual, dragPoint, dragReference, fixedPoints, keepsLineSide, solveSketch, validateSketch } from './sketch-solver.js';
import { splineModel } from './sketch-curves.js';

// Recover rectangular intent from the existing four-edge H/V loop; no new saved geometry.
export function rectangleOf(s,id) {
 const first=entityOf(s,id);if(first?.kind!=='line')return null;
 const axis=e=>s.constraints.find(c=>c.line===e.id&&['horizontal','vertical'].includes(c.type))?.type;
 if(!axis(first))return null;
 const edges=[first],points=[first.a,first.b];
 for(let i=1;i<4;i++){
  const next=s.entities.filter(e=>e.kind==='line'&&!edges.includes(e)&&axis(e)&&axis(e)!==axis(edges.at(-1))&&(e.a===points.at(-1)||e.b===points.at(-1)));
  if(next.length!==1)return null;
  const e=next[0];edges.push(e);points.push(e.a===points.at(-1)?e.b:e.a);
 }
 if(points.at(-1)!==points[0]||new Set(points.slice(0,4)).size!==4)return null;
 const ids=points.slice(0,4),xy=ids.map(p=>coordinates(s,p));
 return {edges,ids,min:[Math.min(...xy.map(p=>p[0])),Math.min(...xy.map(p=>p[1]))],max:[Math.max(...xy.map(p=>p[0])),Math.max(...xy.map(p=>p[1]))]};
}

const HELD_RADIUS='held-radius';
// Handle edits deliberately preserve their geometric anchors. If other constraints would
// require a different motion, refuse rather than silently moving the center/opposite corner.
// `drag`: the edit is a pointer drag, `sketch` being the sketch where the drag began (the sketch UI starts every pointer move
// from there). A circle or arc Tangent to a line then keeps the side of it that it was on in the step of the drag shown before
// (`previous`, or `sketch` for the first), as a point dragged through dragPoint does: first with the handle's geometry where
// the pointer puts it, then (a circle or arc moved by its centre) with the shape kept as it is but let give way, so that it
// slides along a line it cannot cross; where neither can be solved, the edit is what it is without `drag`. Typed edits
// (editDimension) do not pass it.
// `previous`: with `drag`, the last step of the same drag that was accepted (the sketch UI shows it); the sides are read from
// it (sketch-solver.js dragReference), every step still being solved from `sketch`.
// `shifted`: with `drag`, an earlier step of the same drag moved the geometry (dragMoved). A step refused only because it
// would leave the shape where the drag began while that is what is shown (settle `follow`, below) is then marked `still`:
// it changes nothing on screen, so the sketch UI takes it silently instead of showing the refusal. Every result is as without
// `shifted`, but for that mark.
export function editHandle(sketch,id,action,value,{editDimension=false,drag=false,previous=null,shifted=false}={}) {
 const s=structuredClone(sketch),e=entityOf(s,id),rect=rectangleOf(s,id);
 const fail=error=>({ok:false,error});
 let still=false;
 if(!e)return fail('This sketch entity no longer exists.');
 const pos=id=>coordinates(s,id);
 const set=(id,p)=>{const q=s.points.find(q=>q.id===id);[q.u,q.v]=p;};
 const scale=(a,b,k)=>a.map((v,i)=>v+(b[i]-v)*k);
 const positive=n=>Number.isFinite(n)&&n>MIN_SIZE;
 try {
  if(fixedPoints(s).size&&(rect?rect.ids:entityPointIds(e)).some(id=>fixedPoints(s).has(id))&&!action.startsWith('tangent:'))return fail('That geometry is fixed (by Fix or as projected geometry), so it cannot be moved by its handles.');
  // A free point (not a rectangle corner, not an arc end kept on its circle) is dragged the natural
  // way: it goes where the pointer is and whatever is constrained to it follows.
  if(action.startsWith('point:')&&!rect&&!(e.kind==='arc'&&action.slice(6)!==e.c)){
   const p=action.slice(6);if(!entityPointIds(e).includes(p))return fail('Unknown endpoint.');
   const r=dragPoint(s,p,value,{drag,previous});if(!r.ok)return fail(r.error);
   validateSketch(r.sketch);return {ok:true,sketch:r.sketch};
  }
  if(action.startsWith('tangent:')&&e.kind==='spline'){
   const end=action.slice(8),model=splineModel(curveOf(s,e)),span=end==='start'?model.spans[0]:model.spans.at(-1),q=end==='start'?span.b[0]:span.b[3];
   if(e.closed)return fail('A closed spline has no end tangents.');
   const d=(end==='start'?[value[0]-q[0],value[1]-q[1]]:[q[0]-value[0],q[1]-value[1]]).map(v=>v*3/span.h);
   if(!(Math.hypot(...d)>MIN_SIZE))return fail('Drag the tangent handle away from the end point.');
   e.tangents={...(e.tangents??{}),[end]:d};
   validateSketch(s);return {ok:true,sketch:s};
  }
  if(action==='move'){
   const ids=rect?rect.ids:entityPointIds(e),anchor=rect?rect.min:pos(e.c||e.a||e.p);
   ids.forEach(p=>set(p,pos(p).map((v,i)=>v+value[i]-anchor[i])));
  }else if(rect&&(action.startsWith('corner:')||['width','height','edge:0','edge:1','edge:2','edge:3'].includes(action))){
   let low=[...rect.min],high=[...rect.max];
   if(action.startsWith('corner:')){
    const p=pos(action.slice(7));if(!p||!rect.ids.includes(action.slice(7)))return fail('Unknown rectangle corner.');
    p.forEach((v,i)=>{if(Math.abs(v-low[i])<1e-6)low[i]=value[i];else high[i]=value[i];});
   }else if(action==='width')high[0]=low[0]+value;
   else if(action==='height')high[1]=low[1]+value;
   else {const edge=Number(action.slice(5));if(edge===0)low[1]=value[1];if(edge===1)high[0]=value[0];if(edge===2)high[1]=value[1];if(edge===3)low[0]=value[0];}
   if(!positive(high[0]-low[0])||!positive(high[1]-low[1]))return fail('Rectangle width and height must stay greater than zero.');
   rect.ids.forEach(id=>set(id,pos(id).map((v,i)=>Math.abs(v-rect.min[i])<1e-6?low[i]:high[i])));
  }else if(action==='radius'){
   if(!positive(value))return fail('Radius must be greater than zero.');
   if(e.kind==='circle')e.r=value;
   else if(e.kind==='arc'){const c=pos(e.c),r=distance(c,pos(e.s));set(e.s,scale(c,pos(e.s),value/r));set(e.e,scale(c,pos(e.e),value/r));}
   else return fail('Select a circle or arc.');
  }else if(action==='length'&&e.kind==='line'){
   if(!positive(value))return fail('Length must be greater than zero.');
   const a=pos(e.a),b=pos(e.b);set(e.b,scale(a,b,value/distance(a,b)));
  }else if(action.startsWith('point:')){
   const p=action.slice(6);if(!entityPointIds(e).includes(p))return fail('Unknown endpoint.');
   if(e.kind==='arc'&&p!==e.c){const c=pos(e.c),r=distance(c,pos(p)),d=distance(c,value);if(!positive(d))return fail('Endpoint cannot meet the arc center.');set(p,scale(c,value,r/d));}
   else set(p,value);
  }else if(action==='minor'&&e.kind==='ellipse'){
   const {x}=ellipseAxes(curveOf(s,e)),c=pos(e.c);
   const r=Array.isArray(value)?Math.abs(x[0]*(value[1]-c[1])-x[1]*(value[0]-c[0])):value;
   if(!positive(r))return fail('Ellipse radius must be greater than zero.');e.r=r;
  }else if(action==='major'&&e.kind==='ellipse'){
   if(!positive(value))return fail('Ellipse radius must be greater than zero.');
   const c=pos(e.c),m=pos(e.m);set(e.m,scale(c,m,value/distance(c,m)));
  }else if(action==='curvature'&&e.kind==='arc'){
   const circle=circumcircle(pos(e.s),value,pos(e.e));if(!circle)return fail('Arc curvature cannot be collinear.');
   set(e.c,circle.center);e.ccw=circle.ccw;
  }else return fail('That handle is unavailable.');
  if(editDimension){
   const targets=rect?rect.edges.filter(edge=>{const a=coordinates(sketch,edge.a),b=coordinates(sketch,edge.b);return action==='width'?Math.abs(a[1]-b[1])<1e-6:action==='height'?Math.abs(a[0]-b[0])<1e-6:false;}).map(e=>e.id):[e.id];
   for(const c of s.constraints){
    if(!targets.includes(c.line||c.entity))continue;
    if(c.type==='length'&&['length','width','height'].includes(action)){const line=entityOf(s,c.line);c.value=distance(pos(line.a),pos(line.b));}
    if(['radius','diameter'].includes(c.type)&&action==='radius')c.value=value*(c.type==='diameter'?2:1);
   }
  }
  // Hold everything the handle placed; only geometry that depends on it (a centre rectangle's centre,
  // say) may follow. If the solver would have to change the edited shape itself, refuse.
  const held=rect?rect.ids:entityPointIds(e);
  const sameSize=t=>!('r' in e)||Math.abs(entityOf(t,id).r-e.r)<1e-7;
  // `placed`: the sketch with the handle's geometry where it goes (`s`, or the shape moved on to where it can slide to).
  const attempt=(placed,before)=>{
   try{validateSketch(placed);if(!before||constraintResidual(placed,{before})<=1e-5)return placed;}catch{/* dependent geometry may need to follow: solve below */}
   const at=id=>coordinates(placed,id);
   // Keeping the side, a circle's size is held too: the solve would otherwise meet the side by shrinking the circle as well
   // as pushing a free line ahead of it, which a move refuses.
   const input=before&&e.kind==='circle'?{...placed,constraints:[...placed.constraints,{id:HELD_RADIUS,type:'radius',entity:id,value:e.r}]}:placed;
   const solved=solveSketch(input,{fixed:Object.fromEntries(held.map(id=>[id,at(id)])),before});
   if(solved.ok)solved.sketch.constraints=solved.sketch.constraints.filter(c=>c.id!==HELD_RADIUS);
   return solved.ok&&held.every(id=>distance(coordinates(solved.sketch,id),at(id))<1e-7)&&sameSize(solved.sketch)?solved.sketch:null;
  };
  // `follow`: a slide (below) must follow the pointer, or the move is refused (false).
  const settle=(before,follow=false)=>{
   const done=attempt(s,before);
   if(done||!before||action!=='move')return done;
   // Moved by its centre, a shape that cannot be where the pointer puts it slides as near as the side it keeps lets it: the
   // shape is let give way (its size free, so that one whose size only the move holds still cannot press itself against a
   // line it cannot keep its side of), and moved whole to where its centre came to rest.
   const slid=solveSketch(s,{mobility:Object.fromEntries(held.map(id=>[id,1e-3])),before});
   if(!slid.ok)return null;
   const anchor=e.c??held[0],shift=coordinates(slid.sketch,anchor).map((v,i)=>v-pos(anchor)[i]),placed=structuredClone(s);
   // Stored to 1e-9, as the solver stores coordinates.
   for(const p of placed.points)if(held.includes(p.id)){p.u=Math.round((p.u+shift[0])*1e9)/1e9+0;p.v=Math.round((p.v+shift[1])*1e9)/1e9+0;}
   const done2=attempt(placed,before);
   // With `follow`, it slides only where that follows the pointer: refused (false, not tried any other way) where it would
   // stay where the drag began while that is what is shown (`previous` where the drag began, or none: it cannot move at all,
   // a circle whose other constraints hold it, say), or come to rest further from the pointer than it was where the drag began.
   if(!done2||!follow)return done2;
   const start=coordinates(sketch,held[0]),moved=t=>distance(coordinates(t,held[0]),start)>1e-7;
   if(!moved(done2)&&!(previous&&held.some(id=>distance(coordinates(previous,id)??pos(id),coordinates(sketch,id))>1e-7))){still=true;return false;}
   return distance(coordinates(done2,held[0]),pos(held[0]))<=distance(start,pos(held[0]))+1e-7?done2:false;
  };
  // Only where the handle's geometry would put a Tangent circle or arc on the other side of its line in space, or the edit
  // without `drag` would: elsewhere the edit is what it was without `drag`, solve for solve. A move by the centre of a circle
  // or arc Tangent to a line (keepsLineSide) that is refused without `drag` (moved towards or away from its line, not across
  // it) is tried keeping the side as well, so that it slides along a line it cannot leave, or pushes a free line ahead of it,
  // as it does once the pointer is across: the circle follows the pointer from the start of the drag, not only once the
  // pointer has crossed. Every other refused move (a shape with no Tangent line, an ellipse, a circle Tangent to a circle or
  // Concentric) is refused as without `drag`. So is a slide there that does not follow the pointer (settle `follow`), and one
  // where the side is kept because the edit as without `drag` would change it, which is then what it is without `drag`.
  // (Where the handle's geometry is across the line, a slide that leaves the shape where it is is taken, as it was.)
  const ref=drag?dragReference(sketch,previous,held):null;
  const keep=()=>settle(ref,true)||null;
  const sides=drag&&changesSide(ref,s),plain=sides?null:settle(null);
  const done=sides?settle(ref)||settle(null):plain?(drag&&changesSide(ref,plain,{solved:true})?keep()||plain:plain):drag&&(changesSide(ref,s,{square:true})||action==='move'&&keepsLineSide(ref,id))?keep():null;
  if(!done)throw new Error('locked');
  validateSketch(done);
  return {ok:true,sketch:done};
 }catch {
  const locked=fail('Locked by sketch constraints or dimensions. Edit the driving dimension, or remove the conflicting constraint. Nothing was changed.');
  return still&&shifted&&previous?{...locked,still:true}:locked;
 }
}
// Whether `after` has any point or size other than in `before` (a step of a drag that moved something: editHandle `shifted`).
export function dragMoved(before,after){
 const at=new Map(before.points.map(p=>[p.id,p]));
 if(after.points.some(p=>{const q=at.get(p.id);return !q||q.u!==p.u||q.v!==p.v;}))return true;
 const r=new Map(before.entities.map(e=>[e.id,e.r]));
 return after.entities.some(e=>r.get(e.id)!==e.r);
}

// Screen-space UI projects these local-plane controls; sizes/hit areas never scale with zoom.
export function sketchControls(s,id){
 // A text has no shape handles: its baseline's points move and turn it (sketch-text.js).
 const e=entityOf(s,id);if(!e||e.kind==='text')return null;
 const rect=rectangleOf(s,id),p=id=>coordinates(s,id),curve=curveOf(s,e);
 const handle=(action,point,label)=>({action,point,label});
 const field=(action,point,label,value,factor=1)=>({action,point,label,value,factor});
 if(rect){
  const [x,y]=rect.min,[X,Y]=rect.max;
  return {id,handles:[...rect.ids.map(id=>handle(`corner:${id}`,p(id),'Resize rectangle corner')),...[[[(x+X)/2,y],'Height edge'],[[X,(y+Y)/2],'Width edge'],[[(x+X)/2,Y],'Height edge'],[[x,(y+Y)/2],'Width edge']].map(([p,label],i)=>handle(`edge:${i}`,p,`Resize rectangle ${label.toLowerCase()}`))],fields:[field('width',[(x+X)/2,y],'Width',X-x),field('height',[X,(y+Y)/2],'Height',Y-y)]};
 }
 if(e.kind==='circle'){
  const c=p(e.c),rim=[c[0]+e.r,c[1]];
  return {id,handles:[handle('move',c,'Move circle center'),handle('radius',rim,'Resize circle radius')],fields:[field('radius',rim,'Diameter',e.r*2,2)]};
 }
 if(e.kind==='point')return {id,handles:[handle(`point:${e.p}`,p(e.p),'Move sketch point')],fields:[]};
 if(e.kind==='spline'){
  const model=splineModel(curve),first=model.spans[0],last=model.spans.at(-1);
  const tangents=e.closed?[]:[handle('tangent:start',first.b[1],'Drag spline start tangent'),handle('tangent:end',last.b[2],'Drag spline end tangent')];
  return {id,handles:[...e.points.map(q=>handle(`point:${q}`,p(q),'Move spline fit point')),...tangents],fields:[]};
 }
 if(e.kind==='ellipseArc')return {id,handles:[handle(`point:${e.s}`,p(e.s),'Move ellipse arc start'),handle(`point:${e.e}`,p(e.e),'Move ellipse arc end')],fields:[]};
 if(e.kind==='ellipse'){
  const {a,b,y}=ellipseAxes(curve),c=p(e.c),minor=[c[0]+y[0]*b,c[1]+y[1]*b];
  return {id,handles:[handle('move',c,'Move ellipse centre'),handle(`point:${e.m}`,p(e.m),'Rotate or resize ellipse axis'),handle('minor',minor,'Resize ellipse second radius')],fields:[field('major',p(e.m),'Radius 1',a),field('minor',minor,'Radius 2',b)]};
 }
 if(e.kind==='line')return {id,handles:[handle(`point:${e.a}`,p(e.a),'Move line start'),handle(`point:${e.b}`,p(e.b),'Move line end')],fields:[field('length',p(e.b),'Length',distance(p(e.a),p(e.b)))]};
 const samples=curveSamples(curve,64),mid=samples[Math.floor(samples.length/2)];
 return {id,handles:[handle('move',p(e.c),'Move arc center'),handle(`point:${e.s}`,p(e.s),'Move arc start'),handle(`point:${e.e}`,p(e.e),'Move arc end'),handle('curvature',mid,'Resize arc curvature'),handle('radius',[(p(e.c)[0]+mid[0])/2,(p(e.c)[1]+mid[1])/2],'Resize arc radius')],fields:[field('radius',mid,'Radius',distance(p(e.c),p(e.s)))]};
}

// Offset only the affordance, never geometry, when a dock or another handle covers it.
// Pointer edits use local-plane press deltas, so an offset handle cannot cause a jump.
export function placeSketchHandle(anchor,width,height,obstacles=[],hitRadius=16){
 const clamp=(x,y)=>({x:Math.max(hitRadius,Math.min(x,width-hitRadius)),y:Math.max(hitRadius,Math.min(y,height-hitRadius))});
 const clear=p=>!obstacles.some(b=>p.x+hitRadius>b.left&&p.x-hitRadius<b.left+b.width&&p.y+hitRadius>b.top&&p.y-hitRadius<b.top+b.height);
 const start=clamp(anchor.x,anchor.y);if(clear(start))return start;
 for(let radius=24;radius<=Math.max(width,height);radius+=24){
  for(let step=0;step<16;step++){
   const angle=step*Math.PI/8,p=clamp(start.x+Math.cos(angle)*radius,start.y+Math.sin(angle)*radius);
   if(clear(p))return p;
  }
 }
 return start;
}
