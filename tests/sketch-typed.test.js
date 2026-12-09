// Typed sizes while drawing: the fields each tool shows, where a click lands for typed and pointer values, and which typed
// values become which driving dimensions (sketch-typed.js), placed in one draft Undo step (sketch-draft.js).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { typedConstraints, typedPlacement, typedStep, typedValues } from '../src/sketch-typed.js';
import { createSketchDraft } from '../src/sketch-draft.js';
import { emptySketch, entityOf, isDimension } from '../src/sketch-model.js';
import { constraintStatus } from '../src/sketch-solver.js';

const near = (a, b, t = 1e-9) => assert.ok(a.every((v, i) => Math.abs(v - b[i]) <= t), `${JSON.stringify(a)} != ${JSON.stringify(b)}`);
const keys = (step) => step.fields.map((f) => f.key);
// Draws `tool` through `positions` with the typed texts of each click, as sketch-ui.js does: the dimensions come with the shape.
function drawTyped(tool, clicks, { base = emptySketch({ origin: 'XY' }), ctx = {}, options = {} } = {}) {
  const draft = createSketchDraft(base);
  const positions = [];
  let typed = {};
  for (const [index, { p, texts = {} }] of clicks.entries()) {
    let at = p;
    if (index > 0) {
      const step = typedStep(tool, positions, ctx);
      const r = typedPlacement(step, p, texts);
      assert.ok(!r.error, r.error);
      at = r.point;
      typed = { ...typed, ...r.typed };
    }
    positions.push(at);
  }
  const r = draft.draw(tool, positions, false, true, options, (s, made) => typedConstraints(tool, s, made, typed));
  return { draft, sketch: draft.sketch, made: r.entities, added: r.added, notes: r.notes };
}

test('each tool shows the sizes of its next click; the first click and click-only tools have none', () => {
  assert.equal(typedStep('line', []), null);
  assert.deepEqual(keys(typedStep('line', [[0, 0]])), ['length', 'angle']);
  assert.deepEqual(keys(typedStep('rectangle', [[0, 0]])), ['width', 'height']);
  assert.deepEqual(keys(typedStep('centerRectangle', [[0, 0]])), ['width', 'height']);
  assert.deepEqual(keys(typedStep('circle', [[0, 0]])), ['diameter']);
  assert.deepEqual(keys(typedStep('circle2', [[0, 0]])), ['diameter']);
  assert.deepEqual(keys(typedStep('polygon', [[0, 0]])), ['radius', 'angle']);
  assert.deepEqual(keys(typedStep('polygon', [[0, 0]], { polygonMode: 'circumscribed' })), ['apothem', 'angle']);
  assert.deepEqual(keys(typedStep('rectangle3', [[0, 0], [10, 0]])), ['height']);
  assert.deepEqual(keys(typedStep('slot', [[0, 0], [10, 0]])), ['width']);
  assert.deepEqual(keys(typedStep('ellipse', [[0, 0], [10, 0]])), ['radius2']);
  assert.deepEqual(keys(typedStep('arcCenter', [[0, 0], [5, 0]])), ['sweep']);
  assert.equal(typedStep('arcTangent', [[0, 0]]), null, 'a tangent arc needs its tangent');
  assert.deepEqual(keys(typedStep('arcTangent', [[0, 0]], { tangent: [1, 0] })), ['radius', 'sweep']);
  for (const tool of ['circle3', 'arc', 'point', 'spline']) assert.equal(typedStep(tool, [[0, 0]]), null, tool);
  // Angles are degrees; the circle's field is its diameter, in millimetres.
  assert.equal(typedStep('line', [[0, 0]]).fields[1].unit, 'deg');
  assert.equal(typedStep('circle', [[0, 0]]).fields[0].unit, 'mm');
});

test('the live values follow the pointer', () => {
  near(typedStep('line', [[0, 0]]).measure([3, 4]), [5, Math.atan2(4, 3) * 180 / Math.PI]);
  near(typedStep('rectangle', [[1, 1]]).measure([-3, 6]), [4, 5]);
  near(typedStep('centerRectangle', [[0, 0]]).measure([3, -2]), [6, 4]);
  near(typedStep('circle', [[0, 0]]).measure([0, 5]), [10]);
  near(typedStep('rectangle3', [[0, 0], [10, 0]]).measure([4, -3]), [-3]);
  near(typedStep('slot', [[0, 0], [10, 0]]).measure([4, 3]), [6]);
});

test('a typed value locks; the pointer still steers the others and chooses the side of a magnitude', () => {
  const line = typedStep('line', [[0, 0]]);
  near(typedPlacement(line, [10, 10], { length: '40' }).point, [40 * Math.SQRT1_2, 40 * Math.SQRT1_2]);
  near(typedPlacement(line, [10, 10], { length: '40', angle: '0' }).point, [40, 0]);
  near(typedPlacement(line, [10, 10], { angle: '90' }).point, [0, Math.hypot(10, 10)]);
  const rectangle = typedStep('rectangle', [[0, 0]]);
  near(typedPlacement(rectangle, [-5, 3], { width: '40' }).point, [-40, 3], 1e-9);
  near(typedPlacement(rectangle, [-5, -3], { width: '40', height: '20' }).point, [-40, -20]);
  near(typedPlacement(rectangle, [5, 3], { width: '-40', height: '20' }).point, [-40, 20], 1e-9);
  near(typedPlacement(typedStep('circle', [[2, 0]]), [2, 9], { diameter: '10' }).point, [2, 5]);
  // With no pointer since the last click every value must be typed.
  assert.match(typedPlacement(line, null, { length: '40' }).error, /type every size/);
  near(typedPlacement(line, null, { length: '40', angle: '180' }).point, [-40, 0]);
});

test('typed text is a number or an expression, checked like a dimension field', () => {
  const line = typedStep('line', [[0, 0]]);
  assert.deepEqual(typedValues(line, { length: '4 * 10', angle: '' }).typed, { length: { value: 40, text: '4 * 10', expression: '4 * 10' } });
  assert.deepEqual(typedValues(line, { length: '40' }).typed.length.expression, null);
  assert.match(typedValues(line, { length: '-4' }).error, /greater than zero/);
  assert.match(typedValues(line, { length: '4 *' }).error, /./);
  assert.match(typedValues(typedStep('rectangle', [[0, 0]]), { width: '0' }).error, /not be zero/);
  // Degrees in an angle field: 90 is a quarter turn, not 90 radians.
  assert.equal(typedValues(line, { angle: '90' }).typed.angle.value, 90);
});

test('a typed line length and angle 0 give a driving length dimension and a Horizontal constraint, one Undo step', () => {
  const { draft, sketch, made, added } = drawTyped('line', [{ p: [0, 0] }, { p: [30, 3], texts: { length: '40', angle: '0' } }]);
  const line = entityOf(sketch, made[0]);
  near([sketch.points.find((p) => p.id === line.b).u, sketch.points.find((p) => p.id === line.b).v], [40, 0]);
  assert.equal(added.length, 2);
  const length = sketch.constraints.find((c) => c.type === 'length');
  assert.deepEqual([length.line, length.value, Boolean(length.driven)], [line.id, 40, false]);
  assert.ok(sketch.constraints.some((c) => c.type === 'horizontal' && c.line === line.id));
  draft.undo();
  assert.deepEqual(draft.sketch.entities, [], 'one Undo removes the line with its dimension and constraint');
  assert.deepEqual(draft.sketch.constraints, []);
});

test('an angle that is not a quarter turn is an angle dimension to the X axis; an untyped value gets nothing', () => {
  const { sketch } = drawTyped('line', [{ p: [0, 0] }, { p: [5, 5], texts: { angle: '30' } }]);
  const angle = sketch.constraints.find((c) => c.type === 'angle');
  assert.ok(angle && Math.abs(angle.value - 30) < 1e-6, JSON.stringify(sketch.constraints));
  assert.ok(angle.lines.includes('@x'));
  assert.equal(sketch.constraints.some((c) => c.type === 'length'), false, 'the length followed the pointer: no dimension');
  assert.deepEqual(drawTyped('line', [{ p: [0, 0] }, { p: [5, 5] }]).sketch.constraints, []);
});

test('a typed rectangle is fully dimensioned: width and height on its edges', () => {
  const { sketch } = drawTyped('rectangle', [{ p: [0, 0] }, { p: [10, 10], texts: { width: '40', height: '20' } }]);
  const lengths = sketch.constraints.filter((c) => c.type === 'length');
  assert.deepEqual(lengths.map((c) => c.value), [40, 20]);
  const edge = (c) => { const e = entityOf(sketch, c.line); const a = sketch.points.find((p) => p.id === e.a), b = sketch.points.find((p) => p.id === e.b); return [b.u - a.u, b.v - a.v].map(Math.abs); };
  near(edge(lengths[0]), [40, 0]);
  near(edge(lengths[1]), [0, 20]);
  // Four H/V edges and two sizes leave only where it sits: two degrees of freedom.
  assert.equal(constraintStatus(sketch).dof, 2);
});

test('expressions are kept with their dimensions, as the Dimension tool keeps them', () => {
  const { sketch, added } = drawTyped('circle', [{ p: [0, 0] }, { p: [3, 0], texts: { diameter: '2 * 6' } }]);
  const diameter = sketch.constraints.find((c) => c.type === 'diameter');
  assert.equal(diameter.value, 12);
  assert.equal(entityOf(sketch, diameter.entity).r, 6);
  assert.deepEqual(sketch.expressions, { [`dim.${added[0]}`]: '2 * 6' });
});

test('the other tools: which typed values become which dimensions', () => {
  const dims = (tool, clicks, options) => drawTyped(tool, clicks, options).sketch.constraints.filter(isDimension).map((c) => [c.type, c.value, c.axis ?? null]);
  assert.deepEqual(dims('centerRectangle', [{ p: [0, 0] }, { p: [1, 1], texts: { width: '10', height: '6' } }]), [['length', 10, null], ['length', 6, null]]);
  assert.deepEqual(dims('rectangle3', [{ p: [0, 0] }, { p: [5, 1], texts: { length: '10', angle: '0' } }, { p: [5, 3], texts: { height: '4' } }]), [['length', 10, null], ['length', 4, null]]);
  assert.deepEqual(dims('slot', [{ p: [0, 0] }, { p: [5, 0], texts: { length: '20' } }, { p: [5, 2], texts: { width: '6' } }]), [['length', 20, null], ['diameter', 6, null]]);
  assert.deepEqual(dims('ellipse', [{ p: [0, 0] }, { p: [5, 0], texts: { radius1: '10' } }, { p: [5, 2], texts: { radius2: '4' } }]), [['radius', 10, 1], ['radius', 4, 2]]);
  assert.deepEqual(dims('arcCenter', [{ p: [0, 0] }, { p: [3, 0], texts: { radius: '5', start: '0' } }, { p: [0, 5] }]), [['radius', 5, null]], 'a start angle only places the arc');
  assert.deepEqual(dims('polygon', [{ p: [0, 0] }, { p: [5, 0], texts: { radius: '8' } }]), [['radius', 8, null]]);
  // A circumscribed polygon's apothem is the distance from its centre to an edge.
  const square = { ctx: { polygonMode: 'circumscribed' }, options: { sides: 4, polygonMode: 'circumscribed' } };
  assert.deepEqual(dims('polygon', [{ p: [0, 0] }, { p: [3, 0], texts: { apothem: '5' } }], square), [['distance', 5, null]]);
});

test('a typed dimension the sketch cannot take is left out with a note, and the entity is still placed', () => {
  // A line between two points that are already 10 apart and fixed: its length cannot also be driven.
  const base = { ...emptySketch({ origin: 'XY' }), points: [{ id: 'p1', u: 0, v: 0 }, { id: 'p2', u: 10, v: 0 }], entities: [{ id: 'e1', kind: 'point', p: 'p1', construction: false }, { id: 'e2', kind: 'point', p: 'p2', construction: false }], constraints: [{ id: 'c1', type: 'fix', points: ['p1', 'p2'] }], next: 5 };
  const draft = createSketchDraft(base);
  const r = draft.draw('line', [[0, 0], [10, 0]], false, true, {}, (s, made) => typedConstraints('line', s, made, { length: { value: 10, text: '10', expression: null } }));
  assert.equal(r.added.length, 0);
  assert.match(r.notes.join(' '), /typed length was not added/);
  assert.equal(draft.sketch.entities.filter((e) => e.kind === 'line').length, 1);
});
