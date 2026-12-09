import {test} from 'node:test';
import assert from 'node:assert/strict';
import {plasticRule,createPlasticRuleStore} from '../src/plastic-rules.js';
import {groupManufacturingAlerts} from '../src/manufacturing-regions.js';
const input={name:'Example user rule',material:'User material',nominalThickness:2,minThickness:1,maxThickness:3,maxVariationPct:20,minDraft:1,knifeGap:.5};
test('plastic rules preserve explicit physical criteria and assignments across a library round trip',()=>{
 const a=createPlasticRuleStore(),one=a.create(input),two=a.create({...input,name:'Strict',maxThickness:2.5,density:1.1});
 a.assign('root',two.id);const data=a.export(),b=createPlasticRuleStore();b.import(data);
 assert.equal(b.resolve('root').maxThickness,2.5);assert.equal(b.resolve('root').density,1.1);assert.equal(b.resolve('root').densityUnits,'g/cm³');
 assert.equal(b.resolve('unassigned').id,one.id);b.edit(two.id,{...input,name:'Revised',maxThickness:2.4});assert.equal(b.resolve('root').maxThickness,2.4);
 b.remove(one.id);const next=b.create(input);assert.notEqual(next.id,two.id,'restoring and deleting rules cannot overwrite an assigned rule');
});
test('invalid rule imports are atomic and invalid physical ranges are refused',()=>{
 const store=createPlasticRuleStore(),one=store.create(input),before=store.export();
 assert.throws(()=>store.import({...before,defaultId:'missing'}),/missing/);assert.deepEqual(store.export(),before);
 assert.throws(()=>plasticRule({...input,minThickness:2.5}),/within/);
 assert.throws(()=>plasticRule({...input,density:-1}),/greater/);
 assert.throws(()=>plasticRule({...input,minDraft:91}),/90/);
 assert.equal(plasticRule({...input,maxVariationPct:0,minDraft:0,knifeGap:0}).minDraft,0);
 assert.equal(store.get(one.id).name,input.name);
});
test('adjacent failed samples form connected alert regions instead of duplicate per-point alerts',()=>{
 const packets=[{body:'a',face:0,triangles:new Uint32Array([0,1,2,1,2,3,4,5,6])}];
 const alerts=[0,1,3,4,5].map(sample=>({id:String(sample),type:'thickness',subtype:'tooThin',ref:{body:'a',face:0,sample},value:sample===1?.5:.8}));
 const grouped=groupManufacturingAlerts(alerts,packets);
 assert.equal(grouped.length,2);assert.deepEqual(grouped.map(a=>a.sampleCount).sort(),[2,3]);assert.equal(grouped.find(a=>a.samples.includes(1)).value,.5);
 assert.equal(grouped.find(a=>a.samples.includes(1)).id,groupManufacturingAlerts([...alerts].reverse(),packets).find(a=>a.samples.includes(1)).id,'sorting preserves region identity');
});
