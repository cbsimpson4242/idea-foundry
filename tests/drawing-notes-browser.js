import assert from 'node:assert/strict';
import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { armFileChooser } from './file-chooser.js';
import { allCurrent, download, palette, views } from './drawing-browser.js';

// What a sheet leaves out is on the sheet (docs/DRAWINGS.md): a view's note (bodies gone from the model) under the view and the
// sheet's own note (a step that failed, the timeline rolled back) at its top left, on screen and in the PDF, SVG and DXF; and an export
// of more views than the result cache keeps (`?drawing-results=2`), which still has every view.

const settled = (page, count) => page.waitForFunction((expected) => {
  const s = document.querySelector('#status');
  return s.dataset.state === 'ready' && s.dataset.tool === 'idle' && JSON.parse(s.dataset.features || '[]').length === expected;
}, count, { timeout: 240000 });
const openFile = async (page, path, count) => {
  await page.locator('#viewport').focus();
  await armFileChooser(page);
  const chooser = page.waitForEvent('filechooser');
  await page.keyboard.press('Control+o');
  await (await chooser).setFiles(path);
  await settled(page, count);
};
const openSheet = async (page, name) => {
  await page.locator('#browser-drawings .drawing-sheet-name', { hasText: name }).first().click();
  await page.waitForFunction(() => document.body.classList.contains('drawing-mode'));
};
const finish = async (page) => {
  await palette(page, 'Finish Drawing');
  await page.waitForFunction(() => !document.body.classList.contains('drawing-mode'));
};
// Every view of the open sheet computed, or with nothing to draw (`count` of them).
const drawn = (page, count) => page.waitForFunction((expected) => {
  const values = Object.values(JSON.parse(document.querySelector('#drawing-canvas')?.dataset.states || '{}'));
  return values.length === expected && values.every((state) => state === 'current' || state === 'empty');
}, count, { timeout: 120000 });
const sheetNotes = async (page) => JSON.parse(await page.locator('#drawing-canvas').getAttribute('data-sheet-notes') || '[]');
const viewNotes = async (page) => JSON.parse(await page.locator('#drawing-canvas').getAttribute('data-notes') || '{}');
const box = (id, name, u) => ({ id, name, type: 'box', operation: 'new', placement: { origin: 'XY' }, u, v: 0, length: 20, width: 20, height: 10 });
const title = { title: '', partNumber: '', material: '', scale: '', date: '2026-01-01', drawnBy: '' };
const sheet = (id, name, views) => ({ id, name, size: 'A3', orientation: 'landscape', projection: 'third', title, views });
const project = (name, features, sheets) => JSON.stringify({ format: 'idea-foundry-project', version: 20, name, document: { features, metadata: { drawings: { sheets } } } });

// Three boxes side by side (x 0..20, 30..50, 60..80) and, between the second and the third, an Extrude of a sketch that is gone (it
// fails). Front view of every visible body at 1:1; top view of "Left Box" and a body that is not in the model ("f9"); a right view of
// only a body that is not in the model ("f8"): nothing to draw, but its note.
export function notesProject() {
  const features = [box('f1', 'Left Box', 0), box('f2', 'Middle Box', 30),
    { id: 'f3', name: 'Broken Extrude', type: 'profile-extrude', sketch: 'f99', profiles: ['e1+e2+e3+e4'], operation: 'new', distance: 5 },
    box('f4', 'Right Box', 60)];
  return project('Notes', features, [sheet('s1', 'Notes', [
    { id: 'v1', kind: 'base', orientation: 'front', scale: 1, at: [120, 200], bodies: { mode: 'visible' }, hidden: 'dashed', tangent: 'off', centres: false },
    { id: 'v2', kind: 'base', orientation: 'top', scale: 1, at: [120, 90], bodies: { mode: 'bodies', ids: ['f1', 'f9'] }, hidden: 'dashed', tangent: 'off', centres: false },
    { id: 'v3', kind: 'base', orientation: 'right', scale: 1, at: [300, 200], bodies: { mode: 'bodies', ids: ['f8'] }, hidden: 'dashed', tangent: 'off', centres: false },
  ])]);
}
const exports = async (page) => {
  const pdf = (await download(page, 'Export PDF (All Sheets)')).bytes.toString('latin1');
  const svg = (await download(page, 'Export SVG (Open Sheet)')).bytes.toString('utf8');
  const dxf = (await download(page, 'Export DXF (Open Sheet)')).bytes.toString('utf8');
  return { pdf, svg, dxf };
};
// The texts on layer NOTES of a DXF.
const dxfNotes = (dxf) => [...dxf.matchAll(/\n0\nTEXT\n[\s\S]*?\n8\n([A-Z]+)\n[\s\S]*?\n1\n([^\n]*)\n/g)].filter((match) => match[1] === 'NOTES').map((match) => match[2]);
const svgNotes = (svg) => { const group = /<g id="notes"[^>]*>([\s\S]*?)<\/g>/.exec(svg); return group ? [...group[1].matchAll(/>([^<]*)<\/text>/g)].map((match) => match[1]) : []; };

export async function exerciseDrawingNotes(page, directory) {
  const file = join(directory, 'notes.foundry.json');
  await writeFile(file, notesProject());
  await openFile(page, file, 4);
  await openSheet(page, 'Notes');
  await drawn(page, 3);
  // On screen: the failed step at the top left of the sheet, the gone body under the top view.
  assert.deepEqual(await sheetNotes(page), ['Broken Extrude failed and is not shown.']);
  assert.match((await viewNotes(page)).v2 ?? '', /^Not in the model any more: f9$/);
  assert.match((await viewNotes(page)).v3 ?? '', /^Not in the model any more: f8$/, 'a view with every body gone says so on screen');
  assert.equal((await views(page)).v3.state, 'empty');
  assert.equal(await page.locator('#drawing-canvas .dw-sheet-note').first().textContent(), 'Broken Extrude failed and is not shown.');
  // The failed step's failure is said once, by the canvas notice over the sheet (docs/MESSAGES.md); the sheet's note is content, and
  // the status line repeats neither.
  await page.waitForFunction(() => { const n = document.querySelector('#canvas-notice'); return n && !n.hidden && n.dataset.kind === 'steps' && /Broken Extrude/.test(n.textContent); });
  assert.doesNotMatch(await page.locator('#status').textContent(), /Broken Extrude/);
  // Front view at 1:1: the three boxes, 80 mm.
  const first = await views(page);
  assert.ok(Math.abs(first.v1.lines.width - 80) < 0.01, JSON.stringify(first.v1.lines));

  // The same notes in every export.
  let out = await exports(page);
  assert.ok(out.pdf.includes('(Broken Extrude failed and is not shown.) Tj'), 'PDF: the sheet note');
  assert.ok(out.pdf.includes('(Not in the model any more: f9) Tj'), 'PDF: the view note');
  // The view whose every body is gone is in all three as its note (it has no lines).
  assert.ok(out.pdf.includes('(Not in the model any more: f8) Tj'), 'PDF: the note of the view with nothing to draw');
  const expected = ['Broken Extrude failed and is not shown.', 'Not in the model any more: f9', 'Not in the model any more: f8'];
  assert.deepEqual(svgNotes(out.svg), expected);
  assert.deepEqual(dxfNotes(out.dxf), expected);
  await page.waitForFunction(() => /Exported Notes as DXF .*· 3 notes on the drawing say what it leaves out/.test(document.querySelector('#status').textContent), null, { timeout: 30000 });

  // The timeline rolled back one step (Right Box not shown): the views draw that model, and the sheet says so.
  await finish(page);
  await page.locator('#timeline-back').click();
  await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready');
  await openSheet(page, 'Notes');
  const rolled = 'Drawn with the timeline rolled back to Broken Extrude: the step after it is not shown.';
  await page.waitForFunction((text) => JSON.parse(document.querySelector('#drawing-canvas').dataset.sheetNotes || '[]')[0] === text, rolled);
  await drawn(page, 3);
  assert.deepEqual(await sheetNotes(page), [rolled, 'Broken Extrude failed and is not shown.']);
  assert.ok(Math.abs((await views(page)).v1.lines.width - 50) < 0.01, 'the front view draws the two boxes before the marker');
  out = await exports(page);
  assert.ok(out.pdf.includes(`(${rolled}) Tj`), 'PDF: the rolled-back note');
  assert.deepEqual(svgNotes(out.svg).slice(0, 2), [rolled, 'Broken Extrude failed and is not shown.']);
  assert.deepEqual(dxfNotes(out.dxf).slice(0, 2), [rolled, 'Broken Extrude failed and is not shown.']);

  // Back to the end: the rolled-back line goes, the failed step's stays.
  await finish(page);
  await page.locator('#timeline-end').click();
  await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready');
  await openSheet(page, 'Notes');
  await page.waitForFunction(() => JSON.parse(document.querySelector('#drawing-canvas').dataset.sheetNotes || '[]').length === 1);
  await drawn(page, 3);
  assert.deepEqual(await sheetNotes(page), ['Broken Extrude failed and is not shown.']);
  assert.ok(Math.abs((await views(page)).v1.lines.width - 80) < 0.01);

  // Engine > Rebuild From Scratch: the drawing worker's bodies are let go (a new drawing worker starts) and the views, whose result
  // keys a rebuild does not change, are computed again from the rebuilt model instead of drawn from their earlier results.
  await finish(page);
  await page.evaluate(() => {
    const Original = window.Worker;
    window.__workersMade = 0;
    window.Worker = class extends Original { constructor(...args) { super(...args); window.__workersMade++; } };
    window.__rebuildStates = [];
    window.__rebuildWatch = new MutationObserver(() => window.__rebuildStates.push(document.querySelector('#drawing-canvas').dataset.states));
    window.__rebuildWatch.observe(document.querySelector('#drawing-canvas'), { attributes: true, attributeFilter: ['data-states'] });
  });
  await page.evaluate(() => document.querySelector('#rebuild-from-scratch').click());
  await page.waitForFunction(() => /Rebuilt from scratch/.test(document.querySelector('#status').textContent), null, { timeout: 240000 });
  await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready');
  await openSheet(page, 'Notes');
  await page.waitForFunction(() => window.__rebuildStates.some((states) => JSON.parse(states).v1 !== 'current'), null, { timeout: 60000 });
  await drawn(page, 3);
  const rebuilt = await page.evaluate(() => { window.__rebuildWatch.disconnect(); return { made: window.__workersMade, states: window.__rebuildStates }; });
  assert.ok(rebuilt.states.some((states) => JSON.parse(states).v1 !== 'current' && JSON.parse(states).v2 !== 'current'), `the views were computed again: ${rebuilt.states.slice(0, 4)}`);
  assert.ok(rebuilt.made >= 2, `a new engine and a new drawing worker (${rebuilt.made} workers made)`);
  assert.ok(Math.abs((await views(page)).v1.lines.width - 80) < 0.01, 'the same model, drawn again');

  // The timeline at the start: the front view of the visible bodies has none to draw. The screen and the export say the same.
  await finish(page);
  await page.locator('#timeline-start').click();
  await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready');
  await openSheet(page, 'Notes');
  await page.waitForFunction(() => document.querySelector('#drawing-canvas .dw-view[data-view="v1"]')?.dataset.state === 'empty');
  const empty = await page.evaluate(() => {
    const group = document.querySelector('#drawing-canvas .dw-view[data-view="v1"]');
    return { note: group.dataset.note, text: group.querySelector('.dw-note')?.firstChild?.textContent, label: group.querySelector('.dw-state')?.textContent ?? null };
  });
  assert.deepEqual(empty, { note: 'No bodies to draw', text: 'No bodies to draw', label: null }, 'on screen: the note under the view, no second label');
  out = await exports(page);
  assert.ok(out.pdf.includes('(No bodies to draw) Tj'), 'PDF: the same words');
  assert.ok(svgNotes(out.svg).includes('No bodies to draw'), 'SVG: the same words');
  assert.ok(dxfNotes(out.dxf).includes('No bodies to draw'), 'DXF: the same words');
  await finish(page);
  await page.locator('#timeline-end').click();
  await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'ready');
}

// Two sheets of four views each (eight different results) of two boxes, exported while the cache keeps only two (`page` was opened with
// `?drawing-results=2`): the PDF has both pages, every view drawn.
export function boundProject() {
  const features = [box('f1', 'Left Box', 0), { ...box('f2', 'Right Box', 30), height: 25 }];
  const look = { hidden: 'dashed', tangent: 'off', centres: false };
  const four = (n) => [
    { id: `v${n}`, kind: 'base', orientation: 'front', scale: 1, at: [100, 200], bodies: { mode: 'visible' }, ...look },
    { id: `v${n + 1}`, kind: 'projected', parent: `v${n}`, step: [1, 0], at: [200, 200], ...look },
    { id: `v${n + 2}`, kind: 'projected', parent: `v${n}`, step: [0, 1], at: [100, 100], ...look },
    { id: `v${n + 3}`, kind: 'projected', parent: `v${n}`, step: [1, 1], at: [250, 100], hidden: 'off', tangent: 'off', centres: false },
  ];
  // The second sheet looks from four other directions (a result is keyed by the direction and the bodies, not the scale or the
  // position), so the two sheets need eight different results.
  const second = ['back', 'bottom', 'left', 'iso-bottom-left'].map((orientation, i) => ({ id: `v${5 + i}`, kind: 'base', orientation, scale: 1, at: [100 + (i % 2) * 150, 200 - Math.floor(i / 2) * 100], bodies: { mode: 'visible' }, ...look }));
  return project('Bound', features, [sheet('s1', 'First', four(1)), sheet('s2', 'Second', second)]);
}
export async function exerciseDrawingExportBound(page, directory) {
  const file = join(directory, 'bound.foundry.json');
  await writeFile(file, boundProject());
  await openFile(page, file, 2);
  await openSheet(page, 'First');
  await allCurrent(page, 4);
  const pdf = (await download(page, 'Export PDF (All Sheets)')).bytes.toString('latin1');
  await page.waitForFunction(() => /Exported 2 sheets as PDF/.test(document.querySelector('#status').textContent), null, { timeout: 30000 });
  const pages = pdf.split(/\/Type \/Page\b/).length - 1;
  assert.equal(pages, 2, 'both sheets');
  // Every view is in: each page's content has the visible line work of four views (a box seen in four directions has at least 4
  // visible lines per view, so 16 a page at the least).
  const streams = [...pdf.matchAll(/stream\n([\s\S]*?)\nendstream/g)].map((match) => match[1]).filter((text) => / cm\n/.test(text));
  assert.equal(streams.length, 2);
  for (const content of streams) {
    const thick = content.split('\n').reduce((state, line) => {
      if (/ w \[/.test(line)) state.on = line.startsWith('0.5 w');
      else if (state.on && / S$/.test(line)) state.count++;
      return state;
    }, { on: false, count: 0 }).count;
    assert.ok(thick >= 16, `a page has every view's visible lines (${thick})`);
  }
  await finish(page);
}
