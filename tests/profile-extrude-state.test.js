import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createEditor} from '../src/editor.js';
import {circleSketch,extrudeOf} from './sketch-fixtures.js';
test('automatic preview metadata is fenced/coalesced with the matching mesh and never persisted',async()=>{
 const requests=[];const kernel={evaluate:(f,o)=>new Promise(resolve=>requests.push({f,o,resolve})),cancel(){}};
 const editor=createEditor(kernel);const s=circleSketch(10,[0,0],{id:'f1'});editor.begin(s);const save=editor.apply(editor.state.draft);requests.shift().resolve(null);await save;
 const f=extrudeOf(s,['e1'],10,'new','f2');editor.begin(f);
 const a=editor.preview(f,{inferProfileOperation:'f2'});
 const b=editor.preview({...f,distance:-5},{inferProfileOperation:'f2'});
 const c=editor.preview({...f,distance:7,operation:'new'});
 assert.equal(await b,false,'intermediate request coalesced');
 requests.shift().resolve({mesh:{volume:999},operation:'cut'});assert.equal(await a,false,'superseded: its caller hears so');
 // The finished build is shown (newer than the screen) with the operation inferred for that very build, never for another.
 assert.equal(editor.state.previewFeature.distance,10);assert.equal(editor.state.previewFeature.operation,'cut');assert.equal(editor.state.previewMesh.volume,999);
 assert.equal(editor.state.previewPending,true);assert.equal(requests.length,1);
 requests.shift().resolve({volume:7});assert.equal(await c,true);assert.equal(editor.state.previewFeature.operation,'new');assert.equal(editor.state.previewMesh.volume,7);
 const d=editor.preview({...f,distance:20},{inferProfileOperation:'f2'});const old=requests.shift();editor.cancel();old.resolve({mesh:null,operation:'cut'});assert.equal(await d,false);assert.equal(editor.state.previewFeature,null);
 editor.begin(f);const e=editor.preview(f,{inferProfileOperation:'f2'});requests.shift().resolve({mesh:null,operation:'cut'});assert.equal(await e,true);assert.equal(editor.state.previewMesh,null);assert.equal(editor.state.previewFeature.operation,'cut');
 const commit=editor.apply({...f,operation:'cut'});const job=requests.shift();assert.deepEqual(job.o,{accepted:true},'the commit is an accepted document, not a classification');assert.equal(job.f.at(-1).operation,'cut');job.resolve(null);assert.equal(await commit,true);assert.equal(editor.state.features.at(-1).operation,'cut');
});
