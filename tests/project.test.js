import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEFAULT_PROJECT_NAME, PROJECT_FORMAT, PROJECT_VERSION, cleanProjectName, documentTitle, parseProject, prepareProject, projectFileName, projectNameFromFile,
  serializeProject, validateProjectDocument,
} from '../src/project.js';
import { rectangle, extrudeOf } from './sketch-fixtures.js';
import { emptyAssembly } from '../src/components.js';

const NOW = new Date(Date.UTC(2026, 10, 7, 12, 0, 0));
const box = (id, rest = {}) => ({ id, type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: 20, width: 10, height: 5, ...rest });
const richDocument = () => ({
  features: [
    box('f1', { name: 'Base' }),
    { id: 'f2', type: 'cylinder', operation: 'join', placement: { face: { feature: 'f1', normal: '+z' } }, u: 5, v: 5, diameter: 6, height: 4, lift: 1.5 },
    { id: 'f3', type: 'move', bodies: ['f1'], t: [1.25, -2, 0.5], r: [0, 0, 30], pivot: [0, 0, 0], timelineSuppressed: true },
    { id: 'f4', type: 'plane', method: 'offset', support: { origin: 'XY' }, distance: 12.5 },
    rectangle(10, 8, { id: 'f5', placement: { construction: 'f4' } }),
    extrudeOf({ id: 'f5' }, ['e1+e2+e3+e4'], 3, 'new', 'f6'),
    { id: 'f7', type: 'mesh', name: 'Triangle', vertices: [0, 0, 20, 10, 0.1234567890123, 20, 0, 10, 20], triangles: [0, 1, 2], groupAngle: 30 },
  ],
  metadata: { assembly: { ...emptyAssembly(), components: [...emptyAssembly().components, { id: 'lid', name: 'Lid', parent: 'root', hidden: false, color: '#ff8800', plasticRule: null }], owners: [{ body: 'f6', component: 'lid' }] } },
  timelinePosition: 5,
});

test('a document round-trips exactly: every step, the component tree and the timeline marker', () => {
  const document = richDocument();
  const text = serializeProject({ name: 'Bracket v2', ...document }, { now: NOW });
  const header = JSON.parse(text);
  assert.equal(header.format, PROJECT_FORMAT);
  assert.equal(header.version, 1, "a document without version-2 additions is still written as version 1");
  assert.ok(PROJECT_VERSION >= 2);
  assert.equal(header.name, 'Bracket v2');
  assert.equal(header.savedAt, '2026-11-07T12:00:00.000Z');
  assert.deepEqual(header.summary, { steps: 7 });
  const parsed = parseProject(text);
  assert.equal(parsed.name, 'Bracket v2');
  assert.equal(parsed.savedAt, '2026-11-07T12:00:00.000Z');
  assert.deepEqual(parsed.features, document.features);
  assert.deepEqual(parsed.metadata, document.metadata);
  assert.equal(parsed.timelinePosition, 5);
  // floating-point values survive bit-exactly
  assert.equal(parsed.features[6].vertices[4], 0.1234567890123);
  // serialising what was parsed gives the same document again
  assert.equal(JSON.stringify(JSON.parse(serializeProject(parsed, { now: NOW })).document), JSON.stringify(JSON.parse(text).document));
});

test('imported geometry travels in full: STEP/library BRep strings and typed-array meshes', () => {
  const geometry = ['{"brep":"' + 'x'.repeat(1000) + '"}'];
  const features = [
    { id: 'f1', type: 'import', name: 'Plate', geometry, source: { format: 'STEP' } },
    { id: 'f2', type: 'mesh', name: 'Scan', vertices: new Float64Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), triangles: new Uint32Array([0, 1, 2]), groupAngle: 20 },
  ];
  const parsed = parseProject(serializeProject({ name: 'Imports', features }, { now: NOW }));
  assert.deepEqual(parsed.features[0].geometry, geometry);
  assert.deepEqual(parsed.features[1].vertices, [0, 0, 0, 1, 0, 0, 0, 1, 0]);
  assert.deepEqual(parsed.features[1].triangles, [0, 1, 2]);
  assert.equal(parsed.timelinePosition, 2);
});

test('an empty project is valid and the marker defaults to the end', () => {
  const parsed = parseProject(serializeProject({ name: '', features: [] }, { now: NOW }));
  assert.equal(parsed.name, DEFAULT_PROJECT_NAME);
  assert.deepEqual(parsed.features, []);
  assert.deepEqual(parsed.metadata, {});
  assert.equal(parsed.timelinePosition, 0);
});

test('saving refuses data that would not reopen, before anything is written', () => {
  const bad = (change, pattern) => assert.throws(() => prepareProject({ features: change }), pattern);
  bad([box('f1', { length: NaN })], /features\[0\]\.length contains a number that is not finite/);
  bad([box('f1', { length: Infinity })], /not finite/);
  bad([box('f1', { length: 'wide' })], /Step 1 \(box\)/);
  bad([{ ...box('f1'), id: 'f1' }, box('f1')], /repeats the id f1/);
  bad([box('x1')], /invalid id/);
  bad([{ id: 'f1', type: 'warp-drive' }], /Step 1 \(warp-drive\): Unknown primitive/);
  bad([box('f1', { name: 7 })], /invalid name/);
  bad([box('f1', { timelineSuppressed: 'yes' })], /suppressed flag/);
  bad(['not a step'], /not a step/);
  const cyclic = box('f1'); cyclic.self = cyclic;
  bad([cyclic], /cycle/);
  bad([box('f1', { fn: () => 1 })], /cannot be saved/);
  assert.throws(() => prepareProject({ features: [], metadata: { assembly: { version: 1, components: [], owners: [] } } }), /component tree is invalid/);
  assert.throws(() => prepareProject({ features: [], metadata: [] }), /metadata must be an object/);
  assert.throws(() => prepareProject({ features: [box('f1')], timelinePosition: 3 }), /timeline marker/);
  assert.throws(() => prepareProject({ features: [box('f1')], timelinePosition: 0.5 }), /timeline marker/);
  assert.throws(() => prepareProject({ features: 'nope' }), /list of steps/);
});

const base = () => JSON.parse(serializeProject({ name: 'N', features: [box('f1')] }, { now: NOW }));
const parseObject = (object) => parseProject(JSON.stringify(object));

test('opening rejects anything that is not a valid project, with an actionable message', () => {
  assert.throws(() => parseProject(''), /empty/);
  assert.throws(() => parseProject('   \n'), /empty/);
  assert.throws(() => parseProject('{not json'), /not valid JSON/);
  assert.throws(() => parseProject('[]'), /not an Idea Foundry project/);
  assert.throws(() => parseProject('null'), /not an Idea Foundry project/);
  assert.throws(() => parseObject({ ...base(), format: 'something-else' }), /not an Idea Foundry project/);
  assert.throws(() => parseObject({ ...base(), version: 'one' }), /no valid version/);
  assert.throws(() => parseObject({ ...base(), version: 0 }), /no valid version/);
  assert.throws(() => parseObject({ ...base(), version: 1.5 }), /no valid version/);
  assert.throws(() => parseObject({ ...base(), version: PROJECT_VERSION + 1 }), /newer Idea Foundry/);
  assert.throws(() => parseObject({ ...base(), document: undefined }), /no document/);
  assert.throws(() => parseObject({ ...base(), document: { features: {} } }), /list of steps/);
  assert.throws(() => parseObject({ ...base(), document: { features: [box('f1', { length: 'wide' })] } }), /Step 1 \(box\)/);
  assert.throws(() => parseObject({ ...base(), document: { features: [box('f1'), box('f1')] } }), /repeats the id/);
  assert.throws(() => parseObject({ ...base(), document: { features: [box('f1')], metadata: { assembly: { version: 2 } } } }), /component tree is invalid/);
  assert.throws(() => parseObject({ ...base(), document: { features: [box('f1')], timelinePosition: 9 } }), /timeline marker/);
  assert.throws(() => parseProject(undefined), /could not be read/);
});

test('a byte-order mark, a missing name and stray fields are tolerated; the name is sanitised', () => {
  const text = JSON.stringify({ ...base(), name: '  Multi\n line\tname  ', extra: { future: true } });
  const parsed = parseProject('\ufeff' + text);
  assert.equal(parsed.name, 'Multi line name');
  const noName = { ...base() }; delete noName.name;
  assert.equal(parseObject(noName).name, DEFAULT_PROJECT_NAME);
  assert.equal(parseObject({ ...base(), name: 'x'.repeat(500) }).name.length, 80);
});

test('file and project names are made portable', () => {
  assert.equal(projectFileName('Bracket'), 'Bracket.foundry.json');
  assert.equal(projectFileName('A/B\\C:D*E?F"G<H>I|J'), 'A-B-C-D-E-F-G-H-I-J.foundry.json');
  assert.equal(projectFileName('  ..hidden.  '), 'hidden.foundry.json');
  assert.equal(projectFileName(''), 'Untitled.foundry.json');
  assert.equal(projectFileName('CON'), 'Untitled.foundry.json');
  assert.equal(projectFileName('///'), 'Untitled.foundry.json');
  assert.equal(projectFileName('Bracket', '.3mf'), 'Bracket.3mf');
  assert.equal(projectFileName('日本語 モデル', '.3mf'), '日本語 モデル.3mf');
  assert.equal(projectNameFromFile('My Part.foundry.json'), 'My Part');
  assert.equal(projectNameFromFile('C:\\x\\My Part.JSON'), 'My Part');
  assert.equal(projectNameFromFile('thing.3mf'), 'thing');
  assert.equal(projectNameFromFile('.json'), DEFAULT_PROJECT_NAME);
  assert.equal(cleanProjectName('  a \u0000 b  '), 'a b');
  assert.equal(documentTitle('Part', true), 'Part*');
  assert.equal(documentTitle('', false), DEFAULT_PROJECT_NAME);
});

test('validateProjectDocument returns an independent copy', () => {
  const input = { features: [box('f1')], metadata: { a: { b: 1 } } };
  const out = validateProjectDocument(input);
  out.features[0].length = 99;
  out.metadata.a.b = 2;
  assert.equal(input.features[0].length, 20);
  assert.equal(input.metadata.a.b, 1);
});

test('a prepared save keeps its checked mesh, version and metadata while the picker is open', () => {
  const mesh = { id: 'f1', type: 'mesh', name: 'Scan', vertices: new Float64Array([0,0,0, 1,0,0, 0,1,0]), triangles: [0,1,2] };
  const input = { features: [mesh], metadata: { note: 'before' } };
  const writer = prepareProject(input);
  const first = writer.write('Part', NOW);
  mesh.vertices[3] = 0;
  input.features.length = 0;
  input.metadata.note = 'after';
  assert.equal(writer.write('Part', NOW), first);
  const a = parseProject(first), b = parseProject(first);
  assert.equal(a.metadata.note, 'before');
  assert.equal(a.features[0].vertices[3], 1);
  a.features[0].vertices[3] = 5;
  assert.equal(b.features[0].vertices[3], 1);
  assert.throws(() => parseProject(first.replace('[0,1,2]', '[0,1,9]')), /indexed/);
  assert.throws(() => parseProject(first.replace('[0,1,2]', '[0,1,1e999]')), /not finite/);
});
