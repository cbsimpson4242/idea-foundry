import assert from 'node:assert/strict';
import {before,test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {initializeKernel,evaluateDocument,createDocumentEvaluator} from '../src/kernel.js';
import {resolveFeatures} from '../src/document.js';
before(async()=>initializeKernel({wasmBinary:await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm')))}));
const box=(id='a',rest={})=>({id,type:'box',operation:'new',placement:{origin:'XY'},u:0,v:0,length:2,width:3,height:4,...rest});
const run=fs=>evaluateDocument(resolveFeatures(fs));
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-4,`${a} != ${b}`);
const bounds=(m,id)=>{let fs=m.faces.filter(f=>f.body===id);return {min:[0,1,2].map(i=>Math.min(...fs.map(f=>f.bounds.min[i]))),max:[0,1,2].map(i=>Math.max(...fs.map(f=>f.bounds.max[i])))};};
const sketch=(rest={})=>({id:'s',type:'sketch',placement:{origin:'XY'},points:[{id:'o',u:0,v:0},{id:'x',u:10,v:0},{id:'y',u:10,v:10},{id:'c',u:0,v:10}],entities:[{id:'l',kind:'line',a:'o',b:'x',construction:true},{id:'a',kind:'arc',c:'c',s:'x',e:'y',construction:true,ccw:true}],constraints:[],next:10,...rest});
const path=(rest={})=>({id:'p',type:'pattern',kind:'path',objectType:'bodies',objects:['a'],path:[{sketch:'s',entity:'l'}],count:3,spacing:4,...rest});
const circ=(axis,rest={})=>({id:'p',type:'pattern',kind:'circular',objectType:'bodies',objects:['a'],axis,count:4,angle:360,...rest});
test('sketch path keeps source offset, start percentage, extent and reverse',()=>{
 const s=sketch({entities:[{id:'l',kind:'line',a:'o',b:'x',construction:true}]});
 let m=run([box('a',{v:20}),s,path({startPercent:10})]);near(bounds(m,'p:2:a').min[0],8);near(bounds(m,'p:2:a').min[1],20);
 m=run([box(),s,path({reverse:true,mode:'extent',spacing:8})]);near(bounds(m,'p:2:a').min[0],-8);
 assert.throws(()=>run([box(),s,path({startOffset:5})]),/beyond.*path/);
});
test('exact arc/circle arc-length and path-following orientation, seam refusal',()=>{
 const s=sketch({points:[{id:'o',u:0,v:0}],entities:[{id:'c',kind:'circle',c:'o',r:10,construction:true}]});
 const p=path({path:[{sketch:'s',entity:'c'}],count:3,spacing:Math.PI*5,orientation:'path'});
 const m=run([box('a',{u:12}),s,p]);near(bounds(m,'p:1:a').min[0],-3);near(bounds(m,'p:1:a').min[1],12);near(bounds(m,'p:2:a').max[0],-12);
 assert.throws(()=>run([box(),s,{...p,count:5}]),/seam/);
 const arc=sketch({points:[{id:'o',u:0,v:0},{id:'x',u:10,v:0},{id:'y',u:0,v:10}],entities:[{id:'arc',kind:'arc',c:'o',s:'x',e:'y',ccw:true,construction:true}]});
 const q=path({path:[{sketch:'s',entity:'arc'}],count:2,spacing:Math.PI*5});const a=run([box('a',{u:12}),arc,q]);near(bounds(a,'p:1:a').min[0],2);near(bounds(a,'p:1:a').min[1],10);
});
test('connected line chains use outgoing tangent, disconnected chains refuse',()=>{
 const s=sketch({entities:[{id:'l',kind:'line',a:'o',b:'x',construction:true},{id:'l2',kind:'line',a:'x',b:'y',construction:true}]});
 const p=path({path:[{sketch:'s',entity:'l'},{sketch:'s',entity:'l2'}],spacing:10,orientation:'path'});const m=run([box(),s,p]);near(bounds(m,'p:1:a').min[0],7);near(bounds(m,'p:2:a').min[1],10);
 const bad=sketch({...s,entities:[...s.entities,{id:'l3',kind:'line',a:'c',b:'y',construction:true}]});assert.throws(()=>run([box(),bad,{...p,path:[p.path[0],{sketch:'s',entity:'l3'}]}]),/disconnected/);
});
test('tilted sketch line and circle resolve world references',()=>{
 const s=sketch({placement:{frame:{origin:[0,30,0],right:[1,0,0],up:[0,0,-1]}},points:[{id:'o',u:20,v:-40},{id:'x',u:30,v:-40}],entities:[{id:'l',kind:'line',a:'o',b:'x',construction:true},{id:'c',kind:'circle',c:'o',r:4,construction:true}]});
 const m=run([box('a',{u:22,v:30,lift:40}),s,circ({sketch:'s',entity:'c'}, {count:2})]);near(bounds(m,'p:1:a').max[0],18);near(bounds(m,'p:1:a').min[1],30);
 const line=run([box(),s,{id:'p',type:'pattern',kind:'rectangular',objectType:'bodies',objects:['a'],directions:[{reference:{sketch:'s',entity:'l'},count:2,spacing:7}]}]);near(bounds(line,'p:1,0:a').min[0],7);
});
test('selected body straight edges and circular rims resolve real path and axes',()=>{
 const cylinder={id:'c',type:'cylinder',operation:'new',placement:{origin:'XY'},u:20,v:30,diameter:10,height:10};const base=[box('a',{u:27,v:30}),cylinder];const mesh=run(base);const rim=mesh.edges.find(e=>e.body==='c'&&Math.abs(e.a[2]-10)<1e-5&&Math.abs(e.m[2]-10)<1e-5);assert.ok(rim);
 const ref={body:'c',edge:{a:rim.a,m:rim.m,b:rim.b}};const m=run([...base,circ(ref,{count:2})]);near(bounds(m,'p:1:a').max[0],13);near(bounds(m,'p:1:a').max[1],30);
 const p=path({path:[ref],spacing:Math.PI*2.5,count:2});const pm=run([...base,p]);near(pm.volume,mesh.volume+24);
 const edge=mesh.edges.find(e=>e.body==='a'&&Math.abs(e.a[0]-e.b[0])>1);assert.ok(edge);const em=run([...base,circ({body:'a',edge:{a:edge.a,m:edge.m,b:edge.b}},{count:2})]);near(em.volume,mesh.volume+24);
});
test('feature circular and path cuts repeat on stock without copying stock',()=>{
 const stock=box('stock',{u:-20,v:-20,length:40,width:40,height:5});const hole=box('hole',{operation:'cut',u:10,v:0,length:2,width:2,height:5});
 const m=run([stock,hole,circ({origin:'Z'},{objectType:'features',objects:['hole']})]);assert.equal(m.bodies.length,1);near(m.volume,7920);
 const s=sketch({entities:[{id:'l',kind:'line',a:'o',b:'x',construction:true}]});const p=path({objectType:'features',objects:['hole'],spacing:3});near(run([stock,hole,s,p]).volume,7940);
});
test('downstream Move Combine face Extrude and round consume pattern solids',()=>{
 const p={id:'p',type:'pattern',kind:'rectangular',objectType:'bodies',objects:['a'],directions:[{reference:{origin:'X'},count:2,spacing:2}]};const fs=[box(),p];
 const move={id:'m',type:'move',bodies:['p:1,0:a'],t:[0,20,0],r:[0,0,0],pivot:[0,0,0]};near(bounds(run([...fs,move]),'p:1,0:a').min[1],20);
 near(run([...fs,{id:'k',type:'combine',target:'a',tools:['p:1,0:a'],operation:'join',keep:false}]).volume,48);
 near(run([...fs,{id:'e',type:'extrude',body:'p:1,0:a',plane:{axis:'z',sign:1,offset:4},pivot:[3,1.5,4],distance:2,operation:'join'}]).volume,60);
 const mesh=run(fs);const edge=mesh.edges.find(e=>e.body==='p:1,0:a');assert.ok(edge);const rounded=run([...fs,{id:'r',type:'round',body:'p:1,0:a',edges:[edge],kind:'fillet',size:.2}]);assert.ok(rounded.volume<48);assert.ok(rounded.faces.some(f=>f.round==='r'));
});
test('grouped cuts and moved boolean operations retain tool semantics',()=>{
 const stock=box('stock',{length:50,width:20,height:5});const h=box('h',{operation:'cut',u:2,v:2,length:2,width:2,height:5});const h2=box('h2',{...h,id:'h2',u:2,v:6});const p={id:'p',type:'pattern',kind:'rectangular',objectType:'features',objects:['h','h2'],directions:[{reference:{origin:'X'},count:3,spacing:10}]};near(run([stock,h,h2,p]).volume,4880);
 const move={id:'mv',type:'move',bodies:['stock'],t:[0,30,0],r:[0,0,0],pivot:[0,0,0]};near(run([stock,h,move,{...p,objects:['h','mv']}]).volume,4940);
});
test('feature Combine and profile/face extrusion operations are transformable',()=>{
 const stock=box('stock',{length:40,width:10,height:5});const tool=box('tool',{u:2,v:2,length:2,width:2,height:5});const combine={id:'k',type:'combine',target:'stock',tools:['tool'],operation:'cut',keep:false};const p={id:'p',type:'pattern',kind:'rectangular',objectType:'features',objects:['k'],directions:[{reference:{origin:'X'},count:3,spacing:10}]};near(run([stock,tool,combine,p]).volume,1940);
 const face={id:'e',type:'extrude',body:'stock',plane:{axis:'z',sign:1,offset:5},pivot:[20,5,5],distance:1,operation:'join'};near(run([stock,face,{...p,objects:['e'],directions:[{reference:{origin:'Z'},count:2,spacing:1}]}]).volume,2800);
 const s=sketch({points:[{id:'o',u:2,v:2}],entities:[{id:'c',kind:'circle',c:'o',r:1,construction:false}]});const pe={id:'pe',type:'profile-extrude',sketch:'s',profiles:['c'],distance:5,operation:'cut'};
 // Profile keys are discovered using the same public profile engine as the UI.
 return import('../src/sketch-profiles.js').then(({profilesOf})=>{pe.profiles=[profilesOf(resolveFeatures([s])[0])[0].key];near(run([stock,s,pe,{...p,objects:['pe']}]).volume,2000-15*Math.PI);});
});
