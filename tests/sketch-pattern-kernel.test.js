import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { initializeKernel, createDocumentEvaluator, evaluateDocument } from '../src/kernel.js';
import { resolveFeatures, featureEqual } from '../src/document.js';
import { createEditor } from '../src/editor.js';
import { planeFromNormal } from '../src/frames.js';
import { createSketchDraft } from '../src/sketch-draft.js';
import { emptySketch } from '../src/sketch-model.js';
import { analyzeSketch } from '../src/sketch-profiles.js';
import { extrudeOf, near } from './sketch-fixtures.js';
before(async()=>initializeKernel({wasmBinary:await readFile(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm')))}));
const keys=s=>{const a=analyzeSketch(s);assert.equal(a.error,null);return a.profiles.map(p=>p.key);};
const evaluate=s=>evaluateDocument(resolveFeatures([s,extrudeOf(s,keys(s),5,'new','pad')]));

test('rectangular loops and circular arc profiles produce exact downstream solids on tilted supports',()=>{
 const placement={frame:planeFromNormal([1,2,3],[10,-4,7])};
 const d=createSketchDraft({...emptySketch(placement),id:'s'});d.draw('rectangle',[[2,3],[6,5]]);
 const sources=d.sketch.entities.map(e=>e.id);
 const r=d.pattern({kind:'rectangular',entities:sources,directions:[{vector:[1,0],count:3,distance:12}]});assert.equal(r.ok,true,r.error);
 let mesh=evaluate(d.sketch);near(assert,mesh.volume,120,1e-8);assert.equal(mesh.bodies.length,3);
 assert.equal(d.handle(sources[0],'width',6).ok,true);
 mesh=evaluate(d.sketch);near(assert,mesh.volume,180,1e-8);
 const a=createSketchDraft({...emptySketch(placement),id:'arc'});
 a.draw('arc',[[8,0],[10,2],[12,0]]);a.draw('line',[[12,0],[8,0]]);
 const arc=a.sketch.entities[0];
 const cr=a.pattern({kind:'circular',entities:a.sketch.entities.map(e=>e.id),center:[0,0],count:4,mode:'full',angle:360});assert.equal(cr.ok,true,cr.error);
 mesh=evaluate(a.sketch);near(assert,mesh.volume,4*Math.PI*4/2*5,1e-8);assert.equal(mesh.bodies.length,4);
 const reloaded=JSON.parse(JSON.stringify(a.sketch));near(assert,evaluate(reloaded).volume,mesh.volume,1e-8);
 assert.equal(a.handle(arc.id,'move',[10,1]).ok,true);near(assert,evaluate(a.sketch).volume,mesh.volume,1e-8);
});

test('editor pattern edits rebuild dependent extrusions and preserve document Undo/Redo and Cancel',async()=>{
 const d=createSketchDraft({...emptySketch({origin:'XY'}),id:'f1'});d.draw('circle',[[7,3],[8,3]]);
 const r=d.pattern({kind:'circular',entities:[d.sketch.entities[0].id],center:[2,3],count:4,mode:'full',angle:360});assert.equal(r.ok,true,r.error);
 const editor=createEditor({evaluate:async resolved=>evaluateDocument(resolved),cancel(){}});
 for(const f of [d.sketch,extrudeOf(d.sketch,keys(d.sketch),5,'new','f2')]){assert.equal(editor.begin(f,null),true);assert.equal(await editor.apply({...editor.state.draft,...f}),true,editor.state.error);}
 const initial=editor.state.mesh.volume;near(assert,initial,20*Math.PI,1e-8);
 assert.equal(editor.begin(null,0),true);
 const edit=createSketchDraft(editor.state.draft);assert.equal(edit.updatePattern(r.pattern.id,{angle:120,mode:'angle'}).ok,true);
 assert.equal(await editor.apply(edit.sketch),true,editor.state.error);near(assert,editor.state.mesh.volume,initial,1e-8);
 // Same area but different positions: recipe-only identity and downstream meshes change.
 assert.notDeepEqual(editor.state.features[0].patterns,d.sketch.patterns);
 await editor.undo();assert.deepEqual(editor.state.features[0].patterns,d.sketch.patterns);
 await editor.redo();assert.equal(editor.state.features[0].patterns[0].angle,120);
 assert.equal(editor.begin(null,0),true);
 const invalid=createSketchDraft(editor.state.draft);assert.equal(invalid.updatePattern(r.pattern.id,{suppressed:['1']}).ok,true);
 assert.equal(await editor.apply(invalid.sketch),true,'keep the downstream recipe when its referenced profile disappears');
 assert.equal(editor.state.featureStates[1].status,'error');assert.equal(editor.state.mesh,null);
 await editor.undo();near(assert,editor.state.mesh.volume,initial,1e-8);assert.equal(editor.state.features[0].patterns[0].suppressed.length,0);
});

test('worker cache sees recipe-only changes even when materialized positions remain identical',()=>{
 const d=createSketchDraft({...emptySketch({origin:'XY'}),id:'s'});d.draw('circle',[[5,0],[6,0]]);
 const r=d.pattern({kind:'rectangular',entities:[d.sketch.entities[0].id],directions:[{vector:[1,0],count:3,distance:10}]});assert.equal(r.ok,true,r.error);
 const a=d.sketch;assert.equal(d.updatePattern(r.pattern.id,{directions:[{vector:[1,0],count:3,distance:20,mode:'extent'}]}).ok,true);
 const b=d.sketch;assert.deepEqual(a.points,b.points);assert.deepEqual(a.entities,b.entities);
 assert.equal(featureEqual(a,b),false,'recipe-only changes must be visible to document history/cache');
 const evaluator=createDocumentEvaluator();
 for(const s of [a,b,a])near(assert,evaluator.evaluate(resolveFeatures([s,extrudeOf(s,keys(s),5,'new','pad')])).volume,15*Math.PI,1e-8);
 evaluator.dispose();
});
