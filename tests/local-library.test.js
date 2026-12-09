
import assert from 'node:assert/strict';
import test from 'node:test';
import {createLocalLibrary,createMemoryLibraryStorage,validateLibraryDocument} from '../src/local-library.js';
const validator=async geometry=>{if(geometry.includes('bad'))throw new Error('Invalid solid');return {geometry,descriptor:{volume:geometry.length,verified:true}};};
test('persistent versions keep old geometry and rederive imported metrics',async()=>{
 const storage=createMemoryLibraryStorage();const lib=await createLocalLibrary({storage,validateGeometry:validator,makeId:()=> 'a'});
 await lib.add({name:'Bracket',project:'Fixtures',geometry:['one']});
 await lib.update('a',{name:'Bracket 2',project:'Fixtures',geometry:['two','three']});
 assert.equal(lib.get('a').version,2);assert.deepEqual(lib.get('a',1).geometry,['one']);
 const reopened=await createLocalLibrary({storage,validateGeometry:validator});
 assert.equal(reopened.list().length,1);assert.equal(reopened.get('a').descriptor.volume,2);
 const copy=await createLocalLibrary({storage:createMemoryLibraryStorage(),validateGeometry:validator});
 assert.equal(await copy.import(lib.export()),1);assert.equal(copy.get('a').descriptor.verified,true);
 await assert.rejects(copy.import(lib.export()),/already exists/);
});
test('invalid imports and failed persistence cannot partially replace a library',async()=>{
 let fail=false;const base=createMemoryLibraryStorage(),storage={read:base.read,write:async value=>{if(fail)throw new Error('Storage full');await base.write(value);}};
 const lib=await createLocalLibrary({storage,validateGeometry:validator,makeId:()=> 'a'});
 await lib.add({name:'A',geometry:['good']});const before=lib.export();
 await assert.rejects(lib.import({format:'idea-foundry-component-library',version:1,entries:[{id:'b',revisions:[{version:1,name:'B',geometry:['bad']}]}]}),/Invalid solid/);
 assert.equal(lib.export(),before);fail=true;await assert.rejects(lib.remove('a'),/Storage full/);assert.equal(lib.export(),before);
});
test('untrusted persisted descriptors are recomputed and writes serialize',async()=>{
 const storage=createMemoryLibraryStorage({format:'idea-foundry-component-library',version:1,entries:[{id:'a',revisions:[{version:1,name:'A',geometry:['one'],descriptor:{volume:999}}]}]});
 let id=0;const lib=await createLocalLibrary({storage,validateGeometry:validator,makeId:()=> 'new'+ ++id});
 assert.equal(lib.get('a').descriptor.volume,1);
 await Promise.all([lib.add({geometry:['one']}),lib.add({geometry:['two']})]);assert.equal(lib.list().length,3);
 assert.throws(()=>validateLibraryDocument({format:'idea-foundry-component-library',version:1,entries:[{id:'x',revisions:[{version:2,geometry:['x']},{version:1,geometry:['y']}]}]}),/increase/);
});
