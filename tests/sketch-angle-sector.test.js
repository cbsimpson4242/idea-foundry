// The Sketch Dimension tool's angle between two lines measures the sector (of the four the two lines make) that its label is in,
// for lines at any angle, not only square ones; the arc and the text are drawn in that sector, typing a value sets that angle,
// and dragging the label into a sector beside it measures the angle there (one Undo step, the geometry unchanged). A dimension
// stored before keeps its meaning: it is stored as it always was (`flip`, `sense`, `value`, `label`), and solves and draws as
// it did.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dimensionFor, dimensionGeometry, labelPoint, relabel } from '../src/sketch-dimension.js';
import { constraintResidual, setDimension, solveSketch, validateSketch } from '../src/sketch-solver.js';
import { createSketchDraft } from '../src/sketch-draft.js';
import { coordinates } from '../src/sketch-model.js';
import { parseProject, serializeProject } from '../src/project.js';
import { sketchOf } from './sketch-fixtures.js';

const ok = (r) => { assert.equal(r.ok, true, r.error); return r.sketch; };
const DEG = Math.PI / 180;
const TAU = 2 * Math.PI;
const mod = (a, m) => ((a % m) + m) % m;
const close = (a, b, t, what) => assert.ok(Math.abs(a - b) <= t, `${what}: ${a} vs ${b}`);
const dir = (s, id) => { const e = s.entities.find((x) => x.id === id), a = coordinates(s, e.a), b = coordinates(s, e.b); return [b[0] - a[0], b[1] - a[1]]; };
// The angle (degrees, 0..180) between the half-lines s1 d1 and s2 d2 of the sketch's two lines.
const between = (s, s1, s2) => {
  const u = dir(s, 'e1').map((v) => v * s1), w = dir(s, 'e2').map((v) => v * s2);
  return Math.acos(Math.max(-1, Math.min(1, (u[0] * w[0] + u[1] * w[1]) / Math.hypot(...u) / Math.hypot(...w)))) / DEG;
};
// Two lines crossing at `x`: e1 along 0°, e2 along `phi` degrees, each reaching 10 both ways (or, with `apart`, two lines that
// do not reach each other: e1 from x + 15 along 0°, e2 from x + 12 along phi; their extensions meet at x).
const pair = (phi, x = [0, 0], apart = false) => {
  const d2 = [Math.cos(phi * DEG), Math.sin(phi * DEG)], at = (k, d) => [x[0] + k * d[0], x[1] + k * d[1]];
  const [a, b] = apart ? [at(15, [1, 0]), at(25, [1, 0])] : [at(-10, [1, 0]), at(10, [1, 0])];
  const [c, d] = apart ? [at(12, d2), at(22, d2)] : [at(-10, d2), at(10, d2)];
  return sketchOf({ points: { a, b, c, d }, lines: { e1: ['a', 'b'], e2: ['c', 'd'] } });
};
// The sector a direction (degrees) is in, of the four lines along 0° and phi make, worked out from the angles alone: the signs
// along d1 and d2 of its two sides and its width.
const sectorOf = (alpha, phi) => {
  const a = mod(alpha, 360);
  if (a <= phi) return { signs: [1, 1], width: phi };
  if (a <= 180) return { signs: [-1, 1], width: 180 - phi };
  if (a <= 180 + phi) return { signs: [-1, -1], width: phi };
  return { signs: [1, -1], width: 180 - phi };
};
// Whether the drawn arc (dimensionGeometry: from `start`, sweeping `sweep`) contains the direction `alpha` (radians).
const arcContains = (g, alpha, slack = 1e-9) => {
  const along = mod(Math.sign(g.sweep) * (alpha - g.start), TAU);
  return along <= Math.abs(g.sweep) + slack || along >= TAU - slack;
};
// The label directions tried for lines along 0° and phi: on each sector's bisector, and 2° inside each sector from each of its
// two sides (near each line, both ways along it).
const labelDirections = (phi) => {
  const sides = [0, phi, 180, 180 + phi, 360];
  const out = [];
  for (let k = 0; k < 4; k++) out.push((sides[k] + sides[k + 1]) / 2, sides[k] + 2, sides[k + 1] - 2);
  return out;
};

test('an angle between two lines measures the sector its label is in, for lines at 60° / 120° and 30° / 150°', () => {
  for (const phi of [60, 120, 30, 150]) {
    for (const [where, x, apart] of [['crossing at the origin', [0, 0], false], ['crossing at (7, -4)', [7, -4], false], ['not reaching each other', [3, 2], true]]) {
      const s = pair(phi, x, apart);
      for (const alpha of labelDirections(phi)) {
        const what = `lines at 0° and ${phi}°, ${where}, label at ${alpha}°`;
        const label = [x[0] + 8 * Math.cos(alpha * DEG), x[1] + 8 * Math.sin(alpha * DEG)];
        const want = sectorOf(alpha, phi);
        const r = dimensionFor(s, [{ id: 'e1' }, { id: 'e2' }], label);
        assert.equal(r.spec.type, 'angle', what);
        // The value is the width of the sector the label is in.
        close(r.value, want.width, 1e-9, `${what}: value`);
        // Stored as it always was: `flip` where the sector's signs differ.
        assert.equal(Boolean(r.spec.flip), want.signs[0] !== want.signs[1], `${what}: flip`);
        // Placed as the tool places it (sketch-ui.js placeDimension): the label stored from the anchor, the value to 1e-6.
        const g0 = dimensionGeometry(s, { ...r.spec, value: r.value });
        const spec = { ...r.spec, value: Number(r.value.toFixed(6)), label: [label[0] - g0.anchor[0], label[1] - g0.anchor[1]].map((v) => Math.round(v * 1e6) / 1e6) };
        const draft = createSketchDraft(s), added = draft.constrain(spec);
        assert.equal(added.ok, true, `${what}: ${added.error}`);
        const t = draft.sketch, c = t.constraints.find((k) => k.id === added.constraint);
        // The arc is drawn in that sector: its sweep contains the label's direction, and is as wide as the sector.
        const g = dimensionGeometry(t, c);
        close(Math.abs(g.sweep) / DEG, want.width, 1e-5, `${what}: the arc's sweep`);
        assert.ok(arcContains(g, alpha * DEG), `${what}: the arc (from ${g.start / DEG}° by ${g.sweep / DEG}°) contains the label's direction`);
        // The text is where the label was put.
        const text = labelPoint(t, c);
        close(text[0], label[0], 1e-5, `${what}: text u`); close(text[1], label[1], 1e-5, `${what}: text v`);
        // Typing a value sets the angle of that sector.
        const typed = want.width + (want.width < 90 ? 15 : -15);
        const edited = ok(setDimension(t, c.id, typed));
        close(between(edited, ...want.signs), typed, 1e-6, `${what}: typed ${typed}°`);
        const ge = dimensionGeometry(edited, edited.constraints.find((k) => k.id === c.id));
        close(Math.abs(ge.sweep) / DEG, typed, 1e-9, `${what}: the arc after typing`);
      }
    }
  }
});

test('the case reported: a 120° angle, the label just inside it near the first line, measures 120°, not 60°', () => {
  const s = pair(120, [0, 0]);
  const r = dimensionFor(s, [{ id: 'e1' }, { id: 'e2' }], [8 * Math.cos(6 * DEG), 8 * Math.sin(6 * DEG)]);
  close(r.value, 120, 1e-9, 'value');
  assert.deepEqual(r.spec, { type: 'angle', lines: ['e1', 'e2'], sense: 1 });
});

test('degenerate labels and lines: on a line, on the intersection, none, nearly parallel', () => {
  for (const phi of [60, 150]) {
    const s = pair(phi, [2, 1]);
    // On a line (each of the four half-lines): one of the two sectors beside it, its arc reaching the label.
    for (const alpha of [0, phi, 180, 180 + phi]) {
      const what = `lines at 0° and ${phi}°, label on the line at ${alpha}°`;
      const label = [2 + 8 * Math.cos(alpha * DEG), 1 + 8 * Math.sin(alpha * DEG)];
      const r = dimensionFor(s, [{ id: 'e1' }, { id: 'e2' }], label);
      assert.ok([phi, 180 - phi].some((w) => Math.abs(r.value - w) < 1e-9), `${what}: ${r.value}`);
      const g = dimensionGeometry(s, { ...r.spec, value: r.value, label: [label[0] - 2, label[1] - 1] });
      assert.ok(arcContains(g, alpha * DEG, 1e-6), `${what}: the arc reaches the label`);
    }
    // On the intersection, or with no label (two lines selected, a typed angle): the sector of d1 + d2, as before.
    for (const label of [[2, 1], null]) {
      const r = dimensionFor(s, [{ id: 'e1' }, { id: 'e2' }], label);
      close(r.value, phi, 1e-9, `lines at 0° and ${phi}°, label ${JSON.stringify(label)}`);
      assert.equal(r.spec.flip, undefined);
    }
  }
  // Parallel or nearly so: a distance, not an angle, as before.
  for (const phi of [0, 180, 1e-6 / DEG / 2]) assert.equal(dimensionFor(pair(phi, [0, 0], true), [{ id: 'e1' }, { id: 'e2' }], [4, 4]).spec.type, 'distance', `${phi}°`);
});

// An angle dimension as the tool stored it before this change: lines at 0° and 120° meeting at the origin, the label placed
// at 6° from the first line (inside the 120° sector), measured as 60° (the dot-product rule): `flip`, `sense` -1, its arc
// drawn from 0° to -60°. Built by hand as a saved project holds it.
const saved = () => {
  const s = sketchOf({ points: { a: [0, 0], b: [10, 0], c: [0, 0], d: [-5, 8.660254038] }, lines: { e1: ['a', 'b'], e2: ['c', 'd'] } });
  s.id = 'f1';
  s.constraints.push({ type: 'angle', lines: ['e1', 'e2'], flip: true, sense: -1, value: 60, label: [7.956175, 0.836228], id: 'c100' });
  s.next = 101;
  return s;
};

test('a sketch saved before opens with the same angle value, solved geometry and drawn arc', () => {
  const text = serializeProject({ name: 'Saved angle', features: [saved()] });
  const opened = parseProject(text).features[0];
  validateSketch(opened);
  const c = opened.constraints.find((k) => k.id === 'c100');
  assert.deepEqual(c, { type: 'angle', lines: ['e1', 'e2'], flip: true, sense: -1, value: 60, label: [7.956175, 0.836228], id: 'c100' });
  // Solved as it was: nothing moves.
  assert.deepEqual(ok(solveSketch(opened)).points, saved().points);
  // Drawn as it was (the values the build before this change gave): from 0° to -60°, radius the label's distance.
  const g = dimensionGeometry(opened, c);
  assert.deepEqual(g, { kind: 'angle', centre: [0, 0], r: 7.9999998686630605, start: 0, sweep: -1.0471975511965976, anchor: [0, 0], offset: [4.330127018912467, -2.500000000016845] });
  // A typed value drives the same angle to the same geometry as before (the build before this change gave these points).
  const edited = ok(setDimension(opened, 'c100', 50));
  assert.deepEqual(edited.points, [{ id: 'a', u: 0.00009622, v: 0.437434906 }, { id: 'b', u: 9.99990378, v: -0.437434906 }, { id: 'c', u: 0.378781627, v: 0.218800772 }, { id: 'd', u: -5.378781616, v: 8.441453265 }]);
  assert.deepEqual(dimensionGeometry(edited, edited.constraints[0]), { kind: 'angle', centre: [0.2404142975980773, 0.41640979825598345], r: 7.9999998686630605, start: -0.0872664638957384, sweep: -0.8726646259971648, anchor: [0.2404142975980773, 0.41640979825598345], offset: [4.330127015600959, -2.500000005752547] });
  // Re-shown after a drag of a line's end: still the same sector (its stored signs), wherever the label now is.
  const dragged = ok(createSketchDraft(opened).drag('b', [9, 3], { drag: true }));
  assert.equal(dragged.constraints[0].value, 60);
  close(between(dragged, 1, -1), 60, 1e-6, 'the 60° sector after a drag');
});

test('dragging an angle\'s label into the sector beside it measures the angle there, in one Undo step', () => {
  const s = pair(60, [0, 0]);
  const at = (alpha, r = 8) => [r * Math.cos(alpha * DEG), r * Math.sin(alpha * DEG)];
  const pick = dimensionFor(s, [{ id: 'e1' }, { id: 'e2' }], at(30));
  const draft = createSketchDraft(s), added = draft.constrain({ ...pick.spec, value: 60, label: at(30) });
  assert.equal(added.ok, true, added.error);
  const placed = draft.sketch, id = added.constraint, of = (t) => t.constraints.find((k) => k.id === id);
  // Into the 120° sector beside it: 120°, the geometry as it was, one Undo step.
  assert.equal(draft.label(id, at(100)).ok, true);
  const turned = draft.sketch;
  assert.deepEqual(turned.points, placed.points, 'the geometry does not change');
  assert.equal(of(turned).value, 120);
  assert.equal(of(turned).flip, true);
  assert.ok(constraintResidual(turned) < 1e-9);
  const g = dimensionGeometry(turned, of(turned));
  close(Math.abs(g.sweep) / DEG, 120, 1e-9, 'the arc');
  assert.ok(arcContains(g, 100 * DEG), 'the arc contains the label');
  // Typing a value now sets the 120° sector's angle.
  close(between(ok(setDimension(turned, id, 100)), -1, 1), 100, 1e-6, 'typed 100° in the 120° sector');
  draft.undo();
  assert.deepEqual(draft.sketch, placed, 'one Undo step back to the 60° dimension');
  // Into the opposite sector: the same 60°, only the label moves.
  draft.label(id, at(210));
  assert.deepEqual(of(draft.sketch), { ...of(placed), label: at(210).map((v) => Math.round(v * 1e6) / 1e6) });
  assert.ok(arcContains(dimensionGeometry(draft.sketch, of(draft.sketch)), 210 * DEG), 'drawn in the opposite sector');
  // Onto the intersection (no direction): only the label moves.
  assert.deepEqual(relabel(placed, of(placed), [0, 0]), { ...of(placed), label: [0, 0] });
  // Set by an expression: the expression keeps its meaning, only the label moves.
  const withExpression = { ...placed, expressions: { [`dim.${id}`]: '60 deg' } };
  assert.deepEqual(relabel(withExpression, of(placed), at(100)), { ...of(placed), label: at(100) });
  // Driven (a reference): it measures the new sector.
  const driven = { ...of(placed), driven: true };
  const measured = relabel(placed, driven, at(100));
  close(measured.value, 120, 1e-9, 'driven');
  assert.equal(measured.flip, true);
  // Other dimensions: only the label moves.
  const length = { id: 'L', type: 'length', line: 'e1', value: 20 };
  assert.deepEqual(relabel(placed, length, [1, 2]), { ...length, label: [1, 2] });
});
