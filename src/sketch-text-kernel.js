// Touching letters of sketch text as exact faces (sketch-text.js clusters). Each letter's region is built from its own exact outline
// (kernel.js profileFace: lines and Bezier edges); letters picked together are united here with OCCT's planar Boolean (fuse, then
// the coplanar pieces merged into one face), and a region around them has their united outline cut out. The result must be one
// valid face; when it is not (letters that meet only at a point, or a Boolean that fails) the profile is refused with a message
// naming the letters, never approximated.
import { cast, getOC } from 'replicad';
import { isValidShape } from './face-ops-kernel.js';

const free = (items) => items.forEach((item) => { try { item?.delete(); } catch { /* already freed */ } });

// Whether a profile needs this module: picked regions of touching letters (`parts`) or holes that are touching letters (`unite`).
export const needsUnion = (profile) => Boolean(profile.parts?.length) || (profile.holes ?? []).some((hole) => hole.unite);

// An OCCT Boolean of two shapes, its coplanar faces merged (their exact edges kept), or null when it fails. The inputs stay the
// caller's.
function boolean(kind, a, b) {
  const oc = getOC();
  const builder = new oc[kind](a.wrapped, b.wrapped);
  try {
    builder.Build();
    if (!builder.IsDone()) return null;
    // Coplanar faces are merged into one; edges are left as they are (merging the letters' Bezier edges into one curve would
    // approximate them).
    builder.SimplifyResult(false, true, 1e-3);
    return cast(builder.Shape());
  } catch {
    return null;
  } finally { builder.delete(); }
}
// The union of faces (taken), or null.
function fuseAll(faces) {
  let result = faces[0];
  for (let i = 1; i < faces.length; i++) {
    const next = result ? boolean('BRepAlgoAPI_Fuse', result, faces[i]) : null;
    free([result, faces[i]]);
    result = next;
  }
  return result;
}
// The one valid face of `shape` (taken), or null.
function oneFace(shape) {
  if (!shape) return null;
  const faces = shape.faces;
  shape.delete();
  if (faces.length !== 1) { free(faces); return null; }
  if (!isValidShape(faces[0])) { free(faces); return null; }
  return faces[0];
}
const refusal = (label) => new Error(`The touching letters ${label || ''} cannot be united into one exact profile (they meet only at a point, or their outlines could not be united exactly): change the text or the font.`.replace('letters  ', 'letters '));

// The exact face of a profile that needsUnion. `faceOf(profile)` builds the face of a plain profile (or of a part, which may itself
// need this module). Returns a Face the caller owns; throws a refusal naming the letters.
export function unitedProfileFace(profile, faceOf) {
  if (profile.parts?.length) {
    const faces = [];
    try { for (const part of profile.parts) faces.push(faceOf(part)); } catch (error) { free(faces); throw error; }
    const face = oneFace(fuseAll(faces));
    if (!face) throw refusal(profile.uniteLabel);
    return face;
  }
  const groups = new Map();
  for (const hole of profile.holes) if (hole.unite) { if (!groups.has(hole.unite)) groups.set(hole.unite, []); groups.get(hole.unite).push(hole); }
  let face = faceOf({ ...profile, holes: profile.holes.filter((hole) => !hole.unite) });
  for (const loops of groups.values()) {
    const tools = [];
    try { for (const loop of loops) tools.push(faceOf({ outer: loop, holes: [] })); } catch (error) { free([face, ...tools]); throw error; }
    const tool = fuseAll(tools);
    const cut = tool ? boolean('BRepAlgoAPI_Cut', face, tool) : null;
    free([face, tool]);
    face = oneFace(cut);
    if (!face) throw refusal(loops[0].uniteLabel);
  }
  return face;
}
