// What the one Extrude panel's Profile chip says about the pick, for sketch profiles and faces alike. Pure: extrude-ui.js passes what is
// open and writes the result to #extrude-panel (data-pick) and #extrude-profile (its text).
//   empty     the Extrude is open with nothing picked yet
//   profile   { profiles, curves } of an open sketch-profile Extrude (counts), or null
//   faces     the number of faces of an open face Extrude (0: none open)
//   mixed     the number of sketch profiles picked beside those faces (a mixed Extrude, extrude.js)
// Returns { pick, text }: pick is 'none', 'profiles', 'curves', 'faces' or 'mixed' (null when no Extrude is open).
import { featuresBefore } from './timeline-view.js';

const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function extrudePickOf({ empty = false, profile = null, faces = 0, mixed = 0 } = {}) {
  if (empty) return { pick: 'none', text: 'Select' };
  if (profile) {
    const text = [profile.profiles ? count(profile.profiles, 'sketch profile') : '', profile.curves ? `${count(profile.curves, 'sketch curve')} (thin)` : ''].filter(Boolean).join(' + ');
    return { pick: profile.profiles ? 'profiles' : 'curves', text };
  }
  if (faces > 0 && mixed > 0) return { pick: 'mixed', text: `${count(mixed, 'sketch profile')}, ${count(faces, 'face')}` };
  if (faces > 0) return { pick: 'faces', text: count(faces, 'face') };
  return { pick: null, text: 'Select' };
}

// The sketches whose closed profiles the open Extrude may take (sketch-ui.js gives only these hover and clicks): the ones before the
// step in the timeline, as the step reads only the model before it (extrude-ui.js extrudeProfileSource). A re-edited step leaves out the
// sketches made after it, which are shown while the marker is past them; a new step sits at the marker, after every shown sketch.
// A sketch before the step is offered whatever it is placed on. `state`: the editor state (draftIndex null: a new step).
export function profileSketchesBefore(state) {
  return featuresBefore(state, state.draftIndex ?? Infinity).filter((feature) => feature.type === 'sketch').map((feature) => feature.id);
}
