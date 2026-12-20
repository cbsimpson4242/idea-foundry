// Live state shared by main.js and the modules split out of it: the parts of the app created at start-up and the values
// several of them read. An importer reads the exported binding directly (an ES module binding is live, so it always sees the
// current value, never a copy) and changes it only through the setter next to it, so every value has this one owner.

// ---- The editor and the geometry engine (main.js wires them; the shown document tab owns them) ----
export let editor;
export function setEditor(value) { editor = value; }
export let kernelState = 'loading';
export function setKernelState(value) { kernelState = value; }
export let kernelError = '';
export function setKernelError(value) { kernelError = value; }
// The kernel client's last report (kernel-client.js onState): download progress, single-threaded mode, whether Restart helps.
export let kernelDetail = {};
export function setKernelDetail(value) { kernelDetail = value; }

// ---- The viewport and its parts (main.js creates them when the viewport starts) ----
export let viewport;
export function setViewport(value) { viewport = value; }
export let viewportError = '';
export function setViewportError(value) { viewportError = value; }
export let viewCube;
export function setViewCube(value) { viewCube = value; }
export let gizmo;
export function setGizmo(value) { gizmo = value; }
export let faceGizmo;
export function setFaceGizmo(value) { faceGizmo = value; }
export let faceGizmoCentre = null;
export function setFaceGizmoCentre(value) { faceGizmoCentre = value; }
export let gizmoField;
export function setGizmoField(value) { gizmoField = value; }
export let edgeLayer;
export function setEdgeLayer(value) { edgeLayer = value; }
export let centerMarker;
export function setCenterMarker(value) { centerMarker = value; }
export let centerMarkerState = null;
export function setCenterMarkerState(value) { centerMarkerState = value; }
export let centreMarkers;
export function setCentreMarkers(value) { centreMarkers = value; }
export let displayedMesh = null;
export function setDisplayedMesh(value) { displayedMesh = value; }
export let historicalEdit = false;
export function setHistoricalEdit(value) { historicalEdit = value; }

// ---- Parts of the app main.js creates at start-up ----
export let sketchUI;
export function setSketchUI(value) { sketchUI = value; }
// The Drawing workspace (drawing-ui.js): sheets of views of the model; while it is shown no modeling command starts.
export let drawingUI;
export function setDrawingUI(value) { drawingUI = value; }
export let timelineUI;
export function setTimelineUI(value) { timelineUI = value; }
export let projectUI;
export function setProjectUI(value) { projectUI = value; }
export let recoveryUI;
export function setRecoveryUI(value) { recoveryUI = value; }
export let storeUI;
export function setStoreUI(value) { storeUI = value; }
// Linked parts (parts-ui.js).
export let partsUI;
export function setPartsUI(value) { partsUI = value; }
// Inspect > Bill of Materials (bom-ui.js).
export let bomUI;
export function setBomUI(value) { bomUI = value; }
export let patternUI;
export function setPatternUI(value) { patternUI = value; }
export let patternSpeedupUI = null;
export function setPatternSpeedupUI(value) { patternSpeedupUI = value; }
export let threadUI;
export function setThreadUI(value) { threadUI = value; }
// Split Body (Modify > Split Body): see split-ui.js. Its session lives there; main.js hands it the viewport, the editor and a few callbacks.
export let splitUI;
export function setSplitUI(value) { splitUI = value; }
// Offset Face, Draft, Scale, Split Face, Delete and Remove (modify-ui.js); Press Pull routes to it, to Fillet or to Extrude.
export let modifyUI;
export function setModifyUI(value) { modifyUI = value; }
export let formUI;
export function setFormUI(value) { formUI = value; }
export let createUI;
export function setCreateUI(value) { createUI = value; }
// Inspect > Measure: a read-only command with its own selection; see inspect-ui.js.
export let inspectUI;
export function setInspectUI(value) { inspectUI = value; }
// Measure opened over an open parameter edit (measure-overlay-ui.js), and temporary Isolate (isolation-ui.js).
export let measureOverlay;
export function setMeasureOverlay(value) { measureOverlay = value; }
export let isolationUI;
export function setIsolationUI(value) { isolationUI = value; }
export let solidAnalysisUI;
export function setSolidAnalysisUI(value) { solidAnalysisUI = value; }
export let componentUI;
export function setComponentUI(value) { componentUI = value; }
export let assetUI;
export function setAssetUI(value) { assetUI = value; }
// Insert ▸ Canvas, SVG, DXF and Decal (insert-ui.js).
export let insertUI;
export function setInsertUI(value) { insertUI = value; }
export let libraryUI;
export function setLibraryUI(value) { libraryUI = value; }
export let alignUI;
export function setAlignUI(value) { alignUI = value; }
// Assemble (assemble-ui.js): New Component, Joint, As-built Joint, Joint Origin, Rigid Group, Drive Joints, Joint Limits, Motion Link.
export let assembleUI;
export function setAssembleUI(value) { assembleUI = value; }
export let assembleBrowser;
export function setAssembleBrowser(value) { assembleBrowser = value; }
export let appearanceUI;
export function setAppearanceUI(value) { appearanceUI = value; }
export let materialUI;
export function setMaterialUI(value) { materialUI = value; }
// Modify > Change Parameters (parameters-ui.js): a docked, non-modal dialog; it changes the document only through editor.changeParameters.
export let parametersUI;
export function setParametersUI(value) { parametersUI = value; }

// ---- Command sessions: the open session of each command main.js used to run itself, described where its command's code is ----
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
export let combineSession = null;
export function setCombineSession(value) { combineSession = value; }
export let planeSession = null;
export function setPlaneSession(value) { planeSession = value; }
export let pressPullArmed = false;
export function setPressPullArmed(value) { pressPullArmed = value; }

// ---- The primitive command (primitive-ui.js): the active type, its support plane and Position, and its handle drags ----
export let activeType = 'box';
export function setActiveType(value) { activeType = value; }
export let supportPlane = null;
export function setSupportPlane(value) { supportPlane = value; }
export let positionable = false;
export function setPositionable(value) { positionable = value; }
export let positionTexts = { x: '', y: '', z: '' };
export function setPositionTexts(value) { positionTexts = value; }
export let drag = null;
export function setDrag(value) { drag = value; }
export let positionDrag = null;
export function setPositionDrag(value) { positionDrag = value; }

// ---- What the status line and the Browser show ----
export let notice = '';
export function setNotice(value) { notice = value; }
export let highlighted;
export function setHighlighted(value) { highlighted = value; }
export let propertiesBody = null;
export function setPropertiesBody(value) { propertiesBody = value; }
export let meshGroupsOn = false;
export function setMeshGroupsOn(value) { meshGroupsOn = value; }
export let displayStyleBeforeXray = 'shaded';
export function setDisplayStyleBeforeXray(value) { displayStyleBeforeXray = value; }

// ---- Where the pointer last was over the canvas (main.js's canvas listeners keep it up to date) ----
export const lastPointer = { x: 0, y: 0, inside: false, shift: false };
export let pointer = null;
export function setPointer(value) { pointer = value; }

// ---- Elements main.js creates or finds at start-up that render() reads ----
export let canvasNotice; // the canvas notice (messages.js createCanvasNotice), stacked above the store's and the linked parts' bars
export function setCanvasNotice(value) { canvasNotice = value; }
export let inspectMenuMeasure; // Inspect > Measure, found once the Inspect menu is built from the analysis registry
export function setInspectMenuMeasure(value) { inspectMenuMeasure = value; }
