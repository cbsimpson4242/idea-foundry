import * as THREE from 'three';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {surfaceDefaults,surfaceQuery,validateSurfaceParams} from '../src/surface-commands.js';
import {curvatureColor,surfaceObjects,disposeSurfaceEnvironments} from '../src/surface-display.js';
import {surfaceResultSummary} from '../src/surface-panel.js';
test('surface queries preserve mixed whole-body and face targets and reject invalid controls',()=>{
 const refs=[{kind:'body',id:'a'},{kind:'face',body:'b',index:2}];
 assert.deepEqual(surfaceQuery({command:'isocurve',refs,params:surfaceDefaults('isocurve')}),{op:'isocurves',bodies:['a','b'],wholeBodies:['a'],faces:[{body:'b',index:2}],direction:'both',count:5,combs:false,density:20,scale:10});
 for(const [cmd,key,value]of [['zebra','repeats',0],['curvatureComb','density',2.5],['isocurve','count',51],['curvatureMap','opacity',101],['environmentMap','environment','fake']]){
  assert.throws(()=>validateSurfaceParams(cmd,{...surfaceDefaults(cmd),[key]:value}));
 }
});
test('surface map distinguishes signed Gaussian curvature, thresholds and invalid samples',()=>{
 const p={valid:[1,1,1,0],gaussian:[-.1,0,.1,100],minimum:[-.1,0,.1,10],maximum:[-.1,0,.1,10]};
 const color=i=>curvatureColor(p,i,{type:'gaussian',scale:100});
 assert.ok(color(0)[2]>color(0)[0]);assert.ok(color(1)[1]>color(1)[0]);assert.ok(color(2)[0]>color(2)[1]);assert.deepEqual(color(3),[.28,.28,.28]);
 assert.notDeepEqual(curvatureColor(p,2,{type:'minimum',limit:.05}),curvatureColor(p,2,{type:'minimum',limit:.2}));
});
test('surface display combines materials, honors zero opacity and clips all independent curve segments',()=>{
 const packet={body:'a',face:0,vertices:new Float32Array([0,0,0,1,0,0,0,1,0]),normals:new Float32Array([0,0,1,0,0,1,0,0,1]),triangles:new Uint32Array([0,1,2]),minimum:new Float64Array(3),maximum:new Float64Array(3),gaussian:new Float64Array(3),valid:new Uint8Array([1,1,0])};
 const style=(command,params)=>({command,params,refs:[{kind:'body',id:'a'}]});
 const result=surfaceObjects({packets:[packet],styles:[style('curvatureMap',{type:'gaussian',opacity:0}),style('zebra',surfaceDefaults('zebra')),style('environmentMap',surfaceDefaults('environmentMap'))],curveResults:[{curves:[{teeth:[0,0,0,1,0,0],envelope:[1,0,0,1,1,0],points:[0,0,0,1,1,0]}]}]});
 assert.deepEqual([...result.covered],['a|0']);assert.equal(result.objects.length,4);
 assert.ok(result.objects[0].material.envMap);assert.equal(result.objects[0].material.customProgramCacheKey(),'inspect-zebra-v1');
 const base=new THREE.Color(0xa4a9b0).toArray();result.objects[0].geometry.getAttribute('color').array.forEach((value,i)=>assert.ok(Math.abs(value-base[i%3])<1e-6));
 assert.equal(result.objects[2].isLineSegments,true);assert.equal(result.objects[3].isLineSegments,true);
 const summary=surfaceResultSummary({packets:[packet]});assert.equal(summary.vertices,3);assert.ok(!('packets'in summary));
 for(const o of result.objects){o.geometry.dispose();o.material.dispose();}disposeSurfaceEnvironments();
});
