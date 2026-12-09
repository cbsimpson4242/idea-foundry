import assert from 'node:assert/strict';
import {test} from 'node:test';
import {sectionPlane,pointSurvives,resolveAnalysisReference} from '../src/analysis-geometry.js';
test('section offset and both rotations share the exact clipping halfspace, including Flip',()=>{
 const plane=sectionPlane('XY',{offset:5,tilt0:90,tilt1:0});
 assert.deepEqual(plane.origin,[0,0,5]);
 assert.ok(Math.abs(plane.normal[1]+1)<1e-10);
 assert.equal(pointSurvives([0,1,5],[plane]),true);
 assert.equal(pointSurvives([0,-1,5],[plane]),false);
 const flip=sectionPlane('XY',{offset:5,tilt0:90,flip:true});
 assert.equal(pointSurvives([0,-1,5],[flip]),true);
 assert.throws(()=>sectionPlane('XY',{tilt1:181}),/angles/);
 assert.throws(()=>sectionPlane('XY',{offset:NaN}),/finite/);
});
test('retained face supports fail conservatively after edits and recover on Undo',()=>{
 const ref={kind:'face',body:'a',index:1,plane:'XY',document:'original'};
 const world={features:[],bodies:['a'],document:'changed'};
 assert.equal(resolveAnalysisReference(ref,world).status,'missing');
 assert.equal(resolveAnalysisReference(ref,{...world,document:'original'}).status,'ok');
 assert.equal(resolveAnalysisReference({kind:'body',id:'b'},world).status,'missing');
 assert.equal(resolveAnalysisReference({kind:'origin',name:'XY'},world).status,'ok');
 assert.deepEqual(ref.document,'original');
});
test('construction-plane supports follow resolved features without changing original references',()=>{
 const ref={kind:'construction',id:'p'},world={features:[{id:'p',type:'plane',plane:{axis:'z',sign:1,offset:8}}],bodies:[],document:'1'};
 const answer=resolveAnalysisReference(ref,world);
 assert.equal(answer.status,'ok');assert.equal(answer.ref.plane.offset,8);
 assert.deepEqual(ref,{kind:'construction',id:'p'});
 assert.equal(resolveAnalysisReference(ref,{...world,features:[]}).status,'missing');
});

test('picked-face section tilt and offset preserve the picked face-center pivot',()=>{
 const p=sectionPlane('XY',{pivot:[15,20,30],offset:5,tilt0:90});
 assert.deepEqual(p.origin,[15,20,35]);assert.ok(Math.abs(p.normal[1]+1)<1e-10);
});
test('edge references remain tied to their complete source revision and recover on Undo',()=>{
 const ref={kind:'edge',body:'a',index:1,document:'original'},world={features:[],bodies:['a'],document:'changed'};
 assert.equal(resolveAnalysisReference(ref,world).status,'missing');
 assert.equal(resolveAnalysisReference(ref,{...world,document:'original'}).status,'ok');
});
