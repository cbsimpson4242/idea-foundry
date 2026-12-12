import { checkFaceName, storedFaceName } from './face-names.js';

// A guarded exact face reference, distinct from its supporting plane and gizmo pivot. It may carry the face's persistent `name`
// (face-names.js; a face Extrude's faces), which the kernel finds the face by first.
export function validateFaceReference(reference) {
 if(reference===undefined)return;
 if(!reference||!Number.isInteger(reference.index)||reference.index<0||!Array.isArray(reference.center)||reference.center.length!==3||!reference.center.every(Number.isFinite))throw new Error('Choose a valid exact face reference.');
 checkFaceName(reference.name,'face',{body:false});
 if(reference.bounds!==undefined&&!validBounds(reference.bounds))throw new Error('Choose a valid exact face reference.');
}
// `bounds`: the box the picked face covered, [[min x, y, z], [max x, y, z]] (a named face Extrude face: what tells the pieces of that
// face, split since, from other faces of the same name; face-names.js insideExtent).
const validBounds=(bounds)=>Array.isArray(bounds)&&bounds.length===2&&bounds.every((corner)=>Array.isArray(corner)&&corner.length===3&&corner.every(Number.isFinite))&&bounds[0].every((value,axis)=>value<=bounds[1][axis]);
const boundsOf=(face)=>(face?.bounds?.min&&face?.bounds?.max?[[...face.bounds.min],[...face.bounds.max]]:null);
// `named`: keep the face record's persistent name too, and the box the face covers.
export function exactFaceReference(face, { named = false } = {}) {
 const reference={index:face?.index,center:face?.center};
 validateFaceReference(reference);
 const bounds=named&&face?.name?boundsOf(face):null;
 return {index:reference.index,center:[...reference.center],...(named&&face?.name?{name:storedFaceName(face.name)}:{}),...(bounds?{bounds}:{})};
}
export const faceReferenceEqual=(a,b)=>a===undefined&&b===undefined||Boolean(a&&b)&&a.index===b.index&&a.center.every((value,axis)=>value===b.center[axis])&&JSON.stringify(a.name??null)===JSON.stringify(b.name??null)&&JSON.stringify(a.bounds??null)===JSON.stringify(b.bounds??null);
