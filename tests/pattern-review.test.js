import assert from 'node:assert/strict';
import {before,test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {initializeKernel,evaluateDocument,createDocumentEvaluator} from '../src/kernel.js';
import {resolveFeatures} from '../src/document.js';
import {patternTransforms,validatePattern} from '../src/pattern.js';
import {createSketchDraft} from '../src/sketch-draft.js';
import {emptySketch,coordinates} from '../src/sketch-model.js';
import {validateSketch} from '../src/sketch-solver.js';
import {synchronizeSketchPatterns} from '../src/sketch-patterns.js';
before(async()=>initializeKernel({wasmBinary:await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm')))}));
const box=(id='a',rest={})=>({id,type:'box',operation:'new',placement:{origin:'XY'},u:0,v:0,length:2,width:3,height:4,...rest});
const rect=(rest={})=>({id:'p',type:'pattern',kind:'rectangular',objectType:'bodies',objects:['a'],directions:[{reference:{origin:'X'},count:3,spacing:10}],...rest});
const run=fs=>evaluateDocument(resolveFeatures(fs));
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} != ${b}`);
const context={axis:r=>({point:[0,0,0],direction:r.origin==='X'?[1,0,0]:[0,1,0]})};
const circleDraft=()=>{const d=createSketchDraft(emptySketch({origin:'XY'}));d.draw('circle',[[5,2],[6,2]]);const source=d.sketch.entities[0];assert.equal(d.pattern({kind:'rectangular',entities:[source.id],directions:[{vector:[1,0],count:3,distance:10}]}).ok,true);return d;};
test('each rectangular direction independently overrides distribution, mode and signed extent',()=>{
 const p=rect({mode:'spacing',distribution:'symmetric',directions:[{reference:{origin:'X'},count:3,spacing:-20,mode:'extent',distribution:'one-direction'},{reference:{origin:'Y'},count:3,spacing:12,mode:'extent',distribution:'symmetric'}]});
 const ts=patternTransforms(p,context);assert.deepEqual(ts.find(t=>t.key==='2,2').translation,[-20,-6,0]);
 const m=run([box(),p]);near(m.volume,216);assert.equal(m.bodies.length,9);
 // Omitted per-direction values retain the established global fallback.
 const legacy=patternTransforms(rect({distribution:'symmetric'}),context);assert.deepEqual(legacy.map(t=>t.translation[0]),[0,10,-10]);
 const cache=createDocumentEvaluator();try{for(const distribution of ['one-direction','symmetric','one-direction']){const fs=[box(),{...p,directions:[{...p.directions[0],distribution},p.directions[1]]}];assert.deepEqual(cache.evaluate(resolveFeatures(fs)),run(fs));}}finally{cache.dispose();}
});
test('invalid per-direction distribution is refused instead of silently ignored',()=>{
 for(const distribution of ['invalid',null,true])assert.throws(()=>validatePattern(rect({directions:[{reference:{origin:'X'},count:3,spacing:10,distribution}]})),/distribution/);
});
test('reverse applies to an already oriented connected path, not raw edge orientation',()=>{
 const s={id:'s',type:'sketch',placement:{origin:'XY'},points:[{id:'p0',u:0,v:0},{id:'p1',u:10,v:0},{id:'p2',u:20,v:0}],entities:[{id:'l1',kind:'line',a:'p0',b:'p1',construction:true},{id:'l2',kind:'line',a:'p2',b:'p1',construction:true}],constraints:[],next:10};
 const p={id:'p',type:'pattern',kind:'path',objectType:'bodies',objects:['a'],path:[{sketch:'s',entity:'l1'},{sketch:'s',entity:'l2'}],count:3,spacing:5,reverse:true};
 const m=run([box(),s,p]);near(m.volume,72);const t=m.patterns[0].instances.find(i=>i.key==='2');assert.deepEqual(t.translation,[-10,0,0]);
});
test('malformed noncanonical recipe transforms are refused even when stale copies match them',()=>{
 const d=circleDraft(),bad=d.sketch;bad.patterns[0].directions[0].vector=[2,0];synchronizeSketchPatterns(bad);
 assert.throws(()=>validateSketch(bad),/normalized|canonical/);
});
test('retired second-direction slots survive reduction and regrowth with stable IDs',()=>{
 const d=circleDraft(),id=d.sketch.patterns[0].id;
 const one=d.sketch.patterns[0].directions;
 const two=[one[0],{vector:[0,1],count:2,distance:7}];
 assert.equal(d.updatePattern(id,{directions:two}).ok,true);
 const ids=structuredClone(d.sketch.patterns[0].instances.find(i=>i.key==='1,1'));
 assert.equal(d.updatePattern(id,{directions:one}).ok,true);validateSketch(d.sketch);
 assert.equal(d.updatePattern(id,{directions:two}).ok,true);
 assert.deepEqual(d.sketch.patterns[0].instances.find(i=>i.key==='1,1').points,ids.points);
});
test('Combine feature patterns never select unrelated bodies by a shared id prefix',()=>{
 const stock=box('stock',{length:40,width:10,height:5}),other=box('stock.unrelated',{u:12,v:2,length:2,width:2,height:5}),tool=box('tool',{u:2,v:2,length:2,width:2,height:5});
 const combine={id:'k',type:'combine',target:'stock',tools:['tool'],operation:'cut',keep:false};const p=rect({objectType:'features',objects:['k'],directions:[{reference:{origin:'X'},count:2,spacing:10}]});
 const m=run([stock,other,tool,combine,p]);near(m.bodies.find(b=>b.id==='stock.unrelated')?.volume,20);near(m.volume,1980);
});
test('downstream cuts on copied bodies allocate unique split ids and retain both originals',()=>{
 const fs=[box('a',{length:10,width:2,height:2}),rect({directions:[{reference:{origin:'Y'},count:2,spacing:10}]}),box('p:1,0:a.2',{u:30,width:2,length:2,height:2}),box('split',{operation:'cut',u:4,v:10,length:2,width:2,height:2})];
 const m=run(fs);assert.equal(new Set(m.bodies.map(b=>b.id)).size,m.bodies.length);near(m.bodies.find(b=>b.id==='p:1,0:a.2').volume,8);near(m.volume,80);
});

test('source reference repair is explicit, atomic and identical on fresh/cached replay',()=>{
 const a=box(),base=run([a]),edge=base.edges.find(e=>e.a[0]!==e.b[0]);assert.ok(edge);
 const ref=e=>({body:'a',edge:{a:e.a,m:e.m,b:e.b}});
 const p=rect({directions:[{reference:ref(edge),count:3,spacing:10}]});
 const cache=createDocumentEvaluator();try{
  const accepted=cache.evaluate(resolveFeatures([a,p]));
  const edited={...a,length:4};assert.throws(()=>cache.evaluate(resolveFeatures([edited,p])),/edge no longer exists/);
  assert.deepEqual(cache.evaluate(resolveFeatures([a,p])),accepted);
  const changed=run([edited]).edges.find(e=>e.a[0]!==e.b[0]);assert.ok(changed);
  const repaired={...p,directions:[{...p.directions[0],reference:ref(changed)}]};
  assert.deepEqual(cache.evaluate(resolveFeatures([edited,repaired])),run([edited,repaired]));
 }finally{cache.dispose();}
});
test('Combine repeated cuts follow actual split descendants, never unrelated numeric-suffix bodies',()=>{
 const fs=[box('stock',{length:40,width:2,height:2}),box('stock.2',{u:50,length:2,width:2,height:2}),box('tool',{u:9,length:2,width:2,height:2}),{id:'k',type:'combine',target:'stock',tools:['tool'],operation:'cut',keep:false},rect({objectType:'features',objects:['k'],directions:[{reference:{origin:'X'},count:3,spacing:10}]})];
 const m=run(fs);near(m.volume,144);near(m.bodies.find(b=>b.id==='stock.2').volume,8);assert.equal(new Set(m.bodies.map(b=>b.id)).size,m.bodies.length);
 const cache=createDocumentEvaluator();try{cache.evaluate(resolveFeatures(fs.slice(0,4)));assert.deepEqual(cache.evaluate(resolveFeatures(fs)),m);}finally{cache.dispose();}
});
test('solid/sketch symmetric quantity and extent differences are explicit legacy characterization, not parity',()=>{
 for(const count of [4,5]){
  const t=patternTransforms(rect({distribution:'symmetric',mode:'extent',directions:[{reference:{origin:'X'},count,spacing:24}]}),context);
  assert.equal(t.length,count);near(Math.max(...t.map(i=>i.translation[0]))-Math.min(...t.map(i=>i.translation[0])),24);
  if(count===4)assert.notEqual(Math.max(...t.map(i=>i.translation[0])),-Math.min(...t.map(i=>i.translation[0])));
  const d=createSketchDraft(emptySketch({origin:'XY'}));d.draw('circle',[[0,2],[1,2]]);
  const e=d.sketch.entities[0],out=d.pattern({kind:'rectangular',entities:[e.id],directions:[{vector:[1,0],count,distance:24,mode:'extent',symmetric:true}]});assert.equal(out.ok,true,out.error);
  assert.equal(d.sketch.entities.length,2*count-1);const xs=d.sketch.points.map(p=>p.u);near(Math.min(...xs),-24);near(Math.max(...xs),24);
 }
});
test('malformed/stale sketch records fail validation and draft edits leave accepted state unchanged',()=>{
 const d=circleDraft(),good=d.sketch;
 const mutations=[s=>s.patterns[0].instances[0].active=false,s=>delete s.patterns[0].instances[0].points,s=>s.patterns[0].instances.push(structuredClone(s.patterns[0].instances[0])),s=>s.patterns[0].instances[0].points[Object.keys(s.patterns[0].instances[0].points)[0]]='gone',s=>s.patterns[0].glyph.point=[99,99],s=>s.points.find(p=>p.id===Object.values(s.patterns[0].instances[0].points)[0]).u+=1];
 for(const mutate of mutations){const bad=structuredClone(good);mutate(bad);assert.throws(()=>validateSketch(bad));}
 for(const changes of [{directions:[{vector:[0,0],count:3,distance:10}]},{suppressed:['0,0']},{directions:[{vector:[1,0],count:3,distance:0}]}]){assert.equal(d.updatePattern(good.patterns[0].id,changes).ok,false);assert.deepEqual(d.sketch,good);}
});

test('Intersect feature patterns retain target lineage for secondary pieces across later instances',()=>{
 const fs=[box('stock',{length:40,width:2,height:2}),box('left',{length:15,width:2,height:2}),box('right',{u:20,length:20,width:2,height:2}),{id:'k',type:'combine',target:'stock',tools:['left','right'],operation:'intersect',keep:false},rect({objectType:'features',objects:['k'],directions:[{reference:{origin:'X'},count:3,spacing:10}]})];
 const m=run(fs);near(m.volume,40);assert.equal(m.bodies.length,2);
 const cache=createDocumentEvaluator();try{cache.evaluate(resolveFeatures(fs.slice(0,4)));assert.deepEqual(cache.evaluate(resolveFeatures(fs)),m);}finally{cache.dispose();}
});
