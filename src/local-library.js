
const clone = value => structuredClone(value);
const ENTRY_LIMIT = 100, BYTE_LIMIT = 50000000;
const label = (value, fallback) => {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 160) {
    if (value === undefined) return fallback;
    throw new Error('Use a name or project between one and160 characters.');
  }
  return value.trim();
};
const geometry = value => {
  if (!Array.isArray(value) || !value.length || value.length > 1000 || value.some(s => typeof s !== 'string' || !s.length)) throw new Error('Library components need serialized solid geometry.');
  if (value.reduce((n,s) => n+s.length,0) > BYTE_LIMIT) throw new Error('The component exceeds the50 MB geometry budget.');
  return [...value];
};
export function validateLibraryDocument(input) {
  if (!input || input.format !== 'idea-foundry-component-library' || input.version !== 1 || !Array.isArray(input.entries) || input.entries.length > ENTRY_LIMIT) throw new Error('Choose a version1 local component library with at most100 entries.');
  const ids = new Set();
  const entries = input.entries.map(entry => {
    if (typeof entry?.id !== 'string' || !entry.id || entry.id.length > 160 || ids.has(entry.id)) throw new Error('Library entry identifiers must be unique.');
    ids.add(entry.id);
    if (!Array.isArray(entry.revisions) || !entry.revisions.length || entry.revisions.length > 100) throw new Error('Each entry needs between one and100 versions.');
    let previous = 0;
    const revisions = entry.revisions.map(revision => {
      if (!Number.isSafeInteger(revision?.version) || revision.version <= previous) throw new Error('Library versions must increase.');
      previous = revision.version;
      return {version:revision.version,name:label(revision.name,'Component'),project:label(revision.project,'Local library'),geometry:geometry(revision.geometry)};
    });
    return {id:entry.id,revisions};
  });
  const output = {format:'idea-foundry-component-library',version:1,entries};
  if (JSON.stringify(output).length > BYTE_LIMIT) throw new Error('The local library exceeds its50 MB budget.');
  return output;
}
export function createMemoryLibraryStorage(initial=null) {
  let stored=clone(initial);
  return {async read(){return clone(stored);},async write(value){stored=clone(value);}};
}
export function createIndexedLibraryStorage({indexedDB=globalThis.indexedDB,name='idea-foundry-local-components'}={}) {
  if (!indexedDB) throw new Error('This browser does not provide local component storage.');
  const database = new Promise((resolve,reject) => {
    const request=indexedDB.open(name,1);
    request.onupgradeneeded=()=>request.result.createObjectStore('library');
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error??new Error('Could not open the local library.'));
    request.onblocked=()=>reject(new Error('Close another library window to finish the storage upgrade.'));
  });
  const transact = async(mode,operation) => {
    const db=await database;
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('library',mode),request=operation(tx.objectStore('library'));let result;
      request.onsuccess=()=>{result=request.result;};
      tx.oncomplete=()=>resolve(clone(result));
      tx.onabort=tx.onerror=()=>reject(tx.error??request.error??new Error('Local library storage failed.'));
    });
  };
  return {read:()=>transact('readonly',store=>store.get('document')),write:value=>transact('readwrite',store=>store.put(clone(value),'document')),async close(){(await database).close();}};
}
// validateGeometry is supplied by the exact geometry worker. Import never trusts
// descriptors from a JSON file: every new version is checked and described again.
export async function createLocalLibrary({storage=createIndexedLibraryStorage(),validateGeometry,makeId=()=>globalThis.crypto.randomUUID()}={}) {
  if (typeof validateGeometry !== 'function') throw new Error('An exact solid validator is required.');
  let document=validateLibraryDocument((await storage.read())??{format:'idea-foundry-component-library',version:1,entries:[]});
  const listeners=new Set();let tail=Promise.resolve();
  const serial=task=>{const result=tail.then(task);tail=result.catch(()=>{});return result;};
  const find=id=>{const entry=document.entries.find(e=>e.id===id);if(!entry)throw new Error('That local library component is missing.');return entry;};
  const normalize=async input=>{
    const checked=await validateGeometry(geometry(input.geometry));
    if (!checked || !checked.descriptor || !checked.geometry) throw new Error('The geometry worker did not validate this component.');
    return {name:label(input.name,'Component'),project:label(input.project,'Local library'),geometry:geometry(checked.geometry),descriptor:clone(checked.descriptor)};
  };
  const commit=async next=>{
    const structural=validateLibraryDocument(next);
    // Descriptors are recomputed at every geometry entry point and are local-only.
    const saved={...structural,entries:next.entries};
    if(JSON.stringify(saved).length>BYTE_LIMIT)throw new Error('The local library exceeds its50 MB budget.');
    await storage.write(saved);document=clone(saved);listeners.forEach(listener=>listener());return true;
  };
  // Persisted descriptor caches are also untrusted after a browser restart.
  for(const entry of document.entries)for(const revision of entry.revisions){
    const checked=await normalize(revision);Object.assign(revision,checked);
  }
  const revision=(entry,version)=>{const result=version===undefined?entry.revisions.at(-1):entry.revisions.find(r=>r.version===version);if(!result)throw new Error('That component version is missing.');return result;};
  return {
    list(){return document.entries.map(entry=>({id:entry.id,...clone(revision(entry))}));},
    get(id,version){return {id,...clone(revision(find(id),version))};},
    versions(id){return find(id).revisions.map(r=>({version:r.version,name:r.name,project:r.project}));},
    subscribe(listener){listeners.add(listener);return()=>listeners.delete(listener);},
    add(input){return serial(async()=>{if(document.entries.length>=ENTRY_LIMIT)throw new Error('The library already has100 entries.');const normalized=await normalize(input),id=makeId();if(document.entries.some(e=>e.id===id))throw new Error('The generated component identifier already exists.');const next=clone(document);next.entries.push({id,revisions:[{version:1,...normalized}]});await commit(next);return {id,...clone(next.entries.at(-1).revisions[0])};});},
    update(id,input){return serial(async()=>{const entry=find(id);if(entry.revisions.length>=100)throw new Error('This component already has100 versions.');const normalized=await normalize(input),next=clone(document),target=next.entries.find(e=>e.id===id);target.revisions.push({version:entry.revisions.at(-1).version+1,...normalized});await commit(next);return {id,...clone(target.revisions.at(-1))};});},
    remove(id){return serial(async()=>{find(id);const next=clone(document);next.entries=next.entries.filter(e=>e.id!==id);return commit(next);});},
    export(){return JSON.stringify(validateLibraryDocument(document),null,2);},
    import(input){return serial(async()=>{const candidate=validateLibraryDocument(typeof input==='string'?JSON.parse(input):input),next=clone(document);if(candidate.entries.some(e=>next.entries.some(old=>old.id===e.id)))throw new Error('A library identifier already exists; remove that entry before importing its replacement.');if(next.entries.length+candidate.entries.length>ENTRY_LIMIT)throw new Error('The import exceeds100 library entries.');for(const entry of candidate.entries){const revisions=[];for(const r of entry.revisions)revisions.push({version:r.version,...await normalize(r)});next.entries.push({id:entry.id,revisions});}await commit(next);return candidate.entries.length;});},
    async close(){await tail;await storage.close?.();}
  };
}
