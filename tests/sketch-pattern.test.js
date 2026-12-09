import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSketchDraft } from '../src/sketch-draft.js';
import { emptySketch, coordinates, entityOf, curveOf } from '../src/sketch-model.js';
import { validateSketch, constraintResidual } from '../src/sketch-solver.js';
import { analyzeSketch } from '../src/sketch-profiles.js';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,`${a} != ${b}`);
const setup=()=>{const d=createSketchDraft(emptySketch({origin:'XY'})); d.draw('rectangle',[[2,3],[6,5]]);return d;};
const rect=(entities, count=3)=>({kind:'rectangular',entities,directions:[{vector:[1,0],count,distance:12,mode:'spacing',symmetric:false}]});

test('linked rectangular materialized loops follow source dimensions, handles and drags',()=>{
 const d=setup(), ids=d.sketch.entities.map(e=>e.id);
 assert.equal(typeof d.pattern,'function','draft exposes linked pattern command');
 const r=d.pattern(rect(ids));assert.equal(r.ok,true,r.error);
 assert.equal(d.sketch.entities.length,12); assert.equal(d.sketch.patterns.length,1);
 let a=analyzeSketch(d.sketch);assert.equal(a.error,null);assert.deepEqual(a.profiles.map(p=>p.area),[8,8,8]);
 const source=d.sketch.entities.find(e=>e.id===ids[0]);
 assert.equal(d.constrain({type:'length',line:source.id,value:4}).ok,true);
 const dim=d.sketch.constraints.find(c=>c.type==='length');
 assert.equal(d.dimension(dim.id,6).ok,true);
 a=analyzeSketch(d.sketch);assert.equal(a.profiles.length,3);a.profiles.forEach(p=>near(p.area,12));
 assert.equal(d.handle(source.id,'width',5,{editDimension:true}).ok,true);
 a=analyzeSketch(d.sketch);a.profiles.forEach(p=>near(p.area,10));
 const instance=d.sketch.patterns[0].instances.find(i=>i.key==='1,0');
 const p=instance.points[source.a], before=coordinates(d.sketch,source.a);
 assert.equal(d.drag(p,[before[0]+13,before[1]+1]).ok,true);
 near(coordinates(d.sketch,p)[0]-coordinates(d.sketch,source.a)[0],12);
 validateSketch(d.sketch);near(constraintResidual(d.sketch),0);
});

test('circular full, angular symmetric and construction arcs remain exact linked curves',()=>{
 const d=createSketchDraft(emptySketch({origin:'YZ'}));
 d.draw('circle',[[8,3],[9,3]]);d.draw('arc',[[7,3],[8,4],[9,3]],true);
 const ids=d.sketch.entities.map(e=>e.id);
 const r=d.pattern({kind:'circular',entities:ids,center:[3,3],count:4,mode:'full',angle:360});assert.equal(r.ok,true,r.error);
 assert.equal(d.sketch.entities.length,8);const a=analyzeSketch(d.sketch);assert.equal(a.error,null);assert.equal(a.profiles.length,4);a.profiles.forEach(p=>near(p.area,Math.PI));
 assert.equal(d.handle(ids[0],'radius',1.5).ok,true);
 d.sketch.entities.filter(e=>e.kind==='circle').forEach(e=>near(e.r,1.5));
 const id=r.pattern.id, old=structuredClone(d.sketch);
 assert.equal(d.updatePattern(id,{mode:'angle',angle:45,count:3,symmetric:true}).ok,true);
 assert.equal(d.sketch.entities.length,10);validateSketch(d.sketch);
 d.undo();assert.deepEqual(d.sketch,old);d.redo();assert.equal(d.sketch.entities.length,10);
});

test('stable slots survive suppression, shrinking, regrowth, JSON reopen and removal',()=>{
 const d=setup();const r=d.pattern(rect(d.sketch.entities.map(e=>e.id),4));assert.equal(r.ok,true,r.error);
 const id=r.pattern.id,initial=structuredClone(r.pattern.instances),before=structuredClone(d.sketch);
 assert.equal(d.updatePattern(id,{suppressed:['1,0']}).ok,true);
 const suppressed=d.sketch.patterns[0].instances.find(i=>i.key==='1,0');
 assert.equal(suppressed.suppressed,true);assert.equal(suppressed.active,true);assert.ok(suppressed.anchor.every(Number.isFinite));
 assert.ok(Object.values(suppressed.entities).every(id=>!entityOf(d.sketch,id)));
 assert.equal(d.updatePattern(id,{directions:[{vector:[1,0],count:2,distance:12}]}).ok,true);
 assert.equal(d.updatePattern(id,{directions:[{vector:[1,0],count:4,distance:12}],suppressed:[]}).ok,true);
 assert.deepEqual(d.sketch.patterns[0].instances.map(i=>i.entities),initial.map(i=>i.entities));
 assert.deepEqual(d.sketch.patterns[0].instances.map(i=>i.points),initial.map(i=>i.points));
 const reopened=createSketchDraft(JSON.parse(JSON.stringify(d.sketch)));validateSketch(reopened.sketch);
 assert.equal(reopened.updatePattern(id,{directions:[{vector:[1,0],count:4,distance:40,mode:'extent'}]}).ok,true);
 const a=reopened.sketch.patterns[0].instances.find(i=>i.key==='3,0');
 near(a.anchor[0]-reopened.sketch.patterns[0].glyph.point[0],40);
 assert.equal(reopened.removePattern(id).ok,true);assert.equal(reopened.sketch.entities.length,4);
 reopened.undo();assert.equal(reopened.sketch.entities.length,16);
 assert.deepEqual(before.patterns[0].instances,initial);
});

test('copy constraints propagate or reject atomically; deleting linked geometry is refused',()=>{
 const d=createSketchDraft(emptySketch({origin:'XY'}));d.draw('circle',[[5,0],[6,0]]);
 const source=d.sketch.entities[0],r=d.pattern(rect([source.id]));assert.equal(r.ok,true,r.error);
 const instance=r.pattern.instances.find(i=>i.key==='1,0'),copy=instance.entities[source.id];
 const dim=d.constrain({type:'radius',entity:source.id,value:1});assert.equal(dim.ok,true);
 let before=d.sketch;
 assert.equal(d.constrain({type:'radius',entity:copy,value:2}).ok,false);assert.deepEqual(d.sketch,before);
 assert.equal(d.remove([source.id]).ok,false);assert.deepEqual(d.sketch,before);
 assert.equal(d.remove([instance.points[source.c]]).ok,false);assert.deepEqual(d.sketch,before);
 assert.equal(d.handle(copy,'radius',3).ok,false);assert.deepEqual(d.sketch,before);
 // A dimension on the copy is already determined by the source's: over-constrained (a driven one is offered).
 const copyRefused=d.constrain({type:'radius',entity:copy,value:1});assert.equal(copyRefused.code,'redundant');assert.equal(copyRefused.canDrive,true);
 assert.equal(d.constrain({type:'radius',entity:copy,value:1,driven:true}).ok,true);
 before=d.sketch;
 assert.equal(d.updatePattern(r.pattern.id,{suppressed:['1,0']}).ok,false);assert.deepEqual(d.sketch,before);
 assert.equal(d.removePattern(r.pattern.id).ok,false);assert.deepEqual(d.sketch,before);
 // The generated dimension drives the source once the source dimension is removed.
 d.remove([dim.constraint]);
 const copyDim=d.sketch.constraints.find(c=>c.entity===copy);
 assert.equal(d.driven(copyDim.id,false).ok,true,'the copy dimension becomes driving once the source one is gone');
 assert.equal(d.dimension(copyDim.id,2.5).ok,true);near(entityOf(d.sketch,source.id).r,2.5);
 assert.equal(d.construction([source.id]).ok,true);assert.ok(d.sketch.entities.every(e=>e.construction));
 before=d.sketch;assert.equal(d.construction([copy]).ok,false);assert.deepEqual(d.sketch,before);
});

test('two signed directions, extent and symmetric slots give exact independent transforms',()=>{
 const d=createSketchDraft(emptySketch({origin:'XZ'}));d.draw('line',[[2,3],[3,4]],true);
 const source=d.sketch.entities[0];
 const r=d.pattern({kind:'rectangular',entities:[source.id],directions:[{vector:[2,0],count:3,distance:-20,mode:'extent',symmetric:true},{vector:[1,2],count:2,distance:15,mode:'spacing'}]});assert.equal(r.ok,true,r.error);
 assert.equal(d.sketch.entities.length,10);
 const slot=r.pattern.instances.find(i=>i.key==='-2,1');const p=coordinates(d.sketch,slot.points[source.a]);
 near(p[0],2+20+15/Math.sqrt(5));near(p[1],3+30/Math.sqrt(5));validateSketch(d.sketch);
});

test('invalid, cyclic and coincident patterns fail without changing caller or draft',async()=>{
 const api=await import('../src/sketch-patterns.js');
 const d=createSketchDraft(emptySketch({origin:'XY'}));d.draw('circle',[[0,0],[1,0]]);
 const original=d.sketch,source=original.entities[0];
 const bad=[rect([]),rect([source.id],1),rect([source.id],2.5),{...rect([source.id]),directions:[{vector:[0,0],count:2,distance:10}]},{...rect([source.id]),directions:[{vector:[1,0],count:2,distance:0}]},{kind:'circular',entities:[source.id],center:[0,0],count:4,mode:'full',angle:360},{kind:'circular',entities:[source.id],center:[5,0],count:3,mode:'angle',angle:360},{...rect([source.id]),suppressed:['0,0']},{...rect([source.id]),directions:[{vector:[1,0],count:100,distance:1,symmetric:true}]}];
 for(const spec of bad){const r=api.createSketchPattern(original,spec);assert.equal(r.ok,false,JSON.stringify(spec));assert.ok(r.error);assert.deepEqual(d.sketch,original);assert.deepEqual(original,d.sketch);}
 const r=d.pattern(rect([source.id]));assert.equal(r.ok,true,r.error);const before=d.sketch;
 const copy=Object.values(r.pattern.instances[0].entities)[0];assert.equal(d.pattern(rect([copy])).ok,false);assert.deepEqual(d.sketch,before);
 assert.equal(d.updatePattern(r.pattern.id,{entities:[copy]}).ok,false);assert.deepEqual(d.sketch,before);
 const stale=structuredClone(before);stale.points.find(p=>p.id===Object.values(r.pattern.instances[0].points)[0]).u+=1;
 assert.throws(()=>validateSketch(stale),/linked/);
 const missing=structuredClone(before);missing.entities=missing.entities.filter(e=>e.id!==source.id);assert.throws(()=>validateSketch(missing),/source/);
});

test('exact eliminated links add no freedom; circular inverse drag and conflicting fixed targets',async()=>{
 const {solveSketch,degreesOfFreedom,dragPoint}=await import('../src/sketch-solver.js');
 const d=createSketchDraft(emptySketch({origin:'XY'}));d.draw('line',[[8,1],[10,2]],true);
 const initialFreedom=degreesOfFreedom(d.sketch),e=d.sketch.entities[0];
 const r=d.pattern({kind:'circular',entities:[e.id],center:[3,1],count:4,mode:'full',angle:-360});assert.equal(r.ok,true,r.error);
 assert.equal(degreesOfFreedom(d.sketch),initialFreedom);
 const copy=r.pattern.instances.find(i=>i.key==='1').points[e.a];
 const dragged=dragPoint(d.sketch,copy,[5,-5]);assert.equal(dragged.ok,true,dragged.error);
 near(coordinates(dragged.sketch,e.a)[0],9);near(coordinates(dragged.sketch,e.a)[1],3);
 const before=d.sketch;
 const bad=solveSketch(before,{fixed:{[e.a]:[8,1],[copy]:[5,-5]}});assert.equal(bad.ok,false);assert.deepEqual(d.sketch,before);
 const stale=structuredClone(before);stale.patterns[0].instances[1].points[e.a]=stale.patterns[0].instances[0].points[e.a];assert.throws(()=>validateSketch(stale),/unique|twice/);
});

test('reserved ids never collide with new drawings; source edits cannot collapse circular copies',()=>{
 const d=createSketchDraft(emptySketch({origin:'XY'}));d.draw('circle',[[5,0],[6,0]]);
 const source=d.sketch.entities[0],r=d.pattern({kind:'circular',entities:[source.id],center:[0,0],count:4,mode:'full',angle:360});assert.equal(r.ok,true,r.error);
 const before=d.sketch;assert.equal(d.drag(source.c,[0,0]).ok,false);assert.deepEqual(d.sketch,before);
 assert.equal(d.updatePattern(r.pattern.id,{suppressed:['1']}).ok,true);
 const reserved=Object.values(d.sketch.patterns[0].instances.find(i=>i.key==='1').entities);
 d.draw('circle',[[25,0],[26,0]]);assert.ok(!reserved.includes(d.sketch.entities.at(-1).id));
 assert.equal(d.updatePattern(r.pattern.id,{suppressed:[]}).ok,true);validateSketch(d.sketch);
 const all=[...d.sketch.points,...d.sketch.entities,...d.sketch.constraints,...d.sketch.patterns].map(x=>x.id);assert.equal(new Set(all).size,all.length);
});

test('source handle conflicts, snapped attachments and disappearing-copy protection stay atomic',()=>{
 const d=setup(),sources=d.sketch.entities.map(e=>e.id);
 assert.equal(d.constrain({type:'length',line:sources[0],value:4}).ok,true);
 const r=d.pattern(rect(sources));assert.equal(r.ok,true,r.error);
 let before=d.sketch;assert.equal(d.handle(sources[0],'width',8).ok,false);assert.deepEqual(d.sketch,before);
 const i=r.pattern.instances.find(i=>i.key==='1,0'),p=Object.values(i.points)[0],xy=coordinates(d.sketch,p);
 // The new construction line snaps to an ordinary materialized point of the copy.
 d.draw('line',[xy,[xy[0]+1,xy[1]-4]],true);
 const attached=d.sketch.entities.at(-1);assert.equal(attached.a,p);
 before=d.sketch;assert.equal(d.updatePattern(r.pattern.id,{suppressed:['1,0']}).ok,false);assert.deepEqual(d.sketch,before);
 assert.equal(d.removePattern(r.pattern.id).ok,false);assert.deepEqual(d.sketch,before);
 // Editing the source keeps the attachment's shared point identity and follows the copy.
 assert.equal(d.drag(d.sketch.entities.find(e=>e.id===sources[0]).a,[3,4]).ok,true);
 validateSketch(d.sketch);assert.equal(entityOf(d.sketch,attached.id).a,p);
});

test('redundant source/copy equal constraints do not falsely lock linked source handles',()=>{
 const d=setup(),source=d.sketch.entities[0];
 const r=d.pattern(rect(d.sketch.entities.map(e=>e.id)));assert.equal(r.ok,true,r.error);
 const copy=r.pattern.instances[0].entities[source.id];
 assert.equal(d.constrain({type:'equal',entities:[source.id,copy]}).ok,true);
 const h=d.handle(source.id,'width',7);assert.equal(h.ok,true,h.error);
 analyzeSketch(d.sketch).profiles.forEach(p=>near(p.area,14));validateSketch(d.sketch);
});
