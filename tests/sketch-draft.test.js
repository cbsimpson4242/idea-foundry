import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSketchDraft } from '../src/sketch-draft.js';
import { emptySketch } from '../src/sketch-model.js';
import { analyzeSketch } from '../src/sketch-profiles.js';

test('draft rectangle, circle, arc, line chain, deletion and undo stay local', () => {
 const d = createSketchDraft(emptySketch({origin:'XY'}));
 d.draw('rectangle', [[0,0],[20,10]], false);
 assert.equal(d.sketch.entities.length,4);
 assert.equal(analyzeSketch(d.sketch).profiles.length,1);
 d.draw('circle', [[8,5],[10,5]], true);
 assert.equal(d.sketch.entities[4].construction,true);
 d.undo(); assert.equal(d.sketch.entities.length,4);
 d.redo(); assert.equal(d.sketch.entities.length,5);
 d.remove([d.sketch.entities[4].id]); assert.equal(d.sketch.entities.length,4);
 d.draw('arc', [[30,0],[35,5],[40,0]], false);
 assert.equal(d.sketch.entities.at(-1).kind,'arc');
 const frozen=structuredClone(d.sketch);
 assert.throws(()=>d.draw('arc',[[0,0],[1,0],[2,0]],false),/collinear/i);
 assert.deepEqual(d.sketch,frozen);
 d.draw('line',[[50,0],[60,0]],false);
 d.draw('line',[[60,0],[60,10]],false);
 assert.equal(d.sketch.entities.at(-2).b,d.sketch.entities.at(-1).a);
});
test('conflicting draft constraints preserve state and dimensions persist across drags',()=>{
 const d=createSketchDraft(emptySketch({origin:'XZ'}));
 d.draw('rectangle',[[0,0],[20,10]],false);
 const id=d.sketch.entities[0].id;
 assert.equal(d.constrain({type:'length',line:id,value:20}).ok,true);
 const previous=structuredClone(d.sketch);
 assert.equal(d.constrain({type:'vertical',line:id}).ok,false);
 assert.deepEqual(d.sketch,previous);
 const dim=d.sketch.constraints.find(c=>c.type==='length');
 d.dimension(dim.id,30);
 assert.equal(d.sketch.constraints.find(c=>c.id===dim.id).value,30);
 d.undo();assert.deepEqual(d.sketch,previous);
 d.redo();assert.equal(d.sketch.constraints.find(c=>c.id===dim.id).value,30);
});
