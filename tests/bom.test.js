// Inspect > Bill of Materials, the pure rules (bom.js; docs/BOM.md): placements, items, linked parts, materials, masses and CSV.
// tests/bom-kernel.test.js runs the same rules on models the real kernel evaluated.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { billOfMaterials, bomCsv, csvCell, plainNumber } from '../src/bom.js';

const ROOT = { id: 'root', name: 'Root', parent: null, hidden: false, color: null };
const comp = (id, name, parent = 'root') => ({ id, name, parent, hidden: false, color: null });
const meta = (components, owners, materials) => ({
  assembly: { version: 1, components: [ROOT, ...components], owners: Object.entries(owners).flatMap(([component, bodies]) => bodies.map((body) => ({ body, component }))) },
  ...(materials ? { materials: { version: 1, custom: [], bodies: {}, components: {}, ...materials } } : {}),
});
const body = (id, volume = 1000, rest = {}) => ({ id, volume, ...rest });
const inst = (bodyId, of, step = bodyId.split(':')[0]) => ({ body: bodyId, of, step, place: { t: [50, 0, 0], r: [0, 0, 0], pivot: [0, 0, 0] } });
const near = (a, b, label) => assert.ok(Math.abs(a - b) < 1e-9, `${label}: ${a} vs ${b}`);
// Every body is in exactly one placement of exactly one row: nothing is counted twice or left out.
function assertPartition(bom, mesh) {
  const seen = bom.rows.flatMap((row) => row.placements.flatMap((placement) => placement.bodies));
  assert.deepEqual([...seen].sort(), mesh.bodies.map((b) => b.id).sort(), 'each body once');
  assert.equal(bom.totals.bodies, mesh.bodies.length);
}

test('a definition and its instances are one row; multi-body; mass is exact volume times density', () => {
  const mesh = { bodies: [body('f1', 6000), body('f2', 2000), body('f3:f1', 6000), body('f3:f2', 2000), body('f4:f1', 6000), body('f4:f2', 2000)],
    instances: [inst('f3:f1', 'f1'), inst('f3:f2', 'f2'), inst('f4:f1', 'f1'), inst('f4:f2', 'f2')] };
  const metadata = meta([comp('c1', 'Bracket'), comp('c2', 'Bracket:2'), comp('c3', 'Bracket:3')], { c1: ['f1', 'f2'], c2: ['f3:f1', 'f3:f2'], c3: ['f4:f1', 'f4:f2'] },
    { components: { c1: 'pla', c2: 'pla', c3: 'pla' } });
  const bom = billOfMaterials({ mesh, metadata });
  assert.equal(bom.rows.length, 1);
  const [row] = bom.rows;
  assert.equal(row.name, 'Bracket');
  assert.equal(row.kind, 'component');
  assert.equal(row.quantity, 3);
  assert.equal(row.bodiesPerUnit, 2);
  assert.equal(row.definition, 'Bracket');
  assert.equal(row.instances, 2);
  assert.deepEqual(row.materials, ['PLA']);
  near(row.unitVolume, 8000, 'volume');
  near(row.unitMass, 8000 * 1.24 / 1000, 'unit mass');
  near(row.totalMass, 3 * 8000 * 1.24 / 1000, 'total');
  assert.ok(bom.totals.complete);
  near(bom.totals.mass, row.totalMass, 'totals');
  assertPartition(bom, mesh);
});

test('independent copies (Paste New, Move copies, pattern copies, Make Independent) are never grouped by geometry', () => {
  // Same volume everywhere: f1 the original, m1:copy:f1 a Move / Paste New copy, p1:k1:f1 a pattern copy in the same component as f1,
  // f3:f1 an instance made independent (no longer in mesh.instances), r1 a root body.
  const mesh = { bodies: [body('f1'), body('p1:k1:f1'), body('m1:copy:f1'), body('f3:f1'), body('r1')] };
  const metadata = meta([comp('c1', 'Bracket'), comp('c2', 'Bracket copy'), comp('c3', 'Bracket:2')], { c1: ['f1', 'p1:k1:f1'], c2: ['m1:copy:f1'], c3: ['f3:f1'] },
    { bodies: { f1: 'steel' } });
  const bom = billOfMaterials({ mesh, metadata });
  assert.deepEqual(bom.rows.map((row) => [row.name, row.quantity, row.bodiesPerUnit]), [['Bracket', 1, 2], ['Bracket copy', 1, 1], ['Bracket:2', 1, 1], ['r1', 1, 1]]);
  // The pattern copy and Move copy inherit f1's body material through their lineage (materials.js); the independent instance does not.
  assert.deepEqual(bom.rows[0].materials, ['Steel (mild, 1018)']);
  assert.deepEqual(bom.rows[1].materials, ['Steel (mild, 1018)']);
  assert.equal(bom.rows[2].unitMass, null);
  assert.match(bom.rows[2].massProblem, /no physical material/);
  assert.equal(bom.rows[3].kind, 'body');
  assert.equal(bom.totals.complete, false);
  assert.equal(bom.totals.missing, 2);
  near(bom.totals.mass, 3 * 1000 * 7.87 / 1000, 'the total is of the rows that have a mass');
  assertPartition(bom, mesh);
});

test('a mixed component, a definition with an extra body and an instance with another material are separate rows', () => {
  const mesh = { bodies: [body('f1'), body('f2', 500), body('f5:f1'), body('f6:f1'), body('x1', 300)], instances: [inst('f5:f1', 'f1'), inst('f6:f1', 'f1')] };
  // Bracket owns f1 and f2 (f2 added after the instance steps); Bracket:2 places f1 only; Mixed holds an instance and its own body.
  const metadata = meta([comp('c1', 'Bracket'), comp('c2', 'Bracket:2'), comp('c3', 'Mixed')], { c1: ['f1', 'f2'], c2: ['f5:f1'], c3: ['f6:f1', 'x1'] },
    { components: { c1: 'pla', c2: 'pla', c3: 'pla' } });
  const bom = billOfMaterials({ mesh, metadata });
  assert.deepEqual(bom.rows.map((row) => [row.name, row.quantity, row.bodiesPerUnit, row.instances]), [['Bracket', 1, 2, 0], ['Bracket', 1, 1, 1], ['Mixed', 1, 2, 1]]);
  assert.match(bom.rows[1].notes.join(' '), /1 instance of a definition listed elsewhere/);
  assert.match(bom.rows[2].notes.join(' '), /Mixes instance bodies/);
  assertPartition(bom, mesh);
  // An instance whose component has another material is split from its definition, and both rows say so.
  const split = billOfMaterials({ mesh: { bodies: [body('f1'), body('f5:f1'), body('f6:f1')], instances: [inst('f5:f1', 'f1'), inst('f6:f1', 'f1')] },
    metadata: meta([comp('c1', 'Bracket'), comp('c2', 'Bracket:2'), comp('c3', 'Bracket:3')], { c1: ['f1'], c2: ['f5:f1'], c3: ['f6:f1'] }, { components: { c1: 'pla', c2: 'abs', c3: 'pla' } }) });
  assert.deepEqual(split.rows.map((row) => [row.name, row.quantity, row.materials[0]]), [['Bracket', 2, 'PLA'], ['Bracket', 1, 'ABS Plastic']]);
  assert.ok(split.rows.every((row) => row.notes.some((note) => /different material/.test(note))));
});

test('sub-components are their own rows; a parent counts only the bodies it owns itself; components without bodies are not listed', () => {
  const mesh = { bodies: [body('a'), body('b'), body('c')] };
  const metadata = meta([comp('top', 'Assembly'), comp('sub', 'Arm', 'top'), comp('empty', 'Empty', 'top')], { top: ['a'], sub: ['b', 'c'] }, { components: { top: 'brass' } });
  const bom = billOfMaterials({ mesh, metadata });
  assert.deepEqual(bom.rows.map((row) => [row.name, row.bodiesPerUnit]), [['Assembly', 1], ['Arm', 2]]);
  // Arm inherits the parent's material (the nearest ancestor that has one); its mass is not also in the parent's row.
  near(bom.rows[0].totalMass, 8.5, 'parent');
  near(bom.rows[1].totalMass, 17, 'child');
  near(bom.totals.mass, 25.5, 'total, nothing twice');
  assertPartition(bom, mesh);
});

test('linked parts: one row per part and save; instances of an insertion join it; copies of a linked body do not', () => {
  const link = (version, id = 'bracketpart0000000001') => ({ kind: 'project', id, version, name: 'Bracket part' });
  const features = [
    { id: 'l1', type: 'import', geometry: ['A', 'B'], link: link(3) },
    { id: 'l2', type: 'import', geometry: ['A', 'B'], link: link(3) },
    { id: 'l3', type: 'import', geometry: ['A', 'B'], link: link(4) },
  ];
  const linked = (id, feature, version, volume) => body(id, volume, { kind: 'solid', link: { ...link(version), transforms: [] }, source: { format: 'Linked part', feature } });
  const mesh = {
    bodies: [linked('l1', 'l1', 3, 100), linked('l1.2', 'l1', 3, 50), linked('l2', 'l2', 3, 100), linked('l2.2', 'l2', 3, 50), linked('l3', 'l3', 4, 120), linked('l3.2', 'l3', 4, 50),
      linked('f9:l1', 'l1', 3, 100), linked('f9:l1.2', 'l1', 3, 50), linked('p1:k1:l1', 'l1', 3, 100)],
    instances: [inst('f9:l1', 'l1'), inst('f9:l1.2', 'l1.2')],
  };
  const metadata = meta([comp('c1', 'Bracket part'), comp('c2', 'Bracket part (2)'), comp('c3', 'Bracket part (3)'), comp('c4', 'Bracket part:2'), comp('c5', 'Pattern copy')],
    { c1: ['l1', 'l1.2'], c2: ['l2', 'l2.2'], c3: ['l3', 'l3.2'], c4: ['f9:l1', 'f9:l1.2'], c5: ['p1:k1:l1'] }, { components: { c1: 'pla', c2: 'pla', c3: 'pla', c4: 'pla', c5: 'pla' } });
  const bom = billOfMaterials({ mesh, features, metadata });
  assert.deepEqual(bom.rows.map((row) => [row.kind, row.name, row.part?.version ?? null, row.quantity]), [['part', 'Bracket part', 3, 3], ['part', 'Bracket part', 4, 1], ['component', 'Pattern copy', null, 1]]);
  assert.equal(bom.rows[0].instances, 1);
  assertPartition(bom, mesh);
  // A body of an insertion removed (or another body added to its component): no longer the part, its own row.
  const partial = billOfMaterials({ mesh: { bodies: [linked('l1', 'l1', 3, 100), linked('l2', 'l2', 3, 100), linked('l2.2', 'l2', 3, 50)] }, features,
    metadata: meta([comp('c1', 'Bracket part'), comp('c2', 'Bracket part (2)')], { c1: ['l1'], c2: ['l2', 'l2.2'] }) });
  assert.deepEqual(partial.rows.map((row) => [row.kind, row.name]), [['component', 'Bracket part'], ['part', 'Bracket part']]);
  // An insertion changed in this design (a cut: a different exact volume) is split from the others, and says so.
  const changed = billOfMaterials({ mesh: { bodies: [linked('l1', 'l1', 3, 100), linked('l1.2', 'l1', 3, 50), linked('l2', 'l2', 3, 90), linked('l2.2', 'l2', 3, 50)] }, features,
    metadata: meta([comp('c1', 'A'), comp('c2', 'B')], { c1: ['l1', 'l1.2'], c2: ['l2', 'l2.2'] }) });
  assert.deepEqual(changed.rows.map((row) => row.quantity), [1, 1]);
  assert.ok(changed.rows.every((row) => row.notes.some((note) => /changed in this design/.test(note))));
});

test('no mass is guessed: surfaces, meshes and bodies without material have none; an empty model has no rows', () => {
  const mesh = { bodies: [body('s1', null, { kind: 'surface' }), body('m1', 400, { kind: 'mesh' }), body('b1', 1000)] };
  const bom = billOfMaterials({ mesh, metadata: meta([], {}, { bodies: { s1: 'pla', m1: 'pla' } }) });
  assert.deepEqual(bom.rows.map((row) => row.totalMass), [null, null, null]);
  assert.match(bom.rows[0].massProblem, /not a closed solid/);
  assert.match(bom.rows[1].massProblem, /mesh body/);
  assert.match(bom.rows[2].massProblem, /no physical material/);
  assert.equal(bom.totals.mass, 0);
  assert.equal(bom.totals.complete, false);
  assert.match(bomCsv(bom), /Incomplete: 3 items have no mass/);
  const none = billOfMaterials({ mesh: null });
  assert.ok(none.empty);
  assert.deepEqual(none.totals, { items: 0, quantity: 0, bodies: 0, mass: 0, complete: true, missing: 0 });
});

test('CSV: every cell quoted, quotes doubled, line breaks kept inside, formulas neutralised, numbers plain', () => {
  assert.equal(csvCell('a "b", c'), '"a ""b"", c"');
  assert.equal(csvCell('two\nlines'), '"two\nlines"');
  for (const text of ['=SUM(A1)', '+1', '-2', '@cmd', '\tx', '\rx', '\nx', '  =1', '\uFEFF+1']) assert.equal(csvCell(text)[1], "'", text);
  assert.equal(csvCell(-2), '"-2"', 'a number is never prefixed');
  assert.equal(csvCell(null), '""');
  assert.equal(csvCell(Number.NaN), '""');
  assert.equal(plainNumber(1e-9), '0');
  assert.equal(plainNumber(1234.5), '1234.5');
  assert.equal(plainNumber(123456789012.5), '123456789012.5');
  const mesh = { bodies: [body('f1', 1000)] };
  const bom = billOfMaterials({ mesh, metadata: meta([comp('c1', '=HYPERLINK("x"),\r\nBad')], { c1: ['f1'] }, { components: { c1: 'pla' } }) });
  const csv = bomCsv(bom);
  assert.ok(csv.endsWith('\r\n'));
  const lines = csv.split('\r\n');
  assert.equal(lines[0], '"Item","Name","Type","Quantity","Material","Bodies per unit","Unit volume (mm3)","Unit mass (g)","Total mass (g)","Placements","Notes"');
  assert.ok(csv.includes('"\'=HYPERLINK(""x""),\r\nBad"'), csv);
  assert.ok(csv.includes('"1.24"'));
  assert.match(lines.at(-2), /^"","Total","","1","","1","","","1.24","",""$/);
});

test('two placements of one definition in a single component both count in the bill and CSV', () => {
  const mesh = { bodies: [body('a'), body('i:a'), body('j:a')], instances: [inst('i:a', 'a'), inst('j:a', 'a')] };
  const metadata = meta([comp('d', 'Pin'), comp('pair', 'Pair')], { d: ['a'], pair: ['i:a', 'j:a'] },
    { components: { d: 'pla', pair: 'pla' } });
  const bill = billOfMaterials({ mesh, metadata });
  assertPartition(bill, mesh);
  assert.deepEqual(bill.rows.map((row) => [row.quantity, row.bodiesPerUnit, row.unitVolume]), [[1, 1, 1000], [1, 2, 2000]]);
  near(bill.totals.mass, 3.72, 'all three bodies');
  assert.ok(bomCsv(bill).includes('"2","2000","2.48","2.48"'));
  assert.ok(bomCsv(bill).includes('"Total","","2","","3","","","3.72"'));
  // The definition and its own instance may also be moved into the same component.
  const together = meta([comp('d', 'Combined')], { d: ['a', 'i:a', 'j:a'] }, { bodies: { 'i:a': 'pla', 'j:a': 'pla' } });
  const mixed = billOfMaterials({ mesh, metadata: together });
  assertPartition(mixed, mesh);
  assert.equal(mixed.rows[0].name, 'Combined');
  assert.equal(mixed.rows[0].materialMissing, 1);
  assert.equal(mixed.rows[0].totalMass, null);
  assert.equal(mixed.totals.complete, false);
});

test('rows list the bodies that want only a material, and the problems a material would not cure', () => {
  const mesh = { bodies: [body('a'), body('i:a'), body('m1', 400, { kind: 'mesh' }), body('s1', null, { kind: 'surface' }), body('x')], instances: [inst('i:a', 'a')] };
  const metadata = meta([comp('d', 'Pin'), comp('mix', 'Mixed')], { d: ['a', 'i:a'], mix: ['m1', 's1', 'x'] }, { bodies: { x: 'pla' } });
  const bill = billOfMaterials({ mesh, metadata });
  assert.deepEqual(bill.rows.map((row) => [row.name, row.missingBodies, row.otherProblems.length]), [['Pin', ['a', 'i:a'], 0], ['Mixed', [], 2]]);
  assert.match(bill.rows[1].otherProblems.join(' '), /mesh body.*not a closed solid|not a closed solid.*mesh body/);
  // A mesh body without a material wants more than a material: it is not listed as missing one.
  const bare = billOfMaterials({ mesh: { bodies: [body('m2', 400, { kind: 'mesh' })] }, metadata: meta([], {}) });
  assert.deepEqual(bare.rows[0].missingBodies, []);
  // The CSV is unchanged by these fields.
  assert.ok(!bomCsv(bill).includes('missingBodies'));
});
