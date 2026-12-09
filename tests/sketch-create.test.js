import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSketchDraft } from '../src/sketch-draft.js';
import { emptySketch, coordinates, entityOf } from '../src/sketch-model.js';
import { analyzeSketch } from '../src/sketch-profiles.js';
import { constraintResidual, dragPoint, validateSketch } from '../src/sketch-solver.js';
import { editHandle } from '../src/sketch-handles.js';
import { createSketchPattern } from '../src/sketch-patterns.js';
import { projectVersionFor, parseProject, serializeProject } from '../src/project.js';
import { near } from './sketch-fixtures.js';

const make = () => createSketchDraft(emptySketch({ origin: 'XY' }));
const draw = (tool, positions, options) => { const d = make(); const r = d.draw(tool, positions, false, true, options); return { d, s: d.sketch, r }; };
const xy = (s, id) => coordinates(s, id).map((v) => Math.round(v * 1e9) / 1e9 + 0);
const lines = (s) => s.entities.filter((e) => e.kind === 'line' && !e.construction);
const len = (s, e) => Math.hypot(...coordinates(s, e.a).map((v, i) => v - coordinates(s, e.b)[i]));
const area = (s) => { const a = analyzeSketch(s); assert.equal(a.error, null, a.error); return a.profiles.reduce((sum, p) => sum + p.area, 0); };
const corners = (s) => lines(s).map((e) => xy(s, e.a)).sort((p, q) => p[0] - q[0] || p[1] - q[1]);

test('the original tools keep their id allocation (rectangle, circle, arc) so old drawings are reproduced', () => {
  const { s } = draw('rectangle', [[0, 0], [20, 10]]);
  assert.deepEqual(s.points.map((p) => p.id), ['p1', 'p2', 'p3', 'p4']);
  assert.deepEqual(s.entities.map((e) => e.id), ['e6', 'e8', 'e10', 'e12']);
  assert.deepEqual(s.constraints.map((c) => [c.id, c.type, c.line]), [['k5', 'horizontal', 'e6'], ['k7', 'vertical', 'e8'], ['k9', 'horizontal', 'e10'], ['k11', 'vertical', 'e12']]);
  assert.deepEqual(draw('circle', [[0, 0], [5, 0]]).s.entities.map((e) => [e.id, e.c]), [['e1', 'p2']]);
  assert.deepEqual(draw('arc', [[0, 0], [5, 5], [10, 0]]).s.entities.map((e) => [e.id, e.c, e.s, e.e]), [['e1', 'p2', 'p3', 'p4']]);
});

test('3-point rectangle: aligned edges get H/V, tilted ones perpendicular/parallel; exact corners', () => {
  const { s } = draw('rectangle3', [[0, 0], [10, 0], [7, 5]]);
  assert.deepEqual(corners(s), [[0, 0], [0, 5], [10, 0], [10, 5]]);
  assert.deepEqual(s.constraints.map((c) => c.type).sort(), ['horizontal', 'horizontal', 'vertical', 'vertical']);
  near(assert, area(s), 50, 1e-12);
  const tilted = draw('rectangle3', [[0, 0], [3, 4], [1.4, 5.2]]).s;
  assert.deepEqual(corners(tilted), [[-1.6, 1.2], [0, 0], [1.4, 5.2], [3, 4]]);
  assert.deepEqual(tilted.constraints.map((c) => c.type).sort(), ['parallel', 'parallel', 'perpendicular']);
  near(assert, area(tilted), 10, 1e-12);
  assert.ok(constraintResidual(tilted) < 1e-12);
  // Dragging a corner keeps it a rectangle.
  const moved = dragPoint(tilted, tilted.points[0].id, [-1, -1]);
  assert.equal(moved.ok, true);
  const [e1, e2] = lines(moved.sketch);
  const d = (e) => coordinates(moved.sketch, e.b).map((v, i) => v - coordinates(moved.sketch, e.a)[i]);
  near(assert, d(e1)[0] * d(e2)[0] + d(e1)[1] * d(e2)[1], 0, 1e-7);
});

test('centre rectangle: exact corners, construction diagonals, and the centre stays in the middle', () => {
  const { s } = draw('centerRectangle', [[5, 5], [8, 7]]);
  assert.deepEqual(corners(s), [[2, 3], [2, 7], [8, 3], [8, 7]]);
  assert.equal(s.entities.filter((e) => e.construction).length, 2, 'two construction diagonals');
  assert.ok(s.constraints.some((c) => c.type === 'midpoint'), 'the centre is held at the midpoint of a diagonal');
  near(assert, area(s), 24, 1e-12);
  const centre = s.points.find((p) => p.u === 5 && p.v === 5);
  assert.ok(centre);
  const corner = s.points.find((p) => p.u === 8 && p.v === 7);
  const moved = dragPoint(s, corner.id, [10, 9]);
  assert.equal(moved.ok, true);
  const c = coordinates(moved.sketch, centre.id), low = coordinates(moved.sketch, s.points.find((p) => p.u === 2 && p.v === 3).id);
  near(assert, c[0], (low[0] + 10) / 2, 1e-7); near(assert, c[1], (low[1] + 9) / 2, 1e-7);
  // A corner handle drag holds the rectangle and lets the centre follow, instead of refusing.
  const rect = s.entities.find((e) => e.kind === 'line' && !e.construction);
  const resized = editHandle(s, rect.id, `corner:${corner.id}`, [12, 11]);
  assert.equal(resized.ok, true, resized.error);
  assert.deepEqual(xy(resized.sketch, centre.id), [7, 7]);
});

test('2-point and 3-point circles are exact', () => {
  const two = draw('circle2', [[0, 0], [10, 0]]).s;
  assert.deepEqual(xy(two, two.entities[0].c), [5, 0]); assert.equal(two.entities[0].r, 5);
  const three = draw('circle3', [[0, 0], [10, 0], [5, 5]]).s;
  assert.deepEqual(xy(three, three.entities[0].c), [5, 0]); near(assert, three.entities[0].r, 5, 1e-12);
  assert.throws(() => draw('circle3', [[0, 0], [5, 0], [10, 0]]), /collinear/);
  assert.throws(() => draw('circle2', [[1, 1], [1, 1]]), /radius is zero/);
});

test('centre point arc follows the sweep direction; tangent arc is tangent to the line it starts from', () => {
  const ccw = draw('arcCenter', [[0, 0], [10, 0], [0, 5]]).s.entities[0];
  const s1 = draw('arcCenter', [[0, 0], [10, 0], [0, 5]]).s;
  assert.equal(ccw.ccw, true); assert.deepEqual(xy(s1, ccw.e), [0, 10]);
  const cw = draw('arcCenter', [[0, 0], [10, 0], [0, 5]], { ccw: false });
  assert.equal(cw.s.entities[0].ccw, false);
  const d = make();
  d.draw('line', [[0, 0], [10, 0]]);
  d.draw('arcTangent', [[10, 0], [20, 10]], false, true, { tangent: [1, 0] });
  const s = d.sketch, arc = s.entities.find((e) => e.kind === 'arc');
  assert.deepEqual(xy(s, arc.c), [10, 10]); assert.equal(arc.ccw, true);
  assert.equal(arc.s, s.entities[0].b, 'the arc starts on the line end point');
  // With the line it continues named, the tangency is a constraint: it holds when the end is dragged.
  const held = make();
  held.draw('line', [[0, 0], [10, 0]]);
  const line = held.sketch.entities[0].id;
  const made = held.draw('arcTangent', [[10, 0], [20, 10]], false, true, { tangent: [1, 0], tangentTo: line });
  assert.equal(made.notes.length, 0);
  assert.ok(held.sketch.constraints.some((c) => c.type === 'tangent' && c.entities.includes(line)));
  const arcEnd = held.sketch.entities.find((e) => e.kind === 'arc').e;
  const dragged = dragPoint(held.sketch, arcEnd, [25, 14]);
  assert.equal(dragged.ok, true, dragged.error);
  const t = dragged.sketch, a2 = t.entities.find((e) => e.kind === 'arc'), l2 = t.entities.find((e) => e.id === line);
  const c2 = coordinates(t, a2.c), la = coordinates(t, l2.a), lb = coordinates(t, l2.b);
  const dist = Math.abs((lb[0] - la[0]) * (c2[1] - la[1]) - (lb[1] - la[1]) * (c2[0] - la[0])) / Math.hypot(lb[0] - la[0], lb[1] - la[1]);
  near(assert, dist, Math.hypot(...coordinates(t, a2.s).map((v, i) => v - c2[i])), 1e-7);
  assert.throws(() => d.draw('arcTangent', [[20, 10], [20, 30]], false, true, { tangent: [0, 1] }), /straight ahead/);
});

test('polygons: inscribed, circumscribed and edge, regular under the solver', () => {
  const hex = draw('polygon', [[0, 0], [10, 0]], { sides: 6, polygonMode: 'inscribed' }).s;
  near(assert, area(hex), 3 * Math.sqrt(3) / 2 * 100, 1e-12);
  assert.equal(lines(hex).length, 6);
  // Fusion's scheme: a construction circle through the vertices (each coincident with it) and equal sides.
  assert.deepEqual(hex.entities.filter((e) => e.construction).map((e) => e.kind), ['circle']);
  assert.equal(hex.constraints.filter((c) => c.type === 'coincident' && c.entity).length, 6);
  assert.ok(lines(hex).every((e) => Math.abs(len(hex, e) - 10) < 1e-9));
  const vertex = hex.points.find((p) => p.u === 10 && p.v === 0);
  const pulled = dragPoint(hex, vertex.id, [12, 1]);
  assert.equal(pulled.ok, true);
  const sides = lines(pulled.sketch).map((e) => len(pulled.sketch, e));
  assert.ok(sides.every((v) => Math.abs(v - sides[0]) < 1e-6), 'stays regular');
  const square = draw('polygon', [[0, 0], [5, 0]], { sides: 4, polygonMode: 'circumscribed' }).s;
  assert.deepEqual(corners(square), [[-5, -5], [-5, 5], [5, -5], [5, 5]]);
  near(assert, area(square), 100, 1e-12);
  const edge = draw('polygonEdge', [[0, 0], [10, 0], [5, 5]], { sides: 4 }).s;
  assert.deepEqual(corners(edge), [[0, 0], [0, 10], [10, 0], [10, 10]]);
  const below = draw('polygonEdge', [[0, 0], [10, 0], [5, -5]], { sides: 4 }).s;
  assert.deepEqual(corners(below), [[0, -10], [0, 0], [10, -10], [10, 0]]);
  assert.throws(() => draw('polygon', [[0, 0], [5, 0]], { sides: 2 }), /3 to 64/);
});

test('slots: centre to centre, overall and centre point; equal end arcs tangent to the sides', () => {
  const expected = 20 * 6 + Math.PI * 9;
  for (const [tool, points] of [['slot', [[0, 0], [20, 0], [5, 3]]], ['slotOverall', [[-3, 0], [23, 0], [5, 3]]], ['slotCenter', [[10, 0], [20, 0], [5, -3]]]]) {
    const { s, r } = draw(tool, points);
    near(assert, area(s), expected, 1e-12);
    assert.deepEqual(s.entities.filter((e) => e.kind === 'arc').map((e) => xy(s, e.c)), [[0, 0], [20, 0]]);
    assert.deepEqual(s.constraints.map((c) => c.type).sort(), ['equal', 'tangent', 'tangent', 'tangent', 'tangent']);
    assert.equal(r.notes.length, 0);
    // Tangency holds when an arc centre is dragged.
    const centre = s.entities.find((e) => e.kind === 'arc').c;
    const moved = dragPoint(s, centre, [xy(s, centre)[0] - 4, xy(s, centre)[1] + 2]);
    assert.equal(moved.ok, true, moved.error);
    assert.ok(constraintResidual(moved.sketch) < 1e-7);
    near(assert, analyzeSketch(moved.sketch).profiles.length, 1, 0);
  }
  assert.throws(() => draw('slotOverall', [[0, 0], [5, 0], [1, 3]]), /length must exceed/);
  assert.throws(() => draw('slot', [[0, 0], [20, 0], [5, 0]]), /width is zero/);
});

test('point and ellipse entities: exact, validated, patterned, version 3 files', () => {
  const { s } = draw('point', [[3, 4]]);
  assert.deepEqual(s.entities.map((e) => e.kind), ['point']);
  assert.deepEqual(xy(s, s.entities[0].p), [3, 4]);
  assert.deepEqual(analyzeSketch(s).profiles, []);
  const e = draw('ellipse', [[0, 0], [10, 0], [3, 4]]).s;
  assert.equal(e.entities[0].r, 4);
  const [profile] = analyzeSketch(e).profiles;
  near(assert, profile.area, Math.PI * 40, 1e-12);
  assert.equal(profile.key, e.entities[0].id);
  assert.equal(profile.outer.segments[0].kind, 'ellipse');
  // An ellipse crossed by a line splits into two exact regions (numeric intersections, see sketch-curves.js).
  const crossed = structuredClone(e);
  crossed.points.push({ id: 'x1', u: -20, v: 0 }, { id: 'x2', u: 20, v: 1 });
  crossed.entities.push({ id: 'xl', kind: 'line', a: 'x1', b: 'x2', construction: false });
  const split = analyzeSketch(crossed);
  assert.equal(split.error, null);
  assert.equal(split.profiles.length, 2);
  near(assert, split.profiles.reduce((sum, p) => sum + p.area, 0), Math.PI * 40, 1e-9);
  assert.ok(split.profiles.every((p) => p.outer.segments.some((seg) => seg.kind === 'ellipseArc')));
  const patterned = createSketchPattern(s, { kind: 'rectangular', entities: [s.entities[0].id], directions: [{ vector: [1, 0], count: 3, distance: 5 }] });
  assert.equal(patterned.ok, true, patterned.error);
  assert.equal(patterned.sketch.entities.filter((x) => x.kind === 'point').length, 3);
  const feature = { ...e, id: 'f1' };
  assert.equal(projectVersionFor([feature]), 3);
  const text = serializeProject({ name: 'x', features: [feature] });
  assert.equal(JSON.parse(text).version, 3);
  assert.deepEqual(parseProject(text).features[0].entities, feature.entities);
  assert.equal(projectVersionFor([{ ...draw('rectangle', [[0, 0], [20, 5]]).s, id: 'f1' }]), 1, 'lines with the original constraints stay version 1');
  assert.equal(projectVersionFor([{ ...draw('slot', [[0, 0], [20, 0], [5, 3]]).s, id: 'f1' }]), 5, 'a slot holds tangency: version 5');
  assert.throws(() => validateSketch({ ...e, entities: [{ ...e.entities[0], r: 0 }] }), /second radius/);
  const handled = editHandle(e, e.entities[0].id, 'minor', 2);
  assert.equal(handled.ok, true); assert.equal(entityOf(handled.sketch, e.entities[0].id).r, 2);
});

test('zero-size and invalid input is refused without changing the draft', () => {
  const d = make();
  d.draw('line', [[0, 0], [5, 0]]);
  const before = d.sketch;
  for (const [tool, points] of [['line', [[1, 1], [1, 1]]], ['rectangle', [[0, 0], [5, 0]]], ['centerRectangle', [[0, 0], [0, 3]]], ['rectangle3', [[0, 0], [5, 0], [9, 0]]], ['ellipse', [[0, 0], [5, 0], [9, 0]]], ['point', [[NaN, 0]]]]) {
    assert.throws(() => d.draw(tool, points), /refused|non-zero|zero|finite/i, tool);
    assert.deepEqual(d.sketch, before);
  }
  assert.equal(d.canUndo, true);
});
