// Change Parameters (Fusion: Modify > Change Parameters): user parameters, model parameters and the expressions that drive feature
// values. Pure data and maths: no DOM, no kernel.
//
// Storage
//   feature.expressions   { [path]: text }   optional; the expression behind a numeric input of the feature (see MODEL PARAMETERS
//                                             below for the paths). The feature still stores the evaluated number in the input
//                                             itself, so the kernel, validation and every older reader see a plain number, and an
//                                             absent expression is just the number.
//   metadata.parameters   { user?, names?, favorites?, comments? }   optional
//     user       [{ name, unit, expression, comment?, favorite? }]   user parameters in table order; the value is always derived
//     names      { [featureId]: { [path]: 'd7' } }   model parameter names, stored only when they differ from the names derived in
//                creation order (see modelNames), so a document that never deleted or grew a feature carries none
//     favorites  ['d7', ...]  model parameters marked as favourites; comments { d7: 'text' } their comments
//
// Model parameters: every numeric input of every feature (modelParameterSpecs) has a name `d1`, `d2`, … Names are allocated once,
// in creation order, and kept for the life of the (feature, input): editing, inserting or deleting other features never renames
// one. A new input gets the next number above every name in use or referenced by an expression, so a deleted parameter's name is
// not handed to another input while an expression still refers to it.
//
// Evaluation (evaluateParameters) treats user and model parameters as one graph. Expressions are evaluated with expressions.js;
// a circular reference, an unknown name, a unit mismatch or a model parameter of a later feature is an error that names the
// parameter. prepareParameters writes the evaluated numbers into the features (re-solving sketches whose dimensions changed and
// re-making derived move transforms) and reports, per feature, what could not be applied: the editor shows those features as
// errors (repairable on the timeline), never as silently stale numbers.
import { ExpressionError, PARAMETER_UNITS, evaluateExpression, isPlainNumber, isReservedName, parseExpression, referencedNames, unitDims, MAX_EXPRESSION_LENGTH } from './expressions.js';
import { NAMES as CONSTRAINT_NAMES, setDimension } from './sketch-solver.js';
import { isDimension } from './sketch-model.js';
import { MAX_TEXT_HEIGHT, MIN_TEXT_HEIGHT, textHeightPath } from './sketch-text-model.js';
import { updateSketchPattern } from './sketch-patterns.js';
import { METHOD_SPECS } from './construction.js';
import { AXIS_POINT_SPECS, valueSpecFor } from './construction-axes.js';
import { pointToPositionMove, refGeometry, rotateMove } from './move-refs.js';
import { alignMove } from './align.js';
import { dofsOf } from './joint-math.js';

export const MODEL_NAME = /^d([1-9][0-9]*)$/;
export const NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
export const MAX_NAME_LENGTH = 100;
export const MAX_USER_PARAMETERS = 1000;
export const MAX_COMMENT_LENGTH = 500;
const LEN = 'mm';
const ANG = 'deg';
const NONE = '';

// ---- Model parameter registry --------------------------------------------------------------------------------------------------
// Paths are dotted keys into the feature ("length", "side2.distance", "t.0", "directions.1.spacing"), except two sketch forms:
// "dim.<constraintId>" is the value of a driving dimension and "pattern.<patternId>.<key>[.<i>.<key>]" a sketch pattern value.
// A sketch text's height is "text.<entityId>.height" (sketch-text.js).
const finite = (value) => typeof value === 'number' && Number.isFinite(value);
const textEntityOf = (feature, path) => { const [, id, key] = path.split('.'); return key === 'height' ? feature.entities?.find((e) => e.id === id && e.kind === 'text') : undefined; };
export function getPath(feature, path) {
  if (path.startsWith('dim.')) return feature.constraints?.find((c) => c.id === path.slice(4))?.value;
  if (path.startsWith('text.')) return textEntityOf(feature, path)?.height;
  if (path.startsWith('pattern.')) {
    const [, id, ...rest] = path.split('.');
    return dotted(feature.patterns?.find((p) => p.id === id), rest);
  }
  return dotted(feature, path.split('.'));
}
function dotted(value, keys) {
  for (const key of keys) {
    if (value == null || typeof value !== 'object') return undefined;
    value = value[/^\d+$/.test(key) && Array.isArray(value) ? Number(key) : key];
  }
  return value;
}
// Writes a plain path in place (the caller owns the copy). Sketch paths are applied with the solver (applyValues).
function setDotted(feature, path, number) {
  const keys = path.split('.');
  let value = feature;
  for (const key of keys.slice(0, -1)) value = value[/^\d+$/.test(key) && Array.isArray(value) ? Number(key) : key];
  const last = keys.at(-1);
  value[/^\d+$/.test(last) && Array.isArray(value) ? Number(last) : last] = number;
}

const entry = (path, label, unit) => ({ path, label, unit });
const present = (feature, specs) => specs.filter(({ path }) => finite(getPath(feature, path)));
const xyz = (key, label, unit) => [0, 1, 2].map((i) => entry(`${key}.${i}`, `${label} ${'XYZ'[i]}`, unit));
const unitOf = (text) => (text === 'mm' ? LEN : text === 'deg' || text === '°' ? ANG : NONE);
const lift = (feature) => entry('lift', 'Offset', LEN);
const extrudeOptions = [entry('start.offset', 'Start Offset', LEN), entry('taper', 'Taper Angle', ANG), entry('side2.distance', 'Side 2 Distance', LEN), entry('side2.taper', 'Side 2 Taper Angle', ANG), entry('thin.thickness', 'Wall Thickness', LEN)];

// Every numeric input of a feature that is a model parameter, in panel order: [{ path, label, unit }]. Only inputs the feature
// stores (a finite number) are listed: switching an option off removes its parameter, as in Fusion.
export function modelParameterSpecs(feature) {
  if (!feature || typeof feature !== 'object') return [];
  switch (feature.type) {
    case 'box': return present(feature, [entry('length', 'Length', LEN), entry('width', 'Width', LEN), entry('height', 'Height', LEN), lift(feature)]);
    case 'cylinder': return present(feature, [entry('diameter', 'Diameter', LEN), entry('height', 'Height', LEN), lift(feature)]);
    case 'sphere': return present(feature, [entry('diameter', 'Diameter', LEN), lift(feature)]);
    case 'torus': return present(feature, [entry('diameter', 'Inner Diameter', LEN), entry('tube', 'Torus Diameter', LEN), lift(feature)]);
    case 'coil': return present(feature, [entry('diameter', 'Diameter', LEN), entry('height', 'Height', LEN), entry('revolutions', 'Revolutions', NONE),
      entry('pitch', 'Pitch', LEN), entry('angle', 'Angle', ANG), entry('sectionSize', 'Section Size', LEN), lift(feature)]);
    case 'profile-extrude': case 'extrude': return present(feature, [entry('distance', 'Distance', LEN), ...extrudeOptions]);
    case 'face': return present(feature, [entry('distance', 'Distance', LEN), entry('tilt.0', 'Tilt Horizontal', ANG), entry('tilt.1', 'Tilt Vertical', ANG)]);
    case 'round': {
      const chamfer = feature.kind === 'chamfer';
      const size = chamfer ? 'Distance' : 'Radius';
      const set = (prefix, n) => [entry(`${prefix}size`, `${size}${n}`, LEN), entry(`${prefix}size2`, `${size} B${n}`, LEN), entry(`${prefix}endSize`, `End Radius${n}`, LEN), entry(`${prefix}angle`, `Angle${n}`, ANG)];
      return present(feature, [...set('', ''), ...(feature.sets ?? []).flatMap((_, i) => set(`sets.${i}.`, ` (set ${i + 2})`))]);
    }
    case 'shell': return present(feature, [...(feature.direction !== 'outside' ? [entry('insideThickness', 'Inside Thickness', LEN)] : []), ...(feature.direction !== 'inside' ? [entry('outsideThickness', 'Outside Thickness', LEN)] : [])]);
    case 'split': return present(feature, [entry('tool.angle', 'Angle', ANG)]);
    case 'offset-face': return present(feature, [entry('distance', 'Distance', LEN)]);
    case 'move-face': return present(feature, [...['X', 'Y', 'Z'].map((axis, i) => entry(`translation.${i}`, `${axis} Distance`, LEN)), entry('rotation.angle', 'Angle', ANG)]);
    case 'rib': case 'web': return present(feature, [entry('thickness', 'Thickness', LEN), entry('depth', 'Depth', LEN)]);
    case 'draft': return present(feature, [entry('angle', 'Angle', ANG), entry('angle2', 'Angle 2', ANG)]);
    case 'scale': return present(feature, [entry('factor', 'Scale Factor', NONE), ...['X', 'Y', 'Z'].map((axis, i) => entry(`factors.${i}`, `${axis} Scale`, NONE))]);
    case 'pattern': {
      if (feature.kind === 'rectangular') return present(feature, (feature.directions ?? []).flatMap((_, i) => [entry(`directions.${i}.count`, `Quantity ${i + 1}`, NONE), entry(`directions.${i}.spacing`, `Distance ${i + 1}`, LEN)]));
      if (feature.kind === 'circular') return present(feature, [entry('count', 'Quantity', NONE), entry('angle', 'Total Angle', ANG)]);
      return present(feature, [entry('count', 'Quantity', NONE), entry('spacing', 'Distance', LEN), entry('startOffset', 'Start Offset', LEN), entry('startPercent', 'Start Percentage', NONE)]);
    }
    case 'thread': return feature.fullLength ? [] : present(feature, [entry('offset', 'Offset', LEN), entry('length', 'Length', LEN)]);
    case 'revolve': return present(feature, [entry('angle', 'Angle', ANG), entry('angle2', 'Angle 2', ANG)]);
    case 'sweep': return present(feature, [entry('distance', 'Distance', NONE), entry('taper', 'Taper Angle', ANG)]);
    case 'pipe': return present(feature, [entry('distance', 'Distance', NONE), entry('size', 'Section Size', LEN), entry('thickness', 'Section Thickness', LEN)]);
    case 'hole': return present(feature, [entry('diameter', 'Diameter', LEN), entry('depth', 'Depth', LEN), entry('cboreDiameter', 'Counterbore Diameter', LEN),
      entry('cboreDepth', 'Counterbore Depth', LEN), entry('csinkDiameter', 'Countersink Diameter', LEN), entry('csinkAngle', 'Countersink Angle', ANG),
      entry('drillAngle', 'Drill Point Angle', ANG), ...(feature.refs ?? []).map((_, i) => entry(`refs.${i}.distance`, `Reference ${i + 1} Distance`, LEN))]);
    case 'plane': {
      const value = METHOD_SPECS[feature.method]?.value;
      return value ? present(feature, [entry(value.key, value.label, unitOf(value.unit))]) : [];
    }
    case 'point': case 'axis': {
      const spec = AXIS_POINT_SPECS[feature.method];
      const value = spec ? valueSpecFor(spec, feature.along) : null;
      return value ? present(feature, [entry(value.key, value.label, unitOf(value.unit))]) : [];
    }
    case 'canvas': case 'decal': return present(feature, [entry('u', 'Position U', LEN), entry('v', 'Position V', LEN), entry('angle', 'Angle', ANG),
      entry('scale.0', 'Scale X', NONE), entry('scale.1', 'Scale Y', NONE), entry('opacity', 'Opacity', NONE)]);
    case 'move': {
      if (feature.align) return present(feature, [entry('align.angle', 'Angle', ANG)]);
      if (feature.moveType === 'rotate') return present(feature, [entry('angle', 'Angle', ANG)]);
      if (feature.moveType === 'position') return present(feature, xyz('position', 'Position', LEN));
      if (feature.moveType === 'point') return [];
      return present(feature, [...['X', 'Y', 'Z'].map((axis, i) => entry(`t.${i}`, `${axis} Distance`, LEN)), ...['X', 'Y', 'Z'].map((axis, i) => entry(`r.${i}`, `${axis} Angle`, ANG))]);
    }
    case 'joint': {
      const dofs = dofsOf(feature.motion, feature);
      return present(feature, [entry('angle', 'Angle', ANG), ...xyz('offset', 'Offset', LEN), ...dofs.map((dof) => entry(`drive.${dof.key}`, dof.label, dof.kind === 'angle' ? ANG : LEN)),
        ...dofs.flatMap((dof) => ['min', 'max', 'rest'].map((part) => entry(`limits.${dof.key}.${part}`, `${dof.label} ${{ min: 'Minimum', max: 'Maximum', rest: 'Rest' }[part]}`, dof.kind === 'angle' ? ANG : LEN)))]);
    }
    case 'joint-origin': return present(feature, [entry('angle', 'Angle', ANG), ...xyz('offset', 'Offset', LEN)]);
    case 'sketch': {
      const dims = (feature.constraints ?? []).filter((c) => isDimension(c) && !c.driven && finite(c.value))
        .map((c) => entry(`dim.${c.id}`, CONSTRAINT_NAMES[c.type] ?? 'Dimension', c.type === 'angle' ? ANG : LEN));
      const patterns = (feature.patterns ?? []).flatMap((p) => (p.kind === 'rectangular'
        ? (p.directions ?? []).flatMap((_, i) => [entry(`pattern.${p.id}.directions.${i}.count`, `Pattern Quantity ${i + 1}`, NONE), entry(`pattern.${p.id}.directions.${i}.distance`, `Pattern Distance ${i + 1}`, LEN)])
        : [entry(`pattern.${p.id}.count`, 'Pattern Quantity', NONE), ...(p.mode === 'angle' ? [entry(`pattern.${p.id}.angle`, 'Pattern Angle', ANG)] : [])]));
      const texts = (feature.entities ?? []).filter((e) => e.kind === 'text').map((e) => entry(textHeightPath(e.id), 'Text Height', LEN));
      return present(feature, [...dims, ...patterns, ...texts]);
    }
    default: return [];
  }
}

// ---- Names ------------------------------------------------------------------------------------------------------------------------
const featureNumber = (feature) => Number(String(feature.id).replace(/^f/, '')) || 0;
const byCreation = (features) => [...features].sort((a, b) => featureNumber(a) - featureNumber(b));
const modelNumber = (name) => { const match = MODEL_NAME.exec(name ?? ''); return match ? Number(match[1]) : 0; };
export const parametersOf = (metadata) => (metadata?.parameters && typeof metadata.parameters === 'object' ? metadata.parameters : {});
export const userParametersOf = (metadata) => (Array.isArray(parametersOf(metadata).user) ? parametersOf(metadata).user : []);

// Names as if every input had been named in creation order: d1, d2, ... Used when a document stores no names.
export function derivedNames(features) {
  const names = {};
  let next = 1;
  for (const feature of byCreation(features)) {
    const specs = modelParameterSpecs(feature);
    if (!specs.length) continue;
    names[feature.id] = Object.fromEntries(specs.map(({ path }) => [path, `d${next++}`]));
  }
  return names;
}
const expressionsOf = (feature) => (feature?.expressions && typeof feature.expressions === 'object' ? feature.expressions : {});
function highestReferenced(features, metadata) {
  let top = 0;
  for (const feature of features) for (const text of Object.values(expressionsOf(feature))) for (const name of referencedNames(text)) top = Math.max(top, modelNumber(name));
  for (const param of userParametersOf(metadata)) for (const name of referencedNames(param.expression ?? '')) top = Math.max(top, modelNumber(name));
  return top;
}
// The names of every current input: `known` names (stored or previous) are kept where the input still exists, and new inputs get
// numbers above everything in use, in creation order.
function allocate(features, known, floor = 0) {
  const names = {};
  let top = floor;
  const pending = [];
  for (const feature of byCreation(features)) {
    for (const { path } of modelParameterSpecs(feature)) {
      const name = known?.[feature.id]?.[path];
      if (name && MODEL_NAME.test(name)) { (names[feature.id] ??= {})[path] = name; top = Math.max(top, modelNumber(name)); } else pending.push([feature.id, path]);
    }
  }
  for (const [id, path] of pending) (names[id] ??= {})[path] = `d${++top}`;
  return names;
}
// { [featureId]: { [path]: name } } for the document as it is.
export function modelNames(features, metadata) {
  const stored = parametersOf(metadata).names;
  if (!stored) return derivedNames(features);
  return allocate(features, stored, highestReferenced(features, metadata));
}
const sameNames = (a, b) => JSON.stringify(sortedNames(a)) === JSON.stringify(sortedNames(b));
const sortedNames = (names) => Object.keys(names).sort().map((id) => [id, Object.entries(names[id]).sort(([a], [b]) => (a < b ? -1 : 1))]);

// The metadata a committed document should carry so its model parameter names stay what they were: names of inputs that still exist
// are kept, new inputs get new names, and the names are stored only when they differ from the creation-order names. Model
// favourites and comments of parameters that no longer exist are dropped. Returns `nextMetadata` itself when nothing changes.
// `before` may pass the previous document's names when the caller already has them (they only depend on the previous document).
export function settleNames(previousFeatures, previousMetadata, nextFeatures, nextMetadata, { before = modelNames(previousFeatures, previousMetadata) } = {}) {
  const names = allocate(nextFeatures, { ...before, ...(parametersOf(nextMetadata).names ?? {}) }, Math.max(highestReferenced(nextFeatures, nextMetadata), highestReferenced(previousFeatures, previousMetadata)));
  const store = !sameNames(names, derivedNames(nextFeatures));
  const params = { ...parametersOf(nextMetadata) };
  const live = new Set(Object.values(names).flatMap((paths) => Object.values(paths)));
  const userNames = new Set(userParametersOf(nextMetadata).map((param) => param.name));
  let changed = false;
  if (store && !sameNames(params.names ?? {}, names)) { params.names = names; changed = true; } else if (!store && params.names) { delete params.names; changed = true; }
  if (params.favorites?.some((name) => !live.has(name))) { params.favorites = params.favorites.filter((name) => live.has(name)); changed = true; if (!params.favorites.length) delete params.favorites; }
  if (params.comments && Object.keys(params.comments).some((name) => !live.has(name) && !userNames.has(name))) {
    params.comments = Object.fromEntries(Object.entries(params.comments).filter(([name]) => live.has(name)));
    if (!Object.keys(params.comments).length) delete params.comments;
    changed = true;
  }
  if (!changed) return nextMetadata;
  const metadata = { ...nextMetadata };
  if (Object.keys(params).length) metadata.parameters = params; else delete metadata.parameters;
  return metadata;
}

// ---- Validation ------------------------------------------------------------------------------------------------------------------
export function nameProblem(name, taken = new Set()) {
  if (typeof name !== 'string' || !name) return 'A parameter needs a name.';
  if (name.length > MAX_NAME_LENGTH) return `A parameter name can be at most ${MAX_NAME_LENGTH} characters.`;
  if (!NAME_PATTERN.test(name)) return `"${name}" is not a valid name: start with a letter or _, then use only letters, digits and _ (no spaces).`;
  if (isReservedName(name)) return `"${name}" is reserved (a unit, a function or a constant).`;
  if (MODEL_NAME.test(name)) return `"${name}" is reserved for model parameters (d1, d2, …).`;
  if (taken.has(name)) return `A parameter named "${name}" already exists.`;
  return null;
}
// The stored expressions of a feature: an object of path -> non-empty text. Throws a message naming the problem.
export function validateFeatureExpressions(feature) {
  if (feature?.expressions === undefined) return;
  const expressions = feature.expressions;
  if (!expressions || typeof expressions !== 'object' || Array.isArray(expressions)) throw new Error('A feature\'s expressions must be an object.');
  for (const [path, text] of Object.entries(expressions)) {
    if (typeof path !== 'string' || !path || path.length > 200) throw new Error('An expression has an invalid input path.');
    if (typeof text !== 'string' || !text.trim() || text.length > MAX_EXPRESSION_LENGTH) throw new Error(`The expression of ${path} must be text of 1 to ${MAX_EXPRESSION_LENGTH} characters.`);
  }
}
// metadata.parameters as a project stores it. Throws a message naming the first problem.
export function validateParameterData(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Parameters must be an object.');
  if (data.user !== undefined) {
    if (!Array.isArray(data.user) || data.user.length > MAX_USER_PARAMETERS) throw new Error(`User parameters must be a list of at most ${MAX_USER_PARAMETERS}.`);
    const taken = new Set();
    for (const param of data.user) {
      if (!param || typeof param !== 'object') throw new Error('A user parameter is invalid.');
      const problem = nameProblem(param.name, taken);
      if (problem) throw new Error(problem);
      taken.add(param.name);
      if (!PARAMETER_UNITS.includes(param.unit)) throw new Error(`${param.name}: unknown unit "${param.unit}".`);
      if (typeof param.expression !== 'string' || !param.expression.trim() || param.expression.length > MAX_EXPRESSION_LENGTH) throw new Error(`${param.name}: the expression must be text of 1 to ${MAX_EXPRESSION_LENGTH} characters.`);
      if (param.comment !== undefined && (typeof param.comment !== 'string' || param.comment.length > MAX_COMMENT_LENGTH)) throw new Error(`${param.name}: the comment is invalid.`);
      if (param.favorite !== undefined && param.favorite !== true) throw new Error(`${param.name}: favourite is stored only when on.`);
    }
  }
  if (data.names !== undefined) {
    if (!data.names || typeof data.names !== 'object' || Array.isArray(data.names)) throw new Error('Model parameter names must be an object.');
    const seen = new Set();
    for (const paths of Object.values(data.names)) {
      if (!paths || typeof paths !== 'object' || Array.isArray(paths)) throw new Error('Model parameter names must be an object.');
      for (const name of Object.values(paths)) {
        if (!MODEL_NAME.test(name) || seen.has(name)) throw new Error(`Model parameter name ${name} is invalid or repeated.`);
        seen.add(name);
      }
    }
  }
  if (data.favorites !== undefined && (!Array.isArray(data.favorites) || data.favorites.some((name) => typeof name !== 'string'))) throw new Error('Favourite parameters must be a list of names.');
  if (data.comments !== undefined && (!data.comments || typeof data.comments !== 'object' || Array.isArray(data.comments) || Object.values(data.comments).some((text) => typeof text !== 'string' || text.length > MAX_COMMENT_LENGTH))) throw new Error('Parameter comments are invalid.');
}
// Does the document need project file version 11 (user parameters or any stored expression)?
export const usesParameters = (features, metadata) => userParametersOf(metadata).length > 0 || features.some((feature) => Object.keys(expressionsOf(feature)).length > 0);

// ---- Evaluation -----------------------------------------------------------------------------------------------------------------
const label = (features, feature) => feature.name ?? defaultLabel(features, feature);
let defaultLabel = (_features, feature) => feature.id;
// document.js registers its timeline names here (it imports this module, so it cannot be imported back).
export const setFeatureNamer = (namer) => { defaultLabel = namer; };

// Evaluates every user and model parameter of a document.
//   { user: [{ name, unit, expression, comment, favorite, value, error }], model: [{ id, index, feature, path, label, unit, name,
//     expression, stored, value, error }], values: Map name -> { v, L, A } (valid ones), errors: Map name -> message,
//     featureErrors: Map featureId -> message, references: Map name -> [names it uses], users: Map name -> [names that use it] }
// `overrides` replaces the expression of named parameters ({ name: text }) for live validation of an edit.
export function evaluateParameters(features, metadata, { overrides = null } = {}) {
  const names = modelNames(features, metadata);
  const nodes = new Map();
  const specsOf = new Map();
  userParametersOf(metadata).forEach((param, order) => nodes.set(param.name, { kind: 'user', param, unit: param.unit, expression: param.expression, order }));
  features.forEach((feature, index) => {
    const expressions = expressionsOf(feature);
    const specs = modelParameterSpecs(feature);
    specsOf.set(feature, specs);
    for (const spec of specs) {
      const name = names[feature.id]?.[spec.path];
      if (!name || nodes.has(name)) continue;
      nodes.set(name, { kind: 'model', feature, index, ...spec, name, stored: getPath(feature, spec.path), expression: expressions[spec.path] });
    }
  });
  if (overrides) for (const [name, text] of Object.entries(overrides)) if (nodes.has(name)) nodes.set(name, { ...nodes.get(name), expression: text });
  const memo = new Map();
  const stack = [];
  const fail = (message) => { throw new ExpressionError(message); };
  // `latest`: the model parameter of the latest feature this value depends on ({ index, name }), for the forward-reference rule.
  const later = (a, b) => (!a ? b : !b ? a : b.index > a.index ? b : a);
  function solve(name) {
    if (memo.has(name)) return memo.get(name);
    const node = nodes.get(name);
    const own = node.kind === 'model' ? { index: node.index, name } : null;
    let result;
    if (!node.expression) result = { v: node.stored, dims: unitDims(node.unit), latest: own };
    else {
      stack.push(name);
      let latest = own;
      try {
        const v = evaluateExpression(node.expression, node.unit, (ref) => {
          if (!nodes.has(ref)) fail(MODEL_NAME.test(ref) ? `"${ref}" does not exist (its feature or input was deleted).` : `Unknown parameter "${ref}".`);
          if (stack.includes(ref)) { const cycle = [...stack.slice(stack.indexOf(ref)), ref]; throw Object.assign(new ExpressionError(`Circular reference: ${cycle.join(' → ')}.`), { circular: true }); }
          const found = solve(ref);
          if (found.error) throw found.circular ? Object.assign(new ExpressionError(found.error), { circular: true }) : new ExpressionError(`"${ref}" has an error: ${found.error}`);
          latest = later(latest, found.latest);
          return { v: found.v, ...found.dims };
        });
        if (node.kind === 'model' && latest && latest.index > node.index) {
          const target = nodes.get(latest.name);
          fail(`It uses ${latest.name} of ${label(features, target.feature)}, which comes later in the timeline.`);
        }
        result = { v, dims: unitDims(node.unit), latest };
      } catch (cause) {
        if (!(cause instanceof ExpressionError)) throw cause;
        result = { error: cause.message, circular: Boolean(cause.circular) };
      } finally { stack.pop(); }
    }
    memo.set(name, result);
    return result;
  }
  const values = new Map();
  const errors = new Map();
  for (const name of nodes.keys()) {
    const result = solve(name);
    if (result.error) errors.set(name, result.error); else values.set(name, { v: result.v, ...result.dims });
  }
  const references = new Map([...nodes].map(([name, node]) => [name, node.expression ? referencedNames(node.expression) : []]));
  const users = new Map();
  for (const [name, refs] of references) for (const ref of refs) { if (!users.has(ref)) users.set(ref, []); users.get(ref).push(name); }
  const featureErrors = new Map();
  const model = [];
  for (const [name, node] of nodes) {
    if (node.kind !== 'model') continue;
    const error = errors.get(name) ?? null;
    model.push({ id: node.feature.id, index: node.index, feature: node.feature, path: node.path, label: node.label, unit: node.unit, name, expression: node.expression ?? null, stored: node.stored, value: values.get(name)?.v ?? null, error });
    if (error && node.expression && !featureErrors.has(node.feature.id)) featureErrors.set(node.feature.id, `${node.label} (${name} = ${node.expression}): ${error}`);
  }
  // Expressions of inputs that do not exist (a stale path) are errors of their feature too.
  for (const feature of features) {
    if (!feature?.expressions) continue;
    const specs = new Set(specsOf.get(feature).map(({ path }) => path));
    for (const path of Object.keys(expressionsOf(feature))) if (!specs.has(path) && !featureErrors.has(feature.id)) featureErrors.set(feature.id, `The expression ${expressionsOf(feature)[path]} drives an input (${path}) this feature no longer has.`);
  }
  model.sort((a, b) => a.index - b.index);
  const user = userParametersOf(metadata).map((param) => ({ ...param, value: values.get(param.name)?.v ?? null, error: errors.get(param.name) ?? null }));
  return { user, model, values, errors, featureErrors, references, users, names };
}

// Re-makes the values a feature derives from its inputs (a Rotate, Point to Position or Align move's transform).
function refreshDerived(feature) {
  if (feature.type !== 'move') return feature;
  if (feature.align) return { ...feature, ...alignMove(refGeometry(feature.align.from), refGeometry(feature.align.to), { flip: Boolean(feature.align.flip), angle: feature.align.angle ?? 0 }) };
  if (feature.moveType === 'rotate' && feature.axis) return { ...feature, ...rotateMove(refGeometry(feature.axis), feature.angle) };
  if (feature.moveType === 'position' && feature.from) return { ...feature, ...pointToPositionMove(refGeometry(feature.from).point, feature.position, feature.positionMode ?? 'offset') };
  return feature;
}

// A copy of `feature` with the inputs at `changes` ([{ path, value }]) set: plain inputs directly, sketch dimensions and sketch
// patterns through the sketch solver, derived move transforms re-made. Throws a message when the result is not a valid feature.
export function applyValues(feature, changes) {
  let next = structuredClone(feature);
  const plain = changes.filter(({ path }) => !path.startsWith('dim.') && !path.startsWith('pattern.') && !path.startsWith('text.'));
  for (const { path, value } of plain) setDotted(next, path, value);
  for (const { path, value } of changes.filter(({ path }) => path.startsWith('text.'))) {
    const text = textEntityOf(next, path);
    if (!text) throw new Error('That sketch text no longer exists.');
    if (!(value >= MIN_TEXT_HEIGHT && value <= MAX_TEXT_HEIGHT)) throw new Error(`A text height must be from ${MIN_TEXT_HEIGHT} to ${MAX_TEXT_HEIGHT} mm.`);
    text.height = value;
  }
  for (const { path, value } of changes.filter(({ path }) => path.startsWith('dim.'))) {
    const result = setDimension(next, path.slice(4), value);
    if (!result.ok) throw new Error(result.error || 'The sketch cannot be solved with that value.');
    next = { ...result.sketch, ...(next.expressions ? { expressions: next.expressions } : {}) };
  }
  const patternChanges = new Map();
  for (const { path, value } of changes.filter(({ path }) => path.startsWith('pattern.'))) {
    const [, id, ...rest] = path.split('.');
    const pattern = patternChanges.get(id) ?? structuredClone(next.patterns.find((p) => p.id === id));
    setDotted(pattern, rest.join('.'), value);
    patternChanges.set(id, pattern);
  }
  for (const [id, pattern] of patternChanges) {
    const changesFor = pattern.kind === 'rectangular' ? { directions: pattern.directions } : { count: pattern.count, angle: pattern.angle };
    const result = updateSketchPattern(next, id, changesFor);
    if (!result.ok) throw new Error(result.error || 'The sketch pattern cannot take that value.');
    next = { ...result.sketch, ...(next.expressions ? { expressions: next.expressions } : {}) };
  }
  if (plain.length) next = refreshDerived(next);
  return next;
}

// The document with every expression's current value written into its feature. Returns { features, failures: Map id -> message,
// evaluation, changed }: `features` is the input array itself when nothing changes (a document without expressions is never
// copied), a feature that cannot take its values keeps its old ones and is reported in `failures`.
export function prepareParameters(features, metadata) {
  const hasExpressions = features.some((feature) => feature?.expressions);
  if (!hasExpressions && !userParametersOf(metadata).length) return { features, failures: new Map(), evaluation: null, changed: false };
  const evaluation = evaluateParameters(features, metadata);
  const failures = new Map(evaluation.featureErrors);
  const pending = new Map();
  for (const row of evaluation.model) {
    if (!row.expression || row.error || !Number.isFinite(row.value) || failures.has(row.id)) continue;
    if (Math.abs(row.value - row.stored) <= 1e-12 * Math.max(1, Math.abs(row.value))) continue;
    if (!pending.has(row.id)) pending.set(row.id, []);
    pending.get(row.id).push({ path: row.path, value: row.value });
  }
  if (!pending.size) return { features, failures, evaluation, changed: false };
  const next = features.map((feature) => {
    const changes = pending.get(feature.id);
    if (!changes) return feature;
    try { return applyValues(feature, changes); } catch (cause) {
      const names = evaluation.names[feature.id] ?? {};
      failures.set(feature.id, `${changes.map(({ path, value }) => `${names[path] ?? path} = ${Math.round(value * 1e6) / 1e6}`).join(', ')}: ${cause instanceof Error ? cause.message : String(cause)}`);
      return feature;
    }
  });
  return { features: next, failures, evaluation, changed: true };
}

// `feature` (a panel's result) without the expressions whose value, in the committed document `features` / `metadata`, is no longer
// the number its input holds: the panel changed that number some other way (a handle drag), which replaces the expression, as in
// Fusion. Expressions that cannot be evaluated are kept (the feature then reports their error).
export function dropOverriddenExpressions(feature, features, metadata) {
  if (!feature?.expressions) return feature;
  const evaluation = evaluateParameters(features, metadata);
  const lookup = (name) => {
    const found = evaluation.values.get(name);
    if (!found) throw new ExpressionError(`Unknown parameter "${name}".`);
    return found;
  };
  const specs = new Map(modelParameterSpecs(feature).map((spec) => [spec.path, spec]));
  const kept = Object.entries(feature.expressions).filter(([path, text]) => {
    const spec = specs.get(path);
    const stored = getPath(feature, path);
    if (!spec || !finite(stored)) return true;
    let value;
    try { value = evaluateExpression(text, spec.unit, lookup); } catch { return true; }
    return Math.abs(value - stored) <= 1e-9 * Math.max(1, Math.abs(stored));
  });
  if (kept.length === Object.keys(feature.expressions).length) return feature;
  const next = { ...feature };
  if (kept.length) next.expressions = Object.fromEntries(kept); else delete next.expressions;
  return next;
}

// ---- Editing a feature input from a field or the table ------------------------------------------------------------------------------
// The text a field shows for an input: its expression, or the stored number formatted.
export const inputText = (feature, path, format = String) => expressionsOf(feature)[path] ?? (finite(getPath(feature, path)) ? format(getPath(feature, path)) : '');
// `feature` without expressions of inputs it no longer has (a deleted or driven sketch dimension, a switched-off option).
export function pruneExpressions(feature) {
  if (!feature?.expressions) return feature;
  const paths = new Set(modelParameterSpecs(feature).map(({ path }) => path));
  const kept = Object.entries(feature.expressions).filter(([path]) => paths.has(path));
  if (kept.length === Object.keys(feature.expressions).length) return feature;
  const next = { ...feature };
  if (kept.length) next.expressions = Object.fromEntries(kept); else delete next.expressions;
  return next;
}
// `feature` with the expression of `path` set from typed text: a plain number clears it, anything else is kept as typed (trimmed).
export function withExpression(feature, path, text) {
  const expressions = { ...expressionsOf(feature) };
  const typed = String(text ?? '').trim();
  if (!typed || isPlainNumber(typed)) delete expressions[path]; else expressions[path] = typed;
  const next = { ...feature };
  if (Object.keys(expressions).length) next.expressions = expressions; else delete next.expressions;
  return next;
}
// A feature input set from the Parameters table: `text` is a number or an expression evaluated against the document. Returns the
// new feature (value applied through the solver for sketches) or throws a message.
export function setModelInput(features, metadata, featureId, path, text) {
  const feature = features.find((item) => item.id === featureId);
  if (!feature) throw new Error('That feature no longer exists.');
  const spec = modelParameterSpecs(feature).find((item) => item.path === path);
  if (!spec) throw new Error('That input no longer exists.');
  const typed = String(text ?? '').trim();
  if (!typed) throw new Error('Type a value or an expression.');
  const name = modelNames(features, metadata)[featureId]?.[path];
  const evaluation = evaluateParameters(features, metadata, { overrides: { [name]: isPlainNumber(typed) ? null : typed } });
  let value;
  if (isPlainNumber(typed)) value = Number(typed); else {
    const error = evaluation.errors.get(name);
    if (error) throw new Error(`${name}: ${error}`);
    value = evaluation.values.get(name).v;
  }
  const updated = withExpression(feature, path, typed);
  return Math.abs(value - getPath(feature, path)) <= 1e-12 ? updated : applyValues(updated, [{ path, value }]);
}

// ---- User parameter edits ---------------------------------------------------------------------------------------------------------
export function withUserParameters(metadata, user) {
  const params = { ...parametersOf(metadata) };
  if (user.length) params.user = user; else delete params.user;
  const next = { ...(metadata ?? {}) };
  if (Object.keys(params).length) next.parameters = params; else delete next.parameters;
  return next;
}
// Who uses a parameter: [{ kind: 'user' | 'feature', name, label }] — user parameters by name, features by timeline name.
export function parameterUsers(features, metadata, name) {
  const out = [];
  for (const param of userParametersOf(metadata)) if (param.name !== name && referencedNames(param.expression).includes(name)) out.push({ kind: 'user', name: param.name, label: param.name });
  const names = modelNames(features, metadata);
  for (const feature of features) {
    const used = Object.entries(expressionsOf(feature)).filter(([, text]) => referencedNames(text).includes(name));
    if (used.length) out.push({ kind: 'feature', id: feature.id, name: used.map(([path]) => names[feature.id]?.[path] ?? path).join(', '), label: label(features, feature) });
  }
  return out;
}
const cleanText = (text, limit) => String(text ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, limit); // eslint-disable-line no-control-regex
// A user parameter from what was typed ({ name, unit, expression, comment }), checked against the others. Throws a message.
export function normalizeUserParameter(input, others = []) {
  const name = String(input?.name ?? '').trim();
  const problem = nameProblem(name, new Set(others.map((param) => param.name)));
  if (problem) throw new Error(problem);
  const unit = input?.unit ?? 'mm';
  if (!PARAMETER_UNITS.includes(unit)) throw new Error(`Unknown unit "${unit}".`);
  const expression = String(input?.expression ?? '').trim();
  if (!expression) throw new Error(`${name}: type a value or an expression.`);
  try { parseExpression(expression); } catch (cause) { throw new Error(`${name}: ${cause.message}`); }
  const comment = cleanText(input?.comment, MAX_COMMENT_LENGTH);
  return { name, unit, expression, ...(comment ? { comment } : {}), ...(input?.favorite ? { favorite: true } : {}) };
}
// Adds, changes, deletes or moves one user parameter; returns the new metadata or throws a message. Deleting a parameter that is
// still used is refused, listing the users; renaming one rewrites the expressions that use it.
export function editUserParameters(features, metadata, action) {
  const user = userParametersOf(metadata).map((param) => ({ ...param }));
  const at = action.name === undefined ? -1 : user.findIndex((param) => param.name === action.name);
  if (action.type !== 'add' && at < 0) throw new Error(`There is no user parameter "${action.name}".`);
  switch (action.type) {
    case 'add': {
      if (user.length >= MAX_USER_PARAMETERS) throw new Error(`A design can have at most ${MAX_USER_PARAMETERS} user parameters.`);
      const taken = new Set(Object.values(modelNames(features, metadata)).flatMap((paths) => Object.values(paths)));
      if (taken.has(String(action.param?.name ?? '').trim())) throw new Error(`"${action.param.name}" is the name of a model parameter.`);
      user.push(normalizeUserParameter(action.param, user));
      return { metadata: withUserParameters(metadata, user), features };
    }
    case 'update': {
      const current = user[at];
      const merged = normalizeUserParameter({ ...current, ...action.changes }, user.filter((_, i) => i !== at));
      let nextFeatures = features;
      if (merged.name !== current.name) {
        const rename = (text) => renameInExpression(text, current.name, merged.name);
        for (const param of user) param.expression = rename(param.expression);
        merged.expression = rename(merged.expression);
        nextFeatures = features.map((feature) => (feature.expressions ? { ...feature, expressions: Object.fromEntries(Object.entries(feature.expressions).map(([path, text]) => [path, rename(text)])) } : feature));
      }
      user[at] = merged;
      return { metadata: withUserParameters(metadata, user), features: nextFeatures };
    }
    case 'delete': {
      const users = parameterUsers(features, metadata, action.name);
      if (users.length) throw new Error(`"${action.name}" is used by ${users.map((item) => (item.kind === 'user' ? item.name : `${item.label} (${item.name})`)).join(', ')}: change those first.`);
      user.splice(at, 1);
      return { metadata: withUserParameters(metadata, user), features };
    }
    case 'move': {
      const to = Math.max(0, Math.min(user.length - 1, at + action.by));
      const [param] = user.splice(at, 1);
      user.splice(to, 0, param);
      return { metadata: withUserParameters(metadata, user), features };
    }
    default: throw new Error('Unknown parameter edit.');
  }
}
// `text` with every use of the name `from` replaced by `to` (whole names only, never inside another name).
export function renameInExpression(text, from, to) {
  return String(text).replace(/[A-Za-z_][A-Za-z0-9_]*/g, (word, offset, all) => (word === from && !/[0-9.]/.test(all[offset - 1] ?? '') ? to : word));
}
// Marks a model parameter favourite or comments it (metadata.parameters.favorites / comments).
export function withModelNote(metadata, name, { favorite, comment } = {}) {
  const params = { ...parametersOf(metadata) };
  if (favorite !== undefined) {
    const list = new Set(params.favorites ?? []);
    if (favorite) list.add(name); else list.delete(name);
    if (list.size) params.favorites = [...list]; else delete params.favorites;
  }
  if (comment !== undefined) {
    const text = cleanText(comment, MAX_COMMENT_LENGTH);
    const comments = { ...(params.comments ?? {}) };
    if (text) comments[name] = text; else delete comments[name];
    if (Object.keys(comments).length) params.comments = comments; else delete params.comments;
  }
  const next = { ...(metadata ?? {}) };
  if (Object.keys(params).length) next.parameters = params; else delete next.parameters;
  return next;
}

// ---- CSV (Fusion's column order: Name, Unit, Expression, Value, Comments, Favorite) ------------------------------------------------------
const CSV_HEADER = ['Name', 'Unit', 'Expression', 'Value', 'Comments', 'Favorite'];
const csvCell = (value) => { const text = String(value ?? ''); return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text; };
export function userParametersCsv(evaluation) {
  const rows = evaluation.user.map((param) => [param.name, param.unit, param.expression, Number.isFinite(param.value) ? Math.round(param.value / unitScale(param.unit) * 1e9) / 1e9 : '', param.comment ?? '', param.favorite ? 'true' : 'false']);
  return [CSV_HEADER, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
const unitScale = (unit) => ({ mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8, deg: 1, rad: 180 / Math.PI })[unit] ?? 1;
export function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  const body = String(text ?? '').replace(/^﻿/, '');
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (quoted) {
      if (ch === '"' && body[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') quoted = false; else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && body[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((value) => value.trim()));
}
// User parameters from a CSV in Fusion's order (a header row is recognised and skipped). Existing parameters with the same name are
// updated, new ones added; the result is checked as a whole. Returns the new metadata or throws a message naming the row.
export function importUserParametersCsv(features, metadata, text) {
  const rows = parseCsv(text);
  if (rows.length && rows[0][0]?.trim().toLowerCase() === 'name') rows.shift();
  if (!rows.length) throw new Error('The CSV has no parameters.');
  let next = metadata;
  rows.forEach((row, i) => {
    const [name, unit = 'mm', expression = '', , comment = '', favorite = ''] = row.map((value) => value.trim());
    const param = { name, unit: unit === 'unitless' || unit === 'no units' ? '' : unit, expression, comment, favorite: /^(true|yes|1)$/i.test(favorite) };
    try {
      const exists = userParametersOf(next).some((item) => item.name === name);
      next = editUserParameters(features, next, exists ? { type: 'update', name, changes: param } : { type: 'add', param }).metadata;
    } catch (cause) { throw new Error(`Row ${i + 1}: ${cause.message}`); }
  });
  return next;
}
