// File > Export STEP, the exact side: OCCT writes the document's exact bodies as STEP AP242 in millimetres with the XCAF writer
// (STEPCAFControl_Writer, part of the pinned replicad-opencascadejs build), never from a mesh. It runs in the modeling worker
// (kernel.js exportMesh with `{ format: 'step' }`), so a large model does not hold up the page and Stop ends it like any export.
//
// Every body is written from a copy of its shape (BRepBuilderAPI_Transform with copied geometry and no triangulation), so nothing
// drawn or cached changes. The XCAF document mirrors the request (step-export.js stepRequest): the top product is the project, each
// component an assembly with its name, each body one part with its name and colour; face colours are colours of sub-shapes of the
// part. A body's occurrence sits at the identity: moves and joints are already in the bodies' exact shapes, so the file has each
// body where the model has it. A body that cannot be written exactly is refused, never approximated: mesh bodies are not asked
// for, and one that is missing or empty is reported in `skipped`.
//
// Instances (docs/INSTANCES.md, A3): the bodies the engine reports as one definition placed again (`body.instance`, never found by
// comparing geometry) with the same appearance are written as ONE part placed several times: the part is the group's first body
// (export-placements.js placementGroups), and every other body of the group is an occurrence of that part, in its own component,
// with its own name, located by its placement relative to the first (an XCAF location: ITEM_DEFINED_TRANSFORMATION in the file).
// Before sharing, each such body is checked to be that part carried by that location (every vertex, to PLACEMENT_TOLERANCE); one
// that is not is written as a part of its own, as any other body.
import { cast, getOC, iterTopo } from 'replicad';
import { STEP_MAX_BODIES, STEP_NAME_LIMIT, STEP_SCHEMA } from './step-export.js';
import { appearanceKey, placementGroups } from './export-placements.js';

const HEX = /^#[0-9a-f]{6}$/i;
// OCCT's `write.step.schema` values: 5 is AP242 (AP242_MANAGED_MODEL_BASED_3D_ENGINEERING_MIM_LF in the file header).
const SCHEMA_VALUE = 5;
const now = () => globalThis.performance?.now?.() ?? Date.now();
let serial = 0;

const textOf = (value, fallback) => {
  const text = typeof value === 'string' ? [...[...value].map((char) => (char.charCodeAt(0) < 32 || char === '\u007f' ? ' ' : char)).join('').trim()].slice(0, STEP_NAME_LIMIT).join('') : '';
  return text || fallback;
};
// Checks the request's shape before OCCT sees any of it.
function checkRequest(request) {
  if (!request || request.format !== 'step' || !Array.isArray(request.bodies) || !Array.isArray(request.components)) throw new Error('STEP export needs a body list and a component list.');
  if (request.bodies.length > STEP_MAX_BODIES || request.components.length > STEP_MAX_BODIES) throw new Error(`STEP export is limited to ${STEP_MAX_BODIES} bodies.`);
  const components = new Map();
  for (const component of request.components) {
    if (typeof component?.id !== 'string' || components.has(component.id)) throw new Error('STEP export components need unique ids.');
    if (component.parent !== null && !components.has(component.parent)) throw new Error('A STEP export component must follow its parent.');
    components.set(component.id, component);
  }
  const seen = new Set();
  for (const body of request.bodies) {
    if (typeof body?.id !== 'string' || seen.has(body.id)) throw new Error('STEP export bodies need unique ids.');
    seen.add(body.id);
    if (body.component !== null && !components.has(body.component)) throw new Error('A STEP export body names a component that is not in the request.');
    if (body.color !== null && !HEX.test(body.color ?? '')) throw new Error('A STEP export colour must be #RRGGBB.');
    if (body.partName !== undefined && typeof body.partName !== 'string') throw new Error('A STEP export part name must be text.');
    for (const [index, color] of body.faces ?? []) if (!Number.isInteger(index) || index < 0 || !HEX.test(color ?? '')) throw new Error('A STEP export face colour needs a face index and #RRGGBB.');
  }
}
// OCCT's colours are linear RGB and the STEP writer writes them as sRGB, the space of the app's #RRGGBB colours: convert first.
const linear = (value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
const rgb = (hex) => [1, 3, 5].map((at) => linear(parseInt(hex.slice(at, at + 2), 16) / 255));

// A copy of `shape` with its location built into the geometry. A body can carry a location (a solid taken from an imported STEP
// assembly or a library part); XCAF would add such a shape as a bare reference to an unlocated part, and the name and colours set
// on it would not reach the file. The copy (copied geometry, no triangulation) has the body's faces in the same order.
function bareCopy(oc, shape, keep) {
  const location = keep(shape.Location());
  const placed = location.IsIdentity() ? shape : keep(shape.Located(keep(new oc.TopLoc_Location()), false));
  const copier = keep(new oc.BRepBuilderAPI_Transform(placed, keep(location.Transformation()), true, false));
  const raw = copier.Shape();
  const copy = cast(raw);
  if (copy.wrapped !== raw) raw.delete();
  return copy;
}

// How far (mm, plus a part in 1e9 of the coordinate) a vertex of a placed body may be from where its part's vertex lands.
const PLACEMENT_TOLERANCE = 1e-6;
// The world positions of a shape's vertices, in its topology's order.
function vertexPoints(oc, shape) {
  const points = [];
  for (const vertex of iterTopo(shape, 'vertex')) {
    const point = oc.BRep_Tool.Pnt(vertex);
    points.push([point.X(), point.Y(), point.Z()]);
    point.delete();
    vertex.delete();
  }
  return points;
}
const carry = ({ R, t }, p) => [0, 1, 2].map((i) => R[i][0] * p[0] + R[i][1] * p[1] + R[i][2] * p[2] + t[i]);
// Whether `member` is `leader` carried by `relative` ({ R, t }): the same number of faces and of vertices, each vertex where the
// leader's lands. `points` caches the leader's vertices.
function faithful(oc, leader, member, relative, points) {
  const faceCount = (shape) => { let count = 0; for (const face of iterTopo(shape, 'face')) { count++; face.delete(); } return count; };
  if (faceCount(leader.wrapped) !== faceCount(member.wrapped)) return false;
  const from = points(), to = vertexPoints(oc, member.wrapped);
  if (!from.length || from.length !== to.length) return false;
  return from.every((point, index) => carry(relative, point).every((value, axis) => Math.abs(value - to[index][axis]) <= PLACEMENT_TOLERANCE + 1e-9 * Math.abs(value)));
}
// An XCAF location for `relative` ({ R, t }).
function locationOf(oc, { R, t }, keep) {
  const trsf = keep(new oc.gp_Trsf());
  trsf.SetValues(R[0][0], R[0][1], R[0][2], t[0], R[1][0], R[1][1], R[1][2], t[1], R[2][0], R[2][1], R[2][2], t[2]);
  return keep(new oc.TopLoc_Location(trsf));
}

// STEP files are 7-bit text: characters outside ASCII are written as \X2\ (UCS-2) or \X4\ (UCS-4) runs ended by \X0\
// (ISO 10303-21). OCCT's writer puts names into the file as raw UTF-8, and breaks a long string into lines at fixed byte counts,
// even inside a character. So each string literal that holds such bytes is rewritten: its line breaks (not part of the string)
// are dropped, the UTF-8 is decoded and every non-ASCII run escaped. Apostrophes and backslashes are already escaped by the
// writer ('' and \\). A file that is ASCII throughout is returned as it is.
const QUOTE = 0x27;
const escapeText = (text) => {
  let out = '', run = '';
  const hex = (value, digits) => value.toString(16).toUpperCase().padStart(digits, '0');
  for (const char of text) {
    const code = char.codePointAt(0);
    const mode = code < 0x80 ? '' : code <= 0xffff ? 'X2' : 'X4';
    if (mode !== run) { out += (run ? '\\X0\\' : '') + (mode ? `\\${mode}\\` : ''); run = mode; }
    out += mode === '' ? char : hex(code, mode === 'X2' ? 4 : 8);
  }
  return run ? `${out}\\X0\\` : out;
};
export function asciiStep(bytes) {
  if (!bytes.some((byte) => byte >= 0x80)) return bytes;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const encoder = new TextEncoder();
  const parts = [];
  let copied = 0;
  for (let at = 0; at < bytes.length; at++) {
    if (bytes[at] !== QUOTE) continue;
    // A string literal runs to the next quote that is not doubled ('' is an apostrophe inside it).
    let end = at + 1;
    while (end < bytes.length && !(bytes[end] === QUOTE && bytes[end + 1] !== QUOTE)) end += bytes[end] === QUOTE ? 2 : 1;
    const inside = bytes.subarray(at + 1, end);
    if (inside.some((byte) => byte >= 0x80)) {
      parts.push(bytes.subarray(copied, at + 1), encoder.encode(escapeText(decoder.decode(inside.filter((byte) => byte !== 0x0a && byte !== 0x0d)))));
      copied = end;
    }
    at = end;
  }
  parts.push(bytes.subarray(copied));
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.length; }
  if (out.some((byte) => byte >= 0x80)) throw new Error('The STEP file has characters outside its string values that cannot be written.');
  return out;
}

// Writes `bodies` (the evaluated document's bodies: { id, kind, shape }) as the STEP file `request` describes. Returns
// { step: { bytes, schema, unit, products, parts, shared, sharedParts, assemblies, surfaces, colored, faceColored, written, skipped,
// separate, ms }, bodies } where `bodies` is the model's summary, as the mesh exports return it. `products` counts the bodies
// written, `parts` the part products holding them; `shared` the bodies written as occurrences of `sharedParts` shared parts;
// `separate` the instance bodies written as parts of their own because their placement could not be written faithfully.
export function writeStepFile(bodies, request) {
  checkRequest(request);
  const oc = getOC();
  const started = now();
  const byId = new Map(bodies.map((body) => [body.id, body]));
  const owned = []; // OCCT objects made here, deleted at the end in reverse order
  const keep = (item) => { owned.push(item); return item; };
  const text = (value) => keep(new oc.TCollection_ExtendedString(value, true));
  const autoNaming = oc.XCAFDoc_ShapeTool.AutoNaming();
  const file = `/export-${++serial}.step`;
  let doc = null;
  const statics = [];
  try {
    oc.XCAFDoc_ShapeTool.SetAutoNaming(false);
    doc = new oc.TDocStd_Document(text('XmlOcaf'));
    const main = keep(doc.Main());
    const shapes = keep(oc.XCAFDoc_DocumentTool.ShapeTool(main));
    const colors = keep(oc.XCAFDoc_DocumentTool.ColorTool(main));
    const identity = keep(new oc.TopLoc_Location());
    const surface = oc.XCAFDoc_ColorType.XCAFDoc_ColorSurf;
    // TDataStd_Name.Set returns a handle to the attribute; the document holds its own, so this one is let go at once.
    const name = (label, value) => { oc.TDataStd_Name.Set(label, text(value)).delete(); };
    const paint = (label, hex) => { const color = keep(new oc.Quantity_ColorRGBA(...rgb(hex), 1)); colors.SetColor(label, color, surface); };
    const top = keep(shapes.NewShape());
    name(top, textOf(request.title, 'Model'));
    const assemblies = new Map();
    for (const component of request.components) {
      const label = keep(shapes.NewShape());
      name(label, textOf(component.name, 'Component'));
      assemblies.set(component.id, label);
    }
    const written = [];
    const skipped = [];
    let surfaces = 0, colored = 0, faceColored = 0, parts = 0, shared = 0;
    const used = new Set();
    // Instances: which bodies may share their group's part (export-placements.js), from the engine's own instance records.
    const exact = (body) => Boolean(body && body.kind !== 'mesh' && body.shape);
    const groups = placementGroups(request.bodies.filter((entry) => exact(byId.get(entry.id))).map((entry) => {
      const instance = byId.get(entry.id).instance;
      const placed = instance && exact(byId.get(instance.of)) ? instance : null;
      return { id: entry.id, of: placed?.of ?? null, place: placed?.place ?? null, appearance: appearanceKey(entry.color, entry.faces ?? []) };
    }));
    const groupOf = new Map();
    for (const group of groups) for (const member of group.members) groupOf.set(member.id, { group, relative: member.relative });
    const partOf = new Map(); // group leader id -> { label, points }
    const separate = [];
    const sharedParts = new Set();
    for (const entry of request.bodies) {
      const body = byId.get(entry.id);
      if (!body) { skipped.push({ id: entry.id, name: entry.name, reason: 'missing' }); continue; }
      // Never approximated: a mesh body has no exact geometry, and the request does not ask for it.
      if (body.kind === 'mesh' || !body.shape) { skipped.push({ id: entry.id, name: entry.name, reason: body.kind === 'mesh' ? 'mesh' : 'empty' }); continue; }
      const share = groupOf.get(entry.id);
      const leader = share && share.group.leader !== entry.id ? partOf.get(share.group.leader) : null;
      if (leader) {
        // A placed body of a group whose part is written: one more occurrence of that part, if it is faithfully that part there.
        if (faithful(oc, byId.get(share.group.leader).shape, body.shape, share.relative, leader.points)) {
          const parent = entry.component === null ? top : assemblies.get(entry.component);
          const instance = keep(shapes.AddComponent(parent, leader.label, locationOf(oc, share.relative, keep)));
          name(instance, textOf(entry.name, entry.id));
          if (entry.component !== null) used.add(entry.component);
          if (body.kind === 'surface') surfaces++;
          // Colours are on the shared part; each body placed with them is counted, as a body of its own would be.
          if (entry.color) colored++;
          faceColored += leader.faceColored;
          // Once shared, the part is named after the definition (the request's part name); its occurrences keep their bodies' names.
          if (!sharedParts.has(share.group.leader)) { sharedParts.add(share.group.leader); shared++; name(leader.label, leader.partName); }
          shared++;
          written.push(entry.id);
          continue;
        }
        separate.push({ id: entry.id, name: entry.name });
      } else if (share && share.group.leader !== entry.id) separate.push({ id: entry.id, name: entry.name });
      const copy = keep(bareCopy(oc, body.shape.wrapped, keep));
      const faces = copy.faces;
      try {
        if (!faces.length) { skipped.push({ id: entry.id, name: entry.name, reason: 'empty' }); continue; }
        const part = keep(shapes.AddShape(copy.wrapped, false, false));
        parts++;
        const leads = share?.group.leader === entry.id;
        name(part, textOf(entry.name, entry.id));
        if (leads) {
          let points = null;
          partOf.set(entry.id, { label: part, partName: textOf(entry.partName ?? entry.name, entry.id), faceColored: 0, points: () => (points ??= vertexPoints(oc, body.shape.wrapped)) });
        }
        if (entry.color) { paint(part, entry.color); colored++; }
        // Face appearances: the copy's faces are the body's faces in the same order (as for the mesh exports).
        for (const [index, color] of entry.faces ?? []) {
          if (index >= faces.length) continue;
          const sub = keep(shapes.AddSubShape(part, faces[index].wrapped));
          if (sub.IsNull()) continue;
          paint(sub, color);
          faceColored++;
          if (leads) partOf.get(entry.id).faceColored++;
        }
        const parent = entry.component === null ? top : assemblies.get(entry.component);
        const instance = keep(shapes.AddComponent(parent, part, identity));
        name(instance, textOf(entry.name, entry.id));
        if (entry.component !== null) used.add(entry.component);
        if (body.kind === 'surface') surfaces++;
        written.push(entry.id);
      } finally { faces.forEach((face) => face.delete()); }
    }
    if (!written.length) throw new Error('Nothing to export: none of the chosen bodies has exact geometry to write.');
    // Components hold their bodies first; then each goes into its parent, the deepest first, and empty ones are left out.
    const depth = (component) => { let count = 0; for (let at = component; at.parent !== null; at = request.components.find((item) => item.id === at.parent)) count++; return count; };
    const nested = request.components.map((component) => ({ component, depth: depth(component) })).sort((a, b) => b.depth - a.depth);
    for (const { component } of nested) {
      if (!used.has(component.id)) continue;
      if (component.parent !== null) used.add(component.parent);
      const parent = component.parent === null ? top : assemblies.get(component.parent);
      const instance = keep(shapes.AddComponent(parent, assemblies.get(component.id), identity));
      name(instance, textOf(component.name, 'Component'));
    }
    for (const component of request.components) if (!used.has(component.id)) shapes.RemoveShape(assemblies.get(component.id), true);
    shapes.UpdateAssemblies();

    const session = keep(new oc.XSControl_WorkSession());
    // Making the writer sets up OCCT's STEP parameters; they are set for this file only and put back afterwards.
    const writer = keep(new oc.STEPCAFControl_Writer(session, false));
    for (const [key, value, kind] of [['write.step.schema', SCHEMA_VALUE, 'I'], ['write.step.unit', 'MM', 'C'], ['xstep.cascade.unit', 'MM', 'C']]) {
      statics.push([key, kind, kind === 'I' ? oc.Interface_Static.IVal(key) : oc.Interface_Static.CVal(key)]);
      if (kind === 'I') oc.Interface_Static.SetIVal(key, value); else oc.Interface_Static.SetCVal(key, value);
    }
    writer.SetColorMode(true);
    writer.SetNameMode(true);
    writer.SetLayerMode(false);
    const progress = keep(new oc.Message_ProgressRange());
    if (!writer.Perform(doc, file, progress)) throw new Error('OCCT could not write the STEP file.');
    const bytes = asciiStep(oc.FS.readFile(file));
    if (!bytes?.length) throw new Error('OCCT wrote an empty STEP file.');
    return {
      step: { bytes, schema: STEP_SCHEMA, unit: 'mm', products: written.length, parts, shared, sharedParts: sharedParts.size, separate, assemblies: request.components.filter((component) => used.has(component.id)).length, surfaces, colored, faceColored, written, skipped, ms: now() - started },
      bodies: bodies.map((body) => ({ id: body.id, ...(body.kind ? { kind: body.kind } : {}), ...(body.name ? { name: body.name } : {}) })),
    };
  } finally {
    for (const [key, kind, value] of statics) { try { if (kind === 'I') oc.Interface_Static.SetIVal(key, value); else oc.Interface_Static.SetCVal(key, value); } catch { /* best effort */ } }
    try { oc.FS.unlink(file); } catch { /* nothing was written */ }
    for (const item of owned.reverse()) { try { item.delete(); } catch { /* already gone */ } }
    try { doc?.delete(); } catch { /* already gone */ }
    oc.XCAFDoc_ShapeTool.SetAutoNaming(autoNaming);
  }
}
