import { chromium } from 'playwright';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exerciseDrawings } from './drawing-browser.js';
import { exerciseDrawingDocuments, exerciseDrawingTiming } from './drawing-documents-browser.js';
import { exerciseDrawingExportBound, exerciseDrawingNotes } from './drawing-notes-browser.js';
import { exerciseDrawingMessages } from './drawing-messages-browser.js';
import { exerciseDrawingDimensions, exerciseDrawingEmptyViews, exerciseDrawingKeyway } from './drawing-dimensions-browser.js';
import { exerciseDrawingChoices } from './drawing-choices-browser.js';
import { browserModes } from './browser-modes.js';

// The Drawing workspace (docs/DRAWINGS.md): a sheet, a base view and two projected views placed with the pointer, the views following
// model changes, Undo inside a command, first angle, and PDF, SVG and DXF exports; then sheets saved and opened through a file, two
// document tabs, recovery after a reload, and the timing of ten views of a 40-body assembly with Stop; notes of what a sheet leaves out
// (a body gone, a failed step, the timeline rolled back) on screen and in every export; and an export of more views than the result
// cache keeps; and where the workspace's messages show (docs/MESSAGES.md); dimensions and notes placed, dragged, edited and following
// the model; the drawing decisions (PROJ in a pictorial view, the units line, Ø / R switched, Delete View) in first and third angle.
// In the development server and the production build. The timing numbers are printed (TIMING lines).
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', chromiumSandbox: true, headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
await mkdir('.cache', { recursive: true });
try {
  for (const mode of browserModes()) {
    const { createServer, preview } = await import('vite');
    const server = mode === 'development'
      ? await createServer({ optimizeDeps: { include: ['replicad', 'replicad-opencascadejs'] }, server: { host: '127.0.0.1', port: 0, hmr: false } })
      : await preview({ preview: { host: '127.0.0.1', port: 0 } });
    if (mode === 'development') await server.listen();
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, acceptDownloads: true });
    // Exports go through downloads, not the file system picker.
    await page.addInitScript(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; });
    const errors = [];
    const directory = await mkdtemp(join(tmpdir(), 'drawing-browser-'));
    page.on('pageerror', (error) => { errors.push(error.message); console.error('PAGE ERROR', error.stack); });
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    try {
      await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
      await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
      await exerciseDrawings(page, { shot: `.cache/drawing-${mode}.png` });
      if (errors.length) throw new Error(errors.join('\n'));
      console.log(`PASS ${mode}: a sheet, a base view and two aligned projected views; views follow a new body and Undo; Undo waits for a command panel; a new view never shows a deleted view's lines; first angle; PDF, SVG and DXF exports`);
      await exerciseDrawingDocuments(page, directory);
      if (errors.length) throw new Error(errors.join('\n'));
      console.log(`PASS ${mode}: sheets saved to a file and opened again; a second tab keeps its own sheets and results; recovery after a reload with a sheet open`);
      await exerciseDrawingTiming(page, directory, { report: (timing) => console.log(`TIMING ${mode}: ${JSON.stringify(timing)}`) });
      if (errors.length) throw new Error(errors.join('\n'));
      console.log(`PASS ${mode}: ten views of a 40-body assembly computed while the sheet is zoomed and panned; Stop in the middle, then Update Views`);
      await exerciseDrawingNotes(page, directory);
      if (errors.length) throw new Error(errors.join('\n'));
      console.log(`PASS ${mode}: notes on the sheet and in the PDF, SVG and DXF: a body gone from the model, a failed step, the timeline rolled back`);
      await exerciseDrawingMessages(page, directory);
      if (errors.length) throw new Error(errors.join('\n'));
      console.log(`PASS ${mode}: messages: a blocked drawing command in the status line, then in the open panel's line; a refused panel change; OK with nothing to change says nothing; the notice clear of an open panel; a failed export on the canvas notice until the next export works; a failed view; an out-of-date view refuses the export`);
      await exerciseDrawingDimensions(page, directory, { report: (timing) => console.log(`TIMING ${mode} dimensions: ${JSON.stringify(timing)}`) });
      if (errors.length) throw new Error(errors.join('\n'));
      console.log(`PASS ${mode}: dimensions and notes: each kind placed with the pointer, a note typed and edited, a dimension dragged, deleted and undone, the model made longer and the values following it, the exports; 200 dimensions redrawn while one is dragged, with no view computed`);
      await exerciseDrawingKeyway(page, directory);
      if (errors.length) throw new Error(errors.join('\n'));
      console.log(`PASS ${mode}: a shaft with a keyway along all of it is dimensioned Ø from its silhouette`);
      await exerciseDrawingEmptyViews(page, directory);
      if (errors.length) throw new Error(errors.join('\n'));
      console.log(`PASS ${mode}: views that draw no bodies (a body gone, only a mesh, the timeline at its start): their dimensions and leaders lost, drawn and exported, found again with the bodies; a click away from a note being typed keeps it and starts no other; a note typed when another tab is shown is kept in its own document`);
      // The drawing decisions in a fresh page: the exercises above leave many document tabs open, each with its own engines.
      await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
      await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
      for (const projection of ['first', 'third']) {
        await exerciseDrawingChoices(page, directory, { projection });
        if (errors.length) throw new Error(errors.join('\n'));
        console.log(`PASS ${mode}: drawing decisions in ${projection} angle: a distance in an isometric view marked PROJ on screen and in the SVG; the units line where the export writes it; Ø switched to R and back by Undo; Delete View saying it takes its dimension, one Undo bringing both back`);
      }
      // A page that keeps only two view results: an export of eight views still finds every one.
      await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/?drawing-results=2`);
      await page.waitForSelector('#status[data-state="ready"]', { timeout: 60000 });
      await exerciseDrawingExportBound(page, directory);
      if (errors.length) throw new Error(errors.join('\n'));
      console.log(`PASS ${mode}: with room for two view results, a PDF of two sheets of four views each has every view`);
    } catch (error) {
      await page.screenshot({ path: `.cache/drawing-${mode}-failure.png` }).catch(() => {});
      throw error;
    } finally {
      await page.close();
      await rm(directory, { recursive: true, force: true });
      if (mode === 'development') await server.close();
      else await new Promise((resolve, reject) => server.httpServer.close((error) => error ? reject(error) : resolve()));
    }
  }
} finally {
  await browser.close();
}
