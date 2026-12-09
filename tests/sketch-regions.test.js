import assert from 'node:assert/strict';
import {test} from 'node:test';
import {analyzeSketch} from '../src/sketch-profiles.js';
import {multi,near} from './sketch-fixtures.js';
export const pair=()=>multi([{circle:[10,-5,0]},{circle:[10,5,0]}],{id:'sk'});
export const lensArea=200*Math.acos(.5)-5*Math.sqrt(300);
test('crossing circles yield exactly lens and two crescents with exact circular arc boundaries',()=>{
 const s=pair(),a=analyzeSketch(s);assert.equal(a.error,null);assert.equal(a.profiles.length,3);
 assert.doesNotThrow(()=>JSON.stringify(a),'public profile data does not retain circular half-edge graphs');
 for(const [p,area] of [[[0,0],lensArea],[[-10,0],Math.PI*100-lensArea],[[10,0],Math.PI*100-lensArea]]){
  const matches=a.profiles.filter(r=>r.contains(p));assert.equal(matches.length,1);near(assert,matches[0].area,area,1e-10);
  assert.equal(matches[0].outer.segments.length,2);assert.ok(matches[0].outer.segments.every(e=>e.kind==='arc'&&e.radius===10&&e.via));
 }
 const reordered=structuredClone(s);reordered.entities.reverse();reordered.points.reverse();assert.deepEqual(analyzeSketch(reordered).profiles.map(p=>p.key),a.profiles.map(p=>p.key));
});

test('circle region keys survive rigid rotation/translation, radius changes and input reordering',()=>{
 const s=pair();const keys=analyzeSketch(s).profiles.map(p=>p.key);
 const moved=structuredClone(s);for(const p of moved.points){[p.u,p.v]=[17-p.v,31+p.u];}
 assert.deepEqual(analyzeSketch(moved).profiles.map(p=>p.key),keys);
 moved.entities[0].r=12;assert.deepEqual(analyzeSketch(moved).profiles.map(p=>p.key),keys);
 moved.points[1].v+=40;assert.ok(analyzeSketch(moved).profiles.every(p=>!keys.includes(p.key)),'lost crossings never reuse a prior region key');
});
test('three properly crossing circles have seven distinct exact bounded cells',()=>{
 const s=multi([{circle:[10,-5,0]},{circle:[10,5,0]},{circle:[10,0,8]}]);const a=analyzeSketch(s);
 assert.equal(a.error,null);assert.equal(a.profiles.length,7);assert.equal(new Set(a.profiles.map(p=>p.key)).size,7);
 for(const p of a.profiles){assert.ok(p.area>0);assert.equal(a.profiles.filter(q=>q.contains(p.centroid)).length,1);}
 const reversed=structuredClone(s);reversed.entities.reverse();assert.deepEqual(analyzeSketch(reversed).profiles.map(p=>p.key),a.profiles.map(p=>p.key));
});
test('disjoint legacy loops, open and construction geometry survive beside crossing regions',()=>{
 const s=multi([{circle:[10,-5,0]},{circle:[10,5,0]},{rect:[10,10,40,40]},{circle:[2,45,45]},{circle:[.5,45,45]}]);
 s.points.push({id:'o1',u:90,v:90},{id:'o2',u:100,v:100});s.entities.push({id:'open',kind:'line',a:'o1',b:'o2',construction:false},{id:'construction',kind:'line',a:'s0c',b:'s1c',construction:true});
 const a=analyzeSketch(s);assert.equal(a.error,null);assert.equal(a.profiles.length,6);assert.equal(a.openCount,1);assert.equal(a.profiles.find(p=>p.key.startsWith('s2e1')).holes.length,1);
});
test('a containing loop uses the circle arrangement envelope as one exact hole, not overlapping holes',()=>{
 const s=multi([{rect:[60,60,-30,-30]},{circle:[10,-5,0]},{circle:[10,5,0]}]);const a=analyzeSketch(s);
 assert.equal(a.error,null);assert.equal(a.profiles.length,4);const outer=a.profiles.find(p=>p.contains([-28,-28]));assert.equal(outer.holes.length,1);near(assert,outer.area,3600-(200*Math.PI-lensArea),1e-10);
});
test('duplicate and degenerate circles are refused; tangent and multi-way circle junctions form regions',()=>{
 for(const [shapes,pattern] of [
  [[{circle:[10,0,0]},{circle:[10,0,0]}],/overlap/],
  [[{circle:[0,0,0]}],/radius/],
 ]){const a=analyzeSketch(multi(shapes));assert.equal(a.profiles.length,0);assert.match(a.error,pattern);}
 for(const [shapes,count] of [[[{circle:[10,0,0]},{circle:[10,20,0]}],2],[[{circle:[10,0,0]},{circle:[5,5,0]}],2],[[{circle:[5,3,4]},{circle:[5,-3,4]},{circle:[5,0,5]}],6]]){
  const a=analyzeSketch(multi(shapes));assert.equal(a.error,null);assert.equal(a.profiles.length,count);
 }
});
