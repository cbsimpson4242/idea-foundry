import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ADVICE_THRESHOLD_DEFAULTS,ADVICE_THRESHOLD_KEYS,adviceThresholds,adviceThresholdsText,rememberAdviceThresholds,rememberedAdviceThresholds} from '../src/design-advice-thresholds.js';
import {createRemembered} from '../src/remembered.js';
import {groupManufacturingAlerts} from '../src/manufacturing-regions.js';
const memoryStorage=()=>{const values=new Map();return {getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,String(value)),removeItem:key=>values.delete(key)};};
test('Design Advice starts from generic, editable thresholds that are valid',()=>{
 assert.deepEqual({...ADVICE_THRESHOLD_DEFAULTS},{nominalThickness:2,minThickness:1,maxThickness:3,maxVariationPct:25,minDraft:1,knifeGap:.5});
 assert.deepEqual(adviceThresholds(ADVICE_THRESHOLD_DEFAULTS),{...ADVICE_THRESHOLD_DEFAULTS});
 assert.equal(adviceThresholdsText(ADVICE_THRESHOLD_DEFAULTS),'Nominal 2 mm (1–3 mm) · variation ≤ 25% · draft ≥ 1° · knife gap 0.5 mm');
 assert.match(adviceThresholdsText({...ADVICE_THRESHOLD_DEFAULTS,knifeGap:0}),/knife gap off/);
});
test('invalid thresholds are refused with the field named',()=>{
 const input=ADVICE_THRESHOLD_DEFAULTS;
 assert.throws(()=>adviceThresholds({...input,minThickness:2.5}),/within/);
 assert.throws(()=>adviceThresholds({...input,nominalThickness:0}),/Nominal thickness must be greater than zero/);
 assert.throws(()=>adviceThresholds({...input,maxThickness:''}),/Maximum thickness/);
 assert.throws(()=>adviceThresholds({...input,maxVariationPct:-1}),/variation cannot be negative/);
 assert.throws(()=>adviceThresholds({...input,minDraft:91}),/90/);
 assert.throws(()=>adviceThresholds({...input,knifeGap:NaN}),/Knife-edge gap/);
 assert.equal(adviceThresholds({...input,maxVariationPct:0,minDraft:0,knifeGap:0}).minDraft,0);
 assert.equal(adviceThresholds({...input,nominalThickness:'2.5',maxThickness:'4'}).nominalThickness,2.5,'typed text reads as numbers');
});
test('the last thresholds used are remembered in this browser and an unusable set falls back to the starting values',()=>{
 const remembered=createRemembered({storage:memoryStorage()});
 assert.deepEqual(rememberedAdviceThresholds(remembered),{...ADVICE_THRESHOLD_DEFAULTS},'first time: starting values');
 const used={nominalThickness:2.5,minThickness:1.5,maxThickness:4,maxVariationPct:30,minDraft:2,knifeGap:0};
 rememberAdviceThresholds(remembered,used);
 assert.deepEqual(rememberedAdviceThresholds(remembered),used);
 remembered.set('advice.minThickness',9);
 assert.deepEqual(rememberedAdviceThresholds(remembered),{...ADVICE_THRESHOLD_DEFAULTS},'a stored set that is no longer valid is not used');
 assert.deepEqual(rememberedAdviceThresholds(null),{...ADVICE_THRESHOLD_DEFAULTS},'no storage at all');
 assert.deepEqual(ADVICE_THRESHOLD_KEYS,['nominalThickness','minThickness','maxThickness','maxVariationPct','minDraft','knifeGap']);
});
test('adjacent failed samples form connected alert regions instead of duplicate per-point alerts',()=>{
 const packets=[{body:'a',face:0,triangles:new Uint32Array([0,1,2,1,2,3,4,5,6])}];
 const alerts=[0,1,3,4,5].map(sample=>({id:String(sample),type:'thickness',subtype:'tooThin',ref:{body:'a',face:0,sample},value:sample===1?.5:.8}));
 const grouped=groupManufacturingAlerts(alerts,packets);
 assert.equal(grouped.length,2);assert.deepEqual(grouped.map(a=>a.sampleCount).sort(),[2,3]);assert.equal(grouped.find(a=>a.samples.includes(1)).value,.5);
 assert.equal(grouped.find(a=>a.samples.includes(1)).id,groupManufacturingAlerts([...alerts].reverse(),packets).find(a=>a.samples.includes(1)).id,'sorting preserves region identity');
});
