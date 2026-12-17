
import assert from 'node:assert/strict';
import test from 'node:test';
import {createEditor} from '../src/editor.js';
import {deletionImpact,timelinePlan} from '../src/timeline.js';
const seed=()=>({type:'box',operation:'new',placement:{origin:'XY'},u:0,v:0,length:10,width:10,height:10});
function setup(){let calls=0;return {get calls(){return calls;},kernel:{cancel(){},async evaluate(features){calls++;return {volume:1000*features.length,bodies:features.map(f=>({id:f.id,volume:1000}))};}}};}
async function add(editor,metadata){editor.begin(seed());assert.equal(await editor.apply(editor.state.draft,metadata?{metadata}:{}),true);}
test('component metadata and marker navigation share history without rebuilding identical geometry',async()=>{
 const fake=setup(),editor=createEditor(fake.kernel);await add(editor);await add(editor);await editor.setTimelinePosition(1);const calls=fake.calls;
 editor.setMetadata({assembly:{owners:[{body:'f1',component:'part'}]}});
 assert.equal(fake.calls,calls);assert.equal(editor.state.timelinePosition,1);assert.equal(editor.state.activeFeatures.length,1);
 await editor.undo();assert.deepEqual(editor.state.metadata,{});assert.equal(editor.state.timelinePosition,1);assert.equal(fake.calls,calls);
 await editor.redo();assert.equal(editor.state.metadata.assembly.owners[0].component,'part');assert.equal(fake.calls,calls);
 await editor.setTimelinePosition(2);await editor.undo();assert.equal(editor.state.timelinePosition,1);assert.equal(editor.state.mesh.volume,1000);assert.deepEqual(editor.state.metadata,{});
});
test('inserting geometry at a rolled-back marker commits component ownership atomically and preserves future steps',async()=>{
 const fake=setup(),editor=createEditor(fake.kernel);await add(editor);await add(editor);await editor.setTimelinePosition(1);
 editor.begin(seed());const id=editor.state.draft.id;assert.equal(id,'f3');
 assert.equal(await editor.apply(editor.state.draft,{metadata:{assembly:{owners:[{body:id,component:'part'}]}}}),true);
 assert.deepEqual(editor.state.features.map(f=>f.id),['f1','f3','f2']);assert.equal(editor.state.timelinePosition,2);
 await editor.undo();assert.deepEqual(editor.state.features.map(f=>f.id),['f1','f2']);assert.deepEqual(editor.state.metadata,{});assert.equal(editor.state.timelinePosition,1);
 await editor.redo();assert.equal(editor.state.metadata.assembly.owners[0].body,id);assert.equal(editor.state.timelinePosition,2);
});
test('library replacement targets participate in timeline source and downstream modification dependencies',()=>{
 const box={...seed(),id:'f1'},replace={id:'f2',type:'import',name:'Replacement',geometry:['serialized geometry'],targets:['f1']},move={id:'f3',type:'move',bodies:['f1'],t:[1,0,0],r:[0,0,0],pivot:[0,0,0]};
 assert.deepEqual(deletionImpact([box,replace,move],0).dependents.map(d=>d.feature.id),['f2','f3']);
 assert.deepEqual(deletionImpact([box,replace,move],1).dependents.map(d=>d.feature.id),['f3']);
 const plan=timelinePlan([{...box,timelineSuppressed:true},replace,move],3);
 assert.deepEqual(plan.states.map(s=>s.status),['suppressed','error','error']);
});
test('an imported asset can be renamed but its name can never be cleared',async()=>{
 const fake=setup(),editor=createEditor(fake.kernel);
 editor.begin({type:'fastener',name:'Custom washer',spec:{kind:'washer',diameter:6,height:1,outerDiameter:12,boreDiameter:6.4}});
 assert.equal(await editor.apply(editor.state.draft),true);
 assert.equal(await editor.renameFeature(0,''),false);assert.equal(editor.state.features[0].name,'Custom washer');assert.match(editor.state.error,/needs a name/);assert.equal(editor.state.featureStates[0].status,'active');
 const before=fake.calls;
 assert.equal(await editor.renameFeature(0,'  Shim '),true);assert.equal(editor.state.features[0].name,'Shim');assert.equal(editor.state.featureStates[0].status,'active');
 assert.equal(fake.calls,before+1,'asset names also name the bodies');
 await editor.undo();assert.equal(editor.state.features[0].name,'Custom washer');
 await add(editor);assert.equal(await editor.renameFeature(1,'Base'),true);assert.equal(await editor.renameFeature(1,''),true);assert.equal('name' in editor.state.features[1],false,'primitive names stay optional');
});
