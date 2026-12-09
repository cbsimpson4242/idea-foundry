import assert from 'node:assert/strict';
import { test } from 'node:test';
import { circularMeasurements } from '../src/inspect-circles.js';
const circle=(center,radius,axis=[0,0,1],closed=true)=>({kind:'edge',curve:'CIRCLE',center,radius,axis,closed});
const near=(a,b,t=1e-5)=>assert.ok(Math.abs(a-b)<t, `${a} vs ${b}`);
test('coplanar circles measure centers and the outer diameter span',()=>{
 const r=circularMeasurements(circle([0,0,0],2),circle([10,0,0],3));near(r.center.value,10);near(r.maximum.value,15);near(r.maximum.error,0);
});
test('parallel displaced circles include axial separation',()=>{
 const r=circularMeasurements(circle([0,0,0],2),circle([3,0,4],1,[0,0,-1]));near(r.center.value,5);near(r.maximum.value,Math.sqrt(52));
});
test('concentric perpendicular circles retain maximum radii',()=>{
 near(circularMeasurements(circle([0,0,0],2),circle([0,0,0],3)).maximum.value,5);
 near(circularMeasurements(circle([0,0,0],2),circle([0,0,0],3,[1,0,0])).maximum.value,5);
});
test('skew circles return points on both exact circles and a bounded maximum',()=>{
 const a=circle([1,2,3],4), b=circle([10,-3,7],2,[1,2,3]);
 const r=circularMeasurements(a,b); assert.ok(!r.maximum.unsupported);assert.ok(r.maximum.error <= 2e-6);
 for(const [i,c] of [a,b].entries()) {const p=r.maximum.points[i].map((x,j)=>x-c.center[j]);near(Math.hypot(...p),c.radius);near(p.reduce((n,x,j)=>n+x*c.axis[j],0),0);}
 near(circularMeasurements(b,a).maximum.value,r.maximum.value);
});
test('arcs have center distance while full-circle maximum is refused',()=>{
 const r=circularMeasurements(circle([0,0,0],2,[0,0,1],false),circle([5,0,0],3));near(r.center.value,5);assert.match(r.maximum.unsupported,/complete circles/);
});
test('invalid analytic geometry cannot produce circular results',()=>{
 assert.equal(circularMeasurements({kind:'edge',curve:'LINE'},circle([0,0,0],2)),null);
 assert.equal(circularMeasurements(circle([0,0,0],2,[0,0,0]),circle([0,0,0],2)),null);
});
test('budget failure returns explicit unavailable result',()=>{
 const r=circularMeasurements(circle([1,2,3],4),circle([10,-3,7],2,[1,2,3]),{maxIterations:0});assert.match(r.maximum.unsupported,/tolerance/);
});
