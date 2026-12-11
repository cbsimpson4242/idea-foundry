
import test from 'node:test';import assert from 'node:assert/strict';
import {emptyAssembly,validateAssembly,applyAssemblyAction,componentForBody,componentBodies,visibleBodyIds,componentColor,isBodyHidden} from '../src/components.js';
const bodies=['a','b','c'],act=(s,a)=>applyAssemblyAction(s,a,{bodyIds:bodies});
test('nested components own original bodies exactly once and retain absent references',()=>{
 let s=act(emptyAssembly(),{type:'create',id:'part',name:'Part'});s=act(s,{type:'create',id:'insert',parent:'part',name:'Insert'});
 s=act(s,{type:'assign',component:'part',bodies:['a']});s=act(s,{type:'assign',component:'insert',bodies:['b']});
 assert.deepEqual(componentBodies(s,'part',bodies),['a','b']);assert.deepEqual(componentBodies(s,'part',bodies,{nested:false}),['a']);assert.equal(componentForBody(s,'c').id,'root');
 assert.deepEqual(componentBodies(s,'part',['c']),[]);assert.equal(componentForBody(s,'b').id,'insert');
 const moved=act(s,{type:'assign',component:'part',bodies:['b']});assert.equal(moved.owners.filter(o=>o.body==='b').length,1);assert.equal(componentForBody(s,'b').id,'insert');
});
test('cyclic hierarchy, duplicated ownership and missing parents fail without mutating the source',()=>{
 let s=act(emptyAssembly(),{type:'create',id:'part',name:'Part'});s=act(s,{type:'create',id:'insert',parent:'part',name:'Insert'});const before=structuredClone(s);
 assert.throws(()=>act(s,{type:'reparent',component:'part',parent:'insert'}),/cycle/);assert.deepEqual(s,before);
 assert.throws(()=>validateAssembly({...s,owners:[{body:'a',component:'part'},{body:'a',component:'insert'}]}),/only one/);
 assert.throws(()=>act(s,{type:'create',parent:'gone',name:'Missing'}),/missing/);
});
test('component visibility inherits and cycling a color preserves names and ownership',()=>{
 let s=act(emptyAssembly(),{type:'create',id:'part',name:'Part'});s=act(s,{type:'create',id:'insert',parent:'part',name:'Insert'});s=act(s,{type:'assign',component:'insert',bodies:['b']});
 const old=componentColor(s,'insert');s=act(s,{type:'rename',component:'insert',name:'Renamed'});assert.equal(componentColor(s,'insert'),old);
 const colored=act(s,{type:'cycleColor',component:'insert'});assert.notEqual(componentColor(colored,'insert'),old);assert.deepEqual(colored.owners,s.owners);
 s=act(s,{type:'visibility',component:'part',hidden:true});assert.deepEqual(visibleBodyIds(s,bodies),['a','c']);
 s=act(s,{type:'visibility',component:'root',hidden:true});assert.deepEqual(visibleBodyIds(s,bodies),[]);
});
test('removing an assembly node reparents live bodies and children without deleting geometry',()=>{
 let s=act(emptyAssembly(),{type:'create',id:'part',name:'Part'});s=act(s,{type:'create',id:'insert',parent:'part',name:'Insert'});s=act(s,{type:'assign',component:'part',bodies:['a']});
 const next=act(s,{type:'remove',component:'part'});assert.equal(componentForBody(next,'a').id,'root');assert.equal(next.components.find(c=>c.id==='insert').parent,'root');assert.equal(componentForBody(s,'a').id,'part');
 assert.throws(()=>act(s,{type:'remove',component:'root'}),/root/);
});
test('a plasticRule saved by an older version is ignored, and the action is gone',()=>{
 const old={version:1,components:[{id:'root',name:'Root',parent:null,hidden:false,color:null,plasticRule:'plastic-rule-1'},{id:'part',name:'Part',parent:'root',hidden:false,color:null,plasticRule:'plastic-rule-2'}],owners:[{body:'a',component:'part'}]};
 const read=validateAssembly(old);
 assert.ok(read.components.every(c=>!Object.hasOwn(c,'plasticRule')),'the field is dropped');
 assert.equal(componentForBody(read,'a').id,'part');
 assert.ok(validateAssembly({...old,components:old.components.map(c=>({...c,plasticRule:42}))}),'whatever it held');
 assert.ok(!Object.hasOwn(emptyAssembly().components[0],'plasticRule'));
 assert.throws(()=>act(emptyAssembly(),{type:'plasticRule',component:'root',rule:'x'}),/Unknown component action/);
});
test('bodies hide and show themselves independently of their component, and an empty list leaves the document as before',()=>{
 let s=act(emptyAssembly(),{type:'create',id:'part',name:'Part'});s=act(s,{type:'assign',component:'part',bodies:['b']});
 s=act(s,{type:'bodyVisibility',bodies:['a','b'],hidden:true});assert.deepEqual(visibleBodyIds(s,bodies),['c']);assert.equal(isBodyHidden(s,'a'),true);
 assert.deepEqual(validateAssembly(structuredClone(s)),s,'hidden bodies survive a save and reload');
 s=act(s,{type:'bodyVisibility',bodies:['a'],hidden:false});assert.deepEqual(visibleBodyIds(s,bodies),['a','c']);
 // Showing the component does not show a body that is hidden itself; hiding the component hides its shown bodies too.
 s=act(s,{type:'visibility',component:'part',hidden:true});s=act(s,{type:'visibility',component:'part',hidden:false});assert.deepEqual(visibleBodyIds(s,bodies),['a','c']);
 s=act(s,{type:'bodyVisibility',bodies:['b'],hidden:false});assert.deepEqual(visibleBodyIds(s,bodies),bodies);
 assert.equal('hiddenBodies' in s,false,'no hidden bodies leaves no field');
 assert.deepEqual(validateAssembly(emptyAssembly()),emptyAssembly());
 s=act(s,{type:'bodyVisibility',bodies:['a','c'],hidden:true});s=act(s,{type:'bodyVisibility',bodies:['a'],hidden:true});assert.deepEqual(s.hiddenBodies,['c','a'],'hiding twice lists a body once');
 // A body that rolled back keeps its hidden state; Show All clears every body, present or not.
 assert.deepEqual(visibleBodyIds(s,['b']),['b']);assert.equal(isBodyHidden(applyAssemblyAction(s,{type:'bodyVisibility',bodies:['b'],hidden:true},{bodyIds:['b']}),'a'),true);
 assert.equal('hiddenBodies' in act(s,{type:'showAllBodies'}),false);
 assert.throws(()=>act(s,{type:'bodyVisibility',bodies:['gone'],hidden:true}),/existing bodies/);
 assert.throws(()=>act(s,{type:'bodyVisibility',bodies:[],hidden:true}),/existing bodies/);
 assert.throws(()=>act(s,{type:'bodyVisibility',bodies:['a'],hidden:'yes'}),/boolean/);
 assert.throws(()=>validateAssembly({...emptyAssembly(),hiddenBodies:['a','a']}),/different body/);
 assert.throws(()=>validateAssembly({...emptyAssembly(),hiddenBodies:'a'}),/different body/);
});
