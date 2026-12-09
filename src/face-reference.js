// A guarded exact face reference, distinct from its supporting plane and gizmo pivot.
export function validateFaceReference(reference) {
 if(reference===undefined)return;
 if(!reference||!Number.isInteger(reference.index)||reference.index<0||!Array.isArray(reference.center)||reference.center.length!==3||!reference.center.every(Number.isFinite))throw new Error('Choose a valid exact face reference.');
}
export function exactFaceReference(face) {
 const reference={index:face?.index,center:face?.center};
 validateFaceReference(reference);
 return {index:reference.index,center:[...reference.center]};
}
export const faceReferenceEqual=(a,b)=>a===undefined&&b===undefined||Boolean(a&&b)&&a.index===b.index&&a.center.every((value,axis)=>value===b.center[axis]);
