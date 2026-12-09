import assert from 'node:assert/strict';
import {test} from 'node:test';
import {THREAD_CATALOG} from '../src/thread.js';
import {threadDimensions,axialThreadRadius} from '../src/thread-profile.js';

test('all offered definitions have complementary positive-clearance axial profiles',()=>{
 let definitions=0;
 for(const entry of THREAD_CATALOG)for(const {pitch} of entry.designations){
  const args={diameter:entry.diameter,pitch,standard:entry.type};
  const bolt=threadDimensions(args,false),nut=threadDimensions(args,true);
  for(let i=0;i<256;i++){
   const z=pitch*i/256,outer=axialThreadRadius(bolt,z),inner=axialThreadRadius(nut,z);
   assert.ok(outer>0&&outer<=bolt.major/2+1e-9);
   assert.ok(inner>=nut.minor/2-1e-9&&inner<=nut.major/2+1e-9);
   assert.ok(inner-outer>pitch*.001,'clearance '+(inner-outer)+' for '+entry.size+', pitch '+pitch+', phase '+z);
  }
  definitions++;
 }
 assert.ok(definitions>50);
});

test('analytical screw motion is invariant under the coupled rotation and advance for each hand',()=>{
 for(const internal of [false,true])for(const hand of ['left','right']){
  const d=threadDimensions({diameter:6,pitch:1,standard:'ISO Metric profile'},internal),sign=hand==='left'?-1:1;
  for(let i=0;i<40;i++){
   const z=i/40,theta=.63,rotation=.9;
   const a=axialThreadRadius(d,z,theta,hand),b=axialThreadRadius(d,z+sign*rotation/(2*Math.PI),theta+rotation,hand);
   assert.ok(Math.abs(a-b)<1e-10);
  }
 }
});
