import {test} from 'node:test';
import assert from 'node:assert/strict';
import {manufacturingDefaults,validateManufacturing,manufacturingNumber,draftLegendTicks,manufacturingResultText,manufacturingDirection,manufacturingQuery} from '../src/manufacturing-ui.js';
import {parseRuleLibrary,ruleFromFields} from '../src/plastic-rules-ui.js';
import {manufacturingColor,advicePacket} from '../src/manufacturing-display.js';
test('manufacturing directions resolve actual axes, face/edge vectors and construction normals with Flip',()=>{
 assert.deepEqual(manufacturingDirection([{kind:'axis',axis:'x',role:'direction'}],true),[-1,0,0]);
 assert.deepEqual(manufacturingDirection([{kind:'edge',vector:[0,4,0],role:'direction'}]),[0,1,0]);
 assert.deepEqual(manufacturingDirection([{kind:'construction',plane:'XY',role:'direction'}]),[0,0,1]);
 const item={command:'accessibility',refs:[{kind:'body',id:'target'},{kind:'face',body:'direction-owner',vector:[0,0,1],role:'direction'}],params:manufacturingDefaults('accessibility')};
 assert.deepEqual(manufacturingQuery(item,{occluders:['target','blocker']}).bodies,['target']);
 assert.deepEqual(manufacturingQuery(item,{occluders:['target','blocker']}).occluders,['target','blocker']);
});
test('manufacturing controls reject invalid bounds and Advice requires an explicit rule and one body',()=>{
 assert.throws(()=>validateManufacturing('draft',{...manufacturingDefaults('draft'),start:10,stop:5}),/below/);
 assert.throws(()=>validateManufacturing('draft',{...manufacturingDefaults('draft'),tolerance:true,toleranceStart:-91}),/90/);
 assert.throws(()=>validateManufacturing('minimumRadius',{...manufacturingDefaults('minimumRadius'),minimumRadius:11}),/exceed/);
 assert.throws(()=>manufacturingQuery({command:'designAdvice',refs:[{kind:'body',id:'a'}],params:manufacturingDefaults('designAdvice')}),/Plastic Rule/);
});
test('Plastic Rule UI refuses blank thresholds and validates a portable library before mutation',()=>{
 const fields={name:'Explicit',material:'Chosen plastic',nominalThickness:'2',minThickness:'1',maxThickness:'3',maxVariationPct:'20',minDraft:'2',knifeGap:'.5',density:''};
 const rule=ruleFromFields(fields);assert.equal(rule.density,null);
 assert.throws(()=>ruleFromFields({...fields,material:''}),/material/);
 assert.throws(()=>ruleFromFields({...fields,minDraft:''}),/explicitly/);
 const library={rules:[rule],defaultId:rule.id,assignments:[['root',rule.id]]};assert.equal(parseRuleLibrary(JSON.stringify(library)).rules.length,1);
 for(const bad of [{},{...library,rules:[{...rule,density:true}]},{...library,rules:[{...rule,density:[1]}]},{...library,defaultId:null},{...library,rules:[{...rule,material:''}]},{...library,defaultId:0},{...library,rules:[{...rule,density:1,densityUnits:'kg/m³'}]}, {...library,assignments:[['root','missing']]},{...library,rules:[rule,rule]}, {...library,assignments:[['root',rule.id],['root',rule.id]]}])assert.throws(()=>parseRuleLibrary(bad));
});
test('manufacturing colors preserve unknowns and flat/convex samples never become zero-radius alerts',()=>{
 const p={valid:[1,1,0],values:[0,1,0],applicable:[0,1,0]};
 assert.notDeepEqual(manufacturingColor('accessibility',p,0,{}),manufacturingColor('accessibility',p,1,{}));
 assert.deepEqual(manufacturingColor('minimumRadius',p,2,manufacturingDefaults('minimumRadius')),[.28,.28,.28]);
 assert.notDeepEqual(manufacturingColor('minimumRadius',p,0,{minimumRadius:2,maximumToolRadius:10}),manufacturingColor('minimumRadius',p,1,{minimumRadius:2,maximumToolRadius:10}));
});
test('Advice isolate uses actual alert samples and ignores affect alert coloring without changing geometry',()=>{
 const p={body:'a',face:0,valid:[1,1,1,1],thicknessValid:[1,1,0,1],thickness:[1,3,0,2],triangles:[0,1,2,1,2,3]};
 const a={id:'thin',type:'thickness',subtype:'tooThin',ref:{body:'a',face:0,sample:0},samples:[0]};
 const review={result:{alerts:[a],sampling:{minimumThickness:1,maximumThickness:3}},tab:'thickness',alertsOnly:true,filters:{tooThin:true},ignored:new Set(),selected:'thin',isolate:true};
 assert.deepEqual(advicePacket(p,review).triangles,[0,1,2]);
 review.isolate=false;review.selected=null;const active=advicePacket(p,review).colors;review.ignored.add('thin');assert.notDeepEqual(advicePacket(p,review).colors,active);
 assert.deepEqual(p.triangles,[0,1,2,1,2,3]);
});

test('asymmetric draft legends show actual gradient ticks and blank zero-allowed inputs remain invalid',()=>{
 assert.deepEqual(draftLegendTicks({start:10,stop:20}),[10,15,20]);
 const html=manufacturingResultText('draft',{packets:[]},{start:10,stop:20});
 assert.match(html,/10.00°/);assert.match(html,/15.00°/);assert.match(html,/20.00°/);assert.doesNotMatch(html,/Negative draft|Positive draft/);
 for(const text of ['', ' ', 'NaN'])assert.throws(()=>manufacturingNumber(text),/finite number/);
 assert.equal(manufacturingNumber('0'),0);
});
