// Inspect > Measure's command rules, driven through a stub DOM with a stand-in viewport and worker (inspect-ui.js): every session
// starts with the Faces, Edges and Vertices filter whatever an earlier one used; a preselected body or component never changes the
// filter (it is the first selection, and hovering still picks edges and faces); Browser body and component rows pick in any filter;
// a canvas pick after a preselected body measures the pair; the hint names what a click would pick; and edges of bodies that are not
// drawn (a hidden component) are never hovered. The real browser suite (inspect-browser.js) repeats these with real mouse input.
import assert from 'node:assert/strict';
import { test } from 'node:test';

// ---- A stub DOM: enough of an element for the panel to render into -------------------------------------------------------
function element(id = '') {
  const listeners = {};
  const attributes = {};
  const node = {
    id, hidden: false, disabled: false, checked: false, value: '', textContent: '', innerHTML: '', title: '', type: '', className: '',
    dataset: {}, style: {}, children: [], listeners, clientWidth: 800, clientHeight: 600, isConnected: true,
    addEventListener(type, fn) { (listeners[type] ??= []).push(fn); },
    fire(type, event = {}) { for (const fn of listeners[type] ?? []) fn(event); },
    setAttribute(name, value) { attributes[name] = String(value); }, getAttribute: (name) => attributes[name] ?? null,
    removeAttribute(name) { delete attributes[name]; }, toggleAttribute(name, on) { if (on) attributes[name] = ''; else delete attributes[name]; },
    replaceChildren(...items) { node.children = items; }, append(...items) { node.children.push(...items); }, prepend(...items) { node.children.unshift(...items); },
    insertAdjacentHTML() {}, querySelector: () => element(), querySelectorAll: () => [], contains: () => false, closest: () => null,
    focus() {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }), getClientRects: () => [1],
  };
  return node;
}
const elements = new Map();
globalThis.HTMLElement ??= class {};
globalThis.CSS ??= { escape: (text) => text };
globalThis.window ??= { addEventListener() {} };
globalThis.document = {
  activeElement: null, body: element('body'),
  querySelector: (selector) => { if (!elements.has(selector)) elements.set(selector, element(selector)); return elements.get(selector); },
  createElement: () => element(),
};
const { createInspectUI } = await import('../src/inspect-ui.js');
const $ = (selector) => globalThis.document.querySelector(selector);

// ---- The model: two solids `a` and `b` in the root, and `p1` of a linked part `lp` ("Dayton RS100-4") ------------------------------
const edgeRecord = (body, index) => ({ body, index, type: 'LINE', a: [0, 0, 0], m: [5, 0, 0], b: [10, 0, 0], points: [0, 0, 0, 10, 0, 0] });
const topology = {
  bodies: ['a', 'b', 'p1'], owners: [], profiles: [],
  edges: [edgeRecord('a', 0), edgeRecord('b', 3), edgeRecord('p1', 7)],
  vertices: [{ body: 'a', index: 0, point: [0, 0, 0] }],
};
const face = (body, index) => ({ body, index, start: 0, count: 2, center: [1, 2, 3] });
const allBodies = ['a', 'b', 'p1'].map((id) => ({ id }));
const COMPONENTS = { lp: { id: 'lp', name: 'Dayton RS100-4', bodies: ['p1'] }, root: { id: 'root', name: 'Root', bodies: ['a', 'b'] } };

function harness({ drawn = allBodies } = {}) {
  const state = { features: [], mesh: { bodies: drawn, faces: drawn.map(({ id }) => face(id, 0)) } };
  const requests = [];
  let under = {}; // what the stand-in viewport reports under the pointer: { edge, face, body }
  const viewport = {
    analysisPoints: () => [], project: () => ({ x: 10, y: 10, visible: true }), setInspectHighlight() {},
    pickInspectPoint: () => null, pickDepth: () => null, ray: () => ({ origin: [0, 0, 100], direction: [0, 0, -1] }),
    // The real viewport only returns an edge from the list it is given: so does this one.
    pickInspectEdge: (records) => (under.edge ? records.find((record) => record.body === under.edge.body && record.index === under.edge.index) ?? null : null),
    pickFace: () => under.face ?? null, pickBody: () => under.body ?? under.face?.body ?? null,
  };
  const kernel = {
    inspect(document, request) {
      requests.push(request);
      if (request.op === 'topology') return Promise.resolve(structuredClone(topology));
      return Promise.resolve({ details: request.entities.map((entity) => ({ kind: entity.type === 'component' ? 'component' : entity.type, bodies: entity.bodies ?? [] })), distance: request.entities.length === 2 ? { value: 4, points: [[0, 0, 0], [4, 0, 0]], solutions: 1, inside: false } : null });
    },
  };
  let ui = null;
  const changed = () => { ui.sync(state, { unavailable: false }); ui.render(); };
  ui = createInspectUI({
    viewport, container: element('container'), kernel, getState: () => state, resolveDocument: () => [], changed, storage: null,
    bodyName: (s, id) => `Body${allBodies.findIndex((body) => body.id === id) + 1}`,
    components: { byId: (id) => COMPONENTS[id] ?? null, ownerOf: (body) => Object.values(COMPONENTS).find((item) => item.bodies.includes(body)) ?? null },
  });
  return {
    ui, requests,
    // Hover then click at a spot where the stand-in viewport reports `what`.
    move(what) { under = what; ui.pointerMove({ clientX: 50, clientY: 50, buttons: 0 }); },
    click(what) { this.move(what); ui.pointerDown({ clientX: 50, clientY: 50, button: 0, pointerId: 1 }); ui.pointerUp({ clientX: 50, clientY: 50, button: 0, pointerId: 1 }); },
  };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const chooseFilter = (value) => { $('#measure-mode').value = value; $('#measure-mode').fire('change'); };
const hint = () => $('#measure-hint').textContent;

test('a preselected body is the first selection and never switches the filter: hovering still picks edges', async () => {
  const h = harness();
  h.ui.start({ preselect: { bodies: ['a'] }, invoker: null });
  await settle();
  assert.equal(h.ui.mode, 'geometry', 'the filter stays Faces, Edges and Vertices');
  assert.equal($('#measure-mode').value, 'geometry', 'and the dropdown says so');
  assert.equal(hint().includes('could not be mapped'), false, 'nothing was left out, so there is no notice');
  h.move({ edge: { body: 'b', index: 3 }, face: face('b', 0) });
  assert.equal(hint(), 'Edge · Body2 · click to measure', 'the hint names what a click would pick: an edge beats the face it borders');
  h.click({ edge: { body: 'b', index: 3 }, face: face('b', 0) });
  await settle();
  const last = h.requests.at(-1);
  assert.equal(last.op, 'measure');
  assert.deepEqual(last.entities.map((entity) => entity.type), ['body', 'edge'], 'the preselected body and the picked edge are measured together');
  h.ui.close();
});

test('a filter chosen by hand lasts for that session only', async () => {
  const h = harness();
  h.ui.start({ invoker: null });
  await settle();
  chooseFilter('body');
  assert.equal(h.ui.mode, 'body');
  h.click({ edge: { body: 'a', index: 0 }, face: face('a', 0) });
  await settle();
  assert.deepEqual(h.requests.at(-1).entities, [{ type: 'body', body: 'a' }], 'Bodies picks the whole body under the pointer');
  h.ui.close();
  h.ui.start({ invoker: null });
  await settle();
  assert.equal(h.ui.mode, 'geometry', 'the next session starts with Faces, Edges and Vertices again');
  assert.equal($('#measure-mode').value, 'geometry');
  chooseFilter('component');
  h.ui.close();
  h.ui.start({ preselect: { bodies: ['a', 'b'] }, invoker: null });
  await settle();
  assert.equal(h.ui.mode, 'geometry', 'a preselection of two bodies does not bring Bodies back either');
  h.ui.close();
});

test('Browser body and component rows pick in every filter, with the canvas click\'s selection rules', async () => {
  for (const filter of ['geometry', 'body', 'component']) {
    const h = harness();
    h.ui.start({ invoker: null });
    await settle();
    chooseFilter(filter);
    assert.equal(h.ui.pickBody('a'), true, `${filter}: a body row is taken`);
    assert.equal(h.ui.pickComponent('lp'), true, `${filter}: a component (linked part) row is taken`);
    await settle();
    assert.deepEqual(h.requests.at(-1).entities, [{ type: 'body', body: 'a' }, { type: 'component', component: 'lp', bodies: ['p1'] }], `${filter}: body then component`);
    h.ui.pickComponent('lp'); // clicking a selected thing again removes it, as on the canvas
    await settle();
    assert.deepEqual(h.requests.at(-1).entities, [{ type: 'body', body: 'a' }]);
    assert.equal(h.ui.mode, filter, 'a row pick does not change the filter');
    h.ui.close();
  }
  const closed = harness();
  assert.equal(closed.ui.pickBody('a'), false, 'outside Measure a row does nothing here');
  assert.equal(closed.ui.pickComponent('lp'), false);
});

test('a linked part\'s body is hovered like any other and named with its component; hidden bodies are not hovered', async () => {
  const h = harness();
  h.ui.start({ invoker: null });
  await settle();
  h.move({ edge: { body: 'p1', index: 7 }, face: face('p1', 0) });
  assert.equal(hint(), 'Edge · Body3 (Dayton RS100-4) · click to measure');
  h.move({ face: face('p1', 0) });
  assert.equal(hint(), 'Face · Body3 (Dayton RS100-4) · click to measure');
  h.move({});
  assert.match(hint(), /^Click the vertex, edge, face/, 'the instruction comes back when the pointer leaves the model');
  h.ui.close();

  // The linked part's component is hidden: its body is not drawn, so its edges are not offered even if they project under the pointer.
  const hidden = harness({ drawn: allBodies.filter(({ id }) => id !== 'p1') });
  hidden.ui.start({ invoker: null });
  await settle();
  hidden.move({ edge: { body: 'p1', index: 7 } });
  assert.match(hint(), /^Click the vertex, edge, face/, 'nothing is hovered');
  assert.equal(hidden.ui.pickBody('p1'), true);
  assert.match(hint(), /hidden/, 'a hidden body\'s row says why it is not measured');
  hidden.ui.close();
});

test('a linked part selected in the Browser opens Measure as that one component', async () => {
  const h = harness();
  h.ui.start({ preselect: { bodies: ['p1'], components: [COMPONENTS.lp] }, invoker: null });
  await settle();
  assert.equal(h.ui.mode, 'geometry');
  assert.deepEqual(h.requests.at(-1).entities, [{ type: 'component', component: 'lp', bodies: ['p1'] }]);
  h.ui.close();
  const many = harness();
  many.ui.start({ preselect: { bodies: ['a', 'b', 'p1'] }, invoker: null });
  await settle();
  assert.equal(hint(), 'A measurement holds two selections, so 1 selected item was left out.', 'overflow is not called unmappable');
  many.ui.close();
});
