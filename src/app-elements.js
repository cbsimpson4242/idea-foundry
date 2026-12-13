// Elements of the page shell (index.html) that main.js and the modules split out of it share.
const $ = (selector) => document.querySelector(selector);
export const status = $('#status');
export const container = $('#viewport');
// The dimension overlay of a primitive being created or edited: its labels, height and corner handles and leaders.
export const overlay = $('#dimensions');
export const SLOTS = ['length', 'width', 'height'];
export const labels = Object.fromEntries(SLOTS.map((slot) => [slot, $(`.dim-label[data-axis="${slot}"]`)]));
export const labelInputs = Object.fromEntries(SLOTS.map((slot) => [slot, labels[slot].querySelector('input')]));
export const heightHandle = $('.handle-height');
export const cornerHandles = [...overlay.querySelectorAll('.handle-corner')];
export const leaders = [...overlay.querySelectorAll('.leader')];
// The primitive panel's Position fields.
export const POSITION = ['x', 'y', 'z']; // world coordinates of the feature's anchor (box first corner, cylinder centre)
export const positionInputs = { x: $('#panel-x'), y: $('#panel-y'), z: $('#panel-z') };
// Ribbon commands the command keys and the command flow name (the Validate item of the Inspect menu is created here; main.js adds
// it to the menu).
export const assembleTools = { component: $('#tool-new-component'), joint: $('#tool-joint'), 'as-built': $('#tool-as-built-joint') };
export const modifyAppearanceItem = $('#modify-menu-appearance');
export const measureButton = $('#tool-measure');
export const canvasButton = $('#tool-canvas');
// Validate is contextual rather than a catalog command: it exists for the selected imported BRep body.
export const validateItem = document.createElement('button');
validateItem.id = 'inspect-menu-validate'; validateItem.type = 'button'; validateItem.setAttribute('role', 'menuitem'); validateItem.disabled = true;
validateItem.innerHTML = '<svg aria-hidden="true"><use href="#i-measure" /></svg>Validate Imported Body…';
export const pressPullButton = $('#tool-press-pull');
// The primitive panel, its option rows and size fields, and the view controls the overlay keeps clear of.
export const primitiveOptions = $('#primitive-options');
export const panel = $('#box-panel');
export const panelInputs = { length: $('#panel-length'), width: $('#panel-width'), height: $('#panel-height') };
export const viewControls = $('#view-controls');
// The ribbon, its menus and the primitive panel's controls: render() enables them, main.js wires them.
export const fitButton = $('#fit');
// Box and Cylinder have ribbon buttons; Sphere, Torus and Coil are in the Create menu only (null buttons).
export const createButtons = Object.fromEntries(['box', 'cylinder', 'sphere', 'torus', 'coil'].map((type) => [type, $(`#create-${type}`)]));
export const createMenuItems = Object.fromEntries(['box', 'cylinder', 'sphere', 'torus', 'coil'].map((type) => [type, $(`#create-menu-${type}`)]));
export const createMenuButton = $('#create-menu-button');
export const createMenu = $('#create-menu');
export const undoButton = $('#undo');
export const redoButton = $('#redo');
// The selection and visibility commands the palette lists (enabled by render, which first runs before the rest of this module has).
export const quickCommands = { all: $('#select-all-bodies'), invert: $('#select-invert'), none: $('#select-none'), hide: $('#hide-selected'), isolate: $('#isolate-selected'), showAll: $('#show-all-bodies') };
// The selection-mode strip (read by render, which first runs before the rest of this module has).
export const selectModeButtons = [...document.querySelectorAll('#select-modes [data-select-mode]')];
export const panelTitle = $('#panel-title');
export const panelRows = Object.fromEntries(SLOTS.map((slot) => [slot, panel.querySelector(`.panel-row[data-slot="${slot}"]`)]));
export const positionRows = [...panel.querySelectorAll('.panel-row[data-kind="position"]')];
export const operationSelect = $('#panel-operation');
export const placementChip = $('#placement-chip');
export const placementClear = $('#placement-clear');
export const okButton = $('#box-ok');
export const cancelButton = $('#box-cancel');
export const prompt = $('#prompt');
export const selectButton = $('#select-tool');
export const selectMenuButton = $('#select-menu-button');
export const selectMenu = $('#select-bar');
export const modifyAlignItem = $('#modify-menu-align');
export const assembleMenuButton = $('#assemble-menu-button');
export const assembleMenu = $('#assemble-menu');
export const assembleItems = [...assembleMenu.querySelectorAll('[data-assemble]')];
export const modifyMaterialItem = $('#modify-menu-material');
export const modifyManageMaterialsItem = $('#modify-menu-manage-materials');
export const modifyParametersItem = $('#modify-menu-parameters');
export const patternButton = $('#tool-pattern');
export const patternMenuItems = { rect: $('#modify-menu-pattern-rect'), circ: $('#modify-menu-pattern-circ'), path: $('#modify-menu-pattern-path') };
export const modifyMenuButton = $('#modify-menu-button');
export const modifyMenu = $('#modify-menu');
export const inspectMenuButton = $('#inspect-menu-button');
export const inspectMenu = $('#inspect-menu');
export const insertMenuButton = $('#insert-menu-button');
export const insertMenu = $('#insert-menu');
// Insert ▸ Canvas, SVG, DXF and Decal (insert-ui.js); the ribbon's Insert Canvas button.
export const insertMenuItems = [...document.querySelectorAll('#insert-menu [data-insert]')];
export const partItems = { part: $('#insert-menu-part'), linked: $('#insert-menu-linked'), save: $('#insert-menu-save-part'), rule: $('#insert-menu-parts-rule') };
export const insertItems = { library: $('#insert-menu-library'), stl: $('#insert-menu-stl'), step: $('#insert-menu-step'), faces: $('#insert-menu-faces'), convert: $('#insert-menu-convert'), bolt: $('#insert-menu-bolt'), nut: $('#insert-menu-nut'), washer: $('#insert-menu-washer') };
export const modifyRoundItem = $('#modify-menu-round');
export const modifyMoveItem = $('#modify-menu-move');
export const splitCancelButton = $('#split-cancel');
export const chamferButton = $('#tool-chamfer');
export const modifyPressPullItem = $('#modify-menu-press-pull');
export const modifyChamferItem = $('#modify-menu-chamfer');
export const modifyCommandItems = [...document.querySelectorAll('#modify-menu [data-modify]')];
export const modifyCancelButton = $('#modify-cancel');
export const modifyGizmoHost = $('#modify-gizmo');
export const splitButton = $('#tool-split');
export const formButtons = { revolve: $('#tool-revolve'), sweep: $('#tool-sweep'), loft: $('#tool-loft') };
export const formMenuItems = { revolve: $('#create-menu-revolve'), sweep: $('#create-menu-sweep'), loft: $('#create-menu-loft') };
export const modifySplitItem = $('#modify-menu-split');
export const edgeLayerHost = $('#edge-layer');
export const roundGizmoHost = $('#round-gizmo');
export const constructMenuButton = $('#construct-menu-button');
export const constructMenu = $('#construct-menu');
export const constructItems = [...constructMenu.querySelectorAll('[data-method]')];
