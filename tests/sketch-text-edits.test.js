// Sketch text after review: letter identities that follow a string edit (a picked letter stays that letter, or is refused when it
// is gone), the baseline kept out of Trim, Break, Extend, Fillet and Chamfer, touching letters grouped for the kernel to unite,
// and a text inside a circular plate analysed quickly.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { carryCharIds, charIdsOf, pickProfiles, textGeometry, validateTextFields } from '../src/sketch-text.js';
import { createText, updateText } from '../src/sketch-text-edit.js';
import { analyzeSketch } from '../src/sketch-profiles.js';
import { breakSketch, chamferSketch, extendSketch, filletSketch, trimSketch } from '../src/sketch-modify.js';
import { parseProject, serializeProject } from '../src/project.js';
import { emptySketch } from '../src/sketch-model.js';
import { circleSketch, sketchOf } from './sketch-fixtures.js';

const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const near = (a, b, t = 1e-9, what = '') => assert.ok(Math.abs(a - b) <= t, `${what} ${a} != ${b}`);
function withText(values, { base = { ...emptySketch({ origin: 'XY' }), id: 'sk' }, at = [0, 0], point = null } = {}) {
  const r = ok(createText(base, { at, point, ...values }));
  return { sketch: r.sketch, id: r.id, line: r.line };
}
const edit = (sketch, id, text) => ok(updateText(sketch, id, { text })).sketch;
const textOf = (sketch, id) => sketch.entities.find((e) => e.id === id);
const anchorOf = (sketch, id) => textGeometry(sketch, textOf(sketch, id)).anchor;

test('letter identities: kept letters keep theirs through insertions, deletions and replacements; new letters get new ones', () => {
  const at = (text, ids = undefined, next = undefined) => ({ text, ...(ids ? { charIds: ids, nextCharId: next } : {}) });
  assert.deepEqual(carryCharIds(at('AB'), 'XAB'), { charIds: [2, 0, 1], nextCharId: 3 });
  assert.deepEqual(carryCharIds(at('XAB', [2, 0, 1], 3), 'XA'), { charIds: [2, 0], nextCharId: 3 });
  // A removed letter's identity is never given out again.
  assert.deepEqual(carryCharIds(at('XA', [2, 0], 3), 'XAB'), { charIds: [2, 0, 3], nextCharId: 4 });
  // Appending keeps the positions: nothing is stored.
  assert.deepEqual(carryCharIds(at('AB'), 'ABC'), {});
  assert.deepEqual(carryCharIds(at('O'), 'B'), { charIds: [1], nextCharId: 2 });
  assert.deepEqual(carryCharIds(at('ab\ncd'), 'ab\nXcd'), { charIds: [0, 1, 2, 5, 3, 4], nextCharId: 6 });
  assert.deepEqual(carryCharIds(at('ABCD'), 'ACBD').charIds.filter((id) => [0, 3].includes(id)), [0, 3], 'the common ends keep theirs');
  assert.deepEqual(charIdsOf({ text: 'é\u{1F600}x' }), [0, 1, 2], 'one identity per code point');
  // The entity is checked: one identity per character, unique, below the counter, both fields together.
  const base = { id: 'e9', kind: 'text', line: 'e8', text: 'AB', font: 'Cantarell', height: 5, halign: 'left', valign: 'bottom', construction: false };
  validateTextFields({ ...base, charIds: [3, 1], nextCharId: 4 });
  assert.throws(() => validateTextFields({ ...base, charIds: [0], nextCharId: 4 }), /one character identity per character/);
  assert.throws(() => validateTextFields({ ...base, charIds: [1, 1], nextCharId: 4 }), /invalid character identities/);
  assert.throws(() => validateTextFields({ ...base, charIds: [0, 5], nextCharId: 4 }), /invalid character identities/);
  assert.throws(() => validateTextFields({ ...base, charIds: [0, 1] }), /without their counter/);
});

test('a picked letter follows the string edit: "B" stays "B" when "X" goes in front, and is refused, not replaced, when it goes', () => {
  const { sketch, id } = withText({ text: 'AB', height: 10 });
  const before = analyzeSketch(sketch).profiles;
  // The "B"'s ink region (its outline: the first of one outline, `o0/1`).
  const b = before.find((p) => p.ink && p.key.startsWith(`text:${id}:1.`));
  const bKey = b.key;
  // Insert before the picked letter: its key still picks the "B" (same area, now one letter further along).
  const inserted = edit(sketch, id, 'XAB');
  assert.deepEqual(textOf(inserted, id).charIds, [2, 0, 1]);
  const after = pickProfiles(analyzeSketch(inserted).profiles, [bKey]);
  assert.equal(after.missing, null);
  near(after.profiles[0].area, b.area, 1e-9, 'the same letter');
  assert.ok(after.profiles[0].centroid[0] > b.centroid[0] + 1, 'moved along with the string');
  const a = analyzeSketch(inserted).profiles.find((p) => p.ink && p.key.startsWith(`text:${id}:0.`));
  assert.ok(Math.abs(a.area - b.area) > 1, '"A" is not taken for "B"');
  // Delete the picked letter: the key picks nothing and says why.
  const deleted = edit(inserted, id, 'XA');
  const gone = pickProfiles(analyzeSketch(deleted).profiles, [bKey]);
  assert.equal(gone.missing, bKey);
  assert.equal(gone.profiles.length, 0);
  assert.match(gone.error, /The picked letter is no longer in this text/);
  // Retyping "B" makes a new letter, not the old one back.
  assert.equal(pickProfiles(analyzeSketch(edit(deleted, id, 'XAB')).profiles, [bKey]).missing, bKey);
  // A picked counter: "O" changed to "B" does not hand the "O"'s counter to the "B".
  const o = withText({ text: 'O', height: 10 });
  const counter = analyzeSketch(o.sketch).profiles.find((p) => p.text === o.id && !p.ink);
  assert.equal(counter.key, `text:${o.id}:0.o0/1h0/1`, 'the first of one hole in the first of one outline');
  const changed = pickProfiles(analyzeSketch(edit(o.sketch, o.id, 'B')).profiles, [counter.key]);
  assert.match(changed.error, /The picked letter is no longer in this text/);
  // The whole-text key still follows any string; a text that is gone says so.
  assert.equal(pickProfiles(analyzeSketch(deleted).profiles, [`text:${id}`]).missing, null);
  assert.match(pickProfiles([], [`text:${id}`]).error, /no longer in the sketch/);
  // Identities are saved and read back with the project.
  const saved = parseProject(serializeProject({ name: 'Keys', features: [{ ...deleted, id: 'f1', type: 'sketch' }], metadata: {}, timelinePosition: 1 }));
  assert.deepEqual(textOf(saved.features[0], id).charIds, [2, 0]);
  assert.equal(textOf(saved.features[0], id).nextCharId, 3);
});

test('the baseline is the text\'s frame: Trim, Break, Extend, Fillet and Chamfer neither act on it nor cut to it, and the text stays', () => {
  // A rectangle, and a text anchored on its lower-left corner (sharing the point) with a baseline along the bottom edge's direction.
  const rect = sketchOf({ id: 'sk', points: { p1: [0, 0], p2: [60, 0], p3: [60, 20], p4: [0, 20], p5: [30, -5], p6: [30, -1] }, lines: { e1: ['p1', 'p2'], e2: ['p2', 'p3'], e3: ['p3', 'p4'], e4: ['p4', 'p1'], e5: ['p5', 'p6'] } });
  const { sketch, id, line } = withText({ text: 'AB', height: 3 }, { base: rect, at: [4, 4] });
  const anchor = anchorOf(sketch, id);
  for (const [name, run] of [['Trim', () => trimSketch(sketch, line, [6, 4])], ['Break', () => breakSketch(sketch, line, [6, 4])], ['Extend', () => extendSketch(sketch, line, [4, 4])],
    ['Fillet', () => filletSketch(sketch, line, 'e4', 1)], ['Chamfer', () => chamferSketch(sketch, 'e1', line, 1)]]) {
    const r = run();
    assert.equal(r.ok, false, name);
    assert.match(r.error, new RegExp(`${line} is the baseline of text ${id}: it places the text and is not cut by ${name}`), name);
  }
  // A line that crosses only the baseline is not cut there: Trim takes it whole, and the text has not moved.
  const crossing = sketchOf({ id: 'sk2', points: { q1: [5, -3], q2: [5, 10] }, lines: { e1: ['q1', 'q2'] } });
  const t = withText({ text: 'AB', height: 3 }, { base: crossing, at: [0, 0] });
  const trimmed = ok(trimSketch(t.sketch, 'e1', [5, 5]));
  assert.ok(!trimmed.sketch.entities.some((e) => e.id === 'e1'), 'deleted whole: the baseline did not cut it');
  assert.deepEqual(anchorOf(trimmed.sketch, t.id), anchorOf(t.sketch, t.id));
  // Extend does not reach to the baseline either (e5 points at it from below).
  const towards = sketchOf({ id: 'sk3', points: { q1: [10, -8], q2: [10, -4] }, lines: { e1: ['q1', 'q2'] } });
  const u = withText({ text: 'ABCDEFGH', height: 3 }, { base: towards, at: [0, 0] });
  assert.match(extendSketch(u.sketch, 'e1', [10, -4]).error, /Nothing to extend/);
  // A corner that the text is anchored on still takes a fillet, and the text stays where it was.
  const cornered = withText({ text: 'AB', height: 3 }, { base: rect, point: 'p1', at: [0, 0] });
  const filleted = ok(filletSketch(cornered.sketch, 'e1', 'e4', 2));
  assert.deepEqual(anchorOf(filleted.sketch, cornered.id), [0, 0]);
  assert.deepEqual(anchor, [4, 4]);
});

test('touching letters are kept as letters and grouped to be united; a letter in another\'s counter is refused by name', () => {
  // "fï": the hook of the "f" overlaps a dot of the "ï" in every Cantarell style; two em dashes meet end to end in every font.
  for (const [font, bold, italic, text] of [['Cantarell', false, false, 'fï'], ['Cantarell', true, true, 'fï'], ['B612 Mono', false, false, '——']]) {
    const { sketch, id } = withText({ text, font, bold, italic, height: 10 });
    const analysis = analyzeSketch(sketch);
    assert.equal(analysis.error, null, `${font} ${text}`);
    const ink = analysis.profiles.filter((p) => p.text === id && p.ink);
    const united = ink.filter((p) => p.unite);
    assert.equal(united.length, 2, `${font} ${text}: the two meeting outlines`);
    assert.equal(new Set(united.map((p) => p.unite)).size, 1);
    assert.match(united[0].uniteLabel, /"f", "ï"|"—", "—"/);
    // Picked together they are one profile for the kernel to unite; one letter alone stays its own outline.
    const whole = pickProfiles(analysis.profiles, [`text:${id}`]).profiles;
    assert.equal(whole.length, ink.length - 1);
    assert.equal(whole.find((p) => p.parts)?.parts.length, 2);
    assert.equal(pickProfiles(analysis.profiles, [united[0].key]).profiles[0].parts, undefined);
  }
  // Letters that do not touch ("ff" in every bundled style) are not grouped.
  for (const [font, bold, italic] of [['Cantarell', false, false], ['Cantarell', true, false], ['Cantarell', false, true], ['Cantarell', true, true], ['B612 Mono', false, false]]) {
    const { sketch } = withText({ text: 'ff', font, bold, italic, height: 10 });
    assert.ok(analyzeSketch(sketch).profiles.every((p) => !p.unite), `${font} ${bold} ${italic}`);
  }
  // A rectangle around touching letters: its region's holes around them are marked to be united before they are cut out.
  const plate = sketchOf({ id: 'pl', points: { p1: [-5, -5], p2: [40, -5], p3: [40, 20], p4: [-5, 20] }, lines: { e1: ['p1', 'p2'], e2: ['p2', 'p3'], e3: ['p3', 'p4'], e4: ['p4', 'p1'] } });
  const inPlate = withText({ text: '——', font: 'B612 Mono', height: 10 }, { base: plate });
  const host = analyzeSketch(inPlate.sketch).profiles.find((p) => p.text === undefined);
  assert.equal(host.holes.filter((h) => h.unite).length, 2);
});

test('a few hundred characters inside a circular plate: only letters near the circle are checked against it', () => {
  const rows = Array.from({ length: 10 }, () => 'SERIAL 0123456789 ABCDEFGHIJ').join('\n');
  const { sketch, id } = withText({ text: rows, height: 3 }, { base: circleSketch(100, [0, 0], { id: 'round' }), at: [-50, 25] });
  let started = performance.now();
  const analysis = analyzeSketch(sketch);
  const first = performance.now() - started;
  assert.equal(analysis.error, null);
  const plateProfile = analysis.profiles.find((p) => p.text === undefined);
  assert.ok(plateProfile.holes.length > 250, `${plateProfile.holes.length} letters cut out of the plate`);
  // Moved: the layout is reused, the placement and the check against the circle are done again.
  const moved = structuredClone(sketch);
  const anchor = moved.points.find((p) => p.id === moved.entities.find((e) => e.id === textOf(sketch, id).line).a);
  anchor.u += 0.5;
  for (const p of moved.points) if (p.id === moved.entities.find((e) => e.id === textOf(sketch, id).line).b) p.u += 0.5;
  started = performance.now();
  const again = analyzeSketch(moved);
  const second = performance.now() - started;
  assert.equal(again.error, null);
  console.log(`${[...rows].length} characters in a circle: ${first.toFixed(0)} ms, after a move ${second.toFixed(0)} ms`);
  assert.ok(first < 1500 && second < 600, `${first} ms, ${second} ms`);
  // Still exact where it matters: a letter crossing the circle is refused.
  const crossing = withText({ text: 'EDGE', height: 6 }, { base: circleSketch(10, [0, 0], { id: 'small' }), at: [8, 0] });
  assert.match(analyzeSketch(crossing.sketch).error, /crosses or touches e1/);
});

test('an engine worker asks the page once per font file and takes the transferred bytes or the error', async () => {
  const { fetchFonts, receiveFont } = await import('../src/sketch-text-font-worker.js');
  const { answerFontRequest } = await import('../src/sketch-text-font-provider.js');
  const { readFile } = await import('node:fs/promises');
  const posted = [];
  const post = (message) => posted.push(message);
  // Two requests waiting for the same file ask the page once.
  const first = fetchFonts(['Cantarell-Bold.ttf'], post);
  const second = fetchFonts(['Cantarell-Bold.ttf', 'B612Mono-Regular.ttf'], post);
  assert.deepEqual(posted, [{ type: 'font-request', files: ['Cantarell-Bold.ttf'] }, { type: 'font-request', files: ['B612Mono-Regular.ttf'] }]);
  const bytes = (file) => readFile(new URL(`../src/fonts/${file}`, import.meta.url)).then((b) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  receiveFont({ kind: 'font', file: 'Cantarell-Bold.ttf', bytes: await bytes('Cantarell-Bold.ttf') });
  await first;
  receiveFont({ kind: 'font', file: 'B612Mono-Regular.ttf', error: 'The font file B612Mono-Regular.ttf could not be loaded (HTTP 404).' });
  await assert.rejects(second, /B612Mono-Regular\.ttf could not be loaded \(HTTP 404\)/);
  // A failed file is asked for again by the next request.
  posted.length = 0;
  const retry = fetchFonts(['B612Mono-Regular.ttf'], post);
  assert.deepEqual(posted, [{ type: 'font-request', files: ['B612Mono-Regular.ttf'] }]);
  receiveFont({ kind: 'font', file: 'B612Mono-Regular.ttf', bytes: await bytes('B612Mono-Regular.ttf') });
  await retry;
  // A client with no font source (no page) answers every file with an error, so nothing waits for ever.
  const answers = [];
  answerFontRequest({ postMessage: (m) => answers.push(m) }, ['Cantarell-Regular.ttf']);
  assert.deepEqual(answers, [{ kind: 'font', file: 'Cantarell-Regular.ttf', error: 'The font file Cantarell-Regular.ttf is not available here.' }]);
});

test('a picked region keeps its meaning through a change of font or style, or is refused: never another region of the letter', () => {
  const styles = [{ font: 'Cantarell', bold: true }, { font: 'Cantarell', italic: true }, { font: 'Cantarell', bold: true, italic: true }, { font: 'B612 Mono', bold: false, italic: false }];
  const restyle = (sketch, id, style) => ok(updateText(sketch, id, { bold: false, italic: false, ...style })).sketch;
  const regions = (sketch, id) => analyzeSketch(sketch).profiles.filter((p) => p.text === id);
  const pick = (sketch, id, key) => pickProfiles(regions(sketch, id), [key]);
  const same = (a, b, what) => { assert.ok(a && b, what); assert.equal(a.key, b.key, what); near(a.area, b.area, 1e-12, what); near(a.centroid[1], b.centroid[1], 1e-12, what); };
  // "iBO" in Cantarell Regular: the dot of the "i", the lower counter of the "B", the counter of the "O".
  const { sketch, id } = withText({ text: 'iBO', height: 10 });
  const first = regions(sketch, id);
  const ofLetter = (list, n) => list.filter((p) => p.key.startsWith(`text:${id}:${n}.`));
  const [stem, dot] = ofLetter(first, 0).sort((a, b) => a.centroid[1] - b.centroid[1]);
  const bCounters = ofLetter(first, 1).filter((p) => !p.ink).sort((a, b) => a.centroid[1] - b.centroid[1]);
  const oCounter = ofLetter(first, 2).find((p) => !p.ink);
  assert.equal(dot.key, `text:${id}:0.o1/2`, 'the dot is the upper of two outlines');
  assert.equal(stem.key, `text:${id}:0.o0/2`);
  assert.deepEqual(bCounters.map((p) => p.key), [`text:${id}:1.o0/1h0/2`, `text:${id}:1.o0/1h1/2`], 'lower and upper counter');
  assert.equal(oCounter.key, `text:${id}:2.o0/1h0/1`);
  for (const style of styles) {
    const what = JSON.stringify(style);
    const changed = restyle(sketch, id, style);
    assert.deepEqual(textOf(changed, id).charIds, undefined, `${what}: the letters keep their identities`);
    const now = regions(changed, id);
    // The same keys pick the same parts of the letters, drawn by the new font.
    const [newStem, newDot] = ofLetter(now, 0).sort((a, b) => a.centroid[1] - b.centroid[1]);
    same(pick(changed, id, dot.key).profiles[0], newDot, `${what}: the dot is still the dot`);
    same(pick(changed, id, stem.key).profiles[0], newStem, `${what}: the stem is still the stem`);
    const [lower, upper] = ofLetter(now, 1).filter((p) => !p.ink).sort((a, b) => a.centroid[1] - b.centroid[1]);
    same(pick(changed, id, bCounters[0].key).profiles[0], lower, `${what}: the lower counter of "B"`);
    same(pick(changed, id, bCounters[1].key).profiles[0], upper, `${what}: the upper counter of "B"`);
    const counter = pick(changed, id, oCounter.key).profiles[0];
    assert.equal(counter?.ink, false, `${what}: the counter of "O" is still a counter`);
    assert.ok(counter.key.startsWith(`text:${id}:2.`), `${what}: of the "O"`);
    // And back to Regular: the very same regions again.
    const back = restyle(changed, id, { font: 'Cantarell' });
    for (const p of [dot, stem, ...bCounters, oCounter]) near(pick(back, id, p.key).profiles[0].area, p.area, 1e-9, `${what}: back to Regular`);
  }
  // A region the new font does not draw is refused with the repairable message. Cantarell Bold draws the "®" with two holes where
  // Regular has one hole holding an island.
  const reg = withText({ text: '®', height: 10 });
  const inner = regions(reg.sketch, reg.id).find((p) => p.key.endsWith('h0/1o0/1'));
  assert.ok(inner, 'Regular: the "R" inside the ring');
  const bold = pick(restyle(reg.sketch, reg.id, { bold: true }), reg.id, inner.key);
  assert.equal(bold.missing, inner.key);
  assert.match(bold.error, /The picked letter is no longer in this text: select the letter again/);
  // The two halves of the counter of "ø" are split diagonally: their order is not clear, so they are picked in one font only.
  const slashed = withText({ text: 'ø', height: 10 });
  const half = regions(slashed.sketch, slashed.id).find((p) => !p.ink);
  assert.match(half.key, /~Cantarell-Regular$/);
  same(pick(slashed.sketch, slashed.id, half.key).profiles[0], half, 'picked in its own font');
  for (const style of styles) assert.match(pick(restyle(slashed.sketch, slashed.id, style), slashed.id, half.key).error, /The picked letter is no longer in this text/, JSON.stringify(style));
});
