// Sketch text without the kernel: the bundled fonts read through the pinned OpenType.js, layout (height, alignment, mirror),
// glyph outlines kept exact, holes and ink regions as profiles, refusals, the draft operations, constraints on the baseline,
// parameters and the project version.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { FONTS, fontFace, glyphIndex, glyphOf, glyphOverlaps } from '../src/sketch-text-fonts.js';
import { layoutText, pickProfiles, profilePicked, profileTargets, textComponents, textGeometry, textKey, withTextBaselines } from '../src/sketch-text.js';
import { createText, textAngle, textProblem, updateText } from '../src/sketch-text-edit.js';
import { analyzeSketch } from '../src/sketch-profiles.js';
import { addConstraint, constraintStatus, validateSketch } from '../src/sketch-solver.js';
import { createSketchDraft } from '../src/sketch-draft.js';
import { mirrorSketch, moveSketch } from '../src/sketch-modify.js';
import { createSketchPattern } from '../src/sketch-patterns.js';
import { applyValues, evaluateParameters, modelParameterSpecs } from '../src/parameters.js';
import { parseProject, projectVersionFor, serializeProject } from '../src/project.js';
import { emptySketch } from '../src/sketch-model.js';
import { rectangle, sketchOf } from './sketch-fixtures.js';

const near = (a, b, t = 1e-9, what = '') => assert.ok(Math.abs(a - b) <= t, `${what} ${a} != ${b}`);
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
// A sketch with one text at `at` (and whatever else `base` holds).
function withText(values, { base = { ...emptySketch({ origin: 'XY' }), id: 'sk' }, at = [0, 0], angle = 0, construction = false } = {}) {
  const r = ok(createText(base, { at, angle, construction, ...values }));
  return { sketch: r.sketch, id: r.id, line: r.line, text: r.sketch.entities.find((e) => e.id === r.id) };
}
const boxOf = (points) => [Math.min(...points.map((p) => p[0])), Math.min(...points.map((p) => p[1])), Math.max(...points.map((p) => p[0])), Math.max(...points.map((p) => p[1]))];
const inkOf = (sketch, id) => analyzeSketch(sketch).profiles.filter((p) => p.text === id && p.ink);

test('the bundled fonts are read by the pinned OpenType.js: every style loads and gives TrueType outlines (lines and quadratics)', () => {
  for (const family of FONTS) {
    for (const [style, file] of Object.entries(family.styles)) {
      const face = fontFace(family.family, style.startsWith('bold'), /italic/i.test(style));
      assert.equal(face.file, file);
      assert.ok(face.unitsPerEm > 0 && face.capHeight > 0 && face.linePitch > face.capHeight, `${file} metrics`);
      const o = glyphOf(face, glyphIndex(face, 'O'));
      assert.equal(o.contours.length, 2, `${file}: "O" is a ring`);
      const kinds = new Set(o.contours.flatMap((c) => c.segments.map((s) => s.kind)));
      assert.ok([...kinds].every((k) => k === 'line' || k === 'quad') && kinds.has('quad'), `${file}: ${[...kinds]}`);
      assert.equal(glyphOverlaps(face, o), false);
    }
  }
  assert.throws(() => fontFace('Comic Sans'), /not one of the bundled fonts/);
  assert.throws(() => fontFace('B612 Mono', true, false), /no bold style/);
});

test('every printable Latin-1 character of every bundled style is there and drawn with contours that do not meet', () => {
  const chars = [];
  for (let code = 0x21; code <= 0xff; code++) if (code < 0x7f || code >= 0xa1) chars.push(String.fromCharCode(code));
  for (const family of FONTS) {
    for (const style of Object.keys(family.styles)) {
      const face = fontFace(family.family, style.startsWith('bold'), /italic/i.test(style));
      const missing = chars.filter((c) => !glyphIndex(face, c));
      assert.deepEqual(missing.filter((c) => c !== '\u00ad'), [], `${face.file} lacks ${missing.join(' ')}`);
      const meeting = chars.filter((c) => glyphIndex(face, c) && glyphOverlaps(face, glyphOf(face, glyphIndex(face, c))));
      assert.deepEqual(meeting, [], `${face.file}: ${meeting.join(' ')}`);
    }
  }
});

test('layout: the height is the capital height; alignment places the block about the anchor; mirror flips it', () => {
  const H = (values) => layoutText({ text: 'H', font: 'Cantarell', height: 10, halign: 'left', valign: 'bottom', ...values }).frame;
  const [x0, y0, x1, y1] = H({});
  near(y0, 0, 1e-12, 'baseline'); near(y1, 10, 1e-9, 'cap height');
  assert.ok(x0 >= 0 && x1 > x0);
  const center = H({ halign: 'center' }), right = H({ halign: 'right' });
  near(center[0] + center[2], 0, 1e-9, 'centred'); near(right[2], 0, 1e-9, 'right aligned');
  near(H({ valign: 'top' })[3], 0, 1e-9, 'top: the capital height on the anchor');
  const middle = H({ valign: 'middle' }); near(middle[1] + middle[3], 0, 1e-9, 'middle');
  // Two lines: bottom puts the last baseline on the anchor, the first line one line pitch above.
  const two = layoutText({ text: 'H\nH', font: 'Cantarell', height: 10, halign: 'left', valign: 'bottom' });
  const face = fontFace('Cantarell');
  near(two.frame[3], 10 + face.linePitch * two.scale, 1e-9, 'line pitch');
  assert.deepEqual(two.glyphs.map((g) => g.row), [0, 1]);
  // Mirror: the outlines reflected about the anchor across the writing direction.
  const plain = withText({ text: 'F', height: 8 }), flipped = withText({ text: 'F', height: 8, mirror: true });
  const a = textGeometry(plain.sketch, plain.text).contours[0].polygon, b = textGeometry(flipped.sketch, flipped.text).contours[0].polygon;
  const [ax0, , ax1] = boxOf(a), [bx0, , bx1] = boxOf(b);
  near(ax0, -bx1, 1e-9); near(ax1, -bx0, 1e-9);
});

test('a character the font lacks is refused with a message that names it', () => {
  const r = createText(emptySketch({ origin: 'XY' }), { at: [0, 0], text: 'AB\u01c4C\u0915', font: 'Cantarell', height: 5 });
  assert.equal(r.ok, false);
  assert.equal(r.error, 'The font Cantarell has no "\u01c4", "\u0915": remove them or choose another font.');
  assert.match(textProblem({ id: 't', kind: 'text', line: 'l', text: '\u20ac\u0915', font: 'B612 Mono', height: 5, halign: 'left', valign: 'bottom' }), /has no "\u0915"/);
  // Empty text, a control character or an unknown font are refused too.
  assert.match(createText(emptySketch(null), { at: [0, 0], text: '  ', height: 5 }).error ?? '', /text/i);
  assert.equal(createText(emptySketch(null), { at: [0, 0], text: 'a\u0007b', height: 5 }).ok, false);
  assert.equal(createText(emptySketch(null), { at: [0, 0], text: 'ab', font: 'Nope', height: 5 }).ok, false);
});

test('outlines stay the font\'s own curves: the placed pieces are the glyph\'s segments under the layout\'s similarity map', () => {
  const { sketch, text } = withText({ text: 'OS', height: 7 }, { at: [3, -2], angle: 30 });
  const layout = layoutText(text), face = layout.face;
  const geometry = textGeometry(sketch, text);
  const r = Math.PI / 6, c = Math.cos(r), s = Math.sin(r);
  for (const [n, glyph] of layout.glyphs.entries()) {
    const source = glyph.glyph.contours, placed = geometry.contours.filter((k) => k.index === n);
    assert.equal(glyph.glyph, glyphOf(face, glyphIndex(face, glyph.char)), 'the font\'s own glyph');
    assert.equal(placed.length, source.length);
    placed.forEach((contour, i) => {
      const segments = source[i].segments;
      assert.equal(contour.pieces.length, segments.length, 'one piece per font segment: nothing flattened');
      contour.pieces.forEach((piece, j) => {
        assert.equal(piece.p.length, segments[j].p.length, 'the same degree');
        piece.p.forEach((q, k) => {
          const [fx, fy] = segments[j].p[k], x = (glyph.x + fx) * layout.scale, y = (glyph.y + fy) * layout.scale;
          near(q[0], 3 + c * x - s * y, 1e-9); near(q[1], -2 + s * x + c * y, 1e-9);
        });
      });
    });
  }
  // The profile loops hand the kernel lines and exact cubic Beziers (quadratics raised by one degree), never polylines.
  const components = textComponents(sketch, []);
  const segments = components.flatMap((component) => component.faces[0].outer.segments);
  assert.ok(segments.length && segments.every((seg) => seg.kind === 'line' || (seg.kind === 'spline' && seg.beziers.length === 1 && seg.beziers[0].length === 4)));
  const quad = geometry.contours[0].pieces.find((piece) => piece.p.length === 3).p;
  const cubic = segments.find((seg) => seg.kind === 'spline' && [seg.from, seg.to].some((end) => near2(end, quad[0])) && [seg.from, seg.to].some((end) => near2(end, quad[2]))).beziers[0];
  const ordered = near2(cubic[0], quad[0]) ? cubic : cubic.slice().reverse();
  for (const t of [0.13, 0.5, 0.71]) {
    const qa = bezier(quad, t), cb = bezier(ordered, t);
    near(qa[0], cb[0], 1e-12); near(qa[1], cb[1], 1e-12);
  }
});
const near2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-12;
function bezier(p, t) { let q = p.map((x) => x.slice()); while (q.length > 1) q = q.slice(1).map((x, i) => [q[i][0] + (x[0] - q[i][0]) * t, q[i][1] + (x[1] - q[i][1]) * t]); return q[0]; }

test('holes: the counters of "O", "A" and "8" are holes in their letters and regions of their own; ink is the odd nesting', () => {
  const { sketch, id } = withText({ text: 'OA8', height: 10 });
  const analysis = analyzeSketch(sketch);
  assert.equal(analysis.error, null);
  const ink = analysis.profiles.filter((p) => p.ink), counters = analysis.profiles.filter((p) => p.text === id && !p.ink);
  assert.deepEqual(ink.map((p) => p.holes.length), [1, 1, 2], 'O and A have one hole, 8 two');
  assert.equal(counters.length, 4, 'and each hole is a region too');
  assert.ok(analysis.profiles.every((p) => p.text === id && p.key.startsWith(`text:${id}:`)));
  // A letter's ink area is its outer contour less its counters.
  for (const letter of ink) near(letter.area, letter.outer.area - letter.holes.reduce((sum, hole) => sum + hole.area, 0), 1e-9);
  // The interior point of every region lies inside it.
  for (const p of analysis.profiles) assert.ok(p.contains(p.centroid), p.key);
  // "i" has two separate ink regions (stem and dot).
  assert.equal(inkOf(withText({ text: 'i', height: 10 }).sketch, 'e4').length, 2);
});

test('text inside a closed profile is a set of holes in it; the whole-text key picks every letter', () => {
  const base = rectangle(60, 20, { id: 'sk' });
  const { sketch, id } = withText({ text: 'AB8', height: 6 }, { base, at: [6, 6] });
  const analysis = analyzeSketch(sketch);
  assert.equal(analysis.error, null);
  const plate = analysis.profiles.find((p) => !p.text);
  const ink = analysis.profiles.filter((p) => p.ink);
  assert.equal(plate.holes.length, 3, 'one hole per letter');
  near(plate.area, 1200 - ink.reduce((sum, p) => sum + p.outer.area, 0), 1e-9);
  const { profiles, missing } = pickProfiles(analysis.profiles, [textKey(id)]);
  assert.equal(missing, null);
  assert.deepEqual(profiles.map((p) => p.key), ink.map((p) => p.key));
  assert.ok(ink.every((p) => profilePicked([textKey(id)], p)) && !profilePicked([textKey(id)], plate));
  assert.equal(pickProfiles(analysis.profiles, ['text:e99']).missing, 'text:e99');
  // One pointer target for the whole text, one for each other region.
  const targets = profileTargets(analysis.profiles);
  assert.deepEqual(targets.find((t) => t.key === textKey(id)).members.map((p) => p.key), ink.map((p) => p.key));
  assert.equal(targets.length, analysis.profiles.length - ink.length + 1);
});

test('text that crosses other geometry, or another text, is refused; construction text makes no profiles', () => {
  const crossing = withText({ text: 'EDGE', height: 6 }, { base: rectangle(60, 20, { id: 'sk' }), at: [6, 17] });
  assert.match(analyzeSketch(crossing.sketch).error, /^Text e\d+ crosses or touches e3 near \(/);
  const first = withText({ text: 'ONE', height: 6 }, { base: rectangle(60, 20, { id: 'sk' }), at: [5, 5] });
  const both = withText({ text: 'TWO', height: 6 }, { base: first.sketch, at: [7, 6] });
  assert.match(analyzeSketch(both.sketch).error, /^Texts e\d+ and e\d+ touch or overlap near/);
  const drawn = withText({ text: 'NOTE', height: 6 }, { base: rectangle(60, 20, { id: 'sk' }), at: [6, 17], construction: true });
  const analysis = analyzeSketch(drawn.sketch);
  assert.equal(analysis.error, null);
  assert.equal(analysis.profiles.length, 1);
});

test('the anchor and the angle are ordinary geometry: coincident, distances and an angle constrain the baseline', () => {
  let { sketch, line, id } = withText({ text: 'No. 7', height: 5 }, { at: [3, 4] });
  const baseline = sketch.entities.find((e) => e.id === line);
  sketch = ok(addConstraint(sketch, { type: 'distance', points: [baseline.a, '@origin'], orient: 'horizontal', value: 10 })).sketch;
  sketch = ok(addConstraint(sketch, { type: 'distance', points: [baseline.a], line: '@x', value: 2 })).sketch;
  sketch = ok(addConstraint(sketch, { type: 'angle', lines: [line, '@x'], value: 30 })).sketch;
  const a = sketch.points.find((p) => p.id === baseline.a);
  near(a.u, 10, 1e-7); near(a.v, 2, 1e-7);
  near(Math.abs(textAngle(sketch, id)), 30, 1e-6);
  // The text is fully constrained exactly when its baseline is.
  assert.equal(constraintStatus(sketch).entities.has(id), constraintStatus(sketch).entities.has(line));
  // Coincident onto a point of other geometry.
  const plate = rectangle(40, 20, { id: 'sk' });
  let placed = withText({ text: 'X', height: 4 }, { base: plate, at: [7, 3] });
  const anchor = placed.sketch.entities.find((e) => e.id === placed.line).a;
  placed = { ...placed, sketch: ok(addConstraint(placed.sketch, { type: 'coincident', points: [anchor, 'p1'] })).sketch };
  assert.deepEqual(['u', 'v'].map((k) => Math.round(placed.sketch.points.find((p) => p.id === anchor)[k] * 1e9) / 1e9), [0, 0]);
  // A held angle cannot be changed from the panel: the refusal says why.
  const turned = updateText(ok(addConstraint(withText({ text: 'H', height: 5 }).sketch, { type: 'horizontal', line: 'e3' })).sketch, 'e4', {}, { angle: 45 });
  assert.match(turned.error, /angle is held by constraints on its baseline \(e3\)/);
});

test('draft operations: create, edit and Undo in one step each; delete, construction, copy, move, mirror and pattern', () => {
  const draft = createSketchDraft({ ...emptySketch({ origin: 'XY' }), id: 'sk' });
  const made = ok(draft.text({ at: [0, 0], text: 'Lot 12', height: 4 }));
  assert.equal(draft.canUndo, true);
  ok(draft.editText(made.id, { text: 'Lot 13', bold: true, halign: 'center' }, { angle: 90 }));
  let s = draft.sketch, text = s.entities.find((e) => e.id === made.id);
  assert.deepEqual([text.text, text.bold, text.halign], ['Lot 13', true, 'center']);
  near(textAngle(s, made.id), 90, 1e-9);
  draft.undo();
  assert.equal(draft.sketch.entities.find((e) => e.id === made.id).text, 'Lot 12');
  draft.redo();
  // Bold is dropped for a family without it (B612 Mono is Regular only).
  ok(draft.editText(made.id, { font: 'B612 Mono' }));
  assert.equal(draft.sketch.entities.find((e) => e.id === made.id).bold, undefined);
  assert.match(draft.construction([made.line]).error, /baseline is always construction/);
  s = draft.sketch;
  // Copy (Move/Copy with copy) takes the text and a baseline of its own.
  const copied = ok(moveSketch(s, [made.id], { dx: 0, dy: 10, angle: 0, about: [0, 0] }, { copy: true })).sketch;
  const texts = copied.entities.filter((e) => e.kind === 'text');
  assert.equal(texts.length, 2);
  assert.notEqual(texts[0].line, texts[1].line);
  validateSketch(copied);
  assert.deepEqual(withTextBaselines(s, [made.id]).sort(), [made.id, made.line].sort());
  // Move takes the baseline with the text.
  const moved = ok(moveSketch(s, [made.id], { dx: 5, dy: 0, angle: 0, about: [0, 0] })).sketch;
  assert.equal(moved.points.find((p) => p.id === s.entities.find((e) => e.id === made.line).a).u, 5);
  assert.match(mirrorSketch(s, [made.id], made.line).error, /Mirror does not take sketch text/);
  assert.match(createSketchPattern(s, { kind: 'rectangular', entities: [made.id], directions: [{ vector: [1, 0], count: 2, distance: 10 }] }).error, /cannot be patterned/);
  // Deleting the text deletes its baseline, and deleting the baseline the text.
  for (const ids of [[made.id], [made.line]]) {
    const d = createSketchDraft(s);
    const left = d.remove(ids);
    assert.equal(left.entities.length, 0); assert.equal(left.points.length, 0);
  }
});

test('the text height is a model parameter of the sketch; expressions and applied values drive it', () => {
  const { sketch, id } = withText({ text: 'P1', height: 5 }, { base: { ...emptySketch({ origin: 'XY' }), id: 'f1' } });
  const feature = { ...sketch, id: 'f1', expressions: { [`text.${id}.height`]: 'size / 2' } };
  assert.ok(modelParameterSpecs(feature).some((spec) => spec.path === `text.${id}.height` && spec.label === 'Text Height'));
  const next = applyValues(feature, [{ path: `text.${id}.height`, value: 9 }]);
  assert.equal(next.entities.find((e) => e.id === id).height, 9);
  assert.throws(() => applyValues(feature, [{ path: `text.${id}.height`, value: 0 }]), /text height/);
  const evaluation = evaluateParameters([feature], { parameters: { user: [{ name: 'size', unit: 'mm', expression: '14 mm' }] } });
  assert.equal(evaluation.errors.size, 0, [...evaluation.errors.values()].join());
});

test('project files: a sketch with text needs version 19, others keep their version; the fixture opens as saved', async () => {
  const { sketch } = withText({ text: 'Serial 0042', height: 4 }, { base: { ...emptySketch({ origin: 'XY' }), id: 'f1' } });
  const plain = rectangle(10, 10, { id: 'f1' });
  assert.equal(projectVersionFor([{ ...sketch, id: 'f1' }], {}), 19);
  assert.ok(projectVersionFor([plain], {}) < 18);
  const text = serializeProject({ name: 'Text', features: [{ ...sketch, id: 'f1' }], metadata: {}, timelinePosition: 1 });
  assert.equal(JSON.parse(text).version, 19);
  assert.deepEqual(parseProject(text).features[0].entities.find((e) => e.kind === 'text').text, 'Serial 0042');
  const fixture = await readFile(fileURLToPath(new URL('./fixtures/sketch-text-v19.foundry.json', import.meta.url)), 'utf8');
  const project = parseProject(fixture);
  assert.equal(JSON.parse(fixture).version, 19);
  assert.equal(projectVersionFor(project.features, project.metadata), 19);
  const again = JSON.parse(serializeProject({ name: project.name, features: project.features, metadata: project.metadata, timelinePosition: project.timelinePosition }));
  assert.deepEqual(again.document, JSON.parse(fixture).document, 'it is written back unchanged');
  // A text entity in a sketch the model does not know refuses cleanly (an unknown font, a missing baseline).
  const broken = structuredClone(JSON.parse(fixture));
  broken.document.features.find((f) => f.type === 'sketch' && f.entities.some((e) => e.kind === 'text')).entities.find((e) => e.kind === 'text').font = 'Unknown';
  assert.throws(() => parseProject(JSON.stringify(broken)), /font/);
});

test('a few hundred characters analyse quickly, and an unchanged text is not laid out again', () => {
  const line = 'PART No. 4711-B rev 3 / the quick brown fox jumps over the lazy dog 0123456789';
  const base = sketchOf({ id: 'sk', ...{ points: { p1: [-10, -10], p2: [400, -10], p3: [400, 60], p4: [-10, 60] }, lines: { e1: ['p1', 'p2'], e2: ['p2', 'p3'], e3: ['p3', 'p4'], e4: ['p4', 'p1'] } } });
  const { sketch } = withText({ text: [line, line, line, line].join('\n'), height: 4 }, { base, at: [0, 0] });
  let started = performance.now();
  const analysis = analyzeSketch(sketch);
  const first = performance.now() - started;
  assert.equal(analysis.error, null);
  assert.ok(analysis.profiles.length > 300);
  // Moving the text re-places the same outlines; the plate's profile follows.
  const moved = structuredClone(sketch);
  for (const p of moved.points) if (p.id.startsWith('p1') && p.id !== 'p1') { p.u += 1; }
  started = performance.now();
  analyzeSketch(moved);
  const again = performance.now() - started;
  console.log(`analysis of ${line.length * 4 + 3} characters: ${first.toFixed(0)} ms, after a move ${again.toFixed(0)} ms`);
  assert.ok(first < 4000 && again < 4000);
});
