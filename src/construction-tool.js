import { CONSTRUCTION_METHODS, METHOD_SPECS, REFERENCE_CHECKS, referencesOf } from './construction.js';
import { AXIS_METHODS, AXIS_POINT_CHECKS, AXIS_POINT_SPECS, POINT_METHODS, axisPointReferences, valueSpecFor } from './construction-axes.js';
import { readField } from './expression-field.js';
import { snapshotOf } from './face-names.js';

// The Construct command as a pure state machine: choose a method, pick each reference in turn
// (tool-first), then edit the number. It owns no DOM, kernel or history. `toFeature()` is null
// until every required reference is picked; the host opens the editor draft at that moment.
// One command makes planes, axes and points: the method decides which (`state.result`).
//
// Picking: the active slot says what a click should choose (a plane, an edge, a point, ...).
// `pick(kind, ref)` stores a reference of that kind in the active slot, or - when the active slot
// wants something else - in the first empty slot of that kind, so picks can arrive in any order.

export const ALL_METHODS = [...CONSTRUCTION_METHODS, ...AXIS_METHODS, ...POINT_METHODS];
const SPECS = { ...Object.fromEntries(CONSTRUCTION_METHODS.map((method) => [method, { ...METHOD_SPECS[method], result: 'plane' }])), ...AXIS_POINT_SPECS };
const CHECKS = { ...REFERENCE_CHECKS, ...AXIS_POINT_CHECKS };
export const methodSpec = (method) => SPECS[method] ?? null;
export const methodResult = (method) => SPECS[method]?.result ?? null;
// The numeric value a method takes ({ key, label, unit, initial }, or null when it has none), for `option` (Point Along Path's Type).
export const methodValueSpec = (method, option = null) => (SPECS[method] ? valueSpecFor(SPECS[method], option ?? SPECS[method].option?.initial ?? null) : null);
const slotsOf = (method) => SPECS[method].slots;
const requiredSlots = (method) => slotsOf(method).filter(({ optional }) => !optional);

export function createConstructionTool() {
  let method = 'offset';
  let refs = {};
  // The persistent names of faces picked for plane slots (face-names.js), by slot: the step's `faceNames`, which a construction plane's
  // kernel reads and an axis's or point's does not (written for those as the version before their names wrote them, never read); and
  // the names a step follows that a plane's `faceNames` does not hold ({ body, name, meets? }: the step's `refNames`), by slot: of the
  // edges, vertices and curved faces picked for fixed snapshots, and on an axis or a point of the face picked for a plane slot or of a
  // point on a face ({ body, name }, the face's name without its body).
  let names = {};
  let items = {};
  let active = 0;
  let value = '';
  let option = null; // Point Along Path: 'fraction' | 'distance'
  let index = null; // timeline index when an existing feature is re-edited
  let id = null;

  const spec = () => SPECS[method];
  const valueSpec = () => valueSpecFor(spec(), option);
  const reset = (next) => {
    method = next;
    refs = {};
    names = {};
    items = {};
    active = 0;
    option = spec().option?.initial ?? null;
    value = valueSpec() ? String(valueSpec().initial) : '';
  };
  const firstEmpty = () => {
    const open = slotsOf(method).findIndex(({ key }) => refs[key] === undefined);
    return open < 0 ? slotsOf(method).length - 1 : open;
  };
  const complete = () => requiredSlots(method).every(({ key }) => refs[key] !== undefined);
  // The number is typed as a number or an expression (expression-field.js), in the value's unit; the feature keeps the expression.
  const unitOfValue = () => (valueSpec()?.unit === 'mm' ? 'mm' : valueSpec()?.unit === 'deg' ? 'deg' : '');
  const read = () => readField(value, unitOfValue());

  reset('offset');

  return {
    get state() {
      return {
        method, result: spec().result, label: spec().label, refs: { ...refs }, active, activeSlot: slotsOf(method)[active] ?? null,
        slots: slotsOf(method).map((slot) => ({ ...slot, ref: refs[slot.key] ?? null })),
        value, valueSpec: valueSpec(), option, optionSpec: spec().option ?? null, complete: complete(), index, id,
        prompt: complete() ? '' : (slotsOf(method)[active] ?? slotsOf(method)[firstEmpty()]).prompt,
      };
    },
    start(next = 'offset') {
      if (!ALL_METHODS.includes(next)) return false;
      index = null;
      id = null;
      reset(next);
      return true;
    },
    // Loads an accepted plane, axis or point for re-editing; the method cannot change while editing it.
    load(feature, at) {
      if (!feature || !ALL_METHODS.includes(feature.method)) return false;
      reset(feature.method);
      const pairs = spec().result === 'plane' ? referencesOf(feature) : axisPointReferences(feature);
      for (const [key, ref] of pairs) refs[key] = structuredClone(ref);
      for (const [key, name] of Object.entries(feature.faceNames ?? {})) if (refs[key] !== undefined) names[key] = structuredClone(name);
      for (const [key, name] of Object.entries(feature.refNames ?? {})) if (refs[key] !== undefined) items[key] = structuredClone(name);
      if (spec().option) option = feature[spec().option.key] ?? spec().option.initial;
      const key = valueSpec()?.key;
      value = key ? feature.expressions?.[key] ?? String(feature[key]) : '';
      index = at;
      id = feature.id;
      active = -1;
      return true;
    },
    setMethod(next) {
      if (index !== null || !ALL_METHODS.includes(next)) return false;
      reset(next);
      return true;
    },
    // Point Along Path: switch between a proportional position and a physical distance (the number restarts at its default).
    setOption(next) {
      if (!spec().option?.values.includes(next) || next === option) return false;
      option = next;
      value = String(valueSpec().initial);
      return true;
    },
    // Which kind of reference a click should choose right now (null when nothing is wanted).
    wants() {
      const slot = slotsOf(method)[active];
      if (slot) return slot.kind;
      return null;
    },
    // Every kind that could still be filled; the host uses it to show the right hover candidates.
    wantsAny() {
      const kinds = new Set(slotsOf(method).filter(({ key }) => refs[key] === undefined).map(({ kind }) => kind));
      const slot = slotsOf(method)[active];
      if (slot) kinds.add(slot.kind);
      return [...kinds];
    },
    setActive(slotIndex) {
      if (slotIndex >= 0 && slotIndex < slotsOf(method).length) { active = slotIndex; return true; }
      return false;
    },
    // `name`: the picked face's persistent name ({ body, faces, ... }), for a plane slot filled from a face (or the face of a point on a
    // face); or the picked edge's, vertex's or curved face's ({ body, name, meets? }), for a snapshot of it (face-names.js snapshotOf).
    pick(kind, ref, name = null) {
      if (!CHECKS[kind]?.(ref)) return false;
      const slots = slotsOf(method);
      let at = slots[active]?.kind === kind ? active : slots.findIndex((slot) => slot.kind === kind && refs[slot.key] === undefined);
      if (at < 0) at = slots.findIndex((slot) => slot.kind === kind);
      if (at < 0) return false;
      refs[slots[at].key] = structuredClone(ref);
      const key = slots[at].key;
      delete names[key];
      delete items[key];
      if (name && kind === 'plane' && (ref.face || ref.frame)) names[key] = structuredClone(name);
      if (spec().result !== 'plane' && name?.faces && name.body && ((kind === 'plane' && ref.frame) || (kind === 'facepoint' && ref.plane?.frame))) {
        const { body, ...face } = structuredClone(name);
        items[key] = { body, name: face };
      } else if (name?.name && snapshotOf(ref)) items[key] = structuredClone(name);
      const open = slots.findIndex((slot, position) => position > at && refs[slot.key] === undefined && !slot.optional);
      active = open >= 0 ? open : complete() ? -1 : firstEmpty();
      return true;
    },
    clear(slotIndex) {
      const slot = slotsOf(method)[slotIndex];
      if (!slot) return false;
      delete refs[slot.key];
      delete names[slot.key];
      delete items[slot.key];
      active = slotIndex;
      return true;
    },
    setValue(text) { value = String(text); },
    // `feature` for the editor: null until every required reference is picked.
    toFeature(featureId = id) {
      if (!complete()) return null;
      const feature = { id: featureId, type: spec().result, method };
      if (method === 'threePoints') feature.points = ['p0', 'p1', 'p2'].map((key) => refs[key]);
      else for (const { key } of slotsOf(method)) if (refs[key] !== undefined) feature[key] = refs[key];
      const named = Object.entries(names).filter(([key]) => feature[key] !== undefined);
      if (named.length) feature.faceNames = Object.fromEntries(named.map(([key, name]) => [key, structuredClone(name)]));
      const itemNames = Object.entries(items).filter(([key]) => refs[key] !== undefined);
      if (itemNames.length) feature.refNames = Object.fromEntries(itemNames.map(([key, name]) => [key, structuredClone(name)]));
      if (spec().option) feature[spec().option.key] = option;
      const key = valueSpec()?.key;
      if (key) {
        const typed = read();
        feature[key] = typed.value;
        if (typed.expression && Number.isFinite(typed.value)) feature.expressions = { [key]: typed.expression };
      }
      return feature;
    },
    cancel() { reset('offset'); index = null; id = null; },
  };
}
