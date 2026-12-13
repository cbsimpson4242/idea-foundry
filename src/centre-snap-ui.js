// Centre snap while a primitive is placed (centre-snap.js): the support face's centre marker, the circle centre markers the pointer
// brings up before the first click, and what the pointer snaps to.
import { selectView, selectionAllowed } from './canvas-selection.js';
import { CENTRE_EDGE_RADIUS, centreOnPlane, centresOfFace, circleEdges, concentricCentres, nextShownCentres, offeredCentres, uniqueCentres } from './centre-snap.js';
import { CENTER_SNAP_PX, footprintCentre, isAtCenter, supportCenter } from './face-center.js';
import { resolveSelection } from './face-selection.js';
import { base, candidate, current, isValid, supportFromPick } from './primitive-ui.js';
import { container } from './app-elements.js';
import { relativePoint } from './app-hooks.js';
import { centerMarker, centerMarkerState, centreMarkers, displayedMesh, editor, moveSession, planeSession, positionDrag, setCenterMarkerState, sketchUI, supportPlane, viewport } from './app-state.js';
import { selectedKeys } from './selection-state.js';
// The support face's centre marker, its latest state, and what the pointer snaps to before the first click (anchorSnap in
// centre-snap.js: the support face's centre or a circle centre, or null).
export let cornerSnap = null;
export function setCornerSnap(value) { cornerSnap = value; }
// Circle centre markers while a primitive is placed (centre-markers.js), and the ones the pointer brought up before the first click.
let anchorCentres = [];
// Marks the centre of the face a primitive is being placed on (not the primitive's own anchor, which
// is the cursor before the first click and the Move gizmo's pivot dot afterwards) and reports when
// that anchor / the footprint centre sits exactly on it.
export function renderCenterMarker() {
  const tool = current().state;
  const selected = selectionAllowed(editor.state) ? resolveSelection(selectedKeys, editor.state.mesh?.faces ?? []) : [];
  const selectedCentre = selected.length === 1 ? supportCenter(supportFromPick({ kind: 'face', face: selected[0] })) : null;
  const centre = tool.faceCenter ?? selectedCentre;
  const active = centre && !sketchUI?.active && !moveSession && !planeSession && (selectedCentre || ['corner', 'size', 'edit'].includes(tool.phase));
  if (tool.phase !== 'corner') cornerSnap = null;
  if (!active) {
    setCenterMarkerState(null);
    container.dataset.supportCenter = '';
    centerMarker?.update(null);
    return;
  }
  let aligned = false;
  if (tool.phase === 'corner') aligned = Boolean(cornerSnap) && isAtCenter(cornerSnap.uv, centre);
  else if (tool.phase === 'size') aligned = isAtCenter(tool.corner, centre);
  else if (editor.state.draft && base) {
    const feature = candidate();
    aligned = isValid(feature) && isAtCenter(footprintCentre(feature), centre);
  }
  setCenterMarkerState({ world: centre.world, aligned });
  container.dataset.supportCenter = JSON.stringify({ world: centre.world, uv: centre.uv, aligned, phase: tool.phase });
  centerMarker?.update(centerMarkerState);
}
// ---- Centre snap while a primitive is placed (centre-snap.js) -----------------------------------------------------------------
// Before the first click (a Cylinder's centre, a Box's corner) every circle that bounds the support face shows a marker at its centre,
// and so does a circular edge near the pointer anywhere on the shown model (another body, a parallel face) or the circles bounding
// the face under the pointer; a click near a marker puts the anchor on that circle's axis (anchorPoint). While the placed primitive is
// dragged in its plane, its footprint centre snaps to the centre of a circle about the plane normal (the marker shows it snapped).
// Hidden bodies are not in the shown model, and the picks leave out what a section analysis cuts away, as for Create > Hole.
const circleEdgeLists = new WeakMap();
function circleEdgesOf(mesh) {
  if (!mesh) return [];
  let list = circleEdgeLists.get(mesh);
  if (!list) circleEdgeLists.set(mesh, list = circleEdges(mesh));
  return list;
}
export function shownAnchorCentres() {
  const { support } = current().state;
  return uniqueCentres([...(support?.face ? centresOfFace(displayedMesh, support.face) : []), ...anchorCentres]);
}
export function showAnchorCentresAt(event) {
  const edges = circleEdgesOf(displayedMesh);
  if (!viewport || !edges.length) return;
  const edge = viewport.pickInspectEdge(edges, event.clientX, event.clientY, CENTRE_EDGE_RADIUS, { stable: true });
  const offered = edge ? offeredCentres(displayedMesh, edge, null) : offeredCentres(displayedMesh, null, viewport.pickFace(event.clientX, event.clientY));
  anchorCentres = nextShownCentres(anchorCentres, offered, relativePoint(event), (point) => viewport.project(point));
}
export const anchorSignature = () => JSON.stringify([cornerSnap?.kind ?? null, cornerSnap?.centre?.key ?? null, anchorCentres.map((centre) => centre.key)]);
// What a move drag of the placed primitive snaps to: the support face's centre (face-center.js) and the circle centres about the
// support plane's normal on the shown model, all in plane coordinates.
export function dragTargets() {
  const faceCentre = current().state.faceCenter;
  const circles = supportPlane ? concentricCentres(selectView.mesh, supportPlane).filter((centre) => viewport.bodyVisible(centre.body) && viewport.pointVisible(centre.point)) : [];
  return [...(faceCentre ? [{ uv: faceCentre.uv, pixels: CENTER_SNAP_PX }] : []), ...circles.map((centre) => ({ uv: centreOnPlane(centre, supportPlane), centre }))];
}
export function renderAnchorCentres() {
  const { phase } = current().state;
  if (phase !== 'corner') anchorCentres = [];
  const snappedKey = cornerSnap?.centre?.key ?? null;
  const list = phase === 'corner' ? shownAnchorCentres().map((centre) => ({ key: centre.key, point: centre.point, state: centre.key === snappedKey ? 'hover' : 'normal' }))
    : positionDrag?.centre ? [{ key: positionDrag.centre.key, point: positionDrag.centre.point, state: 'snapped' }] : [];
  centreMarkers?.update(list);
  container.dataset.anchorSnap = phase === 'corner' && cornerSnap ? JSON.stringify({ kind: cornerSnap.kind, key: snappedKey, uv: cornerSnap.uv }) : '';
}
