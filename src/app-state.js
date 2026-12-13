// Live state shared by main.js and the modules split out of it: the parts of the app created at start-up and the values
// several of them read. An importer reads the exported binding directly (an ES module binding is live, so it always sees the
// current value, never a copy) and changes it only through the setter next to it, so every value has this one owner.

// ---- The editor and the geometry engine (main.js wires them; the shown document tab owns them) ----
export let editor;
export function setEditor(value) { editor = value; }
export let kernelState = 'loading';
export function setKernelState(value) { kernelState = value; }

// ---- Parts of the app created at start-up --------------------------------------------------------------
export let solidAnalysisUI;
export function setSolidAnalysisUI(value) { solidAnalysisUI = value; }

// ---- Command sessions: the open session of each command main.js runs, described where its command's code is ----
export let moveSession = null;
export function setMoveSession(value) { moveSession = value; }
export let faceSession = null;
export function setFaceSession(value) { faceSession = value; }
export let extrudeSession = null;
export function setExtrudeSession(value) { extrudeSession = value; }
export let roundSession = null;
export function setRoundSession(value) { roundSession = value; }
export let shellSession = null;
export function setShellSession(value) { shellSession = value; }
export let planeSession = null;
export function setPlaneSession(value) { planeSession = value; }

// ---- Handle drags of a new primitive (the Box panel's handles and its position gizmo) ------------------------
export let drag = null;
export function setDrag(value) { drag = value; }
export let positionDrag = null;
export function setPositionDrag(value) { positionDrag = value; }
