import { placeSketchHandle } from './sketch-handles.js';
import { placeLabel } from './overlay-layout.js';
import { GIZMO, usable } from './move-gizmo-layout.js';
import { worldAxisOf } from './face-gizmo-layout.js';
import { snapFrom, snapStep, valuePerPixel } from './drag-snap.js';
const NS='http://www.w3.org/2000/svg';
// What the arrow and its label keep clear of.
const OBSTACLES='#extrude-panel,#view-cube,#home-view,#nav-bar,#doc-banner';
const meets=(a,b)=>a.left<b.left+b.width&&a.left+a.width>b.left&&a.top<b.top+b.height&&a.top+a.height>b.top;
// One extrusion arrow with its editable canvas field. It is drawn like the face gizmo's push arrow (face-gizmo.js), so the two arrows
// of a two-sided face Extrude match: the colour of the world axis the extrusion runs along (white along none), the Move arrow's
// head, lit while the pointer is on it, faded while it points at or away from the camera (it stays draggable then, along the
// stand-in vertical direction, as its editable label stays usable). `id`/`label` name a second instance (Two Sides / Symmetric side 2). The
// state's `distance` places the tip along `normal` from `anchor`; a drag reports `value + delta * scale` (Symmetric whole
// length moves each tip half as far as the value), so `value`/`scale` default to the placement distance and 1. The reported value
// snaps to a step chosen at the press from how far a pixel is at the tip and how fast the value follows it (drag-snap.js; the
// svg's `data-snap-step`); Alt is free.
// With `taperChange` and a state `taper` (degrees, as typed), a taper grip sits beside the arrow tip: dragging it away from the
// shaft widens the section along the extrusion (positive taper), towards the shaft narrows it. The angle follows the side wall:
// moving the grip by w mm sideways at an extrusion length d sets atan((d tan(start) + w) / d), in 0.5° steps (Alt: 0.01°).
export const MAX_GRIP_TAPER=89;
export function taperFromDrag(startDegrees,length,sideways,fine=false){
 const d=Math.max(Math.abs(length),1e-6),reach=d*Math.tan(startDegrees*Math.PI/180)+sideways;
 const degrees=Math.max(-MAX_GRIP_TAPER,Math.min(MAX_GRIP_TAPER,Math.atan2(reach,d)*180/Math.PI));
 return (fine?Math.round(degrees*100)/100:Math.round(degrees*2)/2)+0; // +0: no negative zero
}
export function createProfileExtrudeGizmo(container, viewport, {change,start,end,taperChange=null,id='profile-extrude-gizmo',labelId='profile-extrude-label',text='Distance ',aria='Canvas extrusion distance',avoid=()=>[]}) {
 const svg=document.createElementNS(NS,'svg');svg.id=id;svg.setAttribute('class','profile-extrude-gizmo');svg.setAttribute('aria-label','Sketch profile extrusion distance');container.append(svg);
 const make=(tag,attrs,parent=svg)=>{const e=document.createElementNS(NS,tag);for(const [k,v]of Object.entries(attrs))e.setAttribute(k,v);parent.append(e);return e;};
 const leader=make('path',{class:'profile-extrude-leader'});
 const g=make('g',{'data-handle':'distance',role:'button','aria-label':'Drag extrusion distance'});
 const hit=make('path',{class:'profile-extrude-hit'},g),halo=make('path',{class:'profile-extrude-halo'},g),shaft=make('path',{class:'profile-extrude-shaft'},g),head=make('path',{class:'profile-extrude-head'},g);
 const taperLine=make('path',{class:'profile-extrude-taper-line'});
 const grip=make('g',{'data-handle':'taper',role:'slider','aria-label':'Drag extrusion taper angle'});
 const gripHit=make('circle',{class:'profile-extrude-hit-dot',r:12},grip),gripDot=make('path',{class:'profile-extrude-taper'},grip),gripText=make('text',{class:'profile-extrude-taper-text'},grip);
 const label=document.createElement('label');label.id=labelId;label.className='profile-extrude-label';label.textContent=text;
 const input=document.createElement('input');input.type='text';input.inputMode='decimal';input.dataset.expression='';input.setAttribute('aria-label',aria);label.append(input);container.append(label);
 input.addEventListener('pointerdown',e=>e.stopPropagation());input.addEventListener('input',()=>change(input.value));
 let state=null,gesture=null,axis=null;
 // Where this arrow and its label were last placed (container pixels), for another arrow to keep clear of (`avoid`).
 let placed=[];
 function release(){if(!gesture)return;const {id,target}=gesture;gesture=null;if(target.hasPointerCapture(id))target.releasePointerCapture(id);delete svg.dataset.dragging;end();}
 function update(next){
  state=next;svg.toggleAttribute('hidden',!state);label.hidden=!state;
  if(!state){placed=[];release();return;}
  input.disabled=state.disabled;
  if(document.activeElement!==input||input.value!==state.raw)input.value=state.raw;
  const {anchor,normal,distance}=state;
  const endPoint=anchor.map((v,i)=>v+normal[i]*distance),tip=viewport.project(endPoint);
  const one=viewport.project(endPoint.map((v,i)=>v+normal[i]));
  let x=one.x-tip.x,y=one.y-tip.y,scale=Math.hypot(x,y);
  // How much of the arrow shows (its screen length over its length square to the view): faded below the Move arrows' limit.
  g.toggleAttribute('data-faded',!usable('axis',scale*viewport.unitsPerPixel(endPoint)));
  const colour=worldAxisOf(normal);if(colour===null)delete svg.dataset.worldAxis;else svg.dataset.worldAxis=String(colour);
  // Looking along the normal has no screen projection: a vertical affordance
  // retains a finite, press-relative distance mapping rather than disappearing.
  if(scale<.2/viewport.unitsPerPixel(endPoint)){x=0;y=-1;scale=1/viewport.unitsPerPixel(endPoint);}else{x/=scale;y/=scale;}
  axis={x,y,scale};
  const area=container.getBoundingClientRect();
  const blockers=[...container.querySelectorAll(OBSTACLES)];for(const e of blockers)watch(e);
  // Side 2 also keeps clear of side 1's arrow and label (`avoid`), so a crowded canvas never stacks one on the other.
  const obstacles=[...blockers.filter(e=>!e.hidden).map(e=>{const r=e.getBoundingClientRect();return {left:r.left-area.left,top:r.top-area.top,width:r.width,height:r.height};}),...avoid()];
  const q=placeSketchHandle(tip,container.clientWidth,container.clientHeight,obstacles,50);
  // Reserve the entire arrow, not only its tip, when placing the editable label.
  const tail={x:q.x-x*38,y:q.y-y*38},base={x:q.x-x*GIZMO.head,y:q.y-y*GIZMO.head},half=GIZMO.headHalf;
  const path=`M${tail.x},${tail.y}L${q.x},${q.y}`;hit.setAttribute('d',path);
  const stem=`M${tail.x},${tail.y}L${base.x},${base.y}`;shaft.setAttribute('d',stem);halo.setAttribute('d',stem);
  head.setAttribute('d',`M${q.x},${q.y}L${base.x-y*half},${base.y+x*half}L${base.x+y*half},${base.y-x*half}Z`);
  leader.setAttribute('d',`M${tip.x},${tip.y}L${q.x},${q.y}`);
  svg.dataset.distance=String(distance);svg.dataset.axis=JSON.stringify(axis);svg.dataset.anchor=JSON.stringify(endPoint);
  let bounds={left:Math.min(tail.x,q.x)-12,top:Math.min(tail.y,q.y)-12,width:Math.abs(tail.x-q.x)+24,height:Math.abs(tail.y-q.y)+24};
  // The taper grip: beside the tip, on the side of the shaft away from where the label goes first (right).
  const tapered=Boolean(taperChange)&&state.taper!==undefined;
  grip.toggleAttribute('hidden',!tapered);taperLine.toggleAttribute('hidden',!tapered);
  if(tapered){
   let side={x:-y,y:x};if(side.x>0||(side.x===0&&side.y>0))side={x:-side.x,y:-side.y};
   const at={x:q.x+side.x*30-x*6,y:q.y+side.y*30-y*6};
   gripHit.setAttribute('cx',at.x);gripHit.setAttribute('cy',at.y);
   gripDot.setAttribute('d',`M${at.x},${at.y-6}L${at.x+6},${at.y}L${at.x},${at.y+6}L${at.x-6},${at.y}Z`);
   gripText.setAttribute('x',at.x);gripText.setAttribute('y',at.y-10);gripText.textContent=`${state.taper===''?'?':state.taper}°`;
   taperLine.setAttribute('d',`M${q.x},${q.y}L${at.x},${at.y}`);
   svg.dataset.taper=String(state.taper);svg.dataset.taperSide=JSON.stringify(side);svg.dataset.taperScale=String(viewport.unitsPerPixel(endPoint));
   const left=Math.min(bounds.left,at.x-16),top=Math.min(bounds.top,at.y-26),right=Math.max(bounds.left+bounds.width,at.x+16),bottom=Math.max(bounds.top+bounds.height,at.y+16);
   bounds={left,top,width:right-left,height:bottom-top};
  } else delete svg.dataset.taper;
  // The label sits above the arrow (z-order), so on a crowded canvas it may overlap a panel but never the arrow itself.
  const offsets=[[22,10],[-140,10],[22,-40]];
  let box=placeLabel(q,offsets,container.clientWidth,container.clientHeight,[...obstacles,bounds]);
  if(meets(box,bounds))box=placeLabel(q,offsets,container.clientWidth,container.clientHeight,[bounds]);
  label.style.left=box.left+'px';label.style.top=box.top+'px';
  placed=[bounds,{left:box.left,top:box.top,width:label.offsetWidth||112,height:label.offsetHeight||26}];
  // The layout this placement was made for: a resize is followed by a re-placement once the browser reports it.
  svg.dataset.layout=`${container.clientWidth}x${container.clientHeight}`;
 }
 // A panel that grows (an option row, a notice), a banner that appears or a resized canvas can cover the arrow without any
 // view change, so the arrow is re-placed whenever the canvas or anything it keeps clear of changes size.
 const observer=typeof ResizeObserver==='function'?new ResizeObserver(()=>{if(state)update(state);}):null;
 const watched=new WeakSet();
 function watch(element){if(!observer||watched.has(element))return;watched.add(element);observer.observe(element);}
 watch(container);
 g.addEventListener('pointerdown',e=>{
  if(e.button!==0||!state||state.disabled||gesture)return;
  e.preventDefault();e.stopPropagation();document.activeElement?.blur();
  // The value moves `scale` mm per mm of the tip, the tip `axis.scale` px per mm (a stand-in vertical when seen end-on).
  const scale=state.scale??1,step=snapStep(valuePerPixel({x:axis.x*axis.scale,y:axis.y*axis.scale},viewport.unitsPerPixel(JSON.parse(svg.dataset.anchor)))*scale);
  gesture={kind:'distance',target:g,id:e.pointerId,x:e.clientX,y:e.clientY,distance:state.value??state.distance,scale,step,axis:{...axis}};
  svg.dataset.snapStep=String(step);
  start();g.setPointerCapture(e.pointerId);svg.dataset.dragging='true';
 });
 grip.addEventListener('pointerdown',e=>{
  if(e.button!==0||!state||state.disabled||gesture||!taperChange)return;
  e.preventDefault();e.stopPropagation();document.activeElement?.blur();
  const endPoint=JSON.parse(svg.dataset.anchor);
  gesture={kind:'taper',target:grip,id:e.pointerId,x:e.clientX,y:e.clientY,side:JSON.parse(svg.dataset.taperSide),taper:Number(state.taper)||0,length:state.distance,mmPerPixel:viewport.unitsPerPixel(endPoint)};
  start();grip.setPointerCapture(e.pointerId);svg.dataset.dragging='taper';
 });
 const move=e=>{
  if(!gesture||gesture.id!==e.pointerId)return;e.preventDefault();
  if(gesture.kind==='taper'){
   const {x,y,side,taper,length,mmPerPixel}=gesture;
   taperChange(String(taperFromDrag(taper,length,((e.clientX-x)*side.x+(e.clientY-y)*side.y)*mmPerPixel,e.altKey)));
   return;
  }
  const {x,y,distance,axis,scale,step}=gesture;const delta=((e.clientX-x)*axis.x+(e.clientY-y)*axis.y)/axis.scale;
  change(String(snapFrom(distance,delta*scale,step,e.altKey)));
 };
 g.addEventListener('pointermove',move);grip.addEventListener('pointermove',move);
 // Lit while the pointer is on it (or it is dragged), as the face gizmo's handles are.
 for(const element of [g,grip]){element.addEventListener('pointerenter',()=>{element.dataset.hover='true';});element.addEventListener('pointerleave',()=>{delete element.dataset.hover;});}
 for(const event of ['pointerup','pointercancel','lostpointercapture']){g.addEventListener(event,release);grip.addEventListener(event,release);}
 window.addEventListener('blur',release);
 update(null);
 return {update,release,get dragging(){return Boolean(gesture);},get placed(){return placed;}};
}
