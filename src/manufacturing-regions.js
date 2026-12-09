// Join adjacent failed samples into actual connected alert regions on each sampled face.
export function groupManufacturingAlerts(alerts,packets){
 const direct=alerts.filter(a=>!a.ref||!Number.isInteger(a.ref.sample)),buckets=new Map();
 for(const alert of alerts){
  if(!alert.ref||!Number.isInteger(alert.ref.sample))continue;
  const key=[alert.type,alert.subtype??'',alert.ref.body,alert.ref.face].join('|');
  if(!buckets.has(key))buckets.set(key,[]);buckets.get(key).push(alert);
 }
 for(const [key,items] of buckets){
  const packet=packets.find(p=>p.body===items[0].ref.body&&p.face===items[0].ref.face);
  if(!packet){direct.push(...items);continue;}
  const failed=new Map(items.map(a=>[a.ref.sample,a])),adjacent=new Map();
  for(let at=0;at<packet.triangles.length;at+=3){
   const ids=[...packet.triangles.slice(at,at+3)];
   for(const a of ids)if(failed.has(a)){
    if(!adjacent.has(a))adjacent.set(a,new Set());
    for(const b of ids)if(a!==b&&failed.has(b))adjacent.get(a).add(b);
   }
  }
  const remaining=new Set(failed.keys());
  while(remaining.size){
   const first=Math.min(...remaining),queue=[first],region=[];
   remaining.delete(first);
   for(let i=0;i<queue.length;i++){
    const at=queue[i];region.push(failed.get(at));
    for(const next of adjacent.get(at)??[])if(remaining.has(next)){remaining.delete(next);queue.push(next);}
   }
   const prototype=region[0],values=region.map(a=>a.value).filter(Number.isFinite),value=values.length?(prototype.subtype==='tooThick'?Math.max(...values):Math.min(...values)):undefined;
   direct.push({...prototype,id:key+'|'+first,value,samples:region.map(a=>a.ref.sample).sort((a,b)=>a-b),sampleCount:region.length});
  }
 }
 return direct;
}
