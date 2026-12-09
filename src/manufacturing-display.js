import * as THREE from 'three';
const BASE=new THREE.Color(0xa4a9b0).toArray(),GREY=[.28,.28,.28],GREEN=[.05,.65,.15],RED=[.95,.06,.03];
const lerp=(a,b,t)=>a.map((x,i)=>x+(b[i]-x)*t);
export function manufacturingColor(command,p,i,params){
 if(!p.valid[i])return GREY;
 const v=p.values[i];
 if(command==='draft'){
  if(params.tolerance&&v>=params.toleranceStart&&v<=params.toleranceStop)return [.95,.72,.08];
  const t=Math.max(0,Math.min(1,(v-params.start)/(params.stop-params.start)));
  return t<.5?lerp([.05,.15,.9],GREEN,t*2):lerp(GREEN,RED,(t-.5)*2);
 }
 if(command==='accessibility')return v?GREEN:RED;
 if(command==='minimumRadius'){
  if(!p.applicable[i])return BASE;
  if(v<params.minimumRadius)return RED;
  return lerp(GREEN,[.08,.35,.95],Math.max(0,Math.min(1,v/params.maximumToolRadius)));
 }
 return BASE;
}
function alertSamples(alert,packet){
 if(alert.ref?.body===packet.body&&alert.ref.face===packet.face)return new Set(alert.samples??[alert.ref.sample]);
 const refs=(alert.refs??[]).filter(r=>r.body===packet.body&&r.face===packet.face);
 if(refs.some(r=>!Number.isInteger(r.sample)))return new Set(Array.from({length:packet.valid.length},(_,i)=>i));
 return new Set(refs.map(r=>r.sample));
}
export function advicePacket(packet,review){
 const selected=review.result.alerts.find(a=>a.id===review.selected),active=review.result.alerts.filter(a=>a.type===review.tab&&!review.ignored.has(a.id)&&(review.tab!=='thickness'||review.filters[a.subtype]!==false));
 const affected=new Set(active.flatMap(a=>[...alertSamples(a,packet)])),focused=selected?alertSamples(selected,packet):new Set(),colors=new Float32Array(packet.valid.length*3);
 for(let i=0;i<packet.valid.length;i++){
  let color=BASE;
  if(review.tab==='thickness'&&!review.alertsOnly){
   if(!packet.thicknessValid[i])color=GREY;
   else{const lo=review.result.sampling.minimumThickness,hi=review.result.sampling.maximumThickness,t=hi>lo?(packet.thickness[i]-lo)/(hi-lo):.5;color=t<.5?lerp([.05,.15,.9],GREEN,t*2):lerp(GREEN,RED,(t-.5)*2);}
  }else if(!packet.valid[i])color=GREY;
  if(affected.has(i)&&(review.tab!=='thickness'||review.alertsOnly))color=RED;if(focused.has(i))color=[1,.65,.03];colors.set(color,i*3);
 }
 const triangles=review.isolate?Array.from(packet.triangles).filter((_,at,array)=>{const start=at-at%3;return focused.has(array[start])||focused.has(array[start+1])||focused.has(array[start+2]);}):packet.triangles;
 return {colors,triangles};
}
export function manufacturingObjects({items=[],clippingPlanes=[]}={}){
 const objects=[],covered=new Set(),last=new Map();
 for(const item of items)for(const packet of item.result.packets??[]){covered.add(packet.body+'|'+packet.face);last.set(packet.body+'|'+packet.face,{item,packet});}
 for(const {item,packet:p}of last.values()){
  const {command,params}=item,g=new THREE.BufferGeometry();let colors,triangles=p.triangles;
  if(command==='designAdvice'){const view=advicePacket(p,item.review);colors=view.colors;triangles=view.triangles;}
  else{colors=new Float32Array(p.valid.length*3);for(let i=0;i<p.valid.length;i++){const color=manufacturingColor(command,p,i,params),opacity=(params.opacity??100)/100;colors.set(lerp(BASE,color,opacity),i*3);}}
  if(!triangles.length)continue;
  g.setAttribute('position',new THREE.BufferAttribute(p.vertices,3));g.setAttribute('normal',new THREE.BufferAttribute(p.normals,3));g.setAttribute('color',new THREE.BufferAttribute(colors,3));g.setIndex(new THREE.Uint32BufferAttribute(triangles,1));g.computeBoundingSphere();
  const m=new THREE.MeshStandardMaterial({color:0xffffff,vertexColors:true,roughness:.7,metalness:.05,side:THREE.DoubleSide,clippingPlanes}),mesh=new THREE.Mesh(g,m);if(command==='designAdvice'&&item.review.isolate){mesh.userData.analysisFace={body:p.body,index:p.face};}else mesh.raycast=()=>{};objects.push(mesh);
 }
 for(const item of items){
  const paths=(item.result.edges??[]).map(e=>e.points);
  if(item.command==='designAdvice'&&item.review.selected){const alert=item.result.alerts.find(a=>a.id===item.review.selected);if(alert?.points)paths.push(alert.points.flat());}
  for(const points of paths){const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(points,3));const line=new THREE.Line(g,new THREE.LineBasicMaterial({color:item.command==='minimumRadius'&&item.params.minimumRadius>0?0xff4d35:0xffbd42,transparent:true,opacity:(item.params.opacity??100)/100,clippingPlanes,depthWrite:false}));line.renderOrder=4;line.raycast=()=>{};objects.push(line);}
 }
 return {objects,covered};
}
