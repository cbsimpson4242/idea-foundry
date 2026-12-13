// The instant previews of the sketch profile Extrude (sketch-ui.js) and of the Hole (create-ui.js), which main.js wires to those
// modules and render() draws.
import { featureEqual } from './document.js';
import { buildProfileExtrudeProxy } from './extrude-proxy.js';
import { withTargets } from './extrude-targets.js';
import { buildHoleProxy } from './hole-preview.js';
import { committedStep, instantCommand, lastStep } from './instant-command.js';
import { featureProvider, instantPreview } from './instant-preview.js';
import { isValid } from './primitive-ui.js';
import { createUI, editor, sketchUI } from './app-state.js';
// Whether the last render drew the sketch profile Extrude's instant preview (the sketch panel then leaves the status to render.js).
export let profileShown = false;
export function setProfileShown(value) { profileShown = value; }
// Sketch profile Extrude (sketch-ui.js instantExtrusion, extrude-proxy.js): the profiles' prism over the model. While the operation
// is the kernel's inferred default, the exact preview of the same distance is the exact picture whichever operation it inferred.
// While the kernel still infers the operation or the participating bodies (Objects), the exact preview carries what it chose.
const profileEqual = (a, b) => {
  const extrusion = sketchUI?.instantExtrusion();
  const operated = extrusion?.explicit === false ? { ...b, operation: a.operation } : b;
  return featureEqual(a, extrusion?.autoTargets ? withTargets(operated, a.targets ?? null) : operated);
};
export const profileCommand = instantCommand({
  instant: (state) => profileInstant(state),
  candidate: () => { const extrusion = sketchUI?.instantExtrusion(); return extrusion && isValid(extrusion.feature) ? extrusion.feature : null; },
  ready: () => Boolean(sketchUI?.instantExtrusion()) && editor.state.draft?.type === 'profile-extrude' && !editor.state.pending,
  preview: () => sketchUI.requestExtrusionPreview(),
  equal: profileEqual,
});
export function profileInstant(state) {
  const extrusion = sketchUI?.instantExtrusion();
  if (!extrusion || state.draft?.type !== 'profile-extrude') return null;
  const { feature, plane, profiles, explicit } = extrusion;
  return instantPreview({ provider: featureProvider({ kind: 'profile-extrude', candidate: isValid(feature) ? feature : null, base: lastStep(state) ? extrusion.base ?? null : null,
    committed: committedStep(state), equal: profileEqual, build: (mesh, f) => buildProfileExtrudeProxy(mesh, f, { plane, profiles, infer: !explicit }) }), state, memo: profileCommand.memo });
}
// Create > Hole (create-ui.js, hole-preview.js): while the exact preview of the hole's current values is not on screen (a drag of the
// centre or the depth arrow, a typed value), the model before the hole is drawn with each hole cut out exactly per fragment and its
// walls drawn in, at once. A drag asks for the exact build when the pointer rests or lets go. The ghost (create-ui.js ghost) shows
// the hole's whole shape through the material whichever picture is on screen.
export const holeCommand = instantCommand({
  instant: (state) => holeInstant(state),
  candidate: () => createUI?.holeCandidate() ?? null,
  ready: () => Boolean(createUI?.active) && createUI.kind === 'hole' && editor.state.draft?.type === 'hole' && !editor.state.pending,
  preview: () => createUI.refresh(),
});
export function holeInstant(state) {
  if (!createUI?.active || createUI.kind !== 'hole' || state.draft?.type !== 'hole') return null;
  const drawn = createUI.holeGeometry();
  return instantPreview({ provider: featureProvider({ kind: 'hole', candidate: drawn?.candidate ?? null, base: lastStep(state) ? createUI.pickMesh() ?? null : null,
    committed: committedStep(state), equal: featureEqual, build: (mesh) => buildHoleProxy(mesh, drawn.candidate, drawn.axes, drawn.depths) }), state, memo: holeCommand.memo });
}
