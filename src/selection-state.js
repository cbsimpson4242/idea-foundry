// The selection: bodies (`selection`), faces, edges, vertices, components, sketch curves and a construction plane, and what is
// under the pointer. Live bindings with one setter each (see app-state.js); main.js describes each kind where it uses it.
export let selection = [];
export function setSelectionList(value) { selection = value; }
export let selectedKeys = [];
export function setSelectedKeys(value) { selectedKeys = value; }
export let preselectKey = null;
export function setPreselectKey(value) { preselectKey = value; }
export let selectedVertexKeys = [];
export function setSelectedVertexKeys(value) { selectedVertexKeys = value; }
export let selectedComponentIds = [];
export function setSelectedComponentIds(value) { selectedComponentIds = value; }
export let selectedSketchKeys = [];
export function setSelectedSketchKeys(value) { selectedSketchKeys = value; }
export let selectedEdgeKeys = [];
export function setSelectedEdgeKeys(value) { selectedEdgeKeys = value; }
export let preselectEdgeKey = null;
export function setPreselectEdgeKey(value) { preselectEdgeKey = value; }
export let selectedPlaneId = null;
export function setSelectedPlaneId(value) { selectedPlaneId = value; }
// Two of main.js's assignments set several kinds at once by destructuring, which a module cannot do to imported bindings; they
// are kept as they were here.
export function assignSelection(next) { ({ body: selection, component: selectedComponentIds, face: selectedKeys, edge: selectedEdgeKeys, vertex: selectedVertexKeys, sketch: selectedSketchKeys } = next); }
export function assignPickableSelection(pickable) { ({ faces: selectedKeys, edges: selectedEdgeKeys, vertices: selectedVertexKeys } = pickable); }
export let selectionSignature;
export function setSelectionSignature(value) { selectionSignature = value; }
export let cycleMemory = null;
export function setCycleMemory(value) { cycleMemory = value; }
