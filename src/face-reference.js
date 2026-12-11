import { checkFaceName, storedFaceName } from './face-names.js';

// A guarded exact face reference, distinct from its supporting plane and gizmo pivot. It may carry the face's persistent `name`
// (face-names.js; a face Extrude's faces), which the kernel finds the face by first.
export function validateFaceReference(reference) {
 if(reference===undefined)return;
 if(!reference||!Number.isInteger(reference.index)||reference.index<0||!Array.isArray(reference.center)||reference.center.length!==3||!reference.center.every(Number.isFinite))throw new Error('Choose a valid exact face reference.');
 checkFaceName(reference.name,'face',{body:false});
}
// `named`: keep the face record's persistent name too.
export function exactFaceReference(face, { named = false } = {}) {
 const reference={index:face?.index,center:face?.center};
 validateFaceReference(reference);
 return {index:reference.index,center:[...reference.center],...(named&&face?.name?{name:storedFaceName(face.name)}:{})};
}
export const faceReferenceEqual=(a,b)=>a===undefined&&b===undefined||Boolean(a&&b)&&a.index===b.index&&a.center.every((value,axis)=>value===b.center[axis])&&JSON.stringify(a.name??null)===JSON.stringify(b.name??null);
