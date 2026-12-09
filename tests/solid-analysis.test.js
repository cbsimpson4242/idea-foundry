import { resolveFeatures } from '../src/document.js';
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { createDocumentEvaluator, initializeKernel } from '../src/kernel.js';
import { makeBox, makeCylinder, measureArea, measureVolume } from 'replicad';
import { runSolidAnalysis } from '../src/solid-analysis.js';
before(async () => initializeKernel({wasmBinary:await readFile(new URL(import.meta.resolve('replicad-opencascadejs/wasm')))}));
const near=(actual,expected,tolerance=1e-5)=>assert.ok(Math.abs(actual-expected)<=tolerance, `${actual} vs ${expected}`);
const cube=(id,lo=[0,0,0],hi=[10,10,10])=>({id,shape:makeBox(lo,hi)});
const dispose=(bodies)=>bodies.forEach(body=>body.shape.delete());
test('uniform-density center combines exact unequal body volumes without inventing mass',()=>{
 const bodies=[cube('a'),cube('b',[20,0,0],[40,10,10])];
 try{const r=runSolidAnalysis(bodies,{op:'centerOfMass'});near(r.volume,3000);near(r.center[0],65/3);near(r.center[1],5);assert.equal(r.mass,null);assert.equal(r.density,'uniform');}
 finally{dispose(bodies);}
});
test('interference returns exact overlap mesh and leaves both input solids unchanged',()=>{
 const bodies=[cube('a'),cube('b',[5,0,0],[15,10,10])];
 try{const r=runSolidAnalysis(bodies,{op:'interference'});assert.equal(r.checkedPairs,1);assert.equal(r.pairs.length,1);near(r.pairs[0].volume,500);assert.ok(r.pairs[0].mesh.triangles.length);for(const b of bodies)near(measureVolume(b.shape),1000);}
 finally{dispose(bodies);}
});
test('separated solids have no interference',()=>{
 const bodies=[cube('a'),cube('b',[20,0,0],[30,10,10])];
 try{assert.deepEqual(runSolidAnalysis(bodies,{op:'interference'}).pairs,[]);}
 finally{dispose(bodies);}
});
test('coincident face contact stays separate from positive-volume interference',()=>{
 const bodies=[cube('a'),cube('b',[10,0,0],[20,10,10])];
 try{assert.deepEqual(runSolidAnalysis(bodies,{op:'interference'}).pairs,[]);const r=runSolidAnalysis(bodies,{op:'interference',includeCoincidentFaces:true});assert.equal(r.pairs.length,1);assert.equal(r.pairs[0].kind,'coincident');near(r.pairs[0].area,100);near(r.pairs[0].volume,0);}
 finally{dispose(bodies);}
});
test('section caps lie on the exact plane for either keep direction',()=>{
 const bodies=[cube('a')];
 try{for(const normal of [[0,0,1],[0,0,-1]]){const r=runSolidAnalysis(bodies,{op:'section',planes:[{origin:[0,0,5],normal}]});assert.equal(r.caps.faces.length,1);near(r.caps.faces[0].area,100);for(const i of r.caps.triangles)near(r.caps.vertices[3*i+2],5);}near(measureVolume(bodies[0].shape),1000);}
 finally{dispose(bodies);}
});
test('section caps preserve holes in exact OCCT cross-sections',()=>{
 const box=makeBox([0,0,0],[10,10,10]),hole=makeCylinder(2,10,[5,5,0]);
 const bodies=[{id:'hollow',shape:box.cut(hole)}];box.delete();hole.delete();
 try{const r=runSolidAnalysis(bodies,{op:'section',planes:[{origin:[0,0,5],normal:[0,0,1]}]});near(r.caps.faces.reduce((a,f)=>a+f.area,0),100-4*Math.PI);assert.ok(r.outlines.length>=2);
   const v=r.caps.vertices,t=r.caps.triangles;
   const side=(a,b)=>((b[0]-a[0])*(5-a[1])-(b[1]-a[1])*(5-a[0]));
   for(let i=0;i<t.length;i+=3){
     const pts=[t[i],t[i+1],t[i+2]].map(index=>[v[index*3],v[index*3+1]]);
     const area=(pts[1][0]-pts[0][0])*(pts[2][1]-pts[0][1])-(pts[1][1]-pts[0][1])*(pts[2][0]-pts[0][0]);
     if(Math.abs(area)<1e-10)continue;
     const sides=[side(pts[0],pts[1]),side(pts[1],pts[2]),side(pts[2],pts[0])];
     assert.equal(sides.every(x=>x>=-1e-8)||sides.every(x=>x<=1e-8),false,'a section cap triangle must not fill the hole center');
   }}
 finally{dispose(bodies);}
});
test('multiple section planes return their clipped caps together',()=>{
 const bodies=[cube('a')];
 try{const r=runSolidAnalysis(bodies,{op:'section',planes:[{origin:[0,0,5],normal:[0,0,1]},{origin:[5,0,0],normal:[1,0,0]}]});assert.equal(r.caps.faces.length,2);for(const face of r.caps.faces)near(face.area,50);}
 finally{dispose(bodies);}
});
test('an oblique center section has the exact hexagonal area',()=>{
 const bodies=[cube('a')];
 try{const r=runSolidAnalysis(bodies,{op:'section',planes:[{origin:[5,5,5],normal:[1,1,1]}]});near(r.caps.faces.reduce((a,f)=>a+f.area,0),75*Math.sqrt(3));for(const i of r.caps.triangles)near(r.caps.vertices[3*i]+r.caps.vertices[3*i+1]+r.caps.vertices[3*i+2],15);}
 finally{dispose(bodies);}
});

test('analysis geometry caches follow document revisions without changing modeling checkpoints', () => {
  const evaluator = createDocumentEvaluator();
  const feature = {id:'f1',type:'box',operation:'new',placement:{origin:'XY'},u:0,v:0,length:10,width:10,height:10};
  const original = resolveFeatures([feature]);
  const changed = resolveFeatures([{...feature,length:20}]);
  try {
    near(evaluator.evaluate(original).volume,1000);
    near(evaluator.analyze(original,{op:'centerOfMass'}).center[0],5);
    near(evaluator.analyze(changed,{op:'centerOfMass'}).center[0],10);
    near(evaluator.evaluate(original).volume,1000);
    const first = evaluator.analyze(original,{op:'section',planes:[{origin:[0,0,2],normal:[0,0,1]}]});
    const next = evaluator.analyze(original,{op:'section',planes:[{origin:[0,0,7],normal:[0,0,1]}]});
    for (const index of first.caps.triangles) near(first.caps.vertices[index*3+2],2);
    for (const index of next.caps.triangles) near(next.caps.vertices[index*3+2],7);
  } finally {evaluator.dispose();}
});
test('analysis batches isolate missing references from other valid results', () => {
  const bodies=[cube('a')];
  try {
    const result=runSolidAnalysis(bodies,{op:'batch',queries:[
      {id:'lost',op:'centerOfMass',bodies:['missing']},
      {id:'center',op:'centerOfMass',bodies:['a']},
      {id:'section',op:'section',planes:[{origin:[0,0,5],normal:[0,0,1]}]},
    ]});
    assert.match(result.results[0].error,/no longer exists/);
    near(result.results[1].result.center[0],5);
    near(result.results[2].result.caps.faces[0].area,100);
  } finally {dispose(bodies);}
});

test('a fully excluded body produces an authoritative empty cap result',()=>{
 const bodies=[cube('a')];
 try{const result=runSolidAnalysis(bodies,{op:'section',planes:[{origin:[0,0,-1],normal:[0,0,1]}]});assert.equal(result.caps.triangles.length,0);assert.equal(result.caps.faces.length,0);near(measureVolume(bodies[0].shape),1000);}
 finally{dispose(bodies);}
});

// The cut as the earlier code made it: the whole solid clipped by a half-space box per plane, then its flat faces on a plane.
function referenceSection(bodies, planes) {
  let total = 0;
  for (const body of bodies) {
    let clipped = body.shape.clone();
    try {
      for (const plane of planes) {
        const n = Math.hypot(...plane.normal), normal = plane.normal.map((x) => x / n), size = 1000;
        let tool = makeBox([-size, -size, -size], [size, size, 0]);
        const degrees = Math.acos(Math.max(-1, Math.min(1, normal[2]))) * 180 / Math.PI;
        if (degrees > 1e-10) { const d = [-normal[1], normal[0], 0]; const r = tool.rotate(degrees, [0, 0, 0], Math.hypot(...d) > 1e-12 ? d : [1, 0, 0]); tool.delete(); tool = r; }
        const placed = tool.translate(...plane.origin); tool.delete();
        try { const next = clipped.intersect(placed); clipped.delete(); clipped = next; } finally { placed.delete(); }
      }
      for (const face of clipped.faces) {
        const surface = face.surface;
        try {
          if (surface.surfaceType !== 'PLANE') continue;
          const c = face.center, at = c.toTuple(); c.delete();
          const nv = face.normalAt(at), fn = nv.toTuple(); nv.delete();
          if (planes.some((plane) => { const n = Math.hypot(...plane.normal), u = plane.normal.map((x) => x / n); return Math.abs(at.reduce((s, x, i) => s + (x - plane.origin[i]) * u[i], 0)) <= 1e-6 && Math.abs(Math.abs(fn.reduce((s, x, i) => s + x * u[i], 0)) - 1) <= 1e-7; })) total += measureArea(face);
        } finally { surface.delete(); face.delete(); }
      }
    } finally { clipped.delete(); }
  }
  return total;
}
const sectionArea = (bodies, planes) => runSolidAnalysis(bodies, { op: 'section', planes }).caps.faces.reduce((sum, face) => sum + face.area, 0);

test('the cut equals the flat faces of the whole solid clipped at the planes', () => {
  const box = makeBox([0, 0, 0], [20, 12, 10]), hole = makeCylinder(3, 10, [6, 6, 0]), drum = makeCylinder(4, 15, [30, 5, 0]);
  const bodies = [{ id: 'drilled', shape: box.cut(hole), display: {} }, { id: 'drum', shape: drum, display: {} }, cube('c', [0, 20, 0], [10, 30, 10])];
  box.delete(); hole.delete();
  try {
    for (const planes of [
      [{ origin: [0, 0, 5], normal: [0, 0, 1] }],
      [{ origin: [0, 0, 7.5], normal: [0, 0, -1] }],
      [{ origin: [6, 6, 5], normal: [1, 0.4, 0.3] }],
      [{ origin: [0, 0, 5], normal: [0, 0, 1] }, { origin: [8, 0, 0], normal: [1, 0, 0] }],
      [{ origin: [0, 0, 4], normal: [0, 0, 1] }, { origin: [0, 6, 0], normal: [0, -1, 0] }, { origin: [31, 0, 0], normal: [1, 1, 0] }],
    ]) {
      const expected = referenceSection(bodies, planes);
      assert.ok(expected > 0);
      near(sectionArea(bodies, planes), expected, 1e-6);
      near(sectionArea(bodies, planes), expected, 1e-6); // again, from what the first request learned about each body
    }
  } finally { dispose(bodies); }
});

test('a plane on a flat face of a body cuts only where the body is on the kept side', () => {
  const bodies = [cube('a')];
  try {
    // At the top face the body lies wholly below (kept): the top face is its cap, as the clipped solid has it.
    assert.equal(runSolidAnalysis(bodies, { op: 'section', planes: [{ origin: [0, 0, 10], normal: [0, 0, 1] }] }).caps.faces.length, 1);
    near(sectionArea(bodies, [{ origin: [0, 0, 10], normal: [0, 0, 1] }]), 100);
    // At the bottom face, with the body wholly on the cut-away side, nothing is left: no cap.
    near(sectionArea(bodies, [{ origin: [0, 0, 0], normal: [0, 0, 1] }]), 0);
    near(sectionArea(bodies, [{ origin: [0, 0, 0], normal: [0, 0, -1] }]), 100);
    near(sectionArea(bodies, [{ origin: [0, 0, 10], normal: [0, 0, -1] }]), 0);
    for (const height of [0, 10]) for (const sign of [1, -1]) near(sectionArea(bodies, [{ origin: [0, 0, height], normal: [0, 0, sign] }]), referenceSection(bodies, [{ origin: [0, 0, height], normal: [0, 0, sign] }]), 1e-6);
  } finally { dispose(bodies); }
});

test('bodies the plane misses are not cut, and every body still reports its progress', () => {
  const bodies = [cube('low'), cube('high', [0, 0, 20], [10, 10, 30]), cube('far', [50, 0, 0], [60, 10, 10])];
  try {
    const seen = [];
    const result = runSolidAnalysis(bodies, { op: 'section', planes: [{ origin: [0, 0, 5], normal: [0, 0, 1] }] }, (update) => seen.push(update.current));
    assert.deepEqual(result.caps.faces.map((face) => face.body).sort(), ['far', 'low'], 'the body above the plane is cut away, not cut');
    for (const face of result.caps.faces) near(face.area, 100);
    assert.deepEqual(seen, [0, 1, 2, 3]);
    assert.equal(runSolidAnalysis(bodies, { op: 'section', planes: [{ origin: [0, 0, 40], normal: [0, 0, 1] }] }).caps.faces.length, 0, 'a plane above everything cuts nothing');
  } finally { dispose(bodies); }
});
