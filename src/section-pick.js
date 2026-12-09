// Section Analysis plane picking: what a viewport click would choose as the section's base plane, and what to tell the user.

// viewport.pickSupport() hit -> what the hover shows ({ origin } | { construction } | { face }) or null (empty space, curved face).
export const sectionHover = hit => !hit ? null : hit.kind === 'origin' ? { origin: hit.name } : hit.kind === 'construction' ? { construction: hit.id } : hit.face?.plane ? { face: hit.face } : null;
// A stable identity for a hover, '' for none.
export const sectionHoverKey = hover => hover?.face ? 'face:' + hover.face.body + '|' + hover.face.index : hover?.origin ? 'origin:' + hover.origin : hover?.construction ? 'construction:' + hover.construction : '';
// The analysis reference a hover becomes when clicked.
export const sectionRef = (hover, document) => hover?.origin ? { kind: 'origin', name: hover.origin } : hover?.construction ? { kind: 'construction', id: hover.construction }
  : hover?.face ? { kind: 'face', body: hover.face.body, index: hover.face.index, plane: hover.face.plane, pivot: hover.face.center, document } : null;
// A hidden origin cannot be picked (viewport.js originHit), so the prompt names only what a click can choose.
export function sectionPickPrompt({ originShown = true, construction = false } = {}) {
  return originShown ? 'Click an origin plane' + (construction ? ', a construction plane' : '') + ' or a flat face of a body'
    : 'Click a flat face of a body' + (construction ? ' or a construction plane' : '') + ' (the origin is hidden)';
}
// The plane patches are drawn through bodies, so a patch under the pointer wins over a face in front of it; Shift ignores the
// patches so a flat face a patch covers can still be chosen (viewport.js pickSupport options).
export const sectionPickOptions = shiftKey => shiftKey ? { facesOnly: true } : { planesFirst: true };
// Shift matters only while a patch can be under the pointer.
const shiftHelps = ({ originShown = true, construction = false } = {}) => originShown || construction;
// The status bar while picking.
export const sectionPickStatus = (options = {}) => 'Section Analysis · ' + sectionPickPrompt(options) + (shiftHelps(options) ? ' · Shift: pick a face behind a plane' : '') + ' · Esc: Close';
// The panel note while picking.
export const sectionPickNote = (options = {}) => sectionPickPrompt(options) + '.' + (shiftHelps(options) ? ' Hold Shift for a face behind a plane.' : '');
