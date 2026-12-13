// Drag frames: while a handle drag is live, render() draws what it changes once per animation frame (see the comment below), and
// DRAG_SETTLE_MS is how long the pointer rests before a drag asks for the exact preview.
import { render } from './app-hooks.js';
import { drag, editor, extrudeSession, faceSession, kernelState, moveSession, planeSession, positionDrag, roundSession, shellSession } from './app-state.js';

export const DRAG_SETTLE_MS = 200;
export let dragPreviewTimer = 0;
export function setDragPreviewTimer(value) { dragPreviewTimer = value; }
let dragFrame = 0;
// Drag frames. While a handle drag is live (handleDragging), what it changes is drawn once per animation frame through
// render(state, { drag: true }): the model with the instant or exact preview, the handles and their value field, the dragged
// command's panel, the status line and the data-* hooks. The rest of the interface (other panels, the Browser, the timeline, the
// ribbon) cannot change during a handle drag and is left to the full render, which runs when the drag ends (each gizmo's end
// handler renders; the sketch profile Extrude's end asks for a frame, which is full once the drag is over) and at once for an
// editor change that is not just a new preview of the same command (another draft, a pending operation, an error, another
// document). render() stays the one description of the interface: a drag frame is a part of it, and the full render after it
// leaves the page as if no drag frame had been drawn. (A refresh when the pointer rests would not do: on a loaded machine the
// gaps between pointer events are long enough to look like rests, and every full render then costs a frame.)
// The shape (renderedShape) of the state the last full render drew.
export let fullRendered = null;
export function setFullRendered(value) { fullRendered = value; }
// The sketch profile Extrude's arrows (sketch-ui.js) are being dragged: from their gizmo's start to its end.
export let profileDragging = false;
export function setProfileDragging(value) { profileDragging = value; }
export const handleDragging = () => Boolean(drag || positionDrag || moveSession?.drag || faceSession?.drag || extrudeSession?.drag || roundSession?.drag || shellSession?.drag || planeSession?.drag
  || (profileDragging && editor.state.draft?.type === 'profile-extrude'));
export const renderedShape = (state) => ({ draft: state.draft?.id ?? null, type: state.draft?.type ?? null, pending: state.pending, error: state.error, document: state.documentId, kernel: kernelState });
const sameShape = (a, b) => Boolean(a && b) && Object.keys(a).every((key) => a[key] === b[key]);
export const dragFrameFits = (state) => handleDragging() && sameShape(renderedShape(state), fullRendered);
function drawDragFrame() {
  const state = editor.state;
  render(state, { drag: dragFrameFits(state) });
}
// What the dragged command changed about itself (the Fillet / Chamfer size search) is drawn as a drag frame while the drag lasts.
export const renderInDrag = (state = editor.state) => render(state, { drag: dragFrameFits(state) });
export const scheduleDragRender = () => {
  if (dragFrame) return;
  dragFrame = requestAnimationFrame(() => { dragFrame = 0; drawDragFrame(); });
};
export const stopDragPreviewTimer = () => { clearTimeout(dragPreviewTimer); dragPreviewTimer = 0; };
