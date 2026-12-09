import { placeSketchHandle } from '../src/sketch-handles.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSketchDraft } from '../src/sketch-draft.js';
import { emptySketch, coordinates, curveOf } from '../src/sketch-model.js';
import { constraintResidual } from '../src/sketch-solver.js';
const make=(tool,points)=>{const d=createSketchDraft(emptySketch({origin:'XY'}));d.draw(tool,points);return d;};
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,`${a} != ${b}`);
test('circle center and rim controls are independent, undoable and atomic',()=>{
 const d=make('circle',[[3,4],[8,4]]), e=d.sketch.entities[0];
 assert.equal(typeof d.handle,'function','draft must support shape handles');
 assert.equal(d.handle(e.id,'move',[10,12]).ok,true);
 assert.deepEqual(coordinates(d.sketch,e.c),[10,12]);near(d.sketch.entities[0].r,5);
 assert.equal(d.handle(e.id,'radius',8).ok,true);assert.deepEqual(coordinates(d.sketch,e.c),[10,12]);near(d.sketch.entities[0].r,8);
 d.undo();near(d.sketch.entities[0].r,5);d.redo();near(d.sketch.entities[0].r,8);
 const before=d.sketch;assert.equal(d.handle(e.id,'radius',0).ok,false);assert.deepEqual(d.sketch,before);
});
test('driving dimensions lock drag but remain intentionally editable without moving center',()=>{
 const d=make('circle',[[3,4],[8,4]]),e=d.sketch.entities[0];d.constrain({type:'diameter',entity:e.id,value:10});
 const before=d.sketch;assert.equal(d.handle(e.id,'radius',8).ok,false);assert.deepEqual(d.sketch,before);
 assert.equal(d.handle(e.id,'radius',8,{editDimension:true}).ok,true);
 assert.equal(d.sketch.constraints[0].value,16);assert.deepEqual(coordinates(d.sketch,e.c),[3,4]);near(constraintResidual(d.sketch),0);
});
test('rectangle corner and edge controls preserve orthogonality and opposite corner',()=>{
 const d=make('rectangle',[[0,0],[20,10]]),e=d.sketch.entities[0],p=d.sketch.points[2];
 assert.equal(d.handle(e.id,`corner:${p.id}`,[30,15]).ok,true);
 assert.deepEqual(coordinates(d.sketch,d.sketch.points[0].id),[0,0]);
 assert.deepEqual(d.sketch.points.map(p=>[p.u,p.v]),[[0,0],[30,0],[30,15],[0,15]]);
 assert.equal(d.handle(e.id,'width',40).ok,true);near(constraintResidual(d.sketch),0);
 near(Math.max(...d.sketch.points.map(p=>p.u)),40);
 d.constrain({type:'length',line:e.id,value:40});const before=d.sketch;
 assert.equal(d.handle(e.id,'width',50).ok,false);assert.deepEqual(d.sketch,before);
 assert.equal(d.handle(e.id,'width',50,{editDimension:true}).ok,true);near(constraintResidual(d.sketch),0);
});
test('line length, arc endpoints, radius and curvature controls keep their anchors',()=>{
 const l=make('line',[[1,2],[11,2]]),e=l.sketch.entities[0];
 assert.equal(l.handle(e.id,'length',20).ok,true);assert.deepEqual(coordinates(l.sketch,e.a),[1,2]);near(curveOf(l.sketch,l.sketch.entities[0]).b[0],21);
 const a=make('arc',[[0,0],[5,5],[10,0]]),arc=a.sketch.entities[0],center=coordinates(a.sketch,arc.c);
 assert.equal(a.handle(arc.id,'radius',8).ok,true);assert.deepEqual(coordinates(a.sketch,arc.c),center);near(constraintResidual(a.sketch),0);
 assert.equal(a.handle(arc.id,`point:${arc.s}`,[5,12]).ok,true);near(constraintResidual(a.sketch),0);
 const ends=[coordinates(a.sketch,arc.s),coordinates(a.sketch,arc.e)];
 assert.equal(a.handle(arc.id,'curvature',[0,7]).ok,true);assert.deepEqual([coordinates(a.sketch,arc.s),coordinates(a.sketch,arc.e)],ends);near(constraintResidual(a.sketch),0);
});
test('linked geometry and equal constraints refuse incompatible handle edits atomically',()=>{
 const d=make('circle',[[0,0],[5,0]]);d.draw('circle',[[20,0],[25,0]]);const [a,b]=d.sketch.entities;
 d.constrain({type:'equal',entities:[a.id,b.id]});const before=d.sketch;
 assert.equal(d.handle(a.id,'radius',8,{editDimension:true}).ok,false);assert.deepEqual(d.sketch,before);
});

test('screen-space handles avoid docks, neighboring handles and canvas clipping',()=>{
 const obstacles=[{left:450,top:100,width:200,height:400}];
 const h=placeSketchHandle({x:520,y:200},670,500,obstacles);
 assert.ok(h.x+16<=450||h.y+16<=100||h.y-16>=500);
 const next=placeSketchHandle(h,670,500,[...obstacles,{left:h.x-14,top:h.y-14,width:28,height:28}]);
 assert.ok(Math.hypot(next.x-h.x,next.y-h.y)>=28);
 const clipped=placeSketchHandle({x:-300,y:900},670,500,[]);
 assert.ok(clipped.x>=16&&clipped.y<=484);
});
