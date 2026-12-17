// Local project files. A project is the complete editable document: the ordered feature list (sketches, extrudes, moves, patterns,
// imported STL meshes and STEP/library geometry with their full data, construction planes, ...), the document metadata (the
// component assembly) and the timeline marker. It is saved as one portable, versioned JSON file and reopened exactly. Evaluated
// geometry is NOT stored: it is rebuilt by the kernel on open, so a file stays small and can never disagree with its recipe.
//
//   { format: 'idea-foundry-project', version: 1 … 25, app, name, savedAt, summary: { steps }, document: { features, metadata, timelinePosition } }
//
// This module is pure (no DOM, no kernel): everything a file contains is validated here before the editor is touched.
//
// Versions. 1: the original format. 2: Extrude options (start, direction, extent, taper, side 2) and the Intersect operation on
// Extrude, Box and Cylinder. A file is written with the lowest version that can describe it, so a document that uses none of
// the version-2 additions is still a version-1 file that an older app reads exactly; one that uses them is refused by an older
// app (which would otherwise ignore the options and silently build different geometry). Every version-1 file is a valid
// version-2 document with the same meaning: absent options mean the old behaviour. 3: sketch point and ellipse entities
// (sketch-model.js); an older app would refuse them as unknown entity kinds. Lines, arcs and circles made by the newer
// sketch tools (polygons, slots, trims, fillets, offsets, ...) are ordinary version-1 sketch data. 4: Revolve, Sweep and Loft
// features (form-features.js); an older app would refuse them as unknown steps. 5: what only the full sketch
// solver can describe (sketch-model.js usesVersion5): the constraint kinds added with it (tangent, symmetry, midpoint, fix,
// collinear, concentric, point on a curve, offset), the new dimensions (distances, angles, arc length, ellipse radii, driven
// dimensions), spline and ellipse-arc entities, and projected (linked) geometry. An older app refuses such a file rather than
// opening a sketch it cannot solve. Dimension label positions are display only and need no new version. 6: Sphere, Torus and
// Coil primitives and Pipe, Hole and Mirror features (primitives.js, pipe.js, hole.js, mirror.js); an older app refuses them. 7: the face-level Modify steps (Offset Face, Draft, Scale,
// Split Face, Delete Face, Remove; face-ops.js) and the optional Fillet/Chamfer options (chamfer type and angle, variable or
// chord-length radius, Tangent Chain off, several edge sets; round.js). Rounds without those options need no new version.
// 8: construction axes and points (construction-axes.js), canvases and decals (display-features.js), and anything that an older
// app would read differently without them (a Hole at a point reference, a Tangent Plane through a point; construction-version.js).
// Every other use of an axis or a point is a reference shape an older app refuses by itself. Imported SVG and DXF geometry is
// ordinary sketch data and needs no new version.
// 10: Thin Extrude (extrude-options.js `thin`, and open sketch `curves` of a profile Extrude),
// Extrude's New Component operation, Move Face (moving curved faces or several faces at once), Rib, Web and Boundary Fill,
// Revolve To Object onto a curved face or a whole body, and Solid Pattern (Features) of the face steps and Mirror, which an older app
// would ignore or refuse. 9: the completed Move/Copy and Align (move-refs.js: reference-driven Rotate, Point to Point and
// Point to Position, Create Copy, Components and Sketch Objects, Set Pivot axes, Align), and Appearance and Physical Material
// assignments in the metadata (appearance.js, materials.js). Free moves of bodies and documents without appearances or materials
// are written exactly as before, so they stay readable by older apps. 11: user parameters
// and expressions (parameters.js): `metadata.parameters.user` and any feature's `expressions` (the expression behind a numeric
// input, whose evaluated number the input still stores). An older app would open such a file but drop the expressions and
// parameters on its next save, so it is refused instead. Model parameter names (`metadata.parameters.names`), favourites and
// comments alone are display data an older app ignores, like dimension label positions, and need no new version. A file is
// written with the highest of the versions its features and metadata need.
// 12: Assemble (joint-math.js): joints, as-built joints, joint origins, rigid groups and motion links, and grounded components in
// the metadata; an older app would refuse the steps or ignore grounding.
// 13: a face Extrude of several faces at once (extrude.js `extraFaces`); an older app would extrude only the first face.
// 14: linked parts (part-model.js): an imported solid whose link names a store project and save ({ kind: 'project', id, version,
// name }); an older app would refuse the link (or take it for a local library link). Per-body names of an import (`bodyNames`) are
// display data an older app ignores and need no new version.
// 15: a Features pattern with combined Booleans (pattern.js `booleans`); an older app would apply its instances one by one and
// number the body's faces differently, so face references and face appearances made since would point at other faces.
// 16: a Single Hole at the centre of a circular body edge (hole.js `center`); an older app would ignore the reference and leave
// the hole where it was picked when the edge moves.
// 17: faces of several bodies moved in one step: a Move Face with body groups (face-ops.js `bodyFaces`) and a push/pull face edit
// of several flat faces (face-edit.js `extraFaces`); an older app would refuse the groups or push only the first face. Move Face
// steps of one body and single-face edits are written as before.
// 18: Extrude's participating bodies (extrude-targets.js `targets`, Fusion's Objects To Join / Cut / Intersect); an older app would
// join or cut every body the extrusion reaches, hidden ones too, and could merge bodies the user kept apart. Only an Extrude's
// `targets` count (an Import's replacement `targets` are older); Extrude steps without the list are written as before.
// 19: sketch text (sketch-text.js): a text entity kept as text, with its font, height, alignment and owned baseline; an older app
// would refuse it as an unknown sketch entity. Profile keys of text regions and of a whole text (`text:<id>`) in an Extrude, Revolve
// or Sweep come only with text, so they need nothing more. A text's optional `charIds` / `nextCharId` (letter identities that follow
// string edits, keying a region as `text:<id>:<identity>.<path>`, sketch-text.js regionKeys) are part of the same version; without
// them the identities are the character positions.
// 20: drawing sheets in the metadata (drawing-sheet.js, docs/DRAWINGS.md); an older app would drop them on its next save. A project
// without sheets is written as before; a project with both sketch text and sheets is 20.
// 21: an Extrude of sketch profiles and flat faces together (extrude.js isMixedExtrude: a face Extrude with `sketch` and `profiles`);
// an older app would extrude the faces and silently leave the profiles out. Pure sketch-profile and pure face Extrudes are written
// exactly as before; a project with both a mixed Extrude and drawing sheets is 21.
// 22: a stored face or edge name marked `full` (face-names.js usesFullNames; docs/TOPOLOGY_NAMING.md): a reference picked on an item
// whose names differ from those version 21 gives it, which is matched against all of its names. Version 21 refuses a stored name with
// a field it does not know (and the whole file with it), and would read the name against its own names; names without the mark are
// written as before.
// 23: a stored face or edge name marked `full: 23` (face-names.js fullNamesVersion; docs/TOPOLOGY_NAMING.md): a reference picked on an
// item whose names differ from those version 22 gives it (a pattern's or a Mirror's copy's names), which is matched against all of its
// names. Version 22 refuses that value of the mark (and the whole file with it), and would read the name against its own names; a name
// in a pattern's axis or direction reference needs no version (no released version reads or checks those names).
// 24: dimensions and notes on drawing sheets (drawing-annotations.js: a sheet's `annotations` and `dimStyle`). Version 22 refuses a
// sheet with a key it does not know (drawing-sheet.js validateSheet), so without a new version it would say "The drawings are
// invalid" instead of asking for a newer app. A project whose sheets have neither key is written as before (the version its names and
// other features need: 20 to 23). Their references store names as every picker does, `full: 23` included.
// 25: instances (instance.js; docs/INSTANCES.md): the steps `instance` (a component placed again, following its definition),
// `make-independent` and `instance-definition`; an older app would refuse them as unknown steps. A project without them is written
// as before (the version its other features and metadata need).
// 26: a Components pattern (pattern.js objectType 'components', component-pattern.js; docs/INSTANCES.md, A2): a pattern whose results
// are instances of components; version 25 refuses the object type. A project without one is written as before (25 with instance
// steps, else the version its other features and metadata need).
import { validateFeature } from './document.js';
import { fullNamesVersion } from './face-names.js';
import { usesAssemblyVersion12 } from './joint-math.js';
import { hasExtrudeOptions, usesThin } from './extrude-options.js';
import { usesTargets } from './extrude-targets.js';
import { isMixedExtrude } from './extrude.js';
import { validateAssembly } from './components.js';
import { usesTextVersion, usesVersion3, usesVersion5 } from './sketch-model.js';
import { isForm } from './form-features.js';
import { CREATE_V6_TYPES } from './create-types.js';
import { usesVersion8 } from './construction-version.js';
import { isFaceOp, multiBodyIds } from './face-ops.js';
import { usesRoundOptions } from './round.js';
import { usesMoveVersion9 } from './move-refs.js';
import { appearanceOf, usesAppearance, validateAppearanceData } from './appearance.js';
import { usesMaterials, validateMaterialData } from './materials.js';
import { usesParameters, validateParameterData } from './parameters.js';
import { hasProjectLinks } from './part-model.js';
import { usesDrawings, validateDrawings } from './drawing-sheet.js';
import { usesAnnotations } from './drawing-annotations.js';
import { INSTANCE_VERSION, usesInstances } from './instance.js';
import { COMPONENT_PATTERN_VERSION, usesComponentPatterns } from './component-pattern.js';

export const PROJECT_FORMAT = 'idea-foundry-project';
export const PROJECT_VERSION = 26;
export const PROJECT_EXTENSION = '.foundry.json';
export const DEFAULT_PROJECT_NAME = 'Untitled';
export const MAX_PROJECT_BYTES = 400 * 1024 * 1024;
export const MAX_STEPS = 5000;
const NAME_LIMIT = 80;
const FEATURE_ID = /^f[0-9]+$/;

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/g;

// What the user typed, made safe to show and store: no control characters, collapsed whitespace, bounded length.
export const cleanProjectName = (value) => String(value ?? '').replace(CONTROL, ' ').replace(/\s+/g, ' ').trim().slice(0, NAME_LIMIT).trim();

// A name safe to use as a file name on any system. Falls back to 'Untitled'; never empty, never a reserved or dotted name.
export function projectFileName(name, extension = PROJECT_EXTENSION) {
  let base = cleanProjectName(name)
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/^[.\s-]+|[.\s]+$/g, '');
  if (!base || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(base)) base = DEFAULT_PROJECT_NAME;
  return base + extension;
}

// The project name a chosen file name implies: 'Bracket.foundry.json' -> 'Bracket'.
export function projectNameFromFile(fileName) {
  const base = String(fileName ?? '').replace(/^.*[\\/]/, '').replace(/\.foundry\.json$/i, '').replace(/\.(json|3mf)$/i, '');
  return cleanProjectName(base) || DEFAULT_PROJECT_NAME;
}

// Only data that survives JSON unchanged: finite numbers, strings, booleans, null, arrays, plain objects (and typed arrays, which
// are written as arrays). Anything else (NaN would silently become null) is refused, so a save can never lose or corrupt data.
function assertPlainData(value, path = 'project', depth = 0, seen = new Set()) {
  if (depth > 200) throw new Error(`${path} is nested too deeply.`);
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`${path} contains a number that is not finite.`);
    return;
  }
  if (ArrayBuffer.isView(value)) {
    for (let i = 0; i < value.length; i++) if (!Number.isFinite(value[i])) throw new Error(`${path} contains a number that is not finite.`);
    return;
  }
  if (typeof value !== 'object') throw new Error(`${path} contains data that cannot be saved (${typeof value}).`);
  if (seen.has(value)) throw new Error(`${path} contains a reference cycle.`);
  seen.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      // Dense mesh buffers have a million numbers. Build a diagnostic path only if needed.
      if (depth < 200 && Number.isFinite(value[i])) continue;
      if (value[i] === undefined) throw new Error(`${path}[${i}] is undefined.`);
      assertPlainData(value[i], `${path}[${i}]`, depth + 1, seen);
    }
  } else {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) throw new Error(`${path} contains data that cannot be saved.`);
    for (const [key, item] of Object.entries(value)) if (item !== undefined) assertPlainData(item, `${path}.${key}`, depth + 1, seen);
  }
  seen.delete(value);
}

// Version 10: Thin Extrude, Revolve To Object onto a curved face or a body, and a Features pattern of a step it could not repeat
// before (the face steps and Mirror).
const PATTERN_V10_SOURCES = new Set(['offset-face', 'draft', 'delete-face', 'replace-face', 'move-face', 'mirror', 'rib', 'web', 'boundary-fill']);
function usesVersion10(feature, features) {
  if (usesThin(feature) || feature?.operation === 'new-component' || ['move-face', 'rib', 'web', 'boundary-fill'].includes(feature?.type)) return true;
  const object = feature?.type === 'revolve' && feature.extent?.type === 'object' ? feature.extent.object : null;
  if (object && (object.kind === 'body' || (object.kind === 'face' && object.planar === false))) return true;
  return feature?.type === 'pattern' && feature.objectType === 'features' && (feature.objects ?? []).some((id) => PATTERN_V10_SOURCES.has(features.find((item) => item.id === id)?.type));
}
// The lowest file version that describes these features (see the header).
export const projectVersionFor = (features, metadata = {}) => usesComponentPatterns(features) ? COMPONENT_PATTERN_VERSION : usesInstances(features) ? INSTANCE_VERSION : usesAnnotations(metadata) ? 24 : Math.max(0, ...features.map(fullNamesVersion)) || (features.some(isMixedExtrude) ? 21 : usesDrawings(metadata) ? 20
  : features.some(usesTextVersion) ? 19 : features.some(usesTargets) ? 18 : features.some((feature) => multiBodyIds(feature)) ? 17 : features.some((feature) => feature?.type === 'hole' && feature.center !== undefined) ? 16 : features.some((feature) => feature?.type === 'pattern' && feature.booleans !== undefined) ? 15 : hasProjectLinks(features) ? 14 : features.some((feature) => feature?.type === 'extrude' && feature.extraFaces?.length) ? 13 : usesAssemblyVersion12(features, metadata) ? 12 : usesParameters(features, metadata) ? 11 : features.some((feature) => usesVersion10(feature, features)) ? 10 : features.some(usesMoveVersion9) || usesAppearance(metadata) || usesMaterials(metadata) ? 9 : usesVersion8(features) ? 8 : features.some((feature) => isFaceOp(feature) || usesRoundOptions(feature)) ? 7 : features.some((feature) => CREATE_V6_TYPES.includes(feature?.type)) ? 6 : features.some(usesVersion5) ? 5 : features.some(isForm) ? 4 : features.some(usesVersion3) ? 3 : features.some((feature) => hasExtrudeOptions(feature) ||
  (['profile-extrude', 'extrude', 'box', 'cylinder'].includes(feature?.type) && feature.operation === 'intersect')) ? 2 : 1);

const stepLabel = (feature, index) => `Step ${index + 1}${typeof feature?.type === 'string' ? ` (${feature.type})` : ''}`;

// The reader already owns fresh JSON. Check it with the exact same rules as a save without
// encoding and parsing a second copy of the entire file, including any imported meshes.
function checkedDocument(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('The project has no document.');
  const { features, metadata = {}, timelinePosition } = input;
  if (!Array.isArray(features)) throw new Error('The project has no list of steps.');
  if (features.length > MAX_STEPS) throw new Error(`The project has more than ${MAX_STEPS} steps.`);
  assertPlainData(features, 'features');
  const ids = new Set();
  features.forEach((feature, index) => {
    if (!feature || typeof feature !== 'object' || Array.isArray(feature)) throw new Error(`${stepLabel(feature, index)} is not a step.`);
    if (typeof feature.id !== 'string' || !FEATURE_ID.test(feature.id)) throw new Error(`${stepLabel(feature, index)} has an invalid id.`);
    if (ids.has(feature.id)) throw new Error(`${stepLabel(feature, index)} repeats the id ${feature.id}.`);
    ids.add(feature.id);
    if (feature.name !== undefined && (typeof feature.name !== 'string' || feature.name.length > 160)) throw new Error(`${stepLabel(feature, index)} has an invalid name.`);
    if (feature.timelineSuppressed !== undefined && typeof feature.timelineSuppressed !== 'boolean') throw new Error(`${stepLabel(feature, index)} has an invalid suppressed flag.`);
    try { validateFeature(feature); } catch (cause) {
      throw new Error(`${stepLabel(feature, index)}: ${cause instanceof Error ? cause.message : String(cause)}`);
    }
  });
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) throw new Error('The project metadata must be an object.');
  assertPlainData(metadata, 'metadata');
  if (metadata.assembly !== undefined) {
    try { validateAssembly(metadata.assembly); } catch (cause) { throw new Error(`The component tree is invalid: ${cause instanceof Error ? cause.message : String(cause)}`); }
  }
  if (metadata.appearance !== undefined) {
    try { validateAppearanceData(metadata.appearance); } catch (cause) { throw new Error(`The appearances are invalid: ${cause instanceof Error ? cause.message : String(cause)}`); }
  }
  if (metadata.materials !== undefined) {
    try { validateMaterialData(metadata.materials, appearanceOf(metadata)); } catch (cause) { throw new Error(`The physical materials are invalid: ${cause instanceof Error ? cause.message : String(cause)}`); }
  }
  if (metadata.parameters !== undefined) {
    try { validateParameterData(metadata.parameters); } catch (cause) { throw new Error(`The parameters are invalid: ${cause instanceof Error ? cause.message : String(cause)}`); }
  }
  if (metadata.drawings !== undefined) {
    try { validateDrawings(metadata.drawings); } catch (cause) { throw new Error(`The drawings are invalid: ${cause instanceof Error ? cause.message : String(cause)}`); }
  }
  if (timelinePosition !== undefined && (!Number.isInteger(timelinePosition) || timelinePosition < 0 || timelinePosition > features.length)) {
    throw new Error('The timeline marker is outside the project.');
  }
  return { features, metadata, timelinePosition: timelinePosition ?? features.length };
}

// External callers get an independent normalized copy, including ordinary arrays for typed buffers.
export function validateProjectDocument(input) {
  return JSON.parse(JSON.stringify(checkedDocument(input), typedArrayReplacer));
}

function typedArrayReplacer(_key, value) {
  return ArrayBuffer.isView(value) ? Array.from(value) : value;
}

// Validates a document once and returns a writer: write(name, now) gives the text of the project file. Splitting validation from
// writing lets a Save As picker choose the name (which is stored in the file) after the expensive work is done, and means a document
// that would not reopen is refused before any file is created.
export function prepareProject({ features, metadata = {}, timelinePosition }, { app = 'Idea Foundry 3.0' } = {}) {
  const document = checkedDocument({ features, metadata, timelinePosition });
  const documentJson = JSON.stringify(document, typedArrayReplacer);
  const version = projectVersionFor(document.features, document.metadata);
  const steps = document.features.length;
  return {
    steps,
    write(name, now = new Date()) {
      return `{"format":${JSON.stringify(PROJECT_FORMAT)},"version":${version},"app":${JSON.stringify(app)},`
        + `"name":${JSON.stringify(cleanProjectName(name) || DEFAULT_PROJECT_NAME)},"savedAt":${JSON.stringify(now.toISOString())},`
        + `"summary":{"steps":${steps}},"document":${documentJson}}`;
    },
  };
}

// The text of a project file. Validates first; throws instead of writing something that would not reopen.
export function serializeProject({ name, features, metadata = {}, timelinePosition }, { now = new Date(), app } = {}) {
  return prepareProject({ features, metadata, timelinePosition }, { app }).write(name, now);
}

// Parses and validates the text of a project file. Never touches the editor: callers get either a complete valid project or an Error.
export function parseProject(text) {
  if (typeof text !== 'string') throw new Error('The file could not be read as text.');
  if (text.length > MAX_PROJECT_BYTES) throw new Error('The file is too large to be a project.');
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  if (!body.trim()) throw new Error('The file is empty.');
  let project;
  try { project = JSON.parse(body); } catch { throw new Error('This is not an Idea Foundry project: the file is not valid JSON.'); }
  if (!project || typeof project !== 'object' || Array.isArray(project) || project.format !== PROJECT_FORMAT) {
    throw new Error('This is not an Idea Foundry project file.');
  }
  if (!Number.isInteger(project.version) || project.version < 1) throw new Error('This project file has no valid version.');
  if (project.version > PROJECT_VERSION) throw new Error(`This project was saved by a newer Idea Foundry (file version ${project.version}; this one reads up to ${PROJECT_VERSION}). Update the app to open it.`);
  const document = checkedDocument(project.document);
  return {
    name: cleanProjectName(project.name) || DEFAULT_PROJECT_NAME,
    savedAt: typeof project.savedAt === 'string' ? project.savedAt : null,
    ...document,
  };
}

// "Untitled*" while there are unsaved changes.
export const documentTitle = (name, dirty) => `${cleanProjectName(name) || DEFAULT_PROJECT_NAME}${dirty ? '*' : ''}`;
