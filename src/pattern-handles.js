// Screen-space affordances share press-relative parameter motion and never own history.
// A distance (spacing) handle snaps the value to a step chosen at the press from how much it changes per pixel along the handle
// (drag-snap.js; the host's `data-snap-step`); an angle handle stays free, as before; Alt is free for both.
import { snapFrom, snapStep, valuePerPixel } from './drag-snap.js';
const NS='http://www.w3.org/2000/svg';
const isAngle=(key)=>key.toLowerCase().includes('angle');
export function createPatternHandles({host,viewport,container,change}) {
 let drag=null,items=[];
 const end=()=>{if(!drag)return;drag=null;viewport.setNavigationEnabled(true);};
 host.addEventListener('pointermove',e=>{if(!drag||e.pointerId!==drag.id)return;e.preventDefault();const d=drag.item,v=d.vector,delta=((e.clientX-drag.x)*v.x+(e.clientY-drag.y)*v.y)/(v.x*v.x+v.y*v.y);change(d.key,drag.step?snapFrom(d.value,delta,drag.step,e.altKey):d.value+delta);});
 for(const name of ['pointerup','pointercancel','lostpointercapture'])host.addEventListener(name,end);
 window.addEventListener('blur',end);
 return {end,draw(next){items=next;host.replaceChildren();host.toggleAttribute('hidden',!items.length);host.setAttribute('viewBox',`0 0 ${container.clientWidth} ${container.clientHeight}`);
 for(const raw of items){const item={...raw,vector:Math.hypot(raw.vector.x,raw.vector.y)<.01?{x:0,y:isAngle(raw.key)?-2:-1/viewport.unitsPerPixel(raw.point)}:raw.vector};const p=viewport.project(item.point);if(!p.visible)continue;
 const panel=container.querySelector('#pattern-panel:not([hidden]),#sketch-pattern-panel:not([hidden])');const pr=panel?.getBoundingClientRect(),cr=container.getBoundingClientRect();
 let x=Math.max(26,Math.min(container.clientWidth-26,p.x)),y=Math.max(90,Math.min(container.clientHeight-100,p.y));
 const cube=container.querySelector('.viewcube')?.getBoundingClientRect();if(cube&&x>cube.left-cr.left-26&&y<cube.bottom-cr.top+26)x=Math.max(26,cube.left-cr.left-34);
 if(pr&&x>pr.left-cr.left-28&&y>pr.top-cr.top-28&&y<pr.bottom-cr.top+28)x=Math.max(26,pr.left-cr.left-40);
 const g=document.createElementNS(NS,'g');g.dataset.patternHandle=item.key;g.dataset.patternVector=JSON.stringify(item.vector);g.setAttribute('role','slider');g.setAttribute('aria-label',item.label);g.setAttribute('aria-valuenow',String(item.value));g.setAttribute('transform',`translate(${x},${y})`);g.style.pointerEvents='all';g.style.cursor='ew-resize';
 const line=document.createElementNS(NS,'path');line.setAttribute('d',`M${p.x-x},${p.y-y}L0,0`);line.setAttribute('class','pattern-leader');g.append(line);
 const c=document.createElementNS(NS,'circle');c.setAttribute('r','12');c.setAttribute('class','pattern-handle');g.append(c);
 const arrow=document.createElementNS(NS,'path');arrow.setAttribute('d','M-6 0H6M2 -4L6 0 2 4');arrow.setAttribute('class','pattern-arrow');g.append(arrow);
 const t=document.createElementNS(NS,'text');const left=x>container.clientWidth-480;t.setAttribute('x',left?'-16':'16');if(left)t.setAttribute('text-anchor','end');t.setAttribute('y','4');t.setAttribute('class','pattern-handle-label');t.textContent=`${item.label} ${Number(item.value.toFixed(2))}`;g.append(t);
 g.addEventListener('pointerdown',e=>{if(e.button!==0||!Number.isFinite(item.value)||Math.hypot(item.vector.x,item.vector.y)<.01)return;e.preventDefault();e.stopPropagation();if(document.activeElement?.matches('input,select'))document.activeElement.blur();drag={id:e.pointerId,x:e.clientX,y:e.clientY,item,step:isAngle(item.key)?0:snapStep(valuePerPixel(item.vector))};if(drag.step)host.dataset.snapStep=String(drag.step);host.setPointerCapture(e.pointerId);viewport.setNavigationEnabled(false);});host.append(g);
 }
 }};
}
