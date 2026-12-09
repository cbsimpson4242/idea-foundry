
import {test} from 'node:test';import assert from 'node:assert/strict';
import {createEditor} from '../src/editor.js';
import {setStateFreezing,stateFreezing} from '../src/immutable.js';
const box=length=>({type:'box',operation:'new',placement:{origin:'XY'},u:0,v:0,length,width:10,height:10});
function fake(){const calls=[];let fail=false;return {calls,get fail(){return fail;},set fail(v){fail=v;},cancel(){},async evaluate(features){calls.push(structuredClone(features));if(fail)throw new Error('Geometry refused');return {features:features.map(f=>f.id),volume:features.reduce((n,f)=>n+f.length*f.width*f.height,0)};}};}
async function add(editor,length,options){assert.equal(editor.begin(box(length)),true);return editor.apply(editor.state.draft,options);}
test('component metadata shares global Undo/Redo without rebuilding unchanged geometry',async(t)=>{
 const was=stateFreezing();setStateFreezing(true);t.after(()=>setStateFreezing(was));
 const kernel=fake(),editor=createEditor(kernel);assert.equal(await add(editor,10),true);assert.equal(kernel.calls.length,1);
 assert.equal(editor.setMetadata({assembly:{components:['root','bracket']}}),true);assert.equal(kernel.calls.length,1);assert.equal(editor.state.features.length,1);
 // The state is the editor's own immutable data (editor.js): with freezing on, changing what was read throws and history is intact.
 const external=editor.state.metadata;assert.throws(()=>external.assembly.components.push('tampered'),TypeError);assert.equal(editor.state.metadata.assembly.components.length,2);
 await editor.undo();assert.deepEqual(editor.state.metadata,{});assert.equal(editor.state.features.length,1);assert.equal(kernel.calls.length,1);
 await editor.redo();assert.deepEqual(editor.state.metadata.assembly.components,['root','bracket']);assert.equal(kernel.calls.length,1);
});
test('new geometry and component ownership commit and Undo as one transaction',async()=>{
 const kernel=fake(),editor=createEditor(kernel);await add(editor,10);editor.setMetadata({owners:[]});const before=editor.state;
 assert.equal(await add(editor,20,{metadata:{owners:[{body:'f2',component:'insert'}]}}),true);
 assert.equal(editor.state.features.length,2);assert.equal(editor.state.metadata.owners[0].body,'f2');
 await editor.undo();assert.deepEqual(editor.state.features,before.features);assert.deepEqual(editor.state.metadata,before.metadata);
 await editor.redo();assert.equal(editor.state.features.length,2);assert.equal(editor.state.metadata.owners[0].component,'insert');
});
test('geometry refusal cannot partially apply metadata or prune accepted history',async()=>{
 const kernel=fake(),editor=createEditor(kernel);await add(editor,10);editor.setMetadata({component:'accepted'});const before=editor.state;
 kernel.fail=true;assert.equal(await add(editor,20,{metadata:{component:'must-not-commit'}}),false);
 assert.deepEqual(editor.state.features,before.features);assert.deepEqual(editor.state.metadata,before.metadata);assert.match(editor.state.error,/Geometry refused/);
 editor.cancel();kernel.fail=false;await editor.undo();assert.deepEqual(editor.state.metadata,{});
});
test('metadata history branches together with geometry history and rejects invalid data atomically',async()=>{
 const kernel=fake(),editor=createEditor(kernel);await add(editor,10);editor.setMetadata({name:'A'});editor.setMetadata({name:'B'});await editor.undo();editor.setMetadata({name:'C'});
 assert.equal(editor.state.canRedo,false);assert.equal(editor.setMetadata({name:'C'}),false);
 const before=editor.state.metadata;assert.equal(editor.setMetadata({density:NaN}),false);assert.deepEqual(editor.state.metadata,before);
 const cycle={};cycle.self=cycle;assert.equal(editor.setMetadata(cycle),false);assert.deepEqual(editor.state.metadata,before);
 await editor.undo();assert.deepEqual(editor.state.metadata,{name:'A'});
});
test('draft and pending modeling sessions exclude independent organization edits',async()=>{
 const kernel=fake(),editor=createEditor(kernel);await add(editor,10);editor.begin(box(20));assert.equal(editor.setMetadata({bad:true}),false);assert.deepEqual(editor.state.metadata,{});editor.cancel();
});
