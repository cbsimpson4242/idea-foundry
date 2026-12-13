// The engine side of instances (instance.js; docs/INSTANCES.md, A1). An instance body is a real body: its shape is its definition
// body's shape carried by the instance's placement (`place`, a rigid transform { R, t } from the definition body as it is now to the
// instance), as a location when the placement is a translation and as a copy otherwise (located-shape.js). It has its own id, its
// own face names (the definition's under the step that placed it, as a Move copy's: topology-names.js copyNames) and its own
// display record, drawn from the definition's (kernel.js instanceDisplay). The body record carries
//   instance: { of, prefix, place }   of: the definition body; prefix: the step whose copy prefix names its faces; place: { R, t }.
// No lineage ties it to its definition, so a reference to the definition never resolves on an instance.
//
// After every step (guard):
// - a step that changed a definition body other than by moving it rigidly gives each of its instances the new shape under the same
//   placement: edit the definition, every instance follows, from that point of the timeline on;
// - a definition moved rigidly (Move, a joint, a rigid group) leaves its instances where they are: their placements absorb the motion;
// - an instance moved rigidly keeps following: its placement takes the motion (kernel.js movedBody calls movedPlace);
// - a step that removes a definition body, or splits it into several bodies, fails with the step named (a repairable error): make
//   an instance the definition first, or make the instances independent.
// A step may name an instance body only to move it, refer to it or remove it (instance.js INSTANCE_SAFE_TYPES); any other step that
// names one fails, and every other step runs without the instance bodies, so no Boolean, extent or pattern reaches one. They are
// handed on after the step's own bodies.
import { INSTANCE_SAFE_TYPES, instanceBodyId } from './instance.js';
import { IDENTITY, compose, inverse, moveOf, transformOfMove } from './joint-math.js';

// `kit`: what kernel.js lends: { failure(feature, text), placedShape(shape, place), namedCopy(shape, defBody, prefix), displayOf(defBody,
// place), carried(defBody, place) (threads, fastener, link and marks carried by the placement), isRigidStep(feature), free(shape),
// isMesh(body) }.
export function createInstanceKernel(kit) {
  const isInstance = (body) => Boolean(body.instance);
  const liveDefinitions = (bodies) => new Set(bodies.filter(isInstance).map((body) => body.instance.of));

  // An instance body of `definition` at `place`, with `fields` (id, instance, pose, patterns) of its own.
  function made(definition, place, fields) {
    const shape = kit.placedShape(definition.shape, place);
    try {
      const record = { ...definition, ...kit.carried(definition, place), ...fields, shape, moved: true };
      delete record.lineage;
      delete record.display;
      delete record.names;
      const names = kit.namedCopy(shape, definition, fields.instance.prefix);
      if (names) record.names = names;
      const display = kit.displayOf(definition, place);
      if (display) record.display = display;
      return record;
    } catch (error) { kit.free(shape); throw error; }
  }

  // The step `{ type: 'instance', of, bodies, transform }`.
  function placeInstances(feature, bodies) {
    const fail = (text) => { throw kit.failure(feature, text); };
    const place = transformOfMove(feature.transform);
    const ids = new Set(bodies.map((body) => body.id));
    const created = [];
    try {
      for (const id of feature.bodies) {
        const definition = bodies.find((body) => body.id === id);
        if (!definition) fail(`Body ${id} no longer exists.`);
        if (definition.instance) fail(`Body ${id} is itself an instance; place its definition (${definition.instance.of}) instead.`);
        if (kit.isMesh(definition) || !definition.shape) fail(`Body ${id} is a mesh: only exact bodies can be placed again.`);
        const own = instanceBodyId(feature, id);
        if (ids.has(own)) fail(`Body ${own} already exists.`);
        ids.add(own);
        created.push(made(definition, place, { id: own, instance: { of: id, prefix: feature.id, place }, pose: compose(place, definition.pose ?? IDENTITY) }));
      }
    } catch (error) { created.forEach((body) => kit.free(body.shape)); throw error; }
    return [...bodies, ...created];
  }

  // `{ type: 'make-independent', bodies }` and `{ type: 'instance-definition', bodies }`: data only, no shape changes.
  function changeInstances(feature, bodies) {
    const fail = (text) => { throw kit.failure(feature, text); };
    for (const id of feature.bodies) {
      const body = bodies.find((item) => item.id === id);
      if (!body) fail(`Body ${id} no longer exists.`);
      if (!body.instance) fail(`Body ${id} is not an instance.`);
    }
    const named = new Set(feature.bodies);
    if (feature.type === 'make-independent') return bodies.map((body) => (named.has(body.id) ? plain(body) : body));
    // Make Definition: `from` (the old definition) -> the new one and its placement relative to the old.
    const moved = new Map();
    for (const id of feature.bodies) {
      const body = bodies.find((item) => item.id === id);
      if (moved.has(body.instance.of)) fail(`Bodies ${moved.get(body.instance.of).id} and ${id} place the same body; only one of them can become its definition.`);
      moved.set(body.instance.of, body);
    }
    return bodies.map((body) => {
      if (named.has(body.id)) return plain(body);
      const to = body.instance && moved.get(body.instance.of);
      if (!to) return body;
      // D_old = inverse(place_to) · D_to, so this instance, place · D_old, is place · inverse(place_to) · D_to.
      return { ...body, instance: { ...body.instance, of: to.id, place: compose(body.instance.place, inverse(to.instance.place)) } };
    });
  }
  const plain = (body) => { const record = { ...body }; delete record.instance; return record; };

  // Run one step (`run(bodies)`), keeping every instance right.
  function guard(feature, bodies, run) {
    if (feature.type === 'make-independent' || feature.type === 'instance-definition') return changeInstances(feature, bodies);
    // No instance yet: only an instance step itself changes anything here.
    if (!bodies.some(isInstance)) return feature.type === 'instance' ? placeInstances(feature, bodies) : run(bodies);
    if (feature.type === 'instance') return after(feature, bodies, placeInstances(feature, bodies));
    if (INSTANCE_SAFE_TYPES.has(feature.type)) return after(feature, bodies, run(bodies));
    const instances = bodies.filter(isInstance);
    const named = namedInstances(feature, instances);
    if (named.length) throw kit.failure(feature, `${named.length === 1 ? `Body ${named[0]} is an instance` : `Bodies ${named.join(', ')} are instances`}: this step cannot change ${named.length === 1 ? 'it' : 'them'}. Edit the definition (every instance follows), or make the instance independent first.`);
    const rest = bodies.filter((body) => !isInstance(body));
    const next = run(rest);
    return after(feature, bodies, [...next, ...instances]);
  }

  // The instance bodies a step's feature names (any string in it equal to one's id).
  function namedInstances(feature, instances) {
    const ids = new Set(instances.map((body) => body.id));
    const found = new Set();
    const walk = (value) => {
      if (typeof value === 'string') { if (ids.has(value)) found.add(value); }
      else if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value === 'object') Object.values(value).forEach(walk);
    };
    walk(feature);
    return [...found];
  }

  // The bodies after a step, with every instance following its definition. `before`: the step's input; `next`: its output.
  function after(feature, before, next) {
    const prior = new Map(before.map((body) => [body.id, body]));
    const definitions = liveDefinitions(next);
    if (!definitions.size) return next;
    const byId = new Map(next.map((body) => [body.id, body]));
    const instanceNames = (of) => next.filter((body) => body.instance?.of === of).map((body) => body.id);
    // A refused step frees what it made (its input may already be consumed: the evaluator keeps a checkpoint of it for the retry).
    const given = new Set(before.map((body) => body.shape).filter(Boolean));
    const refuse = (text) => { for (const body of next) if (body.shape && !given.has(body.shape)) kit.free(body.shape); return kit.failure(feature, text); };
    for (const of of definitions) {
      if (!byId.has(of)) {
        const list = instanceNames(of);
        throw refuse(`This step removes body ${of}, the definition of ${list.length === 1 ? `instance ${list[0]}` : `instances ${list.join(', ')}`}. Make an instance the definition first, or make the instances independent.`);
      }
    }
    // A definition split into several bodies: an instance follows one body, so the step is refused rather than leaving pieces out.
    if (feature.type !== 'move') {
      for (const body of next) {
        if (prior.has(body.id) || body.instance) continue;
        const split = (body.lineage ?? []).find((id) => definitions.has(id) && id !== body.id && prior.has(id));
        if (split) throw refuse(`This step splits body ${split}, the definition of ${instanceNames(split).join(', ')}, into several bodies; an instance follows one body. Make the instances independent first.`);
      }
    }
    const rigid = kit.isRigidStep(feature);
    const out = [], stale = [];
    try {
      for (const body of next) {
        if (!body.instance) { out.push(body); continue; }
        const definition = byId.get(body.instance.of), was = prior.get(body.instance.of);
        if (definition === was) { out.push(body); continue; }
        if (rigid && was) {
          // Moved: the definition's motion M = pose_after · inverse(pose_before); the placement absorbs it (place · inverse(M)).
          const motion = compose(definition.pose ?? IDENTITY, inverse(was.pose ?? IDENTITY));
          out.push({ ...body, instance: { ...body.instance, place: compose(body.instance.place, inverse(motion)) } });
          continue;
        }
        if (was && sameShape(definition, was)) {
          // The same exact shape (a new handle on it): at most its names, or what the placement carries of it (a cosmetic thread, its
          // marks, a fastener or link record), changed.
          const carriedSame = CARRIED.every((key) => definition[key] === was[key]);
          if (sameNames(definition, was) && carriedSame) { out.push(body); continue; }
          const record = { ...body };
          if (!sameNames(definition, was)) {
            const names = kit.namedCopy(body.shape, definition, body.instance.prefix);
            if (names) record.names = names; else delete record.names;
          }
          if (!carriedSame) Object.assign(record, kit.carried(definition, body.instance.place));
          out.push(record);
          continue;
        }
        // Edited: the instance is made again from the definition, where it is.
        const fresh = made(definition, body.instance.place, { id: body.id, instance: body.instance, pose: body.pose, ...(body.patterns ? { patterns: body.patterns } : {}) });
        if (body.name !== undefined) fresh.name = body.name; else delete fresh.name;
        out.push(fresh);
        if (body.shape) stale.push(body.shape);
      }
    } catch (error) {
      for (const body of out) if (body.instance && !next.some((item) => item.shape === body.shape)) kit.free(body.shape);
      throw error;
    }
    // The replaced instance shapes go only once the step has succeeded (a failed step leaves its input as it was).
    stale.forEach(kit.free);
    return out;
  }
  // What an instance takes of its definition beside its shape (kit.carried).
  const CARRIED = ['threads', 'fastener', 'link', 'marks'];
  const sameNames = (a, b) => a.names === b.names || (a.names?.faces ?? null) === (b.names?.faces ?? null) || JSON.stringify(a.names?.faces ?? null) === JSON.stringify(b.names?.faces ?? null);
  const sameShape = (a, b) => { try { return a.shape === b.shape || Boolean(a.shape && b.shape && a.shape.wrapped.IsSame(b.shape.wrapped)); } catch { return false; } };

  // An instance moved rigidly by `move` ({ t, r, pivot }): its placement takes the motion.
  const movedPlace = (instance, move) => ({ ...instance, place: compose(transformOfMove(move), instance.place) });

  // What the model reports: [{ body, of, step, place }] (place as a move), or null when there is no instance.
  function report(bodies) {
    const list = bodies.filter(isInstance).map((body) => ({ body: body.id, of: body.instance.of, step: body.instance.prefix, place: moveOf(body.instance.place) }));
    return list.length ? list : null;
  }

  return { guard, report, movedPlace, isInstance };
}
