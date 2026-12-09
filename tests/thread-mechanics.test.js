import assert from 'node:assert/strict';
import {before,after,test} from 'node:test';
import {initializeKernel} from '../src/kernel.js';
import {threadBodies,threadCylinder} from '../src/thread-kernel.js';
import {threadDimensions,axialThreadRadius} from '../src/thread-profile.js';
import {defaultThread} from '../src/thread.js';
import {makeCylinder,makePln,getOC,cast,measureVolume} from 'replicad';

const cache=new Map();
before(()=>initializeKernel());
after(()=>{for(const value of cache.values())value.shape.delete();});
function specimen(internal,{diameter=6,pitch=1,hand='right',length=4,standard='ISO Metric profile'}={}){
 const key=JSON.stringify([internal,diameter,pitch,hand,length,standard]);
 if(cache.has(key))return cache.get(key);
 const stock=makeCylinder(internal?diameter/2+3:diameter/2,length);
 const hole=internal?makeCylinder((diameter-1.082532*pitch)/2,length):null;
 const shape=hole?stock.cut(hole):stock;
 const faces=shape.faces,face=faces.find(f=>threadCylinder(f)?.internal===internal);
 assert.ok(face);
 const c=threadCylinder(face),center=face.center;const ref={body:'f1',center:center.toTuple()};center.delete();faces.forEach(f=>f.delete());
 const base={...defaultThread(c),threadType:standard,size:diameter+' mm',designation:'M'+diameter+' × '+pitch,class:internal?'6H':'6g'};
 const feature={...base,id:'f2',faces:[ref],modeled:true,direction:hand};
 if(standard==='Unified Screw Threads'){feature.size='1/4 in';feature.designation='1/4-20 UNC';feature.class=internal?'2B':'2A';}
 const body=threadBodies(feature,[{id:'f1',shape}])[0];
 if(hole){stock.delete();hole.delete();}
 const value={shape:body.shape,dimensions:threadDimensions({diameter,pitch,standard},internal)};
 cache.set(key,value);return value;
}
function axialEdges(shape,angle=0){
 const oc=getOC(),plane=makePln([0,0,0],[-Math.sin(angle),Math.cos(angle),0]);
 const operation=new oc.BRepAlgoAPI_Section(shape.wrapped,plane,true);
 const section=cast(operation.Shape()),edges=section.edges;
 section.delete();operation.delete();plane.delete();return edges;
}
function overlap(a,b){const common=a.intersect(b,{simplify:false});try{const v=Math.abs(measureVolume(common));console.log('measured overlap mm3',v);return v;}finally{common.delete();}}

test('M6 and M45 use independently published class-specific diameter records',()=>{
 assert.deepEqual([threadDimensions({diameter:6,pitch:1,standard:'ISO Metric profile'},false).major,
  threadDimensions({diameter:6,pitch:1,standard:'ISO Metric profile'},false).pitchDiameter,
  threadDimensions({diameter:6,pitch:1,standard:'ISO Metric profile'},false).minor],[5.884,5.268,4.7435]);
 const female=threadDimensions({diameter:6,pitch:1,standard:'ISO Metric profile'},true);
 assert.deepEqual([female.major,female.pitchDiameter,female.minor],[6.147,5.425,5.035]);
 const large=threadDimensions({diameter:45,pitch:4.5,standard:'ISO Metric profile'},false);
 assert.deepEqual([large.major,large.pitchDiameter,large.minor],[44.687,41.8962,39.5358]);
 assert.equal(large.basis,'reference-dimensions');
 assert.equal(threadDimensions({diameter:8,pitch:1.25,standard:'ISO Metric profile'},false).basis,'basic-clearance');
});

test('real axial sections preserve major/minor radii, 60° flanks, rounded external roots and one-pitch spacing',()=>{
 for(const internal of [false,true]){
  const {shape,dimensions:d}=specimen(internal);
  for(const theta of [.37,1.1]){
   const edges=axialEdges(shape,theta);let count=0,flanks=0,roots=[];
   try{
    for(const edge of edges){
     const samples=[.02,.2,.5,.8,.98].map(t=>{const v=edge.pointAt(t);try{return v.toTuple();}finally{v.delete();}});
     const active=samples.filter(p=>p[2]>.01&&p[2]<3.99&&(p[0]*Math.cos(theta)+p[1]*Math.sin(theta))>0&&Math.hypot(p[0],p[1])<d.major/2+.01);
     for(const p of active){
      const r=Math.hypot(p[0],p[1]),expected=axialThreadRadius(d,p[2],Math.atan2(p[1],p[0]));
      assert.ok(Math.abs(r-expected)<.0005,'actual section radius '+r+' vs profile '+expected+' at '+p);count++;
     }
     if(active.length===5){
      const [a,b]=[active[0],active.at(-1)],dr=Math.abs(Math.hypot(...a.slice(0,2))-Math.hypot(...b.slice(0,2))),dz=Math.abs(a[2]-b[2]);
      if(dr>.15&&dz>.02){const degrees=Math.atan2(dr,dz)*180/Math.PI;if(Math.abs(degrees-60)<.05)flanks++;}
      if(!internal){const r=samples.map(p=>Math.hypot(p[0],p[1]));if(r[2]<r[0]-.005&&r[2]<r[4]-.005&&Math.abs(r[2]-d.minor/2)<.0005)roots.push(samples[2][2]);}
     }
    }
    assert.ok(count>30);assert.ok(flanks>=4,'measured 60° flanks');
    if(!internal){roots.sort((a,b)=>a-b);assert.ok(roots.length>=2,'rounded root section samples');for(let i=1;i<roots.length;i++)assert.ok(Math.abs(roots[i]-roots[i-1]-1)<.002,'root-to-root pitch');}
   }finally{edges.forEach(e=>e.delete());}
  }
 }
});

test('same-hand M6 bolt and annular nut have no interference at the canonical mating phase',()=>{
 const bolt=specimen(false).shape,nut=specimen(true).shape;
 assert.ok(overlap(bolt,nut)<1e-4,'mating solid intersection must be negligible');
});

test('a 45° screw rotation accompanied by one-eighth-pitch advance preserves the fit',()=>{
 const bolt=specimen(false).shape,nut=specimen(true).shape;
 const moved=bolt.clone().rotate(45,[0,0,0],[0,0,1]).translate(0,0,.125);
 try{assert.ok(overlap(moved,nut)<1e-4);}finally{moved.delete();}
 const wrong=bolt.clone().rotate(90,[0,0,0],[0,0,1]);
 try{assert.ok(overlap(wrong,nut)>.1,'negative control: rotation without its advance must interfere');}finally{wrong.delete();}
});

test('left-hand pairs advance with the opposite rotation and right/left mismatches interfere',()=>{
 const bolt=specimen(false,{hand:'left'}).shape,nut=specimen(true,{hand:'left'}).shape;
 const moved=bolt.clone().rotate(-45,[0,0,0],[0,0,1]).translate(0,0,.125);
 try{assert.ok(overlap(moved,nut)<1e-4);}finally{moved.delete();}
 assert.ok(overlap(bolt,specimen(true).shape)>.1,'opposite-hand negative control');
});

test('different pitch cannot falsely pass the mating test',()=>{
 assert.ok(overlap(specimen(false).shape,specimen(true,{pitch:.75}).shape)>.1);
});

test('M45 counterpart to the user shaft has a real matched internal/external fit',()=>{
 const bolt=specimen(false,{diameter:45,pitch:4.5,length:9}).shape;
 const nut=specimen(true,{diameter:45,pitch:4.5,length:9}).shape;
 assert.ok(overlap(bolt,nut)<.001);
});

test('Unified 1/4-20 basic-clearance profiles also mate rather than sharing the same groove phase',()=>{
 const args={diameter:6.35,pitch:1.27,length:3.81,standard:'Unified Screw Threads'};
 const bolt=specimen(false,args).shape,nut=specimen(true,args).shape;
 assert.ok(overlap(bolt,nut)<1e-4);
});
