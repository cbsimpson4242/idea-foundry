# Feature reference

A detailed description of what each command does and how it behaves. See the [README](../README.md) for setup and the other files in `docs/` for design contracts of individual tools.

## Projects and export (File menu)

The **File** menu saves and reopens projects, exports printable meshes and exports exact STEP files
(`src/project-ui.js`, `src/project.js`, `src/threemf.js`, `src/stl-transfer.js`, `src/export-quality.js`, `src/export-mesh.js`,
`src/step-export*.js`).
Where the app is served with a project store (see *Projects in the project store* below), the store is every project's home and
files become import and export; everything in this list then works as described there. Without a store the File menu works with
local files exactly as follows:

- **New Project**, **Open Project…** (Ctrl+O), **Save Project** (Ctrl+S), **Save Project As…**
  (Ctrl+Shift+S) and **Rename Project…**. New and Open open the project in a tab of its own
  (see *Document tabs* below); Save, Save As, Rename and the exports act on the shown tab.
  **Ctrl+R** or **F5** reloads the app and brings every
  open project back, saved or not (see *Reload with Ctrl+R* below). A project is one versioned JSON file
  (`<name>.foundry.json`) holding the complete editable recipe: every timeline step with its
  parameters (sketches, extrudes, moves, patterns, construction planes, imported STL/STEP and
  library data), the component metadata and the timeline marker. Evaluated geometry is not
  stored in the file; the kernel rebuilds it on open, unless this computer still has the shapes
  of that exact document (see *Shapes kept on this computer* below). Files are validated before
  the editor is touched. While a long build runs, the status line counts the steps (see
  *Status line*).
- The document tab shows the project name with `*` while there are unsaved changes (Undo back
  to the saved state is clean again). An open command (a sketch being drawn, a feature being
  created or edited) is not in the file: Save says so, and the browser asks before leaving
  with unsaved changes or an open command.
- **Recovery copies.** Unsaved work is kept as a recovery copy in this browser's own storage
  (IndexedDB) on this PC, one per open document tab, written a second or two after each accepted
  change and every few seconds while a sketch is being drawn, and deleted when the project is
  saved or its tab is closed. After a crash,
  a reload or a closed browser tab, the next start offers each in a bar over the canvas (**Recover** /
  **Discard**; with several copies, **Next** and **Discard all**). Recover loads it through
  the same validation as Open Project, with an open sketch restored as a finished sketch step
  when it validates, and leaves the project unsaved. It opens in the shown tab while that is an
  untouched empty Untitled document, else in a new tab, so nothing open is ever replaced. A copy is not a substitute for saving:
  it does not follow you to another PC or browser, and clearing site data removes it (with a project store, the draft kept in the
  store does follow you; see *Projects in the project store*). If the
  browser refuses storage (private window, blocked site data, no room), the status line says
  once that recovery copies are off and everything else keeps working.
- **Reload with Ctrl+R.** Ctrl+R, Ctrl+Shift+R, F5 and Ctrl+F5 (Cmd on a Mac keyboard) are
  handled by the app, in any state: with a text field focused, a panel, menu or dialog open, or
  the geometry engine busy (`src/reload.js`, `src/recovery-ui.js`). They write the recovery copy
  of every open tab's newest accepted state at once, wait for the writes, and reload without the browser's
  "Reload site?" question; the new page opens the same tabs in the same order (empty Untitled tabs
  included) with the same tab shown, and restores each copy by itself, through the same load as
  **Recover** (all at once, each in its own engine, the shown tab first), and shows no offer bar for them. This is the quick way to pick up a newly installed
  version without losing the model. What comes back is exactly what Recover gives: every
  timeline step, the timeline marker, component metadata (hidden bodies, colours, appearances),
  the project name and the unsaved mark. A project that is saved in a file comes back too, still
  without the unsaved mark (its copy is written only for the reload and is not kept afterwards).
  An open sketch comes back as a finished sketch step;
  any other open command is dropped with its unaccepted input (the accepted model before it
  comes back). Undo history, the selection, hidden sketches and the camera do not come back (the
  view is fitted to the model), and neither does the file Save writes to: the first Save after a
  reload asks where to save, as for a project that was never saved. With a project store, a tab linked to a store project comes
  back linked to it (see *Projects in the project store*). A one-time note in this
  tab's session storage names the copy; it is removed before the restore starts, so a restore
  that fails, or a tab that dies on the way, leaves the copy in the ordinary offer bar, and a
  restore that fails says so in the canvas notice. When the copy cannot be written (recovery
  copies are off, the write fails, or it does not finish within two seconds) the keys reload
  like the browser's own reload: the browser asks first if there is unsaved work, and the next
  start only offers copies. A reload any other way (the browser's menu or button, a crash) keeps
  the ordinary behaviour: empty workspace and the offer bar.
- **Shapes kept on this computer** (`src/geometry-cache.js`). Opening a large project rebuilds
  every step, which can take minutes. So the geometry engine keeps the finished exact shapes of
  recent documents in this browser's storage (IndexedDB, separate from the recovery copies):
  after Ctrl+R, after closing and reopening the app, or when the same unchanged project file is
  opened again in this browser, the model comes back in seconds instead of being rebuilt, and
  the status line says "Opened "Name" · 309 steps · shapes kept from last time" (or "Reloaded ·
  … · shapes kept from last time"). What comes back is exactly what a rebuild gives (the same
  bodies, faces, failed steps and messages); the engine then continues from those shapes, so an
  edit at the end of the timeline costs that step alone. Only a whole document is kept, never
  the intermediate states: editing an early step afterwards replays the steps from there, as
  after any open. Shapes are kept for a document whose rebuild took at least 3 seconds, written
  in the background once the engine has been idle for a second (a request that arrives first
  is never delayed by it; a Ctrl+R before the write finished simply rebuilds), for at most
  4 documents and 512 MB in all, the least recently used going first. They belong to one exact
  build of the engine: a new release of the app rebuilds each document once. Anything that does
  not check out when read (another format or engine build, a step that differs, a shape that
  does not read back, sizes that do not fit) is deleted and the project rebuilt. The development
  server keeps nothing. **Restart Geometry Engine** (command palette, and the status line's
  button after an engine failure) deletes all kept shapes; use it if a model ever looks wrong after a
  reopen. Without browser storage (a private window, no room) nothing is kept and everything
  else works as before.
- **Shapes shared through the project store** (`src/geometry-share.js`). With a project store,
  the shapes one computer has built for a store project **as saved** are also sent to the store,
  in the background (gzip-compressed: the 297-step benchmark's 21 MB of shapes travel as 3 MB),
  and every other computer that opens that project fetches them instead of rebuilding it: the
  benchmark opens in about 2 seconds instead of 11 (see [PROJECT_STORE.md](PROJECT_STORE.md),
  *Measured*). Only a saved state is sent (a tab unchanged since its save, or opened from the
  store), never unsaved changes, never while you are in a command, one at a time per project.
  While shapes download the status line says "Opening the project… fetching the shapes built on
  Workshop PC (1.2 of 3.1 MB)", naming the computer that sent them (its label); afterwards
  "Opened "Name" · save 12 · 297 steps · shapes from Workshop PC (save 12)", with the save they
  were built from. It applies to a tab bound to a store project or being opened from one (also a
  save opened as a copy, for the open itself); an unsaved document, a file and a linked part built
  in the background share nothing, and without a store nothing changes. Fetched shapes arrive
  whole and must match the store's checksum, then go into this browser's own kept shapes and are
  checked exactly like them before they are used (format, engine build, every step, counts, a
  fingerprint of their parts, shapes that read back). Nothing a computer finds is sent to the store:
  shapes that fail a check here, or that crash the engine while it reads them (or whose read is
  interrupted twice in a row by a reload or a closed tab, or stopped twice in a row with Stop), are
  skipped by this browser only, until the next release (two releases open in one browser keep their
  own record), and the project is rebuilt; every other computer still uses them. Stopping the engine
  once while it reads them, or closing the document, is not held against them, and neither is
  anything after they are read (replaying the remaining steps, meshing, waiting for fonts). Either way nothing
  more is fetched for that project in that page. A transfer that fails or arrives damaged changes
  nothing (it is tried again the next time the document is opened). The store is asked only while a
  project is opened, never by an edit (nor by an engine that replaces a crashed or stopped one); a store that does not answer within 5 seconds, a download that
  stalls for 15 seconds, or one so slow that fetching would take longer than building the steps did,
  is given up quietly and the project is rebuilt, with no error, and the store is asked again at the
  next opening. When the store had shapes that the opening did not use, the status line says so once
  with the opened document's step count, and why, and that Engine ▸ Rebuild From Scratch replaces
  them with this computer's build. A document with sketch text reads kept or shared shapes while
  its fonts load, and is built once they are there. A save sends at most one set of shapes (the saved state's, 256 MB at most, a seventh of its
  size typically), in the background after the save: it never delays Save or closing the tab. Shapes are only shared between computers on the same
  release of the app (the engine build is part of their key): after an update, the first computer
  to open a project builds it once and shares it again. Closing the tab stops its transfers. The
  store keeps at most 4 sets of shapes per project, 256 MB each, and 4 GB in all by default, the
  least recently used going first, as derived data that is never copied to the backup folder.
  Anyone who can write to the store could plant wrong shapes for a project without a new save; see
  *Trust* in [PROJECT_STORE.md](PROJECT_STORE.md), *Shared geometry cache entries*.
- **Rebuild From Scratch** (Engine menu, command palette) builds every step of the open document
  again on a fresh engine, without the shapes kept on this computer or shapes shared through the
  project store, and says "Rebuilt from scratch: every step was built again here." The model's
  history is unchanged. This computer's kept shapes of the document are replaced by the new build,
  nothing more is fetched from the store for that project in this page, and the new build replaces
  the store's shapes when the saved document's are sent (the only way shapes in the store are
  replaced from a computer). Drawing views are computed again from the rebuilt model (the drawing
  worker's copy of the bodies and the document's view results are let go). Use it when you doubt the
  shapes on screen.
- **Export 3MF…** writes every solid body in millimetres; **Export STL…** writes a binary STL
  of the selected bodies or the whole model, in a chosen unit. Both export the complete model
  (every step, whatever the timeline marker shows), reached from the File menu or the command
  palette (the ribbon can be hidden). In 3MF, a component's instances (Paste, Pattern ▸ Components)
  with the same colours as their definition share its mesh object, each placed by a build item's
  transform; an instance whose own mesh does not match that placement, or with another colour,
  keeps its own object, and the message counts both. STL writes every body's own triangles.
- **Export STEP…** writes the selected bodies or the whole model as a STEP file for other CAD programs and manufacturers: STEP
  AP242 in millimetres, written by OCCT from the exact solids in the geometry engine (never from a mesh, so there is no quality
  or unit to choose), on copies so nothing drawn or cached changes. Scope, hidden bodies, failed steps, the rolled-back timeline
  and the store's Exports work exactly as for Export STL, with the same check before saving; the status line shows the export
  and **Stop** ends it. **Kept:** one part (product) per body with its Browser name (a component's instances with the same colours
  are one part, named after the definition, placed once per instance in its own component), components as assemblies with their names
  (nested as in the Browser, empty ones left out) under a top product named after the project, body colours (the Appearance, or
  the component colour, as 3MF writes them) and face appearances as face colours. Joints and moves are already in the geometry,
  so every body is where the model has it. Surface bodies are written as the exact open surfaces they are. Names in any script
  (accents, CJK) are kept, written with STEP's `\X2\` escapes. **Not kept:** the
  timeline and its parameters, sketches, construction geometry, joints and their motion, physical materials, and mesh bodies:
  an imported STL that is not converted to a solid has no exact geometry, so it is left out by name (the check before saving
  lists it; Insert ▸ Convert Mesh to Solid first to include it). See [STEP_EXPORT.md](STEP_EXPORT.md).
- **Mesh quality.** Exports do not write the screen mesh: the kernel meshes the exact solids
  again for the file (`src/kernel.js` `exportBodies`, on a copy, so what is drawn and cached is
  untouched). Both export dialogs offer **Fine** (the default: 0.01 mm chord, 0.1 rad),
  **Standard** (0.05 mm, 0.15 rad) and **Draft, same as screen** (0.1 mm, 0.2 rad); the chord
  is the largest gap between the true surface and its triangles, so Fine keeps holes and
  bearing bores true to size. Bodies with modeled threads keep their finer mesh, imported
  meshes are written as they are. The last quality and the STL unit are remembered in this
  browser. Meshing a large model can take a few seconds; the status line says so and no
  command starts meanwhile. The result message gives the quality and the triangle count.
- **The check before saving.** When something about the file would surprise you, one dialog
  lists only what applies before anything is written: steps that failed and are left out
  (then Cancel is the default, so Enter does not export without them), hidden bodies in a
  whole-model export (choose all bodies or visible bodies only; an export of selected bodies
  is not affected), a rolled-back timeline (the file still has every step), and bodies that
  are not watertight. STL and 3MF weld and check each body the same way
  (`src/export-mesh.js`: open and non-manifold edges, degenerate triangles dropped and
  counted). Esc cancels. With nothing to report the export goes straight through.
- **Projects in the project store.** See the next section.

## Projects in the project store

When the app is served with a project store (`deploy/serve.py --store`, see [PROJECT_STORE.md](PROJECT_STORE.md)), every project
lives in the store and every computer that opens the app's address sees the same projects, as in Autodesk Fusion's data panel
(`src/store-ui.js`, `src/store-panel.js`, `src/store-client.js`, `src/store-model.js`, `src/store-drafts.js`). The app looks for the
store when it starts, without holding anything up. When the server says there is no store, the app behaves exactly as described
above. When a store should be there but does not answer (it is restarting, or slower than usual), or an address where this browser
has seen a store before answers anything but the store, the app keeps the store's File menu, says that the store cannot be reached,
keeps every tab linked to its project, asks again in the background, and works with the store again the moment it answers. The store
copies everything to a second folder by itself (the backup copy); the app only talks to the store.

- **Save** (Ctrl+S) sends the document as a new numbered save of its project. Every save is kept. A document that is not in the store
  yet (a new design, or one opened from a file) asks for its name the first time and becomes a new project. The very first save from a
  browser also asks for this computer's name ("Desk PC", "Laptop"): every save says which computer made it. It is kept in this browser
  and can be changed in the Projects panel. **Save As…** (Ctrl+Shift+S) makes a new project from the document and the tab works on
  that one from then on; the old project stays as it was last saved. **Rename Project…** renames the project in the store, for every
  computer (earlier saves keep the name they had).
- **A save conflict.** When the project was saved again elsewhere since this tab opened or last saved it, Save says so (the newer
  save's number, the computer and when) and offers: *save mine as the newest* (it becomes the next save; the other save and every
  earlier one are kept), *save mine as a new project*, *open the newer save in another tab*, or *cancel*. Nothing is written until
  you choose. A newer save that is this tab's own (a save that was cancelled, timed out or cut off by a reload after it was sent, and
  was kept after all) is recognised by its content and simply becomes the tab's save, without a question. Questions are asked one at a
  time, and each names the project it is about: two saves that meet a conflict at once ask one after the other.
- **File ▸ Open Project…** (Ctrl+O) opens the **Projects panel**: every project with when and on which computer it was last saved
  (relative and exact time), its size, its number of saves and whether the backup copy is current. Type to filter (by name or
  computer), sort by last saved or name, use the arrow keys and Enter to open, Esc to close. A project that is already open shows its
  tab. The selected project can be renamed, duplicated (a new project whose first save is its newest save) or deleted: a deleted
  project moves to the store's Deleted Projects with every save and export, nothing is destroyed, and the **Deleted** view restores
  it. **Earlier saves** lists every save (number, time, computer, note, size): *open as a copy* opens one in a new tab as
  "<name> (save N)", not linked to the project; *make this the newest* saves that content again as the newest save after asking,
  keeping every save. A save the store found and kept when it started (see *Start-up* in [PROJECT_STORE.md](PROJECT_STORE.md)) is labelled
  *recovered*. **Import Files…** (also **File ▸ Import Files into the Store…**) brings several `.foundry.json` files in at
  once, each checked like Open and reported one by one: this is how existing project files come in. The foot of the panel says
  whether the store is reachable, how the backup copy is doing (current, changes waiting, the backup folder cannot be reached, not
  working) and when the store's disk is low, how many problems the store has reported, with **Show problems** to read them as a
  plain list (damaged saves, files set aside, the backup copy...; harmless ones grouped per project with how many there are), says
  so plainly when the store could not put its status together, and shows this computer's name with **Change…**. A project the
  store reports a problem with shows a warning with the store's words on its row and in its details. A project the store is
  holding until its service restarts says so; it cannot be opened or saved until then, but its saves are listed by number and
  each still opens as a copy. The panel follows changes made on other computers while it is open.
- **Files are import and export.** **Open from File…** opens a `.foundry.json` file in a new tab; it is not in the store until you
  save it, and then it becomes a new project. **Save a Copy to File…** writes the project to a file on this computer; the document
  itself is not changed (it stays unsaved if it was). This always works, also when the store cannot be reached.
- **Each document's save state** is one short line next to the tabs (and in the tab's tooltip): *Unsaved changes*, *Saving…*,
  *Saved*, *Saved · backup copy pending* (the store has the save; its backup copy is not made yet), *Saved · backup copy not
  working* (the store's copying has stopped; the save is safe in the store), *Saved · a newer save N exists*, *Not in the store
  yet*, *Store unreachable · changes are kept in this browser*, *Saved · the store is unreachable right now*, *Save not confirmed ·
  changes are kept in this browser*, *The save may not have been kept · checking with the store* (a save cancelled or timed out
  after it was sent: the store is asked whether it has it, and the tab is linked to that save if it does), or *Not loaded yet · the
  store is unreachable* (a tab back from a reload while the store was away; it loads by itself when the store is back). Long saves
  and opens show their progress beside the status line with **Cancel**; Cancel works at once, also while a save is being prepared.
  Changes made while a save is on its way stay unsaved (the save is what was sent), and Rename waits until the save is done.
- **Other computers.** While a project is open, a newer save of it made elsewhere marks its tab and shows a quiet notice over the
  canvas with **Open the newer save** (in place when the tab has no unsaved changes, in a new tab when it has). A rename made
  elsewhere renames the tab. A project deleted elsewhere is said so, and its tab keeps the work as unsaved changes (Save puts it in
  the store as a new project). Following stops while the page has been hidden for a minute and starts again when it is shown.
- **Unsaved work on another computer.** A few seconds after you stop changing a document (longer for a large project or a slow
  connection, never while a command is being dragged, and never in the way of a save), its unsaved state is also kept in the store as
  a draft, so a crash on one computer does not trap the work there. When a project is opened and the store has unsaved work of it from
  another session edited from its latest save, the app says whose and when and offers *open the unsaved work*, *open the last save*
  or *discard the unsaved work*. Unsaved work edited from an older save (another computer saved again later) is never offered in
  place of the newer save: the Projects panel lists it under the project, saying whose it is, when, and which save it was edited
  from, with *open as a copy* (a tab of its own, not linked to the project) and *discard*. Discarding unsaved work always asks first,
  naming the computer and the time, with Cancel as the default. Unsaved work of designs that were never saved is listed in the
  Projects panel under **Unsaved work**, to open or discard. A save removes its own draft; closing a tab with **Don't Save** removes it
  too; closing the browser keeps it, on purpose. The recovery copies in this browser are kept exactly as before, and work recovered
  from them after a crash (**Recover** in the bar over the canvas) is linked to its store project again and keeps its draft.
- **Exports.** For a project in the store, **Export STL…**, **Export 3MF…** and **Export STEP…** save the file into the project's Exports in the store
  by default (a file of the same name is replaced), or to a file on this computer as before; the result says where it went, and
  the Projects panel lists a project's exports with download links. A document that is not in the store exports to a file, with a
  hint that saving it first keeps its exports with it. **Cancel** on an export into the store cancels it: nothing is written to a file
  instead.
- **Failures lose nothing.** A store that cannot be reached, answers with an error, is full or too slow is said in plain words; the
  document stays unsaved, its recovery copy stays, and **Save a Copy to File…** still works. Save again once the store is back.
  When the store could not confirm that a save was kept (its disk did not confirm it), the app says so, keeps the document unsaved
  and suggests **Save a Copy to File…**; the store then holds that project until its service is restarted, and the next save after
  the restart may meet the kept save as a conflict. A save whose file in the store is damaged does not open: the app says so and
  shows that project's earlier saves in the Projects panel.
- **Reload** (Ctrl+R / F5) brings tabs back linked to their store projects: one with unsaved work from its recovery copy, one without
  from its save in the store. A project the store says is gone then comes back as unsaved work (or, when it had nothing unsaved, as
  an empty tab), and the status line says why. When the store cannot be reached at that moment, every tab keeps its link: one with
  unsaved work has it back from its copy (the store's answer to its next save is the check), and one without waits, saying it could
  not be loaded yet, and loads by itself when the store answers. Meanwhile Save says plainly that the store cannot be reached and
  offers **Save a Copy to File…**, and Open Project offers **Open from File…**; neither ever saves or opens a file by itself. Nothing
  that arrives after a wait (a reload's restore, an open, the newer save) replaces a tab that was changed meanwhile: it opens in a
  new tab instead.

For developers: `IDEA_FOUNDRY_STORE=http://127.0.0.1:<port> npm run dev` makes the Vite dev (and preview) server forward
`/api/store/` to a store started with `python3 deploy/store.py --data <folder> --port <port>`; without the variable nothing is
forwarded and the app finds no store. `npm run test:browser:project-store` (`tests/project-store-browser-runner.js`) starts
`store.py` on a free port with temp folders and a mirror folder that does not exist yet (it is created later with its
`.idea-foundry-mirror` marker; `tests/store-helpers.js` passes `--mirror-same-device`), serves the production build through
`serve.py --store` (production mode) or the dev server's proxy (development mode), and drives two browser contexts as two
computers; `tests/store-app-helpers.js` has the start-up code. It also covers what a slow, failing or absent store must never do
(a reload while it is down, a save cut off after it was sent, two conflicts at once, a busy or silent worker, a feed reset whose
re-sync fails, a bare 404 from a proxy), more computers each in a browser context of its own, and first the app without a store
(`serve.py` without `--store`, or the plain dev server), whose status answer may be 404 or 200 `{"store": false}`: nothing waits
for it at start-up and Ctrl+S / Ctrl+O take the file paths. Test seams exist only for it: `window.__foundryStoreTest.beforeLoad`
(awaited just before a downloaded project is loaded into its tab), `.offloadTimeout` (the worker's answer timeout, in ms) and
`.silentWorker` (workers that never answer).
`tests/store-client.test.js` runs the client against a real `store.py`, `tests/project-offload.test.js` the worker rules (a save's
own worker, Cancel, the timeout), `tests/dialog-queue.test.js` the one-question-at-a-time rule, and `tests/store-model.test.js`
covers the pure rules.

## Document tabs (several projects at once)

Several projects can be open at once, one per tab in the app bar, the way Autodesk Fusion's document tabs work
(`src/documents.js` has the tab order and its rules, `src/document-tabs.js` draws the strip, `src/project-ui.js` drives it and
`src/open-documents.js` keeps the documents). Each tab shows a document icon, the project name and `*` while it has unsaved changes; the
shown tab joins the ribbon below it. **+** after the last tab, or **File ▸ New Project**, opens an empty Untitled design in a
new tab; **File ▸ Open Project…** opens the file in a new tab, except that an untouched empty Untitled tab is used instead, and a
file that is already open (the same file, as the browser's file handles tell) shows its tab rather than a second copy. Click a
tab to show it, middle-click or its **×** (always on the shown tab, on hover on the others) to close it, drag it along the strip
to reorder, double-click the shown tab to rename it. Long names are cut short and tabs shrink before the strip scrolls. Closing a
tab with unsaved changes asks **Save / Don't Save / Cancel**; closing the last tab leaves a fresh Untitled one. With a project store, File ▸ Open
Project opens the Projects panel, and a project that is already open (the same store project) shows its tab. **Next
Document** (Ctrl+Tab) and **Previous Document** (Ctrl+Shift+Tab) are in the File menu and the command palette, so they work
with the ribbon hidden and can be given a key of their own; Chromium usually keeps Ctrl+Tab for its own tabs, and the app does
not fight that. **Close Document** is there too. Every document has its own editor (Undo/Redo history, timeline marker), file and
saved state, camera, hidden construction geometry and sketches, and expanded Browser nodes; body and component visibility are
part of the document anyway. Each also has its own geometry engine, kept warm while its tab is not shown, so switching never
rebuilds the model: a large assembly that takes minutes to build appears at once. A tab that is not shown never draws: its
changes and its engine's reports only update its tab (an Open can finish in the background), and its engine's crash restart is
handled as for the shown one and reported when you return to it. The selection, hover, the open command panel and the
temporary analyses (Section Analysis, Measure, Interference…) belong to the session: switching tabs first accepts the open
command or sketch, as starting another command does (an input that cannot be applied keeps you on the tab and the status line
says why), then clears the selection and closes the analyses. Each document keeps its own file failures: they show over its
own tab, and one that happens while another tab is shown is named there until the next tab switch (after that tab's own failure,
if it shows one; Dismiss there ends only the announcement); switching tabs, an edit or an Undo does not clear them; a failed save
lasts until a save of that document works, a file is opened into its untouched tab, Dismiss over its own tab, or its tab closing,
and a closed tab's failures go with it; a save that fails after its tab closed is said once, naming the file (docs/MESSAGES.md). Each
open tab costs the memory of one geometry engine.

## Inspect > Measure

Open **Inspect > Measure**, the Measure ribbon button, or press **I**. Select vertices, edges,
faces, bodies or finished sketch geometry to inspect dimensions and exact geometry properties.
Two selections show their minimum distance and supported angles; circular selections also show
centre and maximum distances where supported. Hover a result to highlight it, or click it to copy.
The panel remembers precision and secondary display units. Measure never adds a modeling-history
step, and closing it restores the editor selection.

**During a primitive edit.** While a Box, Cylinder, Sphere, Torus or Coil is being created or a step of one is
reopened, the Measure button, Inspect > Measure and **I** (outside a field) open Measure on top of the edit. The edit
is paused, never applied or cancelled: its panel is inert, its handles are put away, Enter does nothing and no other
command starts. The panel's **Model** row says which model is measured, the edit's valid **preview** or the
**committed** model, and that model is the one drawn and picked; the preview can be chosen only while it is the
exact result of the current values (no error, no invalid text in a field, not still building). Esc, Close or the
Measure button return to the edit with its draft, typed text (valid or not), selection and focused field as they
were. Other commands keep Measure unavailable. Details and limits: [INSPECT.md](INSPECT.md).

The Inspect menu also provides **Section Analysis**, **Interference**, **Center of Mass**, **Curvature Comb**, **Curvature Map**, **Environment Map**, **Isocurve**, **Zebra**, **Draft Analysis**, **Accessibility Analysis**, **Minimum Radius Analysis** and **Design Advice**. Section, Center of Mass, surface analyses and manufacturing maps retain Browser items with visibility, Edit and Delete; Interference and Design Advice are transient. Design Advice takes its thresholds (wall thickness, variation, draft, knife-edge gap) from fields in its panel, prefilled with editable starting values and then with the last values used in this browser. A finished Design Advice review stays open during modeling and requires explicit Reanalyze after changes. Center of Mass is volume-weighted (uniform density, no mass) or, when chosen, mass-weighted by each body's physical-material density (a body with none is named and refused). These analyses run in their own worker, which takes the modeling engine's exact bodies instead of rebuilding the model. Opening a panel starts that preparation. While it waits, the panel says which of three steps it is on (start the engine, prepare the exact model, compute) and how far it has got. Offset, Angle, Flip and OK reuse the prepared model, and Cancel computation stops the work. Section cuts only the bodies that are shown. Each exact section cap is checked against the body's section curves; a body whose cap fails (a body that is not one sound solid) is never shown partly capped: its cut is filled from the displayed mesh, it is named in the panel and the status bar, and it is left out of the area (SOLID_ANALYSIS.md). See [INSPECT.md](INSPECT.md), [SURFACE_ANALYSIS.md](SURFACE_ANALYSIS.md) and [MANUFACTURING_ANALYSIS.md](MANUFACTURING_ANALYSIS.md) for controls, geometry contracts, display composition and limits.

## Components, imports, hardware and the local library

The Inspect catalog is complete (eighteen commands) with real prerequisites: Browser > **Components** (nested components, visibility, colors,
Move; **Shift+N** colors the canvas by component), **Insert** > Import Mesh (STL) / Import STEP / Generate Mesh Face
Groups (**Shift+F** colors face groups) / Custom Bolt, Nut and Washer / Component Library, contextual **Inspect > Validate Imported Body**,
**Fastener Stack Analysis** and **Find Similar Components** over a browser-local component library (IndexedDB; no cloud). Details, rules and
limits: [COMPONENT_INSPECT.md](COMPONENT_INSPECT.md).
Run the browser suites with `npm run test:browser:component-inspect` (set `CHROMIUM_PATH`; `INSPECT_DEV_ONLY=1` skips production, `COMPONENT_ONLY=library,step` picks suites).

**With the timeline.** Everything Inspect asks the kernel about (Measure picks, Section, Center of Mass, Interference, manufacturing and surface maps, library capture and search, STEP import, Validate) is about the model on screen: the steps before the marker that are not suppressed and could be built. A step rolled back, suppressed or broken is not pickable, measurable or captured, and retained analyses and Design Advice follow it: they go stale when their geometry leaves the model and recover by their original references when the marker returns or Undo brings the step back. Component metadata (ownership, colors, names, visibility) is part of the same global Undo/Redo history, restores the marker it was made at, and never retargets a later body onto a deleted step's component (feature ids are never reused). Inserting an STL, STEP, fastener or library component while rolled back puts one asset step and its new component at the marker in a single transaction and keeps the later steps. An asset's name is its identity: it can be renamed from the timeline, never cleared. Timeline tiles show one swatch per owning component. While an Inspect, component-library or asset command is running the timeline is locked like any other command. `npm run test:browser:timeline` runs these integration cases in both builds. Fillet and Chamfer rounds (one handle, or A and B for two sizes and elliptical fillets) are ordinary timeline steps: Inspect measures, sections and weighs the true blend, the outline drawn along its faces is display only (not pickable, not a model triangle, gone with the step), and the round handles are hidden while Inspect owns the pointer.

## Instances (Copy, Paste, Paste New, Make Independent)

Each placement follows edits to the original component. See [INSTANCES.md](INSTANCES.md) for the implementation,
*Pattern tools* for Pattern ▸ Components and *Inspect > Bill of Materials* for how placements are counted.
You can also pick a placement to edit its definition. STEP and 3MF export write each definition once, placed at every instance
(see *Export STEP…* and *Export 3MF…*). Inserting the same save of a linked part can reuse the first insertion (see *Linked parts*).

- **Copy / Paste.** Select a component (its Browser row, or bodies of it) and press **Ctrl+C**, then **Ctrl+V**: an *Instance* step
  places its bodies again, as a new component named `Bracket:2` (`Bracket:3`, … the first free name) beside the original, and Move
  starts on it, as Insert Part does: place it, or press Esc to leave it where it is. The step and the component are one Undo step.
  Pasting a copied instance places its definition again, from where the copied instance is. A component with sub-components, or
  with a mesh body, is refused with the reason (use Paste New). The component menu has Copy, Paste Instance and Paste New too.
- **Paste New** (**Ctrl+Shift+V**): an independent copy: Move with Create Copy starts on the copied component.
- **Edit one, edit all.** The original component is the *definition*. Every step that changes one of its bodies after the Instance
  step (a cut, a fillet, a Join into it, an edited earlier step) changes every instance, at its own place. Moving the definition
  moves only the definition; moving an instance (Move, Align, joints, rigid groups, dragging) moves only that instance, which keeps
  following its definition. Move with Create Copy and Paste New always make independent copies, including when the source is
  itself an instance.
- **Edits picked on an instance** (A2). Fillet, Chamfer, Shell, Thread, Offset Face and Delete Face take picks on an instance (edges,
  faces, the body or its Browser row, before or after the command starts) and store them on the definition: the pick is mapped to the
  definition's own face or edge through the instance's placement (moved, turned, and each body of a component of several bodies onto
  its own definition body), so every instance is changed. Before OK the panel says so: *Edits all 3 instances of Bracket* (every
  placement counted, the definition included; shown too when the edit is picked on the definition itself). The selection and the
  handles are then shown on the definition's face or edge; the exact preview shows every placement changed; OK is one Undo step, Esc
  changes nothing, and the step re-edits, replays and saves as an edit of the definition (no new file version). A pick whose face or
  edge cannot be matched exactly to the definition's is refused in the panel (*This edge on Bracket:2 could not be matched to the
  same edge of Bracket, its definition: pick it on Bracket, or use Make Independent first*), never moved onto another one. Draft,
  Split Face, Replace Face and Move Face read a direction, a tool or a motion in world coordinates, so they refuse faces of an
  instance (pick them on the definition, or Make Independent first); a pull direction or a tool face picked on an instance is
  refused the same way.
- **What may not change an instance.** Any other step that names an instance body to change it (Combine, a Pattern or Mirror of
  bodies, an Extrude or Hole into it, Scale, Press Pull, or a Fillet or face edit stored on the instance by hand) is refused: *Body
  f7:f1 is an instance: this step cannot change it. Edit the definition (every instance follows), or make the instance independent
  first.* A Join, Cut or Intersect never
  reaches an instance by itself (a cut placed only on an instance removes nothing). Sketches, construction geometry, Measure,
  Section, Interference, drawings and exports use an instance as any body.
- **Make Independent** (component menu of an instance): from this point of the timeline on the instance is an ordinary body,
  exactly what Move with Create Copy makes (its id and face names kept), and can be edited on its own. One step, one Undo.
- **Make Definition** (component menu of an instance): the instance takes over from its definition; every other instance follows it
  instead, and nothing moves. The former definition is then an ordinary body.
- **Deleting a definition.** Delete Component of a definition is refused while instances follow it; the dialog offers *Make
  Bracket:2 the definition and delete*, which does both in one Undo step. A step that removes a definition body (Remove, a
  Combine that consumes it) or splits it into several bodies fails at that step, naming the instances, until an instance is made the
  definition or the instances are made independent.
- **The Browser** marks an instance component (⧉, *Instance of Bracket*) and a definition (⧉ with the count, *Definition of 2
  instances*). Visibility, colour, name and grounding are each instance's own (ordinary component metadata).
- **Pattern ▸ Components** (A2). Pattern's Object Type **Components** repeats components as instances: each instance of the layout
  places the picked components' bodies again, as new components `Bracket:2`, `Bracket:3`, … that follow every edit of `Bracket`,
  exactly as pasted instances do (marks, moves, Make Independent, Make Definition, Paste New, Delete Component). See *Pattern tools*.
- **Files.** A project with an Instance, Make Independent or Make Definition step is file version 25, one with a Components pattern
  version 26; any other project is written as before. Copies, patterns and insertions in older files stay what they were: nothing is converted.
- **The engine.** An instance body is a real body: its definition's shape under the instance's placement (shared geometry when the
  placement only translates), with face names under the Instance step's prefix (`f7:copy#f1:end`) and its own id `f7:f1`. Step
  reuse treats every step after the first instance as reading every body, so it replays what a definition edit may reach.

## Inspect > Bill of Materials

**Inspect > Bill of Materials** opens a panel beside the canvas listing what the model at the timeline marker is made of, one row per
item: a component together with its instances (*Definition and 2 instances*), a linked part per save (*Linked part, save 3*, every
insertion of that save counted together), and each body outside components. Each row gives the quantity, the bodies per unit, the
physical material, the exact unit volume, the unit and total mass, the placements (component names) and notes. Independent copies
(Paste New, Move with Create Copy, Bodies pattern copies, Make Independent) are always their own rows, even with identical geometry;
sub-components are their own rows, never also counted in their parent's. Mass is the exact OCCT volume times the density of the
material Center of Mass uses; a body without a material, a surface or a mesh body gives its row no mass (the note says why), and the
total then says it is incomplete. The panel follows edits, Undo, Redo and the timeline marker while it is open, opens beside a
running command, and changes nothing in the document. It opens **docked** at the left of the canvas (a sheet along its bottom on a
narrow screen) with a compact list of quantity, name and mass; a row's name expands its details (type, material, volume, unit mass,
placements, notes). Drag its right edge, or focus it and use the arrow keys, Home and End, to resize it; **Full table** shows every
column over the canvas instead. Both are remembered in this browser. A redraw keeps the row at the top of the list and the focused
row by their identity, moving to the nearest row when one disappears. Pointing at or focusing a row highlights its visible bodies on
the canvas (hidden ones stay hidden). Missing physical materials are said once above the list, with **Assign material to N bodies…**
(and one per row), which selects the shown bodies without a material and opens **Modify ▸ Physical Material**, where choosing a
material assigns it as usual. **Copy CSV** copies it (every cell quoted and escaped, formula-like text neutralised). Rules and
limits: [BOM.md](BOM.md). Browser runner: `npm run test:browser:bom`.

## Linked parts (Insert Part, Get Latest, Save as Part)

With a project store (see *Projects in the project store*), any project can be put into another one as a **linked part**, the way
Autodesk Fusion's *Insert into Current Design* works, and a component can be saved out as a part of its own (`src/parts-ui.js`,
`src/part-model.js`, `src/part-geometry.js`). Every store project is insertable: saving a whole project as a part needs no command.

- **Insert ▸ Insert Part…** (also in the command palette, and *Insert into the open project* in a project's details in the Projects
  panel) shows the store's projects, without the open one. The chosen project's latest save comes in as **one** step in the timeline
  ("Bracket · Linked part, save 3") and one new component named after it (`Bracket`, then `Bracket (2)` …), holding its solids where its
  own origin puts them. The part's own history is never merged in. The Move command starts at once on the new component (Fusion's
  initial position step): place it, or press Esc to leave it at the origin; one Undo removes the move, the next the insert. The same
  part can be inserted any number of times.
- **The same save again is another placement** (docs/INSTANCES.md, A3). When the document already holds an insertion of the part at the
  save being inserted, the new one is not a second copy of the solids: it is an **instance** of that insertion (an *Instance* step and
  a new component, `Bracket (2)`, one Undo step), placed where a new insertion lands (the part's own origin) however the first one was
  moved or turned, and the Move then places it. It shares the insertion's solids, follows its updates and has its own colour,
  visibility, looks and material. Before anything changes, the placed bodies are compared exactly with the part's solids where a new
  insertion would be; only a match is kept. The insertion is not reused, and the new one gets its own copy as before (the message says
  why), when it is at another save, after the timeline marker or suppressed, when its bodies were changed in this project (cut, joined,
  edited, moved one by one) or no longer have the part's volumes and faces, when it was inserted from other solids or body names (an
  older document), or when the exact check or the build says no. The message says *another placement of Bracket* or *its own copy*.
  Placements show the chain mark (*placement of Bracket*), the insertion's tooltip and the Linked Parts list name them, and the bill of
  materials counts them with it.
- The part's solids at a save are built once and kept by the store beside that save. The first time they are needed the app builds
  them itself, in a hidden document with its own geometry engine (never a tab; progress shows and Cancel stops it), or takes them from
  a tab that has exactly that save open and built (that tab's analysis engine is let go again unless the tab is shown), and uploads
  them; after that they come straight from the store. When a project that other projects use (its *Used in* is not empty) is saved,
  its new save's solids are made in the background as soon as its tab is idle, so the next Get Latest is immediate. A part is its
  model at the end of its own timeline, wherever its marker was left when it was saved.
- Solids are kept only when every step of the part was rebuilt. When steps of the part fail, a dialog says how many and asks whether
  to insert (or update to) the incomplete part or cancel; **Cancel** is the default. An incomplete part is used for that one command
  only, its message says so, and it is never kept in the store, so the next request builds it again. A kept copy is used only when it
  says it was built whole from exactly the content the store lists for that save (the save's sha256); any other copy (an older format,
  built from other content, or with failed steps) is built again and replaced. Each solid of a part is one body: the app checks after
  every insert and update that the part's solids made exactly that many bodies, and undoes the step otherwise.
- A linked part shows a **chain mark** in the Browser (a chain icon, not the library's `lib` badge; with `!` in amber when a newer
  save exists, `x` when the part was deleted from the store, `?` when its source cannot be checked), with its state in words in the tooltip: *Uses save 3; save 5 is available*.
  **Linked Parts…** (Insert menu, palette, the Browser root's menu) lists every linked part of the document, its insertions and their
  state, with **Get Latest**, **Get All Latest**, **Use Save…** (any save of the part), **Open Part** and **Break Link…**. When a part
  the open document uses gets a newer save (in another tab here or on another computer) a quiet notice in that tab says so.
- **Get Latest** updates every insertion of the part in one Undo step. Each update is a step placed right after its insertion's own
  step, so everything later in the timeline (the placing Move, joints, patterns, sketches and features on its faces) is rebuilt on the
  new solids, as Fusion recomputes after Get Latest. Get Latest, Get All Latest and Use Save need the timeline marker at the end
  (every later step is rebuilt and checked); with the marker rolled back they say so and offer **Move Marker to End**. Steps that
  used faces or edges of the part may then fail (faces are found by their place and order): they are marked in the timeline and the
  canvas notice names them with **Edit** (as for any step that fails on a rebuild), and the update's message says how many and
  offers **Undo**, which restores the previous version (only while the update is still the document's latest step).
- Bodies are matched **by name**: each insertion remembers the names of the part's bodies it holds, and when the names are unique in
  the insertion and in the new save, every body keeps its place in the host (its joints, Moves, features, visibility and looks) even
  when the part lists its bodies in another order. Bodies left over on both sides (a renamed body), and every body when names are
  missing or repeated, are matched by position; the message then says exactly which bodies were matched by position (to check the
  features on them) and which are new (added to the component) or gone (removed). An insertion whose bodies were changed in the host
  (cut, joined, moved one by one) has no single placement to keep: it is named and left as it was, and the others are updated.
- **Placements follow.** Get Latest and Use Save update an insertion once; its placements (the same save inserted again, Paste of it,
  a Components pattern of it) follow where they are. Bodies that keep their place keep their ids. When the new save adds or removes
  bodies, every placement of the whole insertion is rewritten in the same Undo step to place the new set (its component gains or loses
  those bodies, with the part's looks). An insertion is not updated, its placements with it, and the message says why, when a
  placement cannot follow that way (a Components pattern, or a placement of only some of its bodies, while bodies are added or
  removed), when a placement of it was made independent (the update would change that copy too), or when one was made the
  definition (Make Definition). A placement that does not build after an update undoes the update.
- Looks: the appearance and material the part gives a body are replaced by the new save's; a look or material assigned to that body in
  the host since the insert (or the last update) is the host's and is kept.
- **Open Part** opens the part's own project in its tab (or shows that tab). **Break Link…** makes an insertion an ordinary component
  with an imported solid: it keeps the solid, not the part's history (Undo puts the link back). Its placements follow it and are
  unlinked with it, where they are (the dialog names them); Break Link on a placement acts on its insertion. **Make Independent** on a
  placement makes it an ordinary copy that no longer follows (and keeps the insertion from being updated until that copy is
  deleted).
- A project cannot be inserted into itself, and an insert that would make a loop through the parts' own parts (Frame uses Bracket uses
  Frame) is refused, naming the loop. Use Save checks the chosen save's own links, and the links of other open tabs count even before
  they are saved. A save the store recovered at start-up does not say what it uses: it may use anything, so a loop through it is
  refused until that project is saved again. A document that is not in the store yet can still insert parts; what it uses is
  recorded once it is saved to the store. The Projects panel shows each project's **Uses** and **Used in** (with the save each uses and whether it is
  behind), and deleting a project that others use says how many and which first: their copies keep working, but cannot be updated
  unless it is restored.
- **Save Component as Part…** (a component's Browser menu, the Insert menu, the palette) saves a component as a new store project and,
  by default, replaces the component with a link to it ("Replace this component with a link to the new part"; Fusion's *Save Copy As*
  leaves the original unlinked). When the component is **self-contained**, the new project gets its history: exactly the steps that make
  and edit its bodies (and the steps those depend on, from the timeline's own dependency rules), in their order and coordinates, with
  the user parameters they use and its looks and materials; it is rebuilt in a hidden document and compared exactly with the component
  before anything is saved. A component that depends on other components' geometry, holds sub-components, joints or bodies that are
  not plain solids, uses parameters of other steps, or does not rebuild to the same solid is saved as a **plain solid without history**,
  and the dialog says so, naming what it depends on, before anything is saved. When the rebuilt history does not give the same solid
  (a step of it fails on its own, for example), the dialog comes again as a solid without history. The whole command works on the
  document it started in, whichever tab is shown, and the document is checked again just before the project is created: if it
  changed, nothing is saved. Once the new project's body is on its way it is not stopped; if the store's answer is lost, the app asks
  the store whether it kept it before saying anything. The link step is checked like an update (it must build and make exactly the
  part's bodies; otherwise it is undone and the message says the part was saved but the component was not replaced). The new project
  does not open a tab; the message offers **Open Part**. One Undo removes the link (the new project stays in the store). The document
  is then changed, not saved.
- The **Component Library** (Insert ▸ Component Library) stays as it was: per browser, outside the store. The store is where parts
  shared between computers and projects live.
- A file with linked parts is project file version 14; older builds refuse it, and documents without links are written exactly as
  before. A file with a placement of a part holds an instance step and is version 25, as for any instance (no new version). Without a store none of these commands appear; a file with linked parts still opens with its solids, shows its parts as
  "source cannot be checked", and Break Link works.

**Limits.** Only the same save of a part already in the document is placed again; another save, or an insertion changed in this
project, gets its own copy (insertions of one part share the link and update together). Existing documents with several copies of
one save keep them. A turned placement still has its solids copied in the model (rotations are not shared, docs/INSTANCES.md C1);
the file holds one copy. The part's components are flattened into the one new component. Solids cross the link, not history. After
Save as Part the component's original steps stay in the host's timeline; its bodies come from the part from the link on (removing
those steps could break later ones). Faces and edges of a part are identified by place and order, so steps that used them may fail
after Get Latest; bodies are matched by name only when names are unique (else by position, said in the message). Insertions made by
an earlier build of this version did not record which looks came from the part: their next Get Latest gives every body the part's
looks. The store keeps a part's solids for its latest save and for every save a live project's latest save uses; other saves'
solids are pruned and built again when needed. Not built: Edit In Place, Derive, configurations, nested
placements (a part's own instances or sub-components are flattened), STEP export of one part placed several times, and carrying
history across on Break Link.

## Editing an imported STL

Import an STL, select its body in the Browser, and choose **Insert > Convert Mesh to Solid…**.
Check the solid preview and click **Convert**. The body keeps its name, placement and component;
conversion is one timeline step and Undo restores the mesh. The original mesh remains in the
project recipe. Conversion can also be reopened from its timeline tile.

Conversion detail can be set before building the solid: **Balanced** (0.05 mm estimated
error, 1,500 target triangles), **Faster editing** (0.2 mm, 500 target triangles),
**Preserve original**, or **Custom**. Choose settings, then **Preview**; changing a
setting invalidates the preview until you rebuild it. The report distinguishes source
triangles, retained triangles and actual solid faces, and shows estimated error,
volume change and conversion time. The target is a goal: the error limit or topology
may retain more triangles. The error is approximate, not a certified dimensional
bound, and small details may change. Preserve original retains the imported boundary.

The complete original mesh remains in the project recipe. Conversion settings are saved,
can be edited from the timeline and are undoable. Changing detail after adding face
edits can require selecting those faces again. Simplification checks closure, winding,
connected shell count and through-opening topology before exact solid validation;
it does not silently repair invalid meshes. Simplified modes may reduce a mesh over
20,000 source triangles into the supported exact-conversion budget.

The converted body uses the existing solid tools: add or cut geometry, extrude planar faces,
Split Body, Move and Combine. To lengthen a part without scaling the details at its ends:

1. Split at an origin or construction plane through the desired cross section.
2. Move one piece along the cut normal by the desired added length.
3. Select the other piece's cut face and Extrude that distance as **New Body**.
4. Combine the connecting body and both end pieces with **Join**, without keeping tools.

Select one face to extrude, including when other faces share its plane: each compartment floor
keeps its own exact face reference. The reference is saved with Extrude and Move Face; a stale
reference is refused and requires reselecting the face. The extrusion follows the cut profile, including holes. Choose a cut through a suitable region
of the part; a changing cross section needs a deliberately designed connection. Coplanar STL
triangles merge into single selectable faces, while curved surfaces remain faceted. Conversion
does not recover original sketches, dimensions or design history, or make a faceted cylinder
into an analytic cylinder. Existing solid-tool restrictions still apply.

Conversion requires a closed, consistently oriented manifold boundary forming one solid, with
at most 20,000 triangles. Nested closed shells can define cavities; disconnected parts must be
imported separately. Conversion checks exact solid validity, nearby face intersections, and material volume. Spatial bounds and supporting-plane
certificates exclude separated planar faces and valid shared boundaries before exact checks;
the conversion budget permits up to 20,000 ambiguous face pairs. Open, ambiguous or over-budget meshes are
refused without changing the accepted document. No holes are silently filled and no triangles
are automatically reduced. Project files preserve the import and conversion recipe; STL export
writes the evaluated modified geometry.

Validation: `npm test`, `npm run build`, then `npm run test:browser:mesh-solid` (Chromium at
`/usr/bin/chromium`). The dedicated browser runner exercises development and production builds.

## The Browser panel

The Browser on the left lists the document: the document row, then Origin, Analysis, Joints, Bodies, components, Canvases and
Decals, Sketches and Construction. (There is no Document Settings node: the app works in millimetres only.)

- **Origin** is a single row. Its eye shows or hides the origin (three amber plane patches, the red/green/blue axes and a point
  at world zero) in the model view; it has no rows under it. The origin planes are picked in the model view: a command that asks
  for a plane (Box and the other primitives, Create Sketch, construction planes, axes and points, Split, Face edits, Mirror,
  Section Analysis, Insert, ...) enlarges them and highlights the one under the pointer. With the eye off, the origin still
  appears while a command waits for a plane, and hides again when the plane is picked or the command ends. A click takes the
  nearest of a flat face and a plane patch under the pointer; a body sitting on the origin corner covers the patches, so **hold
  Shift** to put the origin (and construction) plane patches first and pick the plane through the body (Section Analysis already
  puts the patches first, and there Shift picks faces only). An XY / XZ / YZ plane seen edge-on cannot be clicked: orbit a
  little first. Origin visibility is a view setting, not saved in the project.
- **Origin size.** The origin keeps a constant size on screen, like the origin triad in other CAD tools: each plane patch is
  64 px along its edges (the axes 80 px), whatever the zoom and however large or small the model. 64 px is about the ViewCube's
  size: large enough to read the three planes and colours at a glance, small enough not to cover a small part near world zero.
  While a command waits for a plane the patches are larger and follow the zoom (15% of the camera distance, at least 6 mm and
  never smaller than the compact origin), so they stay easy to click. (canvas `data-origin-extent` gives the patch edge in mm,
  `data-origin-drawn` whether the origin is drawn now.)
- **Carets.** Folders that hold rows (Bodies, components and their Bodies, Analysis with saved analyses, Joints, Canvases,
  Decals, Construction, Sketches) have a chevron at their left: down when open, right when folded; click it (a 16 x 20 px target
  that lights up under the pointer) to fold or unfold the folder. Origin, an empty Analysis folder and the document row have
  none.

- **Width.** Drag the thin handle on its right edge to make it wider or narrower; the model view resizes as you drag and keeps
  its camera. It stays between 150 px and 640 px, and never leaves the model view less than 360 px. Double-click the handle to
  go back to the default (206 px, or 150 px in a window narrower than 900 px). With the handle focused (Tab), the arrow keys
  change the width by 10 px (Shift: 50 px), Home and End go to the narrowest and widest, and Enter resets it.
- **Hide and show.** The « button on the Browser's header hides it, and a slim BROWSER tab at the left edge brings it back at its
  last width. The command palette has **Hide Browser** / **Show Browser** too (no single-key shortcut).
- Both the width and whether the Browser is hidden are remembered on this computer (browser storage, not the project). Below a
  700 px window the Browser is not shown, as before.
- Names that do not fit end in an ellipsis and show in full in their tooltip; the checkboxes, eyes and buttons at the ends of
  rows always stay whole.
- **Sketches folder.** One checkbox on the Sketches row shows or hides every sketch at once: checked when all are shown,
  unchecked when none is, and a mixed mark when some are hidden (a click then shows them all). It follows the same rules as each
  sketch's own checkbox: visibility is kept for this session only, it is not an Undo step, opening a project shows every sketch
  again, and a sketch that is hidden drops its profile selection. A sketch you are editing stays shown. The caret folds the list
  away. The command palette has **Show All Sketches** and **Hide All Sketches**.

## Planar sketches and profile Extrude

**Create Sketch** (ribbon or Create menu) accepts an origin/construction plane or any planar face,
including tilted faces. Preselecting one planar face uses it immediately. The camera
faces the sketch square-on, with local X right and local Y up, in an **orthographic plan view**
(entering a new sketch or re-entering an existing one): bodies at any depth line up with the
sketch grid and the sketch geometry drawn over them, wherever the view is panned or zoomed, and
picking, snapping and dimension drags work on the plane exactly as before. As in every
orthographic view (the ViewCube faces too), a body standing out of the plane towards the eye
stays whole however far the view is zoomed in. Orbiting returns to perspective; the ViewCube face
square to the plane (for a sketch on a world plane) or re-entering the sketch brings the plan view
back. **Fit** in a sketch frames the model along the current view, so the plan view stays
(outside a sketch Fit returns to the Home direction). Finish/Cancel restores
the prior view. DESIGN stays unchanged; entering or reopening a sketch activates the
contextual **SKETCH** tab and top ribbon, laid out like Fusion's: **CREATE**, **MODIFY** and
**CONSTRAINTS** groups, each with its most used tools as buttons and the full list in a
drop-down menu (the same floating popups as the SOLID ribbon; the constraint buttons are icons
with tooltips, as in Fusion), then Delete / Draft Undo /
Redo and prominent **Finish Sketch** with reachable **Cancel Sketch**. Either exit restores
SOLID. The right panel contains options and properties only.

- **Create**: Line (chains), 2-Point / 3-Point / Center Rectangle, Center / 2-Point /
  3-Point Circle, 3-Point / Center Point / Tangent Arc, Circumscribed / Inscribed / Edge
  Polygon (3–64 sides), Center to Center / Overall / Center Point Slot, Ellipse, Fit Point
  Spline, Point, **Text** (see *Sketch Text*) and **Project** (P).
  A Center Point Arc sweeps the way the pointer travels (a typed sweep is signed); a
  Tangent Arc starts on the end of a line or arc and stays tangent to it.
- **Fit Point Spline**: click fit points (typed Local X/Y works too); Enter, a double-click or Esc
  ends it, clicking the first point again closes it. It is the C2 cubic spline through its fit
  points (chord-length parameter, natural ends unless an end tangent is set), made of exact cubic
  Bezier spans: the same curve is drawn, cut and built in OCCT (one Bezier edge per span piece), so
  profiles and extrusions are exact. Selected, it shows a handle per fit point (dragging one moves
  it the natural way) and a tangent handle at each end of an open spline. Fit points are ordinary
  sketch points: they take constraints and dimensions.
- **Project** (P): click a body edge, face (its outer and inner loops) or vertex. The projection is
  linked reference geometry (drawn purple, held fixed by the solver) that is found again in the
  bodies before the sketch whenever the model rebuilds, so it follows upstream edits and the
  sketch re-solves around it; a source that cannot be found any more is an error on the sketch in
  the timeline, never stale geometry. Straight edges project to lines (a point when seen end-on);
  circles, arcs and full ellipses project exactly to circles, arcs, ellipses, ellipse arcs or (seen
  edge-on) lines; other curves become fit-point splines through 25 samples. **Break link** (panel,
  with projected geometry selected) turns it into ordinary geometry. Projected geometry takes part
  in profiles and in constraints and dimensions. The edge / face is found again by position, then
  by its signature (curve or surface type and the normals of the plane faces at it), the nearest
  one when several share it; an ambiguous tie is refused as an error.
- **Modify**: Fillet and Chamfer (pick two curves or click their shared corner, or two
  crossing lines; typed radius / distances, live preview, Enter applies), Trim (hover shows
  the span that goes, up to the nearest intersections; a curve with none is deleted),
  Extend (a free end of a line or arc to the next curve), Break (split at the nearest
  intersections), Offset (click a curve to take its connected chain, move to the side and
  click or type the distance), Mirror (objects, then a mirror line), Move/Copy (objects,
  then base point and target, or typed ΔX/ΔY/Angle; Create copy keeps the original) and
  Sketch Pattern.
- Fusion's automatic relations are added and held: a polygon keeps its vertices on a construction
  circle with equal sides (so it stays regular), a slot keeps equal end arcs tangent to both sides,
  a centre rectangle keeps its centre at the midpoint of a construction diagonal, a fillet is
  tangent to both curves with a driving radius dimension, a tangent arc stays tangent to the
  curve it starts from, an offset keeps one editable distance dimension (lines parallel, arcs
  concentric, round joints tangent), and a mirrored copy is held symmetric to its source about
  the mirror line (points on the line stay on it). Sketches saved with the older constructions
  (polygon spokes, halved diagonals, parallel slot sides) open and solve exactly as before.
- Trim, Extend, Break, Fillet and Chamfer keep the sketch consistent: direction
  constraints stay on (and are copied to) every remaining piece of a line, a split arc
  keeps one circle through Equal, a circle trimmed to an arc keeps its size as a radius,
  and lengths, line equalities and relations on removed or moved points are removed and
  reported. Sketch pattern sources and copies cannot be modified.

- Click to draw, with live pointer previews. Enter a first point as exact Local X/Y if you like.
- **Typed sizes become dimensions** (Fusion's way; `src/sketch-typed.js`). Once a tool has its first point, value
  fields at the pointer show the live size(s) of the next click: a line its **Length** and **Angle** (degrees
  counter-clockwise from the sketch X axis), a 2-Point or Center Rectangle its **Width** and **Height**, a Center or
  2-Point Circle its **Diameter**, a polygon its **Radius** (inscribed) or **Apothem** (circumscribed) and Angle, a
  Center Point Arc its **Radius** and Start angle and then its Sweep, a Tangent Arc its **Radius** and Sweep, a
  3-Point Rectangle, Edge Polygon or slot its edge **Length** and **Angle** and then the **Height** / side / slot
  **Width**, an Ellipse **Radius 1** and Angle and then **Radius 2**. Type a digit, minus or point and it goes into
  the first field without clicking it (the numpad digits stay view keys); **Tab** moves to the next field (round
  to the first after the last). A typed value is locked: it holds while the pointer still steers the others, and for
  a width, height or length the pointer still picks the side. **Enter** or a click places the entity. Every value
  typed becomes a driving dimension on the new entity, exactly as the Sketch Dimension tool would add it (line and
  edge lengths, rectangle edges, circle diameter, arc / polygon radius, apothem as the centre-to-edge distance, slot
  width as its end diameter, ellipse radii); a typed angle of a whole quarter turn (0, 90, 180, 270) is a
  Horizontal or Vertical constraint instead, any other an angle dimension to the X axis. Values not typed get
  none, and a few only place the entity (a polygon's or ellipse's angle, an arc's start angle and sweep, an
  Overall or Center Point slot's length, an Edge Polygon's side). Numbers, expressions and parameters work as in
  the Dimension tool (`2*d1` keeps its expression, `fx:`). The panel's size fields show the same values; a value
  typed there places the click exactly, as Local X/Y does, but adds no dimension (and no inferred direction).
  **Esc** while typing clears what was typed first. Placing the entity with everything it brought is one draft
  Undo step; a typed dimension the sketch cannot take (it would over-constrain) is left out with a note.
- Esc ends what a tool is doing (a line chain, picks), a second
  Esc ends the tool (the Select tool is active), a third clears the selection. As in Fusion, Esc
  never leaves the sketch: after that it only says so in the status bar. Shortcuts: L Line, R Rectangle, C Circle, A Arc, S Select, T Trim,
  O Offset, M Move/Copy, D Sketch Dimension, P Project (Fusion's keys; Sketch Pattern is on the
  ribbon and in the Modify menu), X Normal/Construction of the selection, and **E**, which finishes the sketch
  and starts Extrude on it (with the profile picked when the sketch has exactly one closed profile; with several,
  Extrude opens empty with the sketch's profiles ready to pick) when nothing
  is half drawn and no field is being typed in (E is whatever key Extrude has been given, see *Custom keys*).
  Other keys are the sketch's too, except the view keys (numpad 1/3/7/0), the radial menu key (**`**), Space and
  Ctrl+K (the command palette) and Alt+Z (X-Ray): no other Solid shortcut starts a command from a sketch. The view
  keys and the radial menu key work during Pattern too.
- Live on-canvas controls appear on the shape being drawn (handles; its sizes are the typed fields above) and on
  placed/selected/reopened geometry: circle center and rim, rectangle corners/edges with Width/Height,
  line endpoints/Length, and arc center/endpoints/radius/curvature. Circle movement
  preserves radius; resizing preserves center. Rectangles remain rectangular. A circle or arc Tangent to a line keeps
  its side of the line while its handles are dragged (see Tangent below).
  Type into a canvas size field and press Enter to resize, **not** finish the sketch.
  Existing driving dimensions can be intentionally edited there; incompatible handle
  drags are explicitly locked/refused rather than silently breaking constraints.
  Each drag is one draft Undo step. Escape during a drag restores the press state.
  Handles retain screen-size hit areas; crowded controls are offset with leaders to
  stay clear of panels, dimensions and each other, including compact/tilted views.
- A new or dragged point snaps to what is within 9 px of the pointer, and a marker names the snap before the click:
  an existing **Point**, an **Intersection** of two curves, the **Midpoint** of a line or arc, or a circle's
  **Quadrant** (a centre is a point already); a new point with none of those near lands **On curve** on the nearest
  line, circle or arc. Otherwise it snaps to the plane grid.
- **Inferred constraints** (`src/sketch-infer.js`): the point a click places keeps what it snapped to: a Midpoint
  constraint on a midpoint, a point-on-curve Coincident on a curve or a quadrant, one on each curve at an
  intersection (on an existing point it is that point, as before). A line, and the first edge of a 3-Point
  Rectangle, Edge Polygon or slot, within **3°** of horizontal or vertical snaps onto it and gets Horizontal or
  Vertical; a line chained from a slanted line within 3° of perpendicular to it snaps perpendicular and gets
  Perpendicular. **Tangent** is inferred too, and the click is moved so the new curve is exactly tangent (nothing is left
  for the solver to move):
  - a line started on the end of an arc, or on a circle or arc (On curve or a quadrant), within 3° of the curve's tangent
    there snaps onto that tangent and gets Tangent to the arc or circle: on a circle or an arc's middle either way along it,
    on an arc's end only the way the arc left it (a smooth join);
  - a line whose end snaps On curve (or to a quadrant) on a circle or arc, within 3° of tangent to it there, ends on the
    exact touch point and gets Tangent as well as the point-on-curve it already gets; a line that merely passes near a
    circle or arc in free space, its end not on it, infers nothing;
  - a Center Circle's rim point, a 2-Point Circle's second point and a Center Point Arc's start that snap On curve (or to
    a quadrant) on a line, circle or arc, within 3° of tangent there, move to the exact touch point (the foot of the
    perpendicular from the centre, or the point on the line of centres) and get Tangent (inside or outside, as drawn; the
    arc's start also keeps its point-on-curve);
  - a 3-Point Arc started on the end of a line or arc, or On curve on a line, circle or arc, whose tangent at its start is
    within 3° of that curve's: its end moves onto the circle tangent there through its middle click, and it gets Tangent;
  - a click that cannot move (snapped to an existing point, such as a 3-Point Arc ending on a line end or a Center Point
    Arc starting on one) gets Tangent only where it already holds exactly. For a Center Point Arc the final sweep decides whether the start is smooth. The Tangent Arc tool keeps its own Tangent.
  - a **cusp is never inferred**: a line, 3-Point Arc or Center Point Arc that leaves the end of a line or arc back along it (doubling back
    over it, the tangent direction reversed), or a line that arrives at such an end from the way the curve went, meets it
    in a sharp point, not a smooth join, so no Tangent is inferred there (Horizontal or Vertical still are). A Tangent added
    there with the Tangent tool is kept and solved as before, and sketches saved with one open unchanged
    (`src/sketch-infer.js` smooth, `tests/sketch-infer-tangent.test.js`, `tests/sketch-tangent-held.test.js`).
  When several inferences are within 3° at once, Horizontal and Vertical still beat Perpendicular; otherwise the one the
  pointer is closer to (in degrees) wins and places the point (a tie goes to Horizontal / Vertical, then Perpendicular),
  and any other is kept as well only when it holds exactly there (a line leaving the top of an arc can be both Horizontal
  and Tangent). The constraint's glyph (H, V, ⊥, T; two glyphs when two are kept) shows beside the pointer before the
  click. An inferred constraint that would over-constrain the sketch or conflict with a typed dimension is silently left
  out; typed values win over the snap (a typed angle turns off direction and tangent inference for that click, a typed
  length keeps the inferred direction, a circle or arc with a typed size infers nothing). Inference is for newly drawn
  geometry: dragging an existing point snaps it but adds no constraint, tangent or otherwise. One Draft Undo removes an
  entity with everything it inferred. **Alt** bypasses snapping and inference
  (`src/sketch-snap.js`, `npm run test:browser:sketch-snap`, `npm run test:browser:sketch-typed`). Construction geometry
  is dashed and does not create a solid profile. Select entities or points (Ctrl/Shift
  adds), Delete selected, or drag a point. Middle-button camera navigation still works
  over the sketch geometry and does not modify it.
- **Constraints** (SKETCH ribbon, CONSTRAINTS group and menu): Coincident (two points, or a point
  on a line, circle, arc or ellipse), Collinear, Concentric, Midpoint (line or arc), Fix/Unfix,
  Horizontal, Vertical, Parallel, Perpendicular, Tangent (line–circle/arc; while the pointer drags geometry (a point
  such as a centre or a line end, or a handle such as a circle's or arc's centre handle, a rectangle's corner or edge, an
  arc's radius or curvature), a circle or arc Tangent to a line is kept on the side of the line, in space, that it was on
  when the drag began. Each pointer move is solved again from where the drag began, and reads the side from the move
  shown before it. The side is a half-plane of the infinite line, whichever way round the line's ends are, and the line
  counts as turned from the move before by less than a right angle: a line turned slowly round, by any angle, carries the
  circle round with it. A line turned by more than a right angle in one move (the first move of a drag, say, or the move
  in which one end passes the other) counts as the same line turned the other way by less. So where a drag ends can
  depend on the way the pointer went there: an end slid past the other end, along the line or off it (a free line under
  a fixed circle, its end taken in small steps to the far side of the other end and a little below), leaves the circle on
  the side it was on, as one move there does, but an end taken slowly round the other end in a wide arc to the same place
  carries the circle round to the other side. A move whose target turns the line exactly square to how it was (an end
  dragged straight above or below the other end of a level line) has no side to read: it is solved as before, and the side
  is kept only where that puts the circle on the other side (an end of a Horizontal line, dragged so, is not turned over
  its circle) or is refused. The side is kept only where the move would otherwise change it: where the dragged point or
  handle, put at the pointer, would have the centre on the other side, or where the move solved as before would end with it
  there (a Horizontal line under a fixed circle, its end dragged past the other end and up, was turned end for end over the
  circle), and, for a circle or arc Tangent to a line moved by its centre handle, where the move as before is refused; such
  a move then slides the circle only where that follows the pointer, and is refused, as before, where the circle would stay
  where the drag began (held there by its other constraints, say). Every other move is solved exactly as before, refusals
  included: a centre-handle move of a shape with no Tangent line (an ellipse, a circle Tangent to another circle or
  Concentric with one, a circle with no Tangent line held by a dimension) is refused as it was, and a circle of free size moved by its centre
  handle part way into a fixed line, without crossing it, is refused (the move keeps its size, and the line cannot move).
  Keeping the side, a free line is pushed ahead of the circle (or pulled after it, moved away by its centre handle);
  against a fixed line a circle of set size whose centre point is dragged stays against the line, under the pointer along
  it, and one moved by its centre handle slides along it under the pointer from the start of the drag, whether or not the
  pointer has crossed the line (moved straight towards the line before anything has moved, it has nowhere to slide and
  the move is refused, with the *Locked by sketch constraints* message). The message is the same all through one drag: it
  is shown only while the drag has moved nothing and the move cannot either; once a move of the drag has moved the
  geometry, a move that would leave the circle where it is shown (straight towards the line again in the column the drag
  began in, the circle back where it began) is refused without a message, the sketch staying as shown; which moves are
  accepted or refused, and what each shows, is as before; a line end dragged to where the line could only be on the circle's other side stays on the
  line, at the point of it nearest the pointer. Where the side cannot be kept (a circle or arc of free size whose centre
  point is dragged across a line that cannot move, wherever the pointer is beyond it and whatever else the sketch holds;
  moved by its centre handle, which keeps its size, one of free size only exactly one radius beyond such a line), the move
  is solved as before and the circle comes out on the other side, which the moves after it then keep where they can; a
  move refused that way leaves the last accepted move shown. A handle that holds its geometry at the pointer (a corner, an
  edge, a radius) keeps the side where that can be solved, and otherwise is solved as before. Typed edits (a typed Sketch
  Move, a text's typed angle, a typed size or dimension) read the side where they put the geometry; circle/arc–circle/arc,
  inside or outside; where an end of one is held on the other by a point-on-curve Coincident, tangent at that point,
  inside or outside as they touch, which follows the curves while they are dragged; deleting the Coincident, or a
  Modify tool such as Extend dropping it, leaves a Tangent of the kind they touch with at that moment, even in a sketch
  saved by an older version),
  Equal (lines, circles/arcs, ellipses) and Symmetry (two points or two curves
  about a line). Click the button, then the geometry (Fusion's way), or select first and click the
  button. The sketch origin and its axes can be picked like any point or line. Each constraint has
  a glyph beside its geometry; a glyph (or its chip in the panel) selects it and Delete removes it.
- **Sketch Dimension** (D): one tool for every dimension. Pick a line (its length; horizontal or
  vertical instead when the label is dragged beside it), a circle (diameter), an arc (radius), an
  ellipse (the radius of the nearer axis), two points (aligned, horizontal or vertical distance by
  where the label is), a point and a line, two parallel lines (their distance) or two other lines
  (the angle of the sector the label is in); circles and arcs stand for their centres in distances. Click
  where the label goes; the value editor opens on it (Enter applies). Labels drag, double-click to
  edit, and select for Delete; a selected radius can be shown as a diameter and back, and any
  dimension can be made driven. An angle between two lines (or their extensions, where the lines do not reach each
  other) measures the sector, of the four the two lines make, that the label is in, at any angle between the lines (a
  label just inside the 120° sector of lines at 120° measures 120°, not the 60° beside it), as the drawing dimension
  tool does; its arc and text are drawn in that sector and a typed value sets that sector's angle. A label exactly on a
  line counts as in the sector on the side of the other line's direction; one on the intersection, or none (two lines
  selected and dimensioned from the panel), measures the sector between the two lines' directions. The sector is chosen
  when the dimension is placed: dragging the label afterwards only moves the label (one Undo step), into any sector,
  for driving and driven dimensions alike, so the value, and any expression that uses it, does not change. Wherever the
  label is, the arc is drawn, as before, at the label's distance from where the lines meet, in the sector measured, or in
  the one opposite it when the label's direction is nearer the middle of that one. An angle is stored as before (whether the second line is taken the other way round, the turn's
  sense, the value and the label's offset), so a sketch saved before opens, solves and is drawn exactly as it was. Arc length and offset distances are dimensions too. The panel's
  **Set dimension** still dimensions the selection with the typed value.
- **Over-constraint**: a constraint or driving dimension that conflicts with what is there, or that
  is already determined by it, is refused with a message naming those constraints, and the last
  valid draft stays. For a dimension the panel offers **Add as driven dimension**: a driven
  (reference) dimension only measures and is shown in parentheses.
- **Constraint state**: fully constrained geometry is drawn in a light neutral colour, the rest in
  blue, and the panel says *Fully constrained* or how many degrees of freedom are left (rigid
  motion included, as in Fusion: anchor the sketch to the origin, an axis, a fixed or a projected
  item). Dragging moves under-constrained geometry the natural way (the smallest change that keeps
  every constraint), fixed and projected geometry does not move, and an edit (a new constraint or a
  changed dimension) moves the geometry it names and keeps everything else where it was whenever
  it can. Dragging a point in a sketch of 312 entities and 336 constraints took a median of 46–112 ms
  per step across runs on the shared, loaded test VM (see tests/sketch-constraints.test.js).
- **Draft Undo/Redo** (or Ctrl+Z / Ctrl+Shift+Z outside inputs) stays inside the sketch.
  **Finish Sketch** commits the entire session as one document-history step;
  **Cancel Sketch** discards it, asking first (**Discard** or **Keep Sketching**; Esc and Enter keep
  sketching) when the sketch was changed: a new sketch with anything drawn, or an edited one. An
  unchanged sketch closes at once. Choosing the plane and the profile Extrude are ordinary commands:
  Esc cancels them. Finished sketches stay visible, have Browser visibility
  checkboxes (and one on the Sketches folder for all of them; see **The Browser panel**), and can be edited from the Browser
  or their timeline icon.
- Click a closed filled profile, Ctrl/Shift-click to collect more in the same sketch,
  then **Extrude** / E (straight after Finish Sketch, with nothing selected, Extrude takes the sketch's profile when
  it has exactly one). Or start **Extrude** / E with nothing selected, as in Fusion: it opens empty, its Profile chip
  waiting for a pick (OK unavailable), closed profiles of the shown sketches and flat faces highlighting under the
  pointer; a click on a profile continues as this profile Extrude, a click on a flat face as the face Extrude, and Esc,
  Cancel or starting another command closes it with nothing changed. While a profile Extrude is open a click on another
  closed profile of the same sketch adds it and a click on a chosen one removes it (the last one stays; a flat face
  clicked joins the profiles, see *Sketch profiles and faces together* under **Extrude options**); × beside the
  Profile chip clears the pick and waits for a new one (a new extrude only; a timeline re-edit keeps its sketch).
  Drag the arrow at the extruded end in either direction, or
  type a signed distance in the canvas field or panel; geometry and fields update live.
  The panel has Fusion's options (Start, Direction, Extent, Taper, Operation; see
  **Extrude options** below). Exact solid overlap defaults to Cut, valid touching to
  Join, and detached profiles to New Body. A manually chosen operation (New Body, Join,
  Cut or Intersect) stays selected; timeline re-edit preserves the stored operation and options. Release never commits; OK/Enter commits one Undo step and
  Cancel/Escape restores the accepted model. This
  uses exact OCCT lines/arcs/circles and supports nested holes and islands. Editing a
  source sketch rebuilds its downstream solids; a missing downstream profile remains
  in the timeline as a repairable error. Extrusion re-edit is available from its timeline tile.
- Profiles come from a planar arrangement of the non-construction lines, arcs, circles, ellipses,
  ellipse arcs, splines and projected geometry:
  curves are split where they cross, touch (tangent) or end on another curve
  (T-junctions), including several curves through one point, and every enclosed region is
  an independently selectable, extrudable profile bounded by exact OCCT lines, circular and
  elliptic arcs and Bezier spline pieces, never polygons. A group of curves inside a region is a hole in it, and
  each region inside that group is again its own profile; a circle touching a region's
  boundary from inside is a touching hole. Dangling lines and lines bridging two loops
  are ignored; open/construction-only geometry has no profile. Duplicate or overlapping
  curves (a shared stretch of boundary) are refused explicitly, naming both curves and
  the place, including a visible warning on finished sketches. A free-standing ellipse
  is an exact elliptic profile, and ellipses, ellipse arcs and splines share regions with other
  curves: their pieces are exact (ellipse arcs between two angles, cubic Bezier pieces of a
  spline), while their intersections are numeric, refined until the two curves are within
  1e-9 × max(1 mm, curve size) of each other (tangent touches are found by minimising the gap).
- Region keys: a region bounded only by whole curves keeps the key it always had (its
  curve ids); any other region is keyed by its boundary topology (curve pieces between
  named crossings), which follows dimension edits and is independent of drawing order.
  Crossing-circle keys are unchanged from before. A region whose topology disappears is
  never remapped: its extrude stays in the timeline as a repairable error. Sketch
  support is evaluated where the sketch appears in history; extrusion Boolean targets are
  evaluated where the extrusion appears in history.

- Trim and Break also cut ellipses (into exact ellipse arcs) and splines (each piece is re-fitted
  through the fit points it keeps with the original tangents at the cut ends: close to, not exactly,
  the original shape). Mirror and Move/Copy work on splines and ellipses; Offset works on lines,
  arcs and circles (a spline or ellipse is refused). Sketch Pattern copies splines and ellipse arcs
  and refuses projected geometry as a source.

Bounded scope: planar sketches only; no true 3D sketches, Curvature constraint, control-point
splines, spline tangency constraints or offsets of splines and ellipses. Sketches are saved with
the project file (File menu); they are not exported as DXF/SVG. Point and ellipse entities make a
project file version 3, and anything only the full solver describes (the constraint and dimension
kinds above, driven dimensions, splines, ellipse arcs, projections) version 5 (see `src/project.js`;
version 4 is reserved); a sketch with only the original lines, arcs, circles and constraints stays
version 1. Planar
faces of moved/edited bodies use fixed frames (the existing placement convention).
Profile Extrude has its own normal-aligned drag arrow, including tilted and end-on
views, synchronized editable distance fields and exact geometry-aware defaults.
Zero/invalid transient text remains recoverable but cannot commit. Face Extrude keeps its
own push arrow (the face gizmo: in the colour of the axis it runs along, with the typed field
at the arrow and the taper grip, see *The face gizmo* under Move / Rotate), and in its plain
one-sided Distance form its convention (Join pushes out, Cut pushes in, the operation follows
the sign); it has the same options as profile Extrude.

## Extrude options (Fusion-style)

Profile Extrude and face Extrude (select a flat face, then Extrude, or pick it in the open Extrude) are one command with
one panel (`#extrude-panel`): a **Profile** chip that says what is picked (*Select* while nothing is, *2 sketch profiles*,
*1 sketch curve (thin)*, *3 faces*, *2 sketch profiles, 1 face*; `data-pick` on the panel is `none`, `profiles`, `curves`,
`faces` or `mixed`) with × to clear it, then the option rows, in Fusion's order; with nothing picked only the chip and its prompt show. Every option previews live as exact OCCT geometry; OK/Enter commits one
timeline feature and one Undo step, Cancel/Esc restores the accepted model, releasing a drag
commits nothing, and a timeline tile reopens with every option restored. In a narrow window every
on-canvas handle stays reachable: an arrow or grip whose point a panel, the ViewCube or the
navigation bar covers sits at the nearest clear spot (with a leader back to its point), and is
re-placed when the window, a panel or the banner changes size (`npm run test:browser:narrow-handles`
checks each handle at 598 and 420 px).

- **Start**: *Profile Plane*; *Offset* (a signed distance along the profile normal); *From
  Object* (click an origin/construction plane or a flat face). A parallel plane acts as an
  offset; a plane at an angle projects the profile onto it along the normal (the exact section
  of the profile's column) and sweeps from there. Curved faces and bodies cannot start an
  extrusion.
- **Direction**: *One Side* (signed distance); *Two Sides* (side 1 along the normal, side 2
  against it, each with its own Extent, Distance and Taper; a second arrow drives side 2);
  *Symmetric* with *Half Length* (each side is the distance) or *Whole Length* (the distance is
  the total). Two Sides and Symmetric distances are positive.
- **Extent**: *Distance*; *To Object* (choosing it starts picking: click a plane, a flat face or
  a curved face; tick **Body** to use the picked face's whole body); *All* (through every body
  in that direction, ending at the farthest point of the farthest body; **Flip** reverses a One
  Side All). A flat face acts as its infinite plane; a curved face or a body ends the extrusion
  exactly where the profile's column meets it, on the side the object is on. An object that does
  not cover the whole profile, lies on the other side of a Two Sides side, crosses the profile,
  or runs parallel to the extrusion is refused. Symmetric offers Distance and All.
- **Taper angle** (degrees, per side; Symmetric uses one angle both ways): positive widens the
  section along the extrusion, negative narrows it. It is OCCT's draft
  (`BRepOffsetAPI_DraftAngle`) of every side face about the start plane: straight sides stay
  planes, circles and arcs become cones. A taper that makes the sides meet before the end is
  refused (no approximation). Limits: ±89°; flat and circular sides only (all sketch profiles
  are; a face Extrude of a face bounded by other curves is refused); a taper needs a start
  parallel to the profile (not a From Object plane at an angle). The amber diamond beside each
  Distance arrow drags the taper of that side (Symmetric: the shared one): moving it away from the
  shaft widens the section, towards it narrows it; the angle follows the side wall (moving the grip
  w mm sideways at length d gives atan((d tan(start) + w) / d)), in 0.5° steps, 0.01° with Alt.
- **Thin extrude** (tick it; *Wall thickness*, *Wall location* Side 1 / Side 2 / Center): a wall
  along the profile's boundary instead of the filled profile. For a closed profile every loop gets
  a wall (Side 1 inside the profile, Side 2 outside, Center half each way, sharp corners): each loop
  is offset in its plane (`BRepOffsetAPI_MakeOffset`) and the band kept with planar Booleans. An
  open chain of sketch lines and arcs (select the curves on the canvas, then E) is always extruded
  thin: Side 1 is left of the chain's direction (from the first selected curve's free end), Side 2
  right; its sides are exact parallel lines and concentric arcs met at their exact corner
  intersections (`src/thin-chain.js`), closed by straight caps. Every other option (directions,
  extents, taper) applies to the wall. Ellipses and splines are refused (their offsets are not
  ellipses or splines), as are walls thicker than the profile is wide and chains that branch or
  close. Stored as `thin: { thickness, location }` (and `curves` for an open chain).
- **Operation**: New Body, Join, Cut, **Intersect** (keeps only the overlap with the bodies the
  extrusion reaches; no overlap is refused), **New Component** (a new body in a new component of
  its own, created in the same Undo step).
- **Objects** (Join, Cut and Intersect; Fusion's *Objects To Join / To Cut / To Intersect*): the bodies the operation acts
  on, shown as a count (*1 body*, *2 bodies*; the tooltip names them). A new face Extrude lists the picked faces' own bodies
  (a face added in the command adds its body); a new sketch-profile Extrude lists the **shown** bodies its profiles reach
  (Join: touch or overlap; Cut, Intersect: overlap), worked out exactly with every preview until the list is edited. Hidden
  bodies never take part unless added. Click the Objects chip, then click bodies on the canvas or rows in the Browser (a
  hidden body's row too) to add or remove them; a listed body the extrusion does not reach is left alone, and a list none of
  whose bodies is reached is refused. A Join keeps the identity of the face's own body (face Extrude) or of the first listed
  body it fuses with (sketch profile), so that body's name, colour, visibility, appearance and Browser place stay; the other
  fused bodies are absorbed. Stored as `targets: [bodyId, …]` in the step (`src/extrude-targets.js`), so a rebuild never
  depends on later visibility changes; a body split or merged upstream is followed through its lineage, like Pattern
  targets. Solid Pattern (Features) repeats such a step onto the same bodies. A step saved without `targets` (made before
  Objects existed, shown as *All*) rebuilds exactly as before: every body the extrusion reaches takes part and a Join keeps
  the first touched body's id. Projects with `targets` are file version 18. The read-only hooks are `data-extrude-targets`
  (the list as JSON, `null` for *All*) and `data-extrude-objects` (`picking` while the chip takes clicks) on `#viewport`,
  which also carries `data-shown-bodies` (the ids of the bodies drawn).

**Sketch profiles and faces together** (Fusion's mixed Extrude). With the Extrude panel open, a click on a flat face adds
it to a sketch-profile Extrude, and a click on a closed profile of a shown sketch adds it to a face Extrude (text profiles
too: a whole text, a letter with Alt, a region); a click on a picked item takes it off, and × clears everything (a new
step). The profiles come from one sketch, as in a profile Extrude: once one is picked, only that sketch's profiles take
clicks. Only sketches before the step in the timeline are offered: a reopened step reads the model before it, so a sketch
made later (shown while the marker is past it, say one drawn on the face this step pushed) takes neither hover nor clicks, and a
click where its profile lies over a face reaches the face; a new step sits at the marker, after every shown sketch. Taking the last face off leaves a sketch-profile Extrude of the profiles, taking the last profile off a face
Extrude, each stored exactly as such a step always was; the same holds when a timeline tile is reopened, so a pure step can
gain items of the other kind. (A selection made before Extrude starts it as before: profiles or faces; the other kind is
then picked in the open command.) One feature, one timeline tile, one Undo step. The rules:
- A profile lying over a flat face of the model before the step, as seen: while the Extrude has faces and no profiles, a plain
  click takes the face when the profile lies on it (drawn on it) or behind it, and the profile when it floats in front of it
  (where the pointer's ray meets the profile's sketch plane nearer the camera than the face, beyond a small tolerance). This is
  decided from the planes, never from the display mesh's depth: the sketch plane coplanar with the face's plane (taken through
  the exact face's centre) means on the face, otherwise the two planes' depths along the ray are compared exactly; the
  tolerance (0.001 mm, more on a model far from the origin, where the mesh's 32-bit coordinates round more) is measured across
  the planes, so it holds however steeply the face is seen and in either camera. Only a face with no plane falls back to the mesh;
  **Shift**+click takes the other one (as Shift puts the origin planes before a face elsewhere). Once the Extrude has a
  profile, as in a sketch-profile Extrude and the empty Extrude, a click takes the profile. A profile over no flat face is
  taken either way. Touch and pen have no Shift (and the app has no other way to ask for the other pick), so there a profile
  lying on or behind a flat face cannot be added to a face Extrude that has faces and no profiles yet. The way round it: start
  the Extrude from the profile (select it and press Extrude, or tap it in an empty Extrude), then add the faces; once the
  Extrude has a profile, a tap on a profile takes the profile. Likewise a face behind a profile floating in front of it is
  taken where the profile does not cover it. The hover shows what a click would take and follows Shift,
  a pick that changes the rule (the last profile taken off) and the model before the step arriving, with the pointer at rest
  (`data-extrude-hover` on `#viewport`, the face; `data-hover-profile` on `#sketch-layer`, the profile).
- A click or a touch tap on a profile reaches the profile even the moment the view changes: during a camera animation (a
  view-cube turn, Fit, Home) and in the frames right after any view change (Finish Sketch, a wheel step), with the pointer at
  rest. (Profiles of finished sketches follow the camera lazily and take no pointer while the view moves; a left press on the
  canvas then puts them where they are drawn and is handed to the one under the pointer, with its release and click.) So in a
  sketch-profile Extrude it toggles the profile rather than adding the face under it, and with nothing open it selects the
  profile rather than that face. Orbit and pan (the middle button) are unaffected.
- Every item extrudes along its own normal by the same Distance and options: a face along its outward normal, a profile
  along its sketch plane's normal. Start (Profile Plane, Offset, From Object), Direction (One Side, Two Sides, Symmetric),
  Extent (Distance, To Object, All), Taper, Thin (closed profiles and faces) and the operation mean for each item what they
  mean for that item alone; an option an item cannot take (a From Object plane that runs along a face's normal, All with
  nothing beyond a face) refuses the step as it would refuse that item's own step.
- The operation never follows the sign of the distance in a mix, and the distance never follows the operation: a sketch
  plane has no inside or outside, so the face Extrude's plain rule (Join pushes out, Cut pushes in) is a pure face step's
  only. The operation shown when the mix starts stays until one is chosen (a profile Extrude's inferred one included).
  When the last profile is taken off a mix without options, the face Extrude that is left takes that rule: a Join with a
  negative distance turns positive (a profile Extrude left by taking the last face off keeps its distance).
- The tools are all built on the model before the step and act as one step, as several faces do: New Body (and New
  Component) keeps each tool as its own body (the faces' first), Join fuses each in turn with the bodies it reaches, Cut
  and Intersect act once with the union of all the tools. Join fuses the faces' tools first, so a profile that reaches a
  body only through a face's prism is fused with it. Where the order of the items does not matter this is exactly
  what two steps (the faces, then the profiles) with the same options give; where it would (the tools meet, say a tab on a
  side face level with a top face that is pushed up), the tools are united first, so the result never depends on the
  order they were picked in.
- Objects of a new mix are the faces' own bodies, then the shown bodies its tools reach (Join: touch or overlap; Cut,
  Intersect: overlap), worked out with every preview until the list is edited; a Join keeps the first face's body. A tool
  that reaches no listed body is refused, as a profile that reaches none is. OK or Enter (or another command that commits
  the open one) waits for the list worked out for the candidate it commits, so a pick just made is never committed with
  the list from before it (`src/extrude-infer.js`). If that preview comes back without a list (the engine restarted, the
  preview failed) nothing is committed and the next OK asks for it again; a second OK during the wait waits with the first.
- The arrow stands on the item picked first (the profiles' centre or the first face) and drags every item; the typed
  Distance is the same value, and the field at the arrow is the arrow's (its axis letter is the arrow's normal). Which item was picked first is not stored: a mix reopened from its timeline tile has the
  arrow on its first face. The instant preview draws a mix whose items all lie in one plane facing one way with the
  model under them (a sketch on the face, say); anything else previews exactly, as several faces on several planes do.
- A Thin Extrude of open sketch curves is not mixed: a face clicked in it is refused with a note in the panel. A face
  clicked before the model the Extrude picks on (the model before the step) has loaded is not picked: the panel says to
  click it again in a moment, and the note goes when that model arrives (in a face and a sketch-profile Extrude alike).
  A sketch-profile Extrude makes that model a pick target for faces only at the first click on the canvas (not on a profile
  or the arrow) or when its Objects, To Object or From Object field picks on it, and keeps it for the rest of the Extrude (a
  field opened again builds no pick mesh again): pointer moves over the model or the preview and arrow drags pick
  nothing, as in an Extrude of profiles alone, which builds no pick mesh, no screen pick index and casts no ray
  (`bodyPickBuilds`, `pickIndexBuilds` and `raycasts` among the `?timing` counters).
- The limits: the profiles of one step come from one sketch (profiles of another sketch need a step of their own), and the
  arrow of a reopened mix is on its first face (above). Problems with the input (the Thin refusal, a tool that reaches no
  listed body) show in the Extrude panel's line only; a face that is gone after an upstream edit is a rebuild failure, on
  the timeline step and in the canvas notice (`docs/MESSAGES.md`).
- Step reuse (`docs/STEP_REUSE.md`) treats a mix as a face Extrude: an edit of a step it does not read reuses it; an edit of
  its sketch, of a body its faces are on or of a body in its Objects rebuilds it.
- The faces are stored as a face Extrude's are, with their persistent names (`docs/TOPOLOGY_NAMING.md`), so they follow
  upstream edits; a face that is really gone turns the step into the face Extrude's repairable error (the step is never
  built from the remaining items), a profile that is gone or a deleted sketch into the profile Extrude's.
- Stored as a face Extrude with the profiles beside its faces: `{ type: 'extrude', body, plane, pivot, faceRef?,
  extraFaces?, sketch, profiles, distance, operation, targets?, …options }` (`src/extrude.js` `isMixedExtrude`). Projects
  with one are file version 21, with drawing sheets (version 20) or without; others keep their version, and an older app
  refuses version 21 as newer. Tests: `tests/extrude-mixed.test.js` (each rule against two steps, exact volumes, face counts
  and boxes), `tests/extrude-mixed-ui.test.js` (chip, instant preview, the sketches offered), `tests/extrude-infer.test.js` (OK waiting for the Objects), `tests/profile-face-depth.test.js` (a profile on, behind or in front of a face), `tests/step-reuse-mixed.test.js` (step reuse, faces
  on shelled and threaded bodies, the names it gives), `tests/drawing-mixed.test.js` (file versions beside drawing sheets, a
  drawing view) and `npm run test:browser:extrude-mixed` (also the inferred Objects of a new mix, × clearing it, where
  its messages show, stored steps of either kind gaining the other, Enter right after a pick, the field at the arrow, and a
  negative Join taken down to one kind, a reopened step offering only the sketches before it, a face under a profile and a profile floating in front of one, a profile drawn on a face about 10 m from the origin seen steeply, a press on a profile with no move during or just after a view change, the hover after a toggle and when the model arrives, the note on a face clicked before the model has loaded, and the pick work a profile Extrude does).

Objects are picked on the model as it was before the extrude, and are stored as references
(origin/construction planes by id, faces as guarded exact references like Split's), so they
follow upstream edits; a reference that disappears turns the step into a repairable error.
Solid Pattern (Features) repeats the exact tool of an extrude with any of these options
(identical compute). Unchanged Extrude steps store no option fields, and projects without the
new options or Intersect are still written as file version 1 (see `src/project.js`); Thin and
New Component need file version 10.

Run `npm run test:browser:extrude-options` after `npm run build` for the real-pointer suite in
development and production; `tests/extrude-options*.test.js` check exact volumes. Objects: `tests/extrude-targets.test.js`
and `npm run test:browser:extrude-targets`.

Run `npm run test:browser:sketch` after `npm run build` for the dedicated real-pointer
sketch suite in development and production. Like the existing browser suite, it uses
`CHROMIUM_PATH` when Chromium is not installed at `/usr/bin/chromium`, owns loopback
servers only, closes them, and saves screenshots under ignored `.cache/`.

## Revolve, Sweep and Loft (Fusion-style)

**Revolve** and **Sweep** (ribbon icons or the Create menu) and **Loft** (Create menu) build exact OCCT solids from closed
sketch profiles or planar body faces (`src/form-features.js` recipes, `src/form-kernel.js` solids, `src/form-ui.js` command).
They share one docked panel in Fusion's dialog order. Each selection field (Profile, Axis, Path, Object, Profiles) shows
what is picked, is re-armed by clicking it, cleared with ×, and is filled from a selection made before the command (a
selected sketch profile or planar face, selected sketch lines/curves, selected edges). Picking happens on the model and the
sketches as they were before the step. Every change previews live as exact OCCT geometry; OK/Enter commits one timeline step
and one Undo step; Cancel/Esc restores the accepted model; releasing a handle drag commits nothing. Each has its own
timeline tile and reopens with every option restored. Operation is New Body, Join, Cut or Intersect, with Extrude's
geometry-aware default (overlap: Cut, touching: Join, apart: New Body) until one is chosen.

- **Revolve**: *Profile* (closed sketch profiles of one sketch, each click adds or removes one, or one planar face); *Axis* (a sketch
  line, construction lines included, a straight body edge, or the X/Y/Z origin axis); *Type* *Angle* (signed for One Side;
  typed or dragged with the amber rotation handle about the axis), *To Object* (the profile turns, the way the angle's sign
  says: to a plane or flat face through the axis, until it lies in it; to a plane off the axis, a flat or curved face of a
  body, or the whole body (tick *Whole body*), until it meets it, exactly: each half turn is an exact revolve split by the
  face or cut by the body, keeping the part that starts at the profile; pick on the canvas or a Browser plane row) or *Full*
  (360°); *Direction* One Side, Two Sides (Angle and Angle 2, each with a handle) or Symmetric (the angle each way). A profile
  that crosses the axis, an axis off the profile plane or at an angle to it, a curved axis, an object that touches the profile
  where it starts, one it never meets and one that covers only part of the profile as it turns are refused with a message.
  OCCT: `BRepPrimAPI_MakeRevol`, `BRepAlgoAPI_Splitter`.
- **Sweep**: Type *Single Path*; *Profile* as above; *Path* (connected sketch lines, arcs and circles, or body edges, picked in
  order, click again to remove; the first curve may run either way); *Distance* along the path as a fraction 0–1 (typed or
  dragged on the path); *Taper Angle* (±45°, the profile scales linearly along the path so its farthest point from the path
  start moves out or in at that angle: a centred circle makes an exact cone); *Orientation* Perpendicular (the profile turns
  with the path) or Parallel (it keeps its orientation). Profile holes are swept and removed. A disconnected path, a path
  that starts along the profile plane and a taper that shrinks the profile to nothing are refused. OCCT:
  `BRepOffsetAPI_MakePipeShell` (corrected Frenet or fixed trihedron, `Law_Linear` for taper).
- **Loft** (ribbon icon or the Create menu): *Profiles* is an ordered list (▲/▼ reorder, × remove, click a profile again to remove it): closed sketch profiles
  on different planes, planar body faces, and a sketch point as the first or last profile; *Closed* continues from the last
  profile back to the first (three or more profiles). OCCT's compatibility pass matches different vertex counts (a circle to
  a square) and the start of each wire; the result must be one valid closed solid of positive volume that a Boolean with
  its own bounding box returns unchanged, otherwise it is refused (twisted or self-intersecting results are never committed).
  Profiles with holes loft their holes too when every profile has the same number of holes: each hole goes on to the hole of
  the next profile at the same place relative to its profile, the hole lofts are cut from the outer loft, and the volume must
  be exactly the outer loft's less the hole lofts' (a hole that breaks through, a pairing two holes could claim, and holes
  at a point end are refused). OCCT: `BRepOffsetAPI_ThruSections`.

**Limits** (refused with a message, never approximated): Sweep *Twist Angle* and *Path + Guide Rail / Guide Surface* are not
offered. This build compiles `BRepOffsetAPI_MakePipeShell::SetMode(AuxiliarySpine, …)`, the only route to either, and a
concrete attempt showed it is not exact: a 10 × 10 square swept 40 mm with a 90° twist (helical auxiliary spine) comes back
with fitted B-spline side faces (ErrorOnSurface 4.8e-6 mm, volume off the exact 4000 by 7.5e-4 mm³) while the untwisted
control is exact planes; a guide rail (`BRepFill_ContactOnBorder`) fails to build on a straight rail and returns
ErrorOnSurface 13.6 mm on an arc. A partial sweep Distance must end on a straight or circular path curve; sketch ellipses
cannot be a path; Loft per-profile end conditions (Direction/Tangent), rails and centrelines are not supported:
`BRepOffsetAPI_ThruSections` has no guide curves, and the build's only guided sweep is the inexact one above (Fusion has no
ruled/smooth switch, so neither does this). Sketches and body faces are references: editing an upstream sketch rebuilds the step, and a profile, axis,
path curve or face that disappears turns it into a repairable timeline error. Solid Pattern (Features) repeats these steps
exactly. Projects that use them are file version 4 (see `src/project.js`); a Revolve To Object onto a curved face or a body
is version 10; older files open unchanged.

Run `npm run test:browser:revolve-sweep-loft` after `npm run build` for the real-pointer suite in development and production;
`tests/form-kernel.test.js` checks exact volumes (Pappus, cylinders, torus segments, cones, prisms, frustums, pyramids).

## Sphere, Torus, Coil, Pipe, Hole and Mirror (Fusion-style)

The rest of Fusion's Create group. **Sphere**, **Torus** and **Coil** are primitives (Create menu, `src/primitives.js`, `src/coil.js`):
they are placed exactly like Box and Cylinder (pick an origin plane, a construction plane or a flat face, click the centre, then
the size; *Reposition while creating*, the Position X/Y/Z fields and the Move gizmo work the same; Operation New Body / Join / Cut /
Intersect). **Hole** (ribbon and Create menu), **Pipe** (Create menu) and **Mirror** (ribbon and Create menu) share one docked panel
with named selection fields, like Revolve (`src/hole.js`, `src/pipe.js`, `src/mirror.js`, `src/create-ui.js`). All six are exact
OCCT solids (`src/create-kernel.js`, `src/kernel.js`), preview live, commit one timeline step and one Undo step on OK/Enter, restore
the accepted model on Cancel/Esc, commit nothing when a handle drag is released, have their own timeline tile and reopen with
every option restored. Invalid values and kernel failures are refused with a message (the primitive panel's red line, or the
command panel's note) and leave the accepted model untouched.

- **Sphere**: centre on the plane, *Diameter* (typed, or the diameter arrow on the rim). OCCT `BRepPrimAPI_MakeSphere`.
- **Torus**: centre on the plane, the torus lying in it; *Inner Diameter* and *Torus Diameter* (typed or dragged: the torus-diameter
  arrow sits on the tube's free edge); *Position* Inside (the tube within the inner-diameter circle, the default), On Center or
  Outside. A tube that would reach the axis is refused. OCCT `BRepPrimAPI_MakeTorus`.
- **Coil**: centre and *Diameter* (the base diameter); *Type* Revolution and Height (default), Revolution and Pitch, Height and
  Pitch, or Spiral (Revolution and Pitch in the plane); *Revolutions*, *Height* (signed: negative runs below the plane; the height
  arrow is shown for the types that have one) and *Pitch* as the type names them (the third is shown derived, so switching type
  keeps the shape); *Angle* (taper, ±60°, positive widens the coil along its length; not for Spiral); *Rotation* Clockwise
  (right-handed about the direction the coil advances, the default) or Counterclockwise; *Section* Circular, Square, Triangular
  (External) or Triangular (Internal); *Section Position* Inside (default), On Center or Outside the base diameter; *Section Size*.
  The section lies in the plane through the coil axis and is swept by `BRepOffsetAPI_MakePipeShell` along a helix built the way
  replicad's `makeHelix` (and the Thread tool) builds one: an exact straight pcurve on a cylinder (a cone when tapered), from which
  OCCT computes the 3D curve; the binormal is held on the axis. An untapered coil's volume is exactly Pappus for a screw motion,
  n · 2π · x̄ · A. A pitch not larger than the section (the turns would touch or intersect), a section reaching the axis, a taper
  that narrows onto the axis and more than 100 revolutions are refused.
- **Pipe**: *Path* (connected sketch lines, arcs and circles or body edges, picked in order, exactly as Sweep's path); *Distance*
  along the path as a fraction 0–1 (typed or dragged on the path); *Section* Circular, Square or Triangular (equilateral),
  centred on the path start and perpendicular to it; *Section Size* (diameter or side); *Hollow* with *Section Thickness* (the same
  shape offset inward); Operation with Extrude's geometry-aware default. A section too large for a bend of the path is refused.
- **Hole**: *Placement* Single Hole (click a flat face: the hole goes where it was clicked; drag the centre handle to move it; pick
  *Reference 1* and *Reference 2* straight edges and type their distances to dimension it; or snap it to a circle centre, below)
  or From Sketch (Multiple Holes) (one
  hole at each selected point of one sketch: point entities, circle and arc centres, line ends); *Extents* Distance (*Depth* to the
  shoulder, typed or dragged with the depth arrow), To (a plane or flat face) or All (through every body); *Flip Direction*; *Hole
  Type* Simple, Counterbore (*Counterbore Ø*, *Depth*) or Countersink (*Countersink Ø*, *Angle*, 90° default); *Hole Tap Type*
  Simple (*Diameter*), Clearance (ISO 273 metric clearance holes M1.6–M36, Close / Normal / Loose fit) or Tapped (the Thread tool's
  size tables: the bore is the internal minor diameter and the Thread kernel threads its whole wall, *Modeled* cuts the grooves,
  off leaves a cosmetic thread); *Drill Point* Flat or Angle (118° default). One timeline step cuts every hole; the stored point is
  carried onto its face as it is when upstream features change, and dimensioned holes follow their reference edges (an edge that
  moved with its face is found again as the face's own parallel edge through the stored line). A centre off its face, a head
  deeper than the hole, parallel references and a tapped bore with no complete wall are refused. Solid Pattern (Features) repeats a
  hole exactly, its cosmetic threads included.
  *Centre snap* (Fusion's): while Single Hole's *Face / Point* is armed (before or after the first placement), pointing at a
  circular or arc body edge, at a flat face bounded by circular edges or at a cylindrical or conical wall shows a marker at each such
  circle's centre, drawn over the model (it stays while the pointer travels to it over an opening or a bore's far wall). A click
  within 8 pixels of a marker puts the hole centre exactly on the circle's axis, projected onto the hole's face; with no face chosen
  yet, the flat face the circle bounds becomes the hole face. Dragging the centre handle snaps to a marker within 8 pixels (the
  marker highlights) and lets go of it further away. The hole stores the edge as a Move circle-centre reference (`center`, project
  file version 16) and the kernel resolves that edge's exact centre at every rebuild, so the hole stays concentric when the edge
  moves upstream; an edge that is gone (other topology, elsewhere) is a repairable error. A face click, a construction point or edge
  references replace the centre; a hole dimensioned from edges keeps its references when dragged onto a centre (their distances
  become the exact ones).
- **Mirror**: *Type* Bodies (*Objects*: bodies on the canvas or in the Browser; Operation New Body, or Join with the bodies the
  image touches) or Features (*Objects*: timeline tiles before the step, or a face such a feature made; *Compute Option*
  Identical); *Mirror Plane* an origin or construction plane (canvas, or a construction plane's Browser row) or a flat face. A mirrored body follows its
  source when it changes; mirrored features replay their exact tools (as Solid Pattern does), and a mirrored tapped hole's thread
  becomes left-handed, as a mirror image does. The image's faces are named after the source's under the Mirror
  (`<mirror>#1:<name>`), so what is picked on the image follows upstream edits; a Mirror Plane picked on a face is found again by
  its persistent name when an earlier step moves that face.

**Choices and limits** (refused with a message, never approximated): Mirror's *Faces* and *Components* types are not offered,
and Features mode has no *Adjust* compute (Solid Pattern has only Identical, so a mirrored feature is never re-evaluated on the
far side). Hole's *Taper Tapped* is not offered, the clearance table is ISO metric only, and a hole's depth is measured to the
shoulder. A tapered or spiral coil's section keeps its angle to the helix's own frame, so it leans slightly off the axial plane as
the radius changes (within 0.5 % of the axial-section volume for the tested spiral). The Spiral is a straight pcurve on a cone whose
half-angle is 90° − 1e-9 rad, so it lies in its plane within 1e-8 mm. Solid Pattern (Features) repeats a Mirror step by the exact
material it added (and the bodies a Mirror of bodies made); a Mirror that merges bodies is refused. Projects that use any of these are file version 6 (`src/project.js`; version 5 is
reserved); older files open unchanged.

Run `npm run test:browser:solid-create` after `npm run build` for the real-pointer suite in development and production;
`tests/create-kernel.test.js` checks exact volumes (sphere, torus per position, coil by Pappus, pipes along a line and an arc, hollow
pipes, each hole type, tapped holes, holes from sketch points and edge references, a patterned hole, mirrored bodies and features)
and `tests/create-features.test.js` the recipes.

## Rib, Web and Boundary Fill (Fusion-style)

All three are in the Create menu, use the shared Create panel (named selection fields, live exact OCCT preview, OK/Enter one
timeline step and one Undo step, Esc restores the accepted model, timeline tile with its icon and re-edit), follow upstream edits
(sketches and bodies are references) and are repeated by Solid Pattern (Features) by their exact material change. Projects that
use them are file version 10.

- **Rib** (`{ type: 'rib', sketch, curves, thickness, thicknessSide, flip?, extent, depth?, depthFlip? }`): pick an open chain of
  sketch lines and arcs in the *Path* field. *Thickness Options* Symmetric (half each side of the sketch plane) or One Direction
  (*Flip Thickness* for the other side); *Depth Options* To Next (the rib grows across the sketch plane, square to the curves, until
  the bodies stop it) or Depth; *Flip Direction* grows it to the curves' other side. The chain's ends are extended straight along
  their tangents to the body. Built exactly: the chain's offsets are parallel lines and concentric arcs (`src/thin-chain.js`), the
  outline is one planar face swept across the plane, and the bodies cut it; the piece holding the curves is joined. A rib the
  bodies never stop, or whose curve lies inside the body, is refused.
- **Web** (`{ type: 'web', sketch, curves, thickness, extent, depth?, flip? }`): every picked sketch line or arc becomes a wall of
  the thickness centred on it, grown along the sketch normal (*Flip Direction* against it) To Next or by a Depth, its ends
  extended to the body; crossing walls are fused, then joined to the body.
- **Boundary Fill** (`{ type: 'boundary-fill', tools, cells, operation }`): *Tools* are bodies (canvas or Browser) and origin or
  construction planes (Browser rows, or the canvas); at least one body. A box around the tool bodies is divided by every tool
  (`BRepAlgoAPI_Splitter`, planes as faces reaching past the box) and the pieces that do not reach the box's sides are listed as
  *Cells* with their exact volume and an inside point; tick the cells to fill. Each chosen cell is stored as a point inside it, so
  it stays chosen while the tools around it change; a point that no longer lies in any cell turns the step into a repairable
  error. *Operation* New Body (one body per separate piece), Join, Cut or Intersect. OK needs at least one cell.

**Not built, and why.** *Thicken* needs OCCT's thickening mode for faces and open shells (`BRepOffset_MakeOffset` with
`Thickening`), which this build does not compile; the offset classes it does compile ignore it: a concrete attempt
(`BRepOffsetAPI_MakeThickSolid::MakeThickSolidByJoin` with no closing faces) on a box's top face, on an open shell of two box faces
and on a cylinder wall returns only the offset shell, never a solid. Composing it from parts as Offset Face does would need side
walls swept along the face normals from each boundary edge; those are planes or cylinders only for flat faces (which face Extrude
already covers), and in general have no exact representation, while the ruled-surface builders that would make them
(`BRepFill`, `GeomFill::Surface`) are not compiled either. *Emboss* on a planar face is the existing Extrude From Object / To Object
of a profile; wrapping profiles onto a cylinder needs edges defined by 2D curves on the cylinder and side walls swept along its
radius, which are elementary surfaces only for straight lines along the axis and circles around it (a wrapped arc or a slanted line
is neither), so it cannot be built exactly from what this build offers.

Run `npm run test:browser:solid-create` for the real-pointer suite (Rib, Web and Boundary Fill included); `tests/rib-kernel.test.js`
and `tests/boundary-fill.test.js` check exact volumes (a gusset triangle on an L-bracket, web walls in a pocket, a plane-divided box,
a pocket closed by a plane).

## Pattern tools

**Modify ▸ Rectangular Pattern / Circular Pattern / Pattern on Path**, the Pattern
ribbon button, or **Q** opens one provisional command. Select **Bodies** on the
canvas or in the Browser; select **Features** from earlier timeline tiles to
repeat operations rather than their resulting stock. Removable object chips
retain selected identities. A face with unique provenance can choose its feature;
ambiguous faces ask for a timeline tile instead of substituting the owning body.

- **Components** (Object Type, docs/INSTANCES.md A2): click a body of a component, or its Browser row, to pick the component
  (again to drop it). Each instance of the pattern is an *instance* of each picked component, not a copy: a new component named
  `Bracket:2`, `Bracket:3`, … (the first free names) owning bodies `<pattern>:<instance>:<body>`, which follow every later edit of
  the definition (`Bracket`), as pasted instances do; the panel says so (*Makes 3 instances of Bracket that follow every edit of the
  definition*). Rectangular, Circular and Path layouts, both distributions and modes, suppression and expressions all apply. The
  step and the instances' components are one Undo step. Editing the step (quantity, spacing, suppression) keeps the components of the
  instances that remain, with their names, colours, visibility and grounding, adds components for new instances and removes those of
  instances that are gone (a component of the pattern that the user has since given other bodies stays). Refused with the reason: a
  body in no component (the root), a component with sub-components, a component holding a mesh body, the pattern's own instances,
  and more than 1000 instance bodies. A picked instance (`Bracket:2`) places its definition again from where that instance is.
  Bodies and Features patterns are unchanged: they still make independent copies (and a Bodies pattern of an instance is refused).
  A file with a Components pattern is version 26.
- Rectangular: one/two independent references, quantities, signed distances,
  Spacing/Extent and One Direction/Symmetric. Choose origin axes, straight body
  edges, construction axes or finished sketch lines (the same picker as the circular
  Axis; a face or circular edge is refused as a direction with a reason).
- Circular: the **Axis** field takes what Fusion's axis selector takes: a cylindrical,
  conical or toroidal face of any body (its axis), a circular or arc edge (the axis
  through its centre, normal to its plane), a straight edge, a sketch line/circle/arc, a
  construction axis and the origin X/Y/Z axes (canvas or the panel's X/Y/Z buttons).
  Selection fields are separate modes: clicking a field (Objects, Axis, Direction, Path)
  arms it and it stays armed until another field is clicked, so a click on a body while
  the Axis field is armed picks the axis, never adds the body to Objects; the next pick
  replaces the axis. Hovering pre-selects the face or edge a click would take and draws
  the axis it gives; the Axis chip names the pick (*Cylindrical face · Body1*, *Circular
  edge · Body1*, *Z axis*) with **×** to clear it, and the preview updates at once. OK
  without an axis says *Select an axis: a cylindrical face, a circular edge, a straight
  edge, a construction axis or an origin axis* and arms the Axis field. Face and edge
  picks are stored parametrically: the face's centre or the edge's coordinates plus its
  exact face or edge index, the body's face/edge count and the axis when picked (the
  guarded topology Move and joints use, resolved as their `face-axis` / `edge` LineRefs)
  and the face's or edge's persistent name, found first (docs/TOPOLOGY_NAMING.md), so the
  pattern follows a resized or moved body, also when an earlier step adds or removes faces
  of it, survives timeline re-edit, Undo/Redo and project files, and a face that
  disappears turns the step into a repairable timeline error. The stored index, count,
  axis and centre are brought up to date whenever the name finds the face elsewhere. An
  older version reads the same file by the stored centre/coordinates (the same pattern
  until the body moves, then a repairable error), so no new file version. Every copy's
  faces are named under its instance (`<pattern>#<instance>:`), so what is picked on a copy
  follows upstream edits too. Full/Partial sweep, signed angle, quantity and direction
  distribution are explicit controls. 25 copies about a cup's wall preview in about
  1 s (Bodies, Features as new bodies) and 3.5 s (Features joined into the cup).
- Path: ordered connected sketch/body edges (analytic lines/arcs/circles), quantity,
  Spacing/Extent, start percentage/absolute distance, reverse, symmetric distribution
  and Identical/Follow Path orientation. Source-to-path offset is retained.
- Typed controls and actual press-relative canvas handles preview exact OCCT.
  Per-instance canvas/panel checkboxes suppress copies, never the seed. **OK/Enter**
  accepts one history step; **Cancel/Esc** restores accepted geometry. Releasing a
  drag, Tab, click-away and camera navigation do not accept. Timeline icons reopen
  using pre-pattern bodies. Missing references/invalid geometry refuse visibly.
- Speed of many-instance Bodies patterns (any kind): a preview resumes from the model before the pattern step and
  redraws no other body. Copies are exact transformed solids. The coincidence test, which compares every copy with
  every body, measures each body's exact bounding box and volume once per step rather than once per comparison. Each
  copy is drawn with its source's tessellation, face and edge records carried through the copy's rigid transform,
  rather than tessellating every copy and reading its faces and edges from OCCT again. This holds for any exact solid,
  whatever made it: a modelled body, an imported STEP / BRep solid, a linked or library part, a fastener or a converted
  mesh; the drawn copy is the same as tessellating it (same faces, edges, names, picks and measures; the mesh to its
  single-precision rounding). Mirror still tessellates its copies. Preview, OK, reopening and the
  geometry cache all draw copies this way, so they give the same model. A copy that a later step consumes is never
  drawn. One exception: a source shown only provisionally (a Move preview's carried record) gives its copies
  provisional records, which OK rebuilds by tessellation. Quantities typed while a preview builds are coalesced: the
  build in flight finishes and only the newest value builds next.

  Measured with `npm run bench:pattern-preview` (production build, a slat patterned about Z beside two filleted, drilled
  bodies, on a loaded development machine): Quantity 35 went from about 2.5 s to 0.24 s from keystroke to exact preview
  on screen, and Quantity 100 from 6.6 s to 0.47 s. `npm run bench:pattern-speed` gives the kernel's own phases in Node.
  `npm run bench:pattern-import` (Node, kernel time; a drilled, filleted cylinder through STEP export and import, Rectangular
  Quantity 11 and 51): 10 copies went from about 3.3 s to 0.6 s to preview and from 3.5 s to 0.9 s to reopen; 50 copies
  from about 16 s to 2.4 s to preview and from 16 s to 2.6 s to reopen (a loaded development machine).
  Features patterns repeat a Boolean per instance and re-mesh the bodies they change, so they are not faster (Combined
  Booleans is the faster mode there).
- Booleans (Features only): **Combined** applies every instance that changes a body in one Boolean, the same solid built much
  faster (a 100-slot circular cut pattern opens in about 2 s instead of 11 s); **One per instance** applies them one by one. A new
  Features pattern starts at Combined, which falls back to one by one wherever it cannot prove the same result. Combined is
  offered only when the selected steps are all Cut or all Join, and a new step stores it only where it applies (a pattern of a
  Fillet, or of instances the kernel applies one by one, stores no choice), so the file is saved at version 15 only when it uses
  Combined. An existing step
  keeps its own choice, and a step saved without one (every file from before) still builds one by one, exactly as before. Combined
  numbers the body's faces differently, which is why switching an existing step is left to **Speed Up Pattern**: on a Features
  pattern's timeline menu (one step), or Modify ▸ **Speed Up Patterns** / the command palette (every eligible step). It builds the
  whole document with the step combined, compares it exactly with the document as it is (the same bodies, volumes, areas, bounding
  boxes, centres of mass, faces and validity; every later step still building; the same sketch projections, joints and face
  appearances) and commits the steps that pass as one Undo step; a step that fails the check is left as it is and named, with the
  reason, in a note at the bottom of the viewport. While it checks, the note's **Cancel** (or Esc with no command open) stops the
  check and changes nothing; an edit made meanwhile then goes first. If the geometry engine is restarted during a check, the check
  ends with a note instead of starting over. When opening or rebuilding a document spends 3 s or more in such a pattern, the
  same note offers the command once per document per session (dismiss it with ×). See
  [PATTERN_CONTRACT.md](PATTERN_CONTRACT.md#speeding-up-existing-patterns). `npm run bench:pattern-speedup` times it in Node.
- Features mode also repeats Offset Face, Draft, Delete Face, Replace Face, Move Face and Mirror by
  their exact material change (the step runs once, and each body's before/after Boolean difference is
  added and removed at every instance, like fillets and face edits); Split Face (no material change),
  Scale (whole bodies) and Remove are refused with a reason. Patterns of those steps are file version 10.
- Features repeat exact operation tools, including actual Cut/Join, not the already
  cut stock. Generated bodies remain usable by downstream modeling.

In the contextual **SKETCH** ribbon, **Pattern / P** collects sources or uses current
selection. Rectangular/Circular provide linked live geometry, direction/center picks,
typed/drag controls, suppression and retryable solver diagnostics. **Create Pattern /
Enter** accepts one local draft operation; **Cancel/Esc** discards only that pattern
session. An offset blue glyph reopens the recipe; Delete Pattern keeps the sources.
Source dimensions and point/radius edits drive copies; closed loops feed exact profile
Extrude. Draft Undo/Redo is separate from Finish Sketch and document Undo/Redo.

**Limits/qualification:** Identical compute only, no Faces/Components mode or sketch
Path Pattern. Exact body-edge/face references require repair when their geometry is
lost. Solid symmetric quantities count total slots, alternating seed-first sides
(even totals are not centered); sketch symmetric quantities count each side including
the source. These are explicit semantics, **not verified Fusion numeric
equivalence**. See [PATTERNS.md](PATTERNS.md) and the backend contracts
([PATTERN_CONTRACT.md](PATTERN_CONTRACT.md), [SKETCH_PATTERN_CONTRACT.md](SKETCH_PATTERN_CONTRACT.md)) for coverage and gaps.
Patterns are saved with the project file (File menu).

Run `npm run build` then `npm run test:browser:pattern` for real-pointer development
and production passes. `CHROMIUM_PATH` selects an existing browser;
`PATTERN_EVIDENCE` selects a screenshot directory (default ignored `.cache/pattern`).
Keep `npm test`, `npm run test:browser` and `npm run test:browser:sketch` as regressions.

## Construction planes

**Construct** offers Offset, Angle, Midplane, Through Two Edges, Through Three
Points, Tangent, Perpendicular to Plane and Along Path. Pick references in the
viewport or Browser, type a value or drag the arrow/arc, then OK/Enter to accept
one Undo step or Cancel/Esc to discard. The arrow and arc are the face gizmo's (coloured by the
world axis they are drawn in, faded when they cannot be dragged from the view); after a drag the
value can be typed at the handle, in the panel's unit. Planes can be hidden independently and
re-edited from the timeline; plane-only documents have no bodies or volume.

Boxes, cylinders and planar sketches can use `{ construction: id }` supports. Symbolic primitive
and plane references replay their dependents when edited; picks on modified
bodies are fixed snapshots. Construction and Combine coexist with the bounded
exact-history/display cache. A successful empty downstream Cut preview stays
empty, while a terminal reference-only plane preview retains accepted solids
without a worker replay. Invalid edited features are refused; failed downstream steps remain visible in the timeline for repair.

See [CONSTRUCTION_PLANES.md](CONSTRUCTION_PLANES.md) for all eight methods and
their geometry limits, and *Construction axes and points* below. This is not full Autodesk Fusion parity: there are no
path-chain references, Offset To Object or arbitrary-point entry (planes, axes and points are saved with the project file and can
be renamed in the Browser).

## Construction axes and points

**Construct ▸** lists, after the eight planes, Fusion's six axes and six points. They use the same CONSTRUCTION GEOMETRY panel
as planes: pick the references in any order on the canvas or in the Browser, see the result live (a dashed orange axis whose
dashes keep their size on screen, or a small round point marker of constant pixel size), OK/Enter makes one timeline step and
one Undo step, Esc/Cancel discards it, a tile re-opens it, and a refused result (parallel planes, skew edges, coincident points)
keeps the command open with the reason. Browser ▸ Construction lists planes, axes and points with an eye (view only) and an
inline rename (double-click or F2; the same undoable rename as the timeline). The Select tool picks them behind the new
**Construction** filter (and selectable canvases behind **Canvases**).

| Type | References | Result |
| --- | --- | --- |
| Axis Through Cylinder/Cone/Torus | a cylindrical, conical or toroidal face | its axis (drawn along a cylinder's height) |
| Axis Perpendicular at Point | a click on a flat face, origin or construction plane | the normal at that point (stored as the point's plane coordinates, so it rides with the face) |
| Axis Through Two Planes | two planes / flat faces | their line of intersection |
| Axis Through Two Points | two vertices, sketch points, construction points or the origin | the line through them |
| Axis Through Edge | a straight edge, sketch line, origin or construction axis | that line |
| Axis Perpendicular to Face at Point | a plane / flat face and a point | the face normal through the point |
| Point at Vertex | a vertex, sketch point or the origin | that point |
| Point Through Two Edges | two straight edges / sketch lines / axes that meet | their intersection (skew or parallel is refused) |
| Point Through Three Planes | three planes / flat faces | their common point |
| Point at Center of Circle/Sphere/Torus | a circular edge (any body), sketch circle, arc or ellipse, sphere, torus | its centre |
| Point at Edge and Plane | a straight edge / axis and a plane | where it crosses the plane |
| Point Along Path | an edge (straight or circular) or any sketch curve; *Proportional* 0–1 or *Physical distance* (mm) | the point that far along (ellipses and splines by exact numeric arc length) |

**References follow upstream edits.** Box faces, edges and vertices, cylinder caps and walls, tori and spheres of unmoved
primitives, sketch points, lines and curves, origin geometry and other construction planes, axes and points are stored
symbolically, so editing them moves the axis or point and everything built from it in the same replay. A pick on a body that no
primitive owns any more (a Revolve's cone, a moved or combined body) is stored as an exact fixed snapshot of that curve or surface
that names its body, so deleting that body's feature is a repairable timeline error. Where the picked edge, vertex or face has a
persistent name (an edge's segment, a vertex's point, a circular edge's curve, a cylinder's, cone's or torus's surface, and a flat
face picked for an axis's or point's plane slot or for Axis Perpendicular at Point), the step stores it beside the snapshot or the
plane (`refNames`), and the snapshot follows that item through upstream edits of its body: the kernel finds it by its name and brings
the snapshot up to date, keeping the sense it was picked with; an item that is gone, or no longer straight, circular or of its
surface kind, makes the step a repairable error, never another item. Axis Perpendicular at Point keeps the point it was clicked at,
in its face's plane, and takes the face's plane: it follows the face along its normal and its tilt, not a slide of the face within
its plane (a face moved or resized sideways leaves the axis where it was, which may then be off the face). A snapshot picked where
the body has no names (a step not named yet made it last) stays where it was picked, as before. An axis or a point saved by a version
before these names, whose plane slots stored the face's name without following it, keeps its planes where they were stored, as that
version does (the Construct tool still writes those names, `faceNames`, and they are still not read). A reference that disappears is
always an error on the step (and on its dependents), never a nearest guess; Delete lists the dependents.

**Persistent names in project files.** A face or edge picked where the part's names differ from those version 21 gives (a
face-edited body, a Shell face over two kept faces of one plane, a body joined with one of those) stores its name marked `full`,
which is matched against all of the names version 22 gives; a project holding such a name is file version 22, which older builds
refuse as newer. A face or edge picked where the names differ from those version 22 gives (a pattern's or a Mirror's copy, a face a
copy merged into, a body a Combined pattern made) stores its name marked `full: 23`, matched against all of the names; such a
project is file version 23. Every other stored name is written as before and resolved exactly as version 21 resolves it
([TOPOLOGY_NAMING.md](TOPOLOGY_NAMING.md)). So a pick on a pattern's or a Mirror's copy, or on any face or edge of a body a Combined
Features pattern made (a new Features pattern is Combined by default), makes the project file version 23 (24 when its drawing sheets
also have dimensions or notes: that version holds both). Re-editing a Fillet or
Chamfer saved by an older version on such a body and pressing OK stores the newer form of the names of the edges it brings up to
date (those that moved since it was saved), and so can raise the file's version.

**Where axes and points are accepted** (`{ construction: id }` in a line or point slot):
plane types (Plane at Angle about an axis, Plane Through Two Edges with axes, Plane Through Three Points with construction or
sketch points, Plane Perpendicular to Plane, Tangent Plane through an optional point, Plane Along Path on sketch curves and any
circular edge); Revolve's Axis (which, like Circular Pattern's Axis and Move/Copy's Rotate axis, also takes a cylindrical, conical
or toroidal face's axis and a circular edge's axis through the shared picker `src/axis-pick.js` and resolver
`src/move-kernel.js resolveRefGeometry`); Rectangular Pattern directions and Circular Pattern axis; Split Body's axis tool; Hole (Single
Hole: click a construction point while the face field is armed, the centre then follows the point); Measure (construction points,
as exact points); sketch Project (an axis projects as a linked line, a point as a linked point; constraints and dimensions can use
them); Move/Copy's Rotate axis and Point to Point / Point to Position points, and Align's geometry (`construction-axis` and
`construction-point` references, resolved through `src/move-construction-adapter.js`, so the move follows the axis or point and a
deleted one is a repairable error); Scale's point (the scale point then follows the construction point). Browser rows of axes and
points feed whichever field is armed. Not wired: Draft's pull direction and neutral plane take construction *planes* (Draft's
Fixed Plane model needs a plane; an axis as the pull direction is not offered), axes in Measure (points only), Move's Set Pivot
snapping (it snaps to model geometry), and Mirror (it takes planes; build the plane from axes first).
Point Along Path is typed, it has no drag handle. Projects that use axes or points are file version 8 (or 9 when they also use the Move/Align additions).

## Insert Canvas and Decal

**Insert ▸ Insert Canvas…** (or the ribbon's canvas button, or drop a picture on the canvas) reads a PNG, JPEG or WebP picture
(an SVG picture is rasterised to PNG at up to 2048 px), at most **4 MB** and 8192 px a side, locally. Pick an origin or
construction plane (canvas or Browser row) or a flat face; the CANVAS panel then sets X / Y, Rotation, Scale (uniform, or Scale X
and Y), Flip horizontal / vertical, Opacity, Display Through (drawn over the bodies), Selectable and Renderable (stored for Fusion's
render workspace, which this app does not have). On-canvas handles move (centre), scale (corner), stretch (edge midpoints) and
rotate (the handle above the top edge); releasing a handle commits nothing. **Calibrate…** (panel, or the ⇔ button of its
Browser row): click two points on the picture, type their real distance, Apply: both axes scale by the same factor about the
first point. One pixel is 0.1 mm at scale 1. Browser ▸ Canvases lists them with an eye, rename, Edit Canvas, Calibrate and
Delete; right-click a row to edit. A canvas is a timeline step that follows its plane or face, never geometry: not in bodies,
volume, exports, Measure or analyses, and not picked by anything unless Selectable.

**Insert ▸ Decal…** puts a picture on one flat face or one cylindrical face (wrapped round its axis: X is the arc length) of a
body, with the same placement, flip, rotation and opacity values; Chain Faces is shown off and is not available. The decal paints
the face's own triangles (so it stops at the face's edges), follows a primitive's face symbolically, and is a repairable error
when its face is gone (checked by the kernel). Other curved faces are refused. Browser ▸ Decals lists them. Canvases and decals
keep their picture in the project file (file version 8).

## Sketch Text

**Sketch ▸ Create ▸ Text** (the Text button in the SKETCH ribbon's Create group, or the Create menu) writes text into the sketch,
as Fusion's Text does, so a label or part number can be engraved (Extrude **Cut**) or embossed (Extrude **Join**). Design notes:
`docs/SKETCH_TEXT.md`.

- **Placing**: with the Text tool, click where the text goes (or type Local X / Y and Enter point). That point is the text's
  **anchor**; object snaps apply (on an existing point the text shares it; on a curve, a midpoint or an intersection it is held
  there). The **Text** panel opens with a live preview; another click moves the new text. Placing by dragging a frame is not
  offered: the text's frame follows from its height and alignment.
- **The panel**: the string (several lines: Enter starts a new line), **Font**, **Height** (mm, the height of a capital letter;
  numbers, parameters and expressions like every dimension field, kept with the sketch and listed as *Text Height* in Change
  Parameters), **Angle** (of the baseline, degrees), **Bold** / **Italic** (offered only where the family has that style),
  **Horizontal** (Left / Center / Right of the anchor) and **Vertical** alignment (Bottom: the last line's baseline on the anchor;
  Top: the first line's capital height; Middle: halfway) and **Mirror** (reads backwards, flipped about the anchor). **OK**
  (Ctrl+Enter, or Enter in any other field) adds the text, or its changes, as one draft Undo step; **Cancel** (Esc) leaves the
  sketch as it was.
- **Fonts**: two families are bundled (SIL Open Font License, see `THIRD_PARTY.md`): **Cantarell** (sans-serif: Regular, Bold,
  Italic, Bold Italic) and **B612 Mono** (monospaced, Regular). No system fonts and no network fonts are used. Characters the
  font lacks are refused with a message that names them (*The font Cantarell has no "क": remove them or choose another font.*).
  The font files are separate assets loaded on first use (the Text tool opens, or a document with text is shown or built), each
  once per page; the engine workers get the page's bytes. A page with no text loads no font. A document with text is built only
  once its font is there, never without its letters. A font that cannot be loaded is reported where the text is: *did not arrive
  (nothing received for 20 s). Check the connection; it is tried again with the next change.*, or, when the server no longer has
  the file (the app has been updated since the page was loaded), *… Save your work, then reload the page.*
- **Editing**: double-click a text (in the Select tool), or right-click it and choose **Edit Text**, to reopen the panel;
  Delete removes a text with its baseline. A double-click on a text of a finished sketch (construction text included) opens the
  sketch with the panel on it.
- **Constraints**: a text is kept as text (not exploded into curves) and placed by its **baseline**, a construction line from the
  anchor along the writing direction, which it owns. Coincident, Fix, Horizontal / Vertical, distances from the anchor and an
  Angle dimension on the baseline constrain and dimension the text like any other point and line; dragging the baseline's end
  turns it. The text is fully constrained when its baseline is. When constraints hold the angle, the panel's Angle refuses to
  turn it and says which line holds it. The baseline is the text's frame, not geometry to cut: Trim, Break, Extend, Fillet and
  Chamfer do not act on it (a pick passes to the nearest other curve, or says so) and do not cut or extend other curves at it, so
  the text never jumps.
- **Profiles**: every letter outline is an exact closed loop of the font's lines and Bézier curves (TrueType quadratics raised
  to exact cubics; nothing is approximated by polylines) and nests like other closed geometry: the inside of an "O", "A" or "8" is
  a hole in its letter and a region of its own. A single click on a letter picks the **whole text** for Extrude; Alt+click picks
  one letter region, and Ctrl/Shift add and remove as usual. An Extrude of the whole text
  stores `text:<id>`, so it follows the string when the text is edited later (Edit Sketch, change the string, Finish: the body
  follows). Revolve and Sweep pick the whole text the same way (Alt+click for one region); Loft takes one region per section.
  A picked letter keeps its identity through string edits: in "AB" a picked "B" is still "B" after typing "X" in front. A picked
  region also keeps its meaning through a change of font or style: the dot of an "i" stays the dot, the lower counter of a "B"
  the lower counter. When the picked letter (or counter) is deleted or replaced, or the new font draws the letter without that
  region (another number of holes or pieces, or a split counter such as "ø"'s, whose halves cannot be matched across fonts), the
  feature reports *The picked letter is no longer in this text: select the letter again.* instead of using another region. Text inside a closed profile makes holes in it (the plate around
  engraved letters).
- **Touching letters** (bold and italic pairs such as "fï", or a row of dashes) are united into one exact profile: the kernel fuses
  their faces (OCCT Boolean union, exact curves kept) when the profile is built, so they extrude as one region, and the plate
  around them gets one hole. Letters that meet only at a point, or a pair that cannot be united exactly, are refused naming the
  characters, as is a letter that reaches into another letter's counter.
- **Refused, not repaired**: a text whose outlines cross or touch other sketch curves or another text, or a glyph drawn with
  overlapping outlines: the message names the text and where. Construction text (Normal /
  Construction) is drawn but makes no profiles. Mirror and Sketch Pattern refuse text (copy it with Move/Copy, and tick Mirror
  in its panel); Move/Copy moves or copies it with its baseline.
- **Not offered**: text on a path (along a curve), fitting text to a frame, letter spacing and explode-to-curves are out of scope.
- Sketches with text are project file version 19 (`src/project.js`); others keep their version.
- Performance: a sketch with a few hundred characters stays responsive, also inside a round plate (letters are tested only
  against the parts of other curves whose boxes they meet). Letter outlines are laid out once per string, font and height and
  only moved as a whole when the anchor moves; finished sketches draw them on the GPU path like other sketch curves.

Tests: `tests/sketch-text.test.js` (fonts, layout, exact outlines, holes, profiles, refusals, draft operations, constraints,
parameters, file version), `tests/sketch-text-kernel.test.js` (engraved and embossed volumes against the real kernel, a changed
string, the version-19 fixture, letter keys, united touching letters, Revolve of a text), `tests/sketch-text-edits.test.js`
(letter identities, regions through font and style changes, the baseline and the modify tools, touching letters, a few hundred
characters in a circle, the worker's font requests), `tests/sketch-text-font-fetch.test.js` (stalls, 404, messages),
`tests/sketch-text-dependency.test.js` (the OpenType parser that comes with replicad) and the sketch tools
browser runner (`npm run test:browser:sketch-tools`: fonts loaded on first use, once; place, edit, engrave, change the string
through Edit Sketch; a construction text opened by double-click; saved and opened in a cold page, first built with its text).

## Insert SVG and Insert DXF

**Insert ▸ Insert SVG… / Insert DXF…** (also on the SKETCH ribbon's INSERT group, or drop the file on the canvas) put a drawing
into the sketch being edited (one draft step; Finish Sketch commits it) or, with no sketch open, into a new sketch on a picked
plane or flat face (one timeline step). The panel sets X / Y, Rotation, Scale and Flip horizontal / vertical (with a green
preview on the plane) and says what will be created and what was skipped. Everything stays exact: lines are lines, circles and
circular arcs are circles and arcs, ellipses and elliptical arcs (and circles under a stretching transform) are the sketcher's
ellipses and ellipse arcs, and quadratic and cubic Béziers are two-point fit-point splines whose end tangents make them exactly
that Bézier (the sketcher's spline is made of cubic Bézier spans); a Bézier handle of zero length is given a 1e-6 handle.
Coincident end points are shared, so closed outlines become extrudable profiles. Inserted geometry is ordinary sketch data.

- **SVG** (parser written for this app): `path` (all commands, relative and absolute, arcs with radius correction), `rect`
  (rounded corners as quarter ellipses), `circle`, `ellipse`, `line`, `polyline`, `polygon`, nested `g` / `svg` / `symbol` and
  `use`, every `transform`, and `width` / `height` / `viewBox` / `preserveAspectRatio` to millimetres (96 px per inch).
  Text, images, CSS style sheets, clip paths, masks, markers, patterns and gradients are skipped with a count; fills and strokes
  are never turned into outlines (a path is its centre line). Limit 20 MB.
- **DXF** (ASCII only; binary is refused; parser written for this app): LINE, CIRCLE, ARC, ELLIPSE, LWPOLYLINE and POLYLINE
  (bulges as exact arcs), SPLINE (non-rational degree 1–3, converted span by span to exact Béziers; rational splines and splines
  given only by fit points are refused with a count), POINT, and INSERT of blocks (base point, scale, rotation, arrays, nesting).
  Entities whose extrusion is −Z are mirrored exactly; others tilted out of XY are skipped. Units from `$INSUNITS` (override in
  the panel; unitless files default to millimetres), and a Layers list filters what is inserted. Limit 50 MB.

Run `npm run test:browser:construct-insert` after `npm run build` for the real-pointer suite (every axis and point type, Revolve
and circular Pattern about a construction axis, Canvas with a drag and Calibrate, SVG and DXF to an extrude, a Decal, Browser
visibility and rename, timeline re-edit, Undo/Redo, save and reopen) in development and production; `tests/construction-axes.test.js`,
`tests/insert-import.test.js` and `tests/construction-insert-kernel.test.js` hold the exact cases.

## Combine / Merge (Fusion-style)

**Modify ▸ Combine** (or the Combine ribbon icon) operates on bodies that already
exist. Pick one **Target Body**, then one or more **Tool Bodies** on the canvas or
in the Browser. Click either selection field to change it; clear a field with ×
or remove an individual tool with its chip. Preselected bodies fill the fields
in selection order; with exactly two bodies and no preselection both are filled.

- **Join** fuses the selected bodies into one connected solid. A later-picked tool
  may bridge earlier disconnected tools; unrelated touching bodies are not absorbed.
- **Cut** removes all tool volumes from the target. A split becomes separate bodies;
  a fully consumed target disappears.
- **Intersect** keeps the target's overlap with the union of the tools, including
  separate overlap pieces. No overlap is refused rather than accepted as empty.
- **Keep Tools** preserves the original tool bodies; otherwise successful operations
  consume them.

The worker previews exact OCCT geometry. **OK/Enter** accepts the whole command
as one Undo step; **Cancel/Esc** restores the input, and navigation never confirms.
Double-click its timeline icon, or choose **Edit Feature** from its context menu, to
re-edit the operation, target, tools or Keep Tools using the bodies before the operation.
Later features replay; steps whose references break remain in the timeline marked as errors. The first result retains
the target's body id. Changed target faces use fixed placement planes.

## Modeling timeline

Renaming a regular step keeps the accepted geometry, including on Undo and Redo at the same marker.
Assets that name their bodies and documents with failed steps are re-evaluated to update names and messages.
Large imported meshes still undergo validation on open. Their coordinate and index buffers are skipped when
looking for named dependencies.

OK validates the final inputs and keeps the resulting exact bodies available for inspection and export.
When the engine confirms that the complete result matches the displayed preview, it can reuse the display
buffers. An unfinished preview, a different operation or a provisional display carried through a Move
cannot substitute for the final result.

Click a tile to select it. Double-click or right-click **Edit Feature** to open its editor.
Use the beginning/back/forward/end controls, drag the amber marker, or focus the marker and
press the arrow keys or Home/End to view earlier model stages. Future tiles remain dimmed;
future bodies, sketches and planes are absent from the viewport and picking lists.
Navigation is separate from Undo/Redo. Finish or cancel an active command before navigating
(see below for what the steps themselves do while a step is being edited).
The tiles span the whole bottom bar; when they overflow, the mouse wheel anywhere over the bar
(or a horizontal trackpad swipe) scrolls them sideways without moving the marker or the selection.
A tile's tooltip names its step.

Creating while rolled back inserts the feature at the marker and advances it past the new
step, preserving the later recipes. Rolling forward rebuilds those steps. Right-click also
offers **Rename**, **Suppress/Unsuppress**, **Roll Here** and **Delete**. Keyboard alternatives:
Shift+F10 opens the menu, F2 renames, Delete or Backspace opens deletion, and Alt+Enter edits.

**Selecting several steps.** A plain click selects one step. Ctrl+click (Cmd+click on macOS)
toggles a step in or out of the selection. Shift+click selects the contiguous range from the
anchor to the clicked step, in either direction. The anchor is the last step you plain-clicked
or Ctrl-clicked, including one you toggled out. Shift+Ctrl+click adds the range to the
selection. Shift+Left/Right on a focused step extends the selection from the anchor. Steps
after the marker can be selected too, and selecting never moves the marker. Right-clicking a
selected step opens the menu for the whole selection; right-clicking any other step selects
only that step first. On a selection, **Delete** asks about the dependents of all the steps in
one dialog. **Suppress** suppresses them all, or offers **Unsuppress** when every selected step
is already suppressed. **Roll Here** moves the marker to after the last selected step. Each
of these is one Undo step. **Edit Feature** and **Rename** need exactly one step and are
disabled for a multi-selection. Delete from the keyboard acts on the selection when the
focused step is part of it, otherwise on the focused step. Focus then moves to the step that
takes the first deleted step's place. Selected steps carry `aria-selected="true"`.

**While a step is being edited.** This covers any existing step reopened for editing: from
the timeline, from its face on the canvas (a fillet or chamfer), or from the Browser. The
step gets a green frame and `aria-current="step"`, apart from the blue selection and the
amber marker. It is also scrolled into view. The marker keeps showing how far the model is
rolled back. The strip stays usable, and these interactions are defined:

- **Delete** (menu, Delete or Backspace) works on the edited step and on any other step. The
  delete dialog opens while the edit is still open and says the edit will be cancelled.
  **Cancel** in the dialog keeps you editing. Choosing a Delete option cancels the edit as Esc
  does, restoring the accepted step, then deletes in one Undo step. Undo brings back the
  accepted step, not the unapplied values.
- **Clicking or double-clicking another step** ends the edit the way Esc does, then selects
  that step or opens it. Ctrl, Shift and Shift+Arrow selection that reaches another step works
  the same way. Clicking the edited step itself only selects it, and opening it again does
  nothing.
- **Unapplied changes are never lost silently.** If the edit differs from the accepted step,
  the timeline first asks **Apply**, **Discard** or **Keep Editing**. Esc in that dialog also
  keeps editing. Apply commits the edit as OK does, as one Undo step. If the edit cannot be
  applied, it stays open and nothing else happens.
- **Rename, Suppress/Unsuppress and Roll Here** end the edit in the same way (asking first
  when there are unapplied changes), then act.
- **The marker and the playback controls** (beginning/back/forward/end, dragging, and the
  marker's keys) wait until you finish or cancel the edit. Moving the marker would change
  which later steps the open preview rebuilds. To roll somewhere else, use **Roll Here**,
  which ends the edit first.
- **Right-click** and moving focus with the arrow keys never end the edit. Only the command you
  choose does. Enter still means OK and Esc still means Cancel for the open edit.

Creating a new feature, and editing a sketch (which has its own Finish and Cancel Sketch),
still lock the timeline as before. Pattern > Features still turns the steps into pick targets.

**Edit context.** While an existing step is open for editing, a label at the top of the canvas names it by its
custom name and step number ("Editing Bracket · Step 12 · Extrude 3"; "Editing Extrude 3 · Step 12" without a
custom name), so two steps with the same name are told apart. It follows renames and Undo, and goes when the
edit ends (`src/edit-context.js`).

**Long timelines.** The strip updates tile by tile, keyed by step: a change rebuilds only the tiles whose look
or text changed and moves only tiles that are out of order. Renaming one step of a 79-step assembly (where about
30 tiles are in view at 1280 px) replaces that one tile; every other tile keeps its element, the keyboard focus
stays on the renamed step (also after Undo) and the strip keeps its scroll position. Suppressing, failing,
rolling the marker or changing a step's component colours rebuilds just the tiles affected
(`src/timeline-reconcile.js`, `npm run test:browser:timeline`).

Deletion lists transitive dependents and requires an explicit choice to delete them together
or keep their recipes for repair. Independent features stay. Suppression retains the recipe
and temporarily omits its geometry; unsuppressing replays it. Failed downstream steps have
red tiles and an explanatory tooltip. Fix their settings or sources, or delete them; Undo
restores the complete transaction. For example, an orphaned Move can select a surviving body
as its new source. A sketch with a missing support requires repairing its support first.
Boolean tools without a named target conservatively depend on preceding stock operations;
the deletion dialog shows those possible dependencies before any cascade.

**Rebuilding only what an edit affects.** Editing, previewing, suppressing or deleting an early
step no longer runs every later step again: a later step whose inputs did not change (its own
settings, the bodies it names or its Boolean reaches, the steps it repeats) takes its earlier
result, so editing one part of a 300-step assembly costs that part's steps. The result is
exactly a full rebuild's. Steps that read every body (Mirror, joints, Split, anything with an
extent of All, imports) run again after any change before them, and suppressing or deleting a
step that makes a body replays everything after it, as before. **Engine > Rebuild Only What
Changed** (also in the command palette) turns this off, so a result can be checked against a
plain replay of every step: the setting is kept in the browser, every geometry engine of the page
restarts (every tab's, and those building linked parts), and shapes kept on this PC with the
setting on, or shared through the project store with it on, are never read with it off (each setting keeps its own). `?stepReuse=off` in the
address does the same for one page load. A Fillet or Chamfer being edited is always built again
with its stricter checks, never taken from an earlier result or from shapes kept on this PC. See
`docs/STEP_REUSE.md`.

Names, suppression, parameter edits and deletion are undoable transactions. Pattern instance
suppression remains independent of whole-feature suppression. Names, suppression and the marker are saved with the project file.

Run `npm test`, `npm run build`, and `npm run test:browser:timeline` for focused verification.
The timeline browser checks run against both development and production builds.

## Box workflow (Fusion-style)

The workspace follows Autodesk Fusion's layout in a near-black theme (charcoal chrome over a black canvas): a **Design** shell with the
**SOLID** ribbon tab (a contextual **SKETCH** tab appears only while a sketch is being edited;
there are no other tabs, and tools whose prerequisites are missing are listed but disabled, their tooltip saying why),
a **File** menu, a **Browser** tree, a ViewCube, canvas controls, a recovery bar (shown only when unsaved work from an earlier session is found) and a **Timeline**.

The ribbon is optional: the app-bar button beside Undo/Redo, or **Ctrl+F1**, hides and shows it, and the
choice is remembered on this computer. The Timeline and Browser always stay. While the ribbon is hidden,
commands are reached through the command palette or their keys, and the sketch palette shows its own
**Finish Sketch** / **Cancel Sketch** (`src/ribbon-toggle.js`, `npm run test:browser:ribbon-toggle`).

When the window is too narrow for every SOLID ribbon group (at 1024 px, say, or the same width reached by browser zoom),
a **MORE** button appears at the right end of the ribbon's tab strip. Its menu (*More ribbon tools*) lists the groups that are off
screen at either end of the ribbon, each with its tools and its own menu (*Inspect menu…*, *Insert menu…*, *Select menu…*). Every
entry runs the real ribbon control: a tool entry clicks the ribbon button, with its enabled and pressed state copied (also while the
menu is open), and a menu entry opens the group's real menu under its button, which the ribbon scrolls back into view. Down / Up on
**MORE** open the menu; in it Down / Up (wrapping), Home / End and Enter work, Esc closes it and returns focus to **MORE**, and Tab
closes it. While everything fits the button is not shown and the ribbon is laid out as before; it follows window resizes and zoom,
and is not shown for the SKETCH tab (`src/ribbon-overflow.js`, `src/ribbon-overflow-ui.js`, `npm run test:browser:ribbon`).

**Command palette.** **Space**, **Ctrl+K**, **S** outside a sketch (inside one S is the Select tool), or the
magnifier in the app bar opens a search box over the workspace. Space keeps its usual meaning in a text field
and on a control reached with the keyboard (Tab), where it presses that control. It lists every command in the ribbon menus of the tab that
is showing (SOLID, or SKETCH while a sketch is edited), the File menu, Undo/Redo, Finish/Cancel Sketch and the
view controls, each with its group, its shortcut and whether it is available now. Type part of a name, a group
or a description (`fil`, `modify offset`, `rvl`); ↑/↓ move, Enter or a click runs the command, Esc closes.
Running a command clicks its ribbon button, so it behaves exactly as from the ribbon; an unavailable command
is shown dimmed, does not run, and its row says why instead of its description ("Not available now · Needs a body
with edges", "Not available now · Fillet can't be applied: …"). With nothing typed the last eight commands used come first (remembered on
this computer). While it is open no key reaches a modeling shortcut
(`src/command-palette.js`, `npm run test:browser:command-palette`).

**Your own keys.** In the palette, **Tab** (or a right-click) on a command asks for a key; the next key pressed
becomes that command's shortcut, shown on its row in the accent colour. A custom key wins over a built-in key of
the same name (the built-in returns when the custom one is removed), a key moves if it is given to another
command, **Backspace** in the key request removes it, and keys with a fixed meaning (Esc, Enter, Tab, Space,
Delete, Ctrl+K/Z/Y/S/O, Ctrl+F1, Ctrl+Tab and Ctrl+Shift+Tab (Next / Previous Document), and the reload keys Ctrl+R and F5) are refused. Keys are remembered on this computer. A custom key does nothing
while a text field has focus or a size is being typed (`src/keymap.js`).

**Available now.** **Shift+Space** opens the palette listing only the commands that would run right now with
the current selection, without the File, Edit and View entries.

**This model.** While something is typed, the palette also lists the matching parts of the open model in a
separate **This model** group under the commands (the commands keep their ranking, recents, pins and keys).
It finds timeline steps by their custom name, default name ("Box 2"), feature type, description, step number
(`12`, `#12`, `step 12`) and status (`failed` / `error`, `suppressed`, `future` / `rolled back`); bodies by
their Browser name (`Body3`), their own name and their component; and components by name. Each row says where
the result is and its status ("Step 12 · Extrude · Failed"); two steps with the same name are counted ("(2 named
so)") and told apart by their step numbers. **Enter** on such a row reveals it: a step's tile is scrolled into
the middle of the strip, marked for a moment, selected and focused (so Enter there edits it); a body's or
component's Browser row is scrolled to and marked; and its geometry on screen is tinted as when its Browser row
is pointed at. Revealing is view only: it never moves the marker, shows or hides anything, adds to history or
moves the camera, and never opens an edit. What it cannot show is said in a note at the bottom of the canvas: a
step after the marker, suppressed or failed has no geometry on screen; a hidden body is not tinted; a collapsed
Browser folder, a hidden Browser, or a running command that owns the canvas. **Alt+Enter** (or the row's
**Edit** mark) is the separate Edit action: it opens the step, or the step that made the body, as the tile's
Edit Feature does; for a suppressed step or a component it says why not and the palette stays open. Model rows
are never recent commands, cannot be pinned (Ctrl+Enter) and cannot be given a key (Tab): the hint says so
(`src/model-search.js`, `src/model-reveal-ui.js`, `npm run test:browser:command-palette`).

**Moving between commands (Fusion's way).** Starting a Solid command while another is open, by its key, the
ribbon, a menu, the palette, the radial menu or Repeat, does what **OK** would do to the open command and then
starts the new one, in one action: Fillet open with a valid size, **M** puts the fillet in the timeline (its own
Undo step) and opens Move. An open command with nothing picked yet (an empty Move, a primitive still choosing its
plane, a Combine without tools) is cancelled quietly instead. One that cannot be applied stays open and does not
start the new one: while its error shows, the other tool buttons are unavailable and say why, and a key or a commit
that fails in the geometry engine puts "Fillet can't be applied: <reason>. Fix it or press Esc." in the status
line (and in the panel's note line where it has one). Starting the open command itself again changes nothing
(Measure's button still closes Measure, a joint tool still toggles its command). Read-only and metadata commands
(Measure, an Inspect analysis, Appearance, Physical Material) are closed, keeping an analysis whose OK is
available. Measure itself never ends an open command: Fusion runs Measure inside the command. Here it runs on top of
the parameter edit of a primitive (Box, Cylinder, Sphere, Torus, Coil), which it pauses until it closes (Inspect >
Measure); during any other command it stays unavailable (and says so) until that command ends. Not ended this way: a sketch (finish or cancel it; its profile Extrude does take part), a joint being
dragged, the Component Library and anything while the engine is busy (an Undo, a timeline marker move, an Open, an
Apply: "Wait for Undo to finish (Esc stops it)"). The Insert menu keeps its old rule (its file pickers need the
click itself), and view, file and selection commands are never affected. A command that cannot start says why
wherever it is started: in the status line (or the open command's panel, when that command blocks it) after its key or Repeat, in its palette row, in the radial centre and in
the ribbon tooltip (engine loading or stopped, an operation running, a sketch open, an open command that cannot be
applied or may not be ended, or what the command needs: "Needs two bodies", "Needs an exact solid body").

**Errors where you are looking.** Every command panel shows its own failures in its note or error line (Fillet/Chamfer, Box
and the other primitives and Construction geometry have one of their own; Shell, Combine, Move and Press Pull show the geometry
engine's refusal there too), and only there: not in the status line, not on the canvas. Where the failure concerns one input (a
Fillet or Chamfer size, a Shell thickness, an Extrude distance or taper) the line sits just below that input, which is marked
invalid, and OK is described by the line; it clears as soon as the input changes or the preview succeeds, and with the command.
A step that fails when the timeline is rebuilt (after an upstream edit, on open, after Undo or Redo) shows on its timeline step
and in one notice at the bottom of the canvas that names it ("Round 1 could not be rebuilt. …") with **Edit Round 1** to repair
it and **Dismiss**; it waits while a command is open and goes when a rebuild succeeds. A dismissed notice stays hidden while that
failure lasts unchanged, through other commands and edits, and shows again only when it changes or comes back after going away.
The same notice carries failures no panel owns: a failed save, open or export, the geometry engine stopping, a command refused
before it could open (a Fillet on an edge that cannot be rounded). The status line never shows an error; a dialog only asks for
a decision. Every place uses the same sentence, from one module (`src/messages.js`); [MESSAGES.md](MESSAGES.md) has the rules
and where each message shows. A failure reads in
plain words, without the engine's "OCCT … failed:" prefix, and says what to try, with advice that fits the command: "The shell
cannot be made at this thickness: the offset walls would cross each other or split the body. Try a smaller thickness, a different
selection, or another offset type." The engine's own words stay available as the line's tooltip (and `data-raw-error`). One
table in `src/kernel-failure.js` (`plainFailure`) turns the raw texts into sentences; `tests/failure-text.test.js` lists them.
Clicking a blocked ribbon button says why, as its key does: in the open command's panel when the open command is what blocks
it ("Fillet can't be applied: …") when that panel has a message line, otherwise in the status line ("Needs a body with edges"),
so the reason is always visible in exactly one place.

**Status line.** It says what the geometry engine is doing from the moment it starts ("Undoing… · Esc stops it", "Fillet ·
Updating preview…", "Confirming shell…"); once that has taken longer than a moment (about 300 ms) a small spinning ring joins
it, so quick previews never flicker, and after a second the Stop button. A long rebuild (Open, a recovery restore, Undo, Redo,
a marker move, Suppress, Delete, a parameter change) also says how far it is once it has run for a second: "Opening the
project… step 161 of 309 · Esc stops it", or "step 3 of the last 9" when the first steps came from a checkpoint the engine
already held; a step that has been running for a second and a half is named ("step 161 of 309 (Pattern 2)"), so a slow step
can be found; after the last step it says "preparing the display", while kept shapes are read "reading the shapes kept from
last time", and while shapes another computer built download from the project store "fetching the shapes built on Workshop PC
(1.2 of 3.1 MB)", naming the computer that sent them (`src/evaluation-progress.js`). Previews never show counts. An error has a small mark in the error colour before
it. The last error stays in the line until your next click, key or typing, or until the model moves on without it (a newer
preview, a committed change): a redraw for something else (the camera, a resize) no longer wipes it. The whole text is in the
line's tooltip when it does not fit.

**Remembered values.** The last value committed in a command's field is its default the next time the command opens: Shell thickness (inside and outside) and direction, face Extrude distance (the taper always starts at none), the Box and
Cylinder height, Hole diameter and depth, the Offset Plane distance (and every other construction method's value), Offset Face
distance, Draft angle and the uniform Scale factor. An expression is remembered as typed, and used only while it still reads as
a value in the open document. Grid visibility and the Auto Fillet toggle survive a reload (the selection mode and Select Through do not: a reload starts with everything selectable), as the
export quality and STL units, thread settings, Measure settings, the ribbon, keys and display style already did. They are kept
in this browser's storage under `idea-foundry.last-values` and `idea-foundry.view-preferences` (per PC and browser profile,
never in a project); nothing about the document is stored, and missing or unreadable storage simply gives the built-in defaults
(10 mm extrude, 2 mm shell, 25 mm box height, the grid shown, everything selectable). Fillet and Chamfer sizes are not
remembered: a size that suits one edge can be far too large on the next, so every new round starts small (see *Fillet and
chamfer*).

**Tall panels.** A command panel is never taller than the canvas below it: its rows scroll inside and the footer with OK and
Cancel stays in view at its bottom (checked at 1280 × 720).

**Repeat.** **Repeat <command>** starts the last command started this session again (Solid commands only, not
view, file or selection commands). It is in the palette (Edit group), so it can be given a key there (it has no
default key), and it always has the first slot of the radial menu.

**Delete.** **Delete** (not Backspace) with nothing open removes what is selected on the canvas or by a Browser
body row: selected bodies run **Remove**, selected faces **Delete Face**, a selected construction plane, axis or
point opens the timeline's delete dialog (which lists dependents). Each is the existing command, so it is one
timeline step and one Undo. Edges, vertices and sketch curves have no Delete of their own and the status line says
so; a component is deleted from its Browser row. A focused timeline tile, Browser row or field keeps its own Delete.

**Browser body menu.** Right-click a body row: **Properties**, **Physical Material…**, **Appearance…**, **Hide
Body**, **Show All Bodies**, **Isolate** (shows only these bodies for now, see *Temporary Isolate* below),
**Edit Feature** (opens the timeline step that made the body, as activating its tile does; a pattern or mirror copy
opens its pattern or mirror) and **Remove** (Modify ▸ Remove of that body, or of the whole body selection when the
row is part of it). Each acts on the selected bodies when the clicked row is one of them.

**Radial menu.** A **right-click on the canvas** (in a Fillet / Chamfer session a right click accepts it instead, as in
Plasticity, and a right press that moves opens the menu), or the **`** key, opens a ring of up to eight commands
around the pointer: **Repeat <command>** in the first slot (top), then, while a command is open, **OK · <command>**
and **Cancel** (what the panel's own OK and Cancel do), then the pinned commands. An unavailable item says why in
the centre of the ring. Point in a command's direction (any distance) and click; or keep the right button or the key
held, move, and release over the command (this one-gesture form works when nothing is in progress and inside a
sketch; while another command is open the menu waits for a click, so a stray drag cannot replace that command). Keys 1 to 8, the arrows and Enter pick as well; Esc, a right-click or a
click in the middle dismisses. Commands are pinned and unpinned in the palette with **Ctrl+Enter** or the dot at
the end of a row. The ring shows the pins the showing tab offers, so solid commands appear outside a sketch and
sketch commands inside one; the defaults are Create Sketch, Extrude, Press Pull, Fillet, Move/Copy, Box, Shell
and Measure, and in a sketch Line, 2-Point Rectangle, Center Circle, 3-Point Arc, Trim, Offset, Sketch Dimension
and Finish Sketch. Panels, the Browser and the timeline keep their own right-click (`src/radial-menu.js`; the command
flow is `src/command-flow.js`, `npm run test:browser:command-flow`).

**Selection modes.** The strip in the top-left corner of the canvas and the keys **1** to **5** set what a click
on the model takes: 1 vertices, 2 edges and sketch curves, 3 faces, 4 bodies, 5 everything. **Shift** with a key
or a button adds that kind to the current ones or takes it out. A mode is a preset of the SELECT filters, which
show the same state. The keys apply while clicking selects, not inside a command or a sketch
(`src/selection.js`, `npm run test:browser:command-access`).

**Box selection in a mode.** Dragging on the canvas draws a box: left to right takes only what lies entirely
inside it, right to left anything it touches. While Bodies or Components is on, a box takes whole bodies (or
components) as before. With both off, as in the Vertices, Edges and Faces modes, it takes the enabled vertices,
edges, sketch curves and faces instead, leaving out what the model hides from the current view unless Through is
on. Shift adds to the selection and Ctrl toggles, as for a body box (`src/select-pick.js`,
`npm run test:browser:select`).

**Double-click selects a chain.** Double-clicking an edge selects its tangent chain: the edges of the same body that
run on from it end to end without a corner, so a rounded outline comes as one loop and a line ending at a sharp
corner stays a single edge. Double-clicking a face selects the faces of the same body that meet it smoothly, and
the faces that meet those smoothly, and so on: on a box with rounded vertical edges any side gives the four sides
and the four fillets, while the top, which meets them all at a sharp edge, stays a single face. Which faces meet
smoothly is asked of the kernel, which compares the two faces' exact normals along the edge they share, so the
answer can take a moment on a large body. **Shift**+double-click adds the chain to the selection. Ctrl, Alt and
Through clicks never chain, and a plain click on a fillet or chamfer face still reopens that round
(`src/edge-chain.js`, `src/face-chain.js`, `src/face-adjacency-kernel.js`).

**Display styles.** The half-shaded circle in the canvas controls, the palette, or **Alt+Z** (X-Ray on and off)
change how bodies are drawn, never the model: **Shaded** (the lit view with appearances and component colours),
**X-Ray** (see-through bodies with every edge visible), **Ceramic** and **Dark Gloss** (matcaps: one studio
shading for every body, which turns with the view and shows form without colour) and **Hidden Line** (edges
only). Selection, Combine tools and analysis overlays keep their colours in every style, and section clipping
applies to all of them. The style is remembered on this computer
(`src/display-style.js`, `npm run test:browser:display-style`).

**Views and whole-body selection by name.** The palette also lists commands that have no button on screen, and
each can be given a key like any other: **Front / Back / Right / Left / Top / Bottom View** (numpad **1**, **3**
and **7**, with **Ctrl** for the opposite side; these are the ViewCube's face views) and **Home View** (numpad
**0**); **Select All Bodies**, **Invert Selection** and **Deselect All**; **Hide Selected** (the V key's command),
**Isolate Selected** (**Shift+I**; shows only the selected bodies for now) and **Show All Bodies**. The selection and
visibility commands are available while clicking selects, when there is something to act on.

**Temporary Isolate.** Isolate and Isolate Selected show only the chosen bodies without changing the document: the
other bodies shown at that moment are hidden from the canvas (drawn, hovered, picked and snapped to, as a hidden body
is) and dimmed in the Browser, whose eyes keep showing the document's own visibility. Nothing is written to the
project, there is no Undo step and no unsaved change. A banner at the top of the canvas names what is isolated and has
**Exit Isolate**; **Shift+I** again, or **Esc** once nothing else is left to close or clear (a first Esc clears the
selection), also ends it. Ending it shows exactly what was shown before: a body the document hid stays hidden, a body
added meanwhile was never hidden. Isolate ends by itself, saying why in the status line, when every isolated body is
deleted or hidden, or another document tab is shown; Undo of such a change does not bring it back. **Show All Bodies**
ends Isolate and, as before, shows every body the document hides (one Undo step when it hides any). Isolate is a view
of the canvas only: exports, the Bill of Materials and the Inspect analyses (Section Analysis caps included) follow the
document's visibility, so a Section shown during Isolate can still cap a body Isolate hides (`src/isolation.js`,
`src/isolation-ui.js`).

**Hidden bodies are not pickable.** A body hidden by its Browser eye, **V**, the body menu, temporary Isolate or a hidden
component is treated as if it were not in the viewport by every pick: click, hover, window and crossing boxes,
double-click, the canvas menu, Measure, Section Analysis and the picks of every command (Extrude / Press Pull,
Fillet / Chamfer, Shell, Combine, Pattern, Split, the Modify commands, Move, Thread, Hole, joints, sketch on face).
It hides nothing either: a visible face, edge or vertex behind a hidden body is hovered and picked through it, and
nothing of a hidden body (the body, its faces, edges or vertices) stays in or enters the selection. One rule
(`src/hidden-pick.js`) strips hidden bodies from the displayed mesh, from the model a command picks its input on,
and from every edge or point list the viewport is asked to pick from; the document itself is unchanged.

1. **Create ▸ Box** or **Create ▸ Cylinder** (ribbon icon or menu) opens the docked
   panel (Placement, dimensions, Operation, OK / Cancel) and prompts
   "Select a plane or face". Origin planes enlarge and highlight under the pointer, and
   so does any flat face of an existing body (box sides and ends, cylinder end caps;
   curved walls are not selectable); click one. Create stays available, so any number of bodies can be made.
2. **Click the first corner** (a cylinder's centre; snaps to the grid, hold Alt to
   disable snapping), then **size the footprint** (a cylinder's diameter follows the
   pointer): move and click, press-drag-release, or just type a
   Length, Tab, a Width and Enter. Live length/width labels follow the edges, and a
   rectangle can be sized in any direction (negative values flip it). The first label
   holds the cursor with its text selected, so a typed number replaces the size.
   **Centre snap** (Fusion's, for every primitive's first click: a Box's corner, a Cylinder's, Sphere's, Torus's or Coil's centre):
   on a face, the face's centre shows a diamond marker and a click within 10 pixels of it lands exactly on it ("Centered"). Every
   circular edge bounding the support face (a hole in it, a round face's outline) also shows a marker at its circle's centre, and so
   does a circular or arc edge the pointer passes anywhere on the shown model (another body, a parallel face, a boss beside it) or
   the circles bounding the face under the pointer; a marker stays while the pointer travels to it. A click within 8 pixels of a
   marker (it highlights) puts the anchor exactly on that circle's axis, projected onto the support plane, so a cylinder drawn there
   is concentric with the hole; with both a marker and the face centre in reach the nearer one wins. Hold Alt to place freely.
   Hidden bodies offer no markers, and neither do edges a section analysis cuts away. The primitive stores the plain plane
   position (`u`, `v`), not a reference to the edge: it does not follow the hole if the hole moves later.
3. The box appears with the height last committed for a box (25 mm the first time). Drag the blue **height arrow**
   or the four white **corner arrows**, or type in the panel / the on-canvas Length,
   Width and Height labels: Height holds the cursor, and **Tab / Shift+Tab go round the
   on-canvas labels only** (a Cylinder's Diameter and Height, a Box's Length, Width and
   Height), each with its text selected, never on to the panel. Everything previews live
   through OCCT; the camera never moves.
4. **OK or Enter** confirms the whole session as one Undo step. **Cancel or Escape**
   discards it. The Placement **×** returns to plane selection. Clicking away,
   Tab, releasing a drag, orbiting and Fit never confirm or discard. Enter on a panel
   button reached with Tab presses that button (Cancel cancels, an option toggles)
   instead of meaning OK. After OK or Cancel the keys go to the viewport (Space opens the
   command palette, a letter starts a command), never to a timeline step. While a dialog
   is open (project name, export, rename, delete, Cancel Sketch) its keys reach only the
   dialog, never the command or sketch underneath.
5. Edit later from any feature in the **Timeline** (same panel, placement fixed).
   Undo / Redo (Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z or Y) walk accepted changes, one
   feature (or one edit) per step.
6. **Operation**: New Body (default) makes a separate body; **Join** fuses the shape
   into every body it touches or overlaps; **Cut** removes it from every body it
   reaches (a body split in two becomes two bodies, one fully consumed disappears).
   **Intersect** keeps only the part of each body the shape overlaps (bodies it misses
   stay as they are). Join, Cut and Intersect need an existing body and are refused with
   a message when they would change nothing (Intersect: no overlap with any body).
   On a picked face a negative Height goes into the face's body, which is how a pocket is cut
   from a face pointing any way (a Cylinder Ø190, Height −20, Cut on a plate's downward underside).
   A Cut leaves a body the shape only touches as it is: a rod or a fin hanging from the face the
   cut starts on, or a part lying against it. It needs sound solids for the bodies it reaches
   into: a body without positive volume, or one OpenCascade's checker finds faults in (a reversed
   face, an open shell, typical of a bad import or a broken step), is left as it is when the
   shape only touches it (a plane of one of the shape's flat faces has the whole shape on one
   side and the body on the other, or the exact distance between them is positive; a shape that
   is not convex, such as two profiles cut at once or a counterbore Hole, reaches past the planes
   of some of its own faces, so a body there is never taken as only touched), and a Cut that
   reaches into it is refused with a message that names the body by the name the Browser shows
   for it at that moment, also when an earlier step is re-run, and says why ("Cut cannot remove
   material from Body7: it is not a sound solid, …"; a body the Browser does not list is named
   after the step that made it). So is a Cut for which OpenCascade returns pieces that cannot be what is
   left of a body (no or negative volume, more than it had), naming that body; pieces with no
   volume to speak of are not kept as bodies. Never a message about sizes when the sizes are
   fine. The same holds for every Cut that removes a tool from the bodies it reaches: Extrude,
   Revolve, Sweep, Loft, Pipe, Hole, Boundary Fill and Features patterns.
7. **Selecting faces.** With no command running (the **Select** tool is active),
   faces pre-highlight under the pointer and a left click selects one (flat or
   curved). Ctrl/Shift/Cmd+click adds or removes faces, a click on empty space or
   **Esc** clears, and a left drag is not a click. The status bar names the selection.
   With exactly one flat face selected, **Create ▸ Box/Cylinder** uses it as the
   placement straight away (a face of a body inside a component too, and with a section analysis shown). A face tinted by an open
   command, such as the plane face an open Section Analysis picked, is that command's input, not a selection: starting a
   primitive then accepts the analysis and asks for a plane or face. No other tool consumes a selection yet.

## Reposition while creating

Until OK/Enter, a Box or Cylinder (new, or re-edited from the timeline when no Move follows it) can be moved: drag the translate gizmo's arrows or plane handles, or type Position X/Y/Z (the sketch anchor in world millimetres). The position is stored on the feature (`u`, `v` and a `lift` along its plane's normal), so creating-and-placing is one Undo step, features sitting on its faces follow it, and Esc discards everything. Rotation is not offered during creation; use Move/Copy afterwards. While an arrow or plane handle drags it in its plane, the footprint centre snaps exactly onto the support face's centre (within 10 pixels) or onto the centre of any circular edge about the plane's normal on the shown model (within 8 pixels; the circle's marker shows it snapped), the nearer one winning; Alt drags freely.

## Drag snapping

Every handle drag that changes a length snaps to a step that follows the zoom: 0.1 mm when zoomed in close on a detail, 1, 2 or
5 mm at an ordinary view of a part, 10 mm and more far out, so a drag never lands on a sub-pixel value such as 81.9 mm when one
pixel covers half a millimetre. It covers a new primitive's height, diameter and corner arrows, the Move gizmo's arrows and plane
squares (Move/Copy and a new primitive's position), the face gizmo's push arrow (Press Pull, face Extrude, a construction plane's
offset), a profile Extrude's arrows, the Offset Face and Shell handles, a Hole's depth arrow, a sketch circle's
radius and a pattern's spacing. The Fillet / Chamfer handles are the exception: they follow the pointer 1:1 in 0.1 mm steps, Ctrl in whole millimetres (see *Fillet and chamfer*). The step is the smallest of 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50 and 100 mm that spans at least
8 screen pixels of pointer travel at the grabbed handle (perspective-correct at the handle's own depth, and twice as coarse for a
diameter, which grows twice as fast as its arrow moves). It is decided when the drag starts and kept until it ends, so the value
never flickers between two steps, and the next drag of the same handle keeps it while it still spans 6 to 25 px (so a body
dragged away and back at one zoom returns exactly); the handle (or its gizmo) carries it as `data-snap-step`. Values that are set, not offsets
(sizes, an Extrude distance, a plane offset), land on a multiple of the step even when they started on a typed 12.3; Move
distances are offsets from where the drag started. **Alt** turns the snapping off (three decimals) and typing gives any value.
Rotations keep their 5° steps; placing points (a primitive's first corner, sketch points) still snaps to the visible grid.
`src/drag-snap.js`, `tests/drag-snap.test.js`, `npm run test:browser:adaptive-snap`.

## Fillet and chamfer

**Modify ▸ Fillet** (ribbon icon or **F**) and **Modify ▸ Chamfer** (ribbon icon) are separate commands that open the same FILLET / CHAMFER panel; the Fillet/Chamfer buttons in the panel still switch between them. With nothing selected the command opens empty and waits for edges (the first edge picked decides the body), as Shell does. Or select edges first (Ctrl/Shift-click adds more of the same body), or select a face to take all its edges, or a body in the Browser to take all of its edges. Inside the session a click on an edge adds or removes it (an edge added by a click takes the handle, at the point clicked), a click on a face adds or removes all its edges, and a Browser body row adds all edges of that body, always on the model before the round. **A new round starts at 1 mm** (radius, distance or start radius; B and a variable fillet's end radius follow it, a chamfer angle starts at 45°) and previews at once, whatever size was committed before; re-editing a round opens it with its own sizes. Where 1 mm will not fit it starts smaller: at most 40% of the narrowest face beside a picked edge (a 1.5 mm wall starts at 0.6 mm), in tenths of a millimetre, and if OpenCascade still refuses the start, 0.5, 0.2 and then 0.1 mm are tried, as long as the size has not been typed or dragged. Edges added or removed, or Fillet/Chamfer switched, before a size is set give the start for the new edges again (`src/round-start.js`). An armed Auto Fillet (below) and a drag that grabs the handle of a selected edge before any command are the exceptions: they open with no size and the handle starts from zero, so the drag, the keys or the typing set it. **One handle** appears where the edge was clicked (on a box selection or a re-edit: at the midpoint of the first edge of the active edge set), as in Plasticity: it sits on the line that bisects the two faces meeting at the edge and points out of the material (a model direction, so what a drag means never depends on how the camera is turned). At zero size the handle sits off the edge on that line, and further out where the line is seen close to the edge, so it keeps off its own edge: a double-click on a selected edge still reaches the edge and selects its tangent chain. Drag it **out** for a **fillet** and **back past the edge** for a **chamfer** (Equal Distance; the handle is drawn beyond the edge, and dragging it further in makes the chamfer larger); its one value is the size on both faces. The size follows the pointer 1:1 along the handle's line, so the handle stays under the pointer at any zoom, rounded to 0.1 mm (no minimum first value, no rate limit); **Ctrl** (Cmd on a Mac) rounds to whole millimetres and **Alt** drags freely (three decimals), as everywhere in the app; `data-snap-step` on `#round-gizmo` says which. A drag from an existing size carries on from it, and pressing the handle never moves a typed size; a size off the 0.1 mm steps (typed, or a start made smaller for a thin wall) never moves against the pointer: it stays until the rounded size passes it the way the pointer goes. **Two handles, A and B**, one on each face (A: the face that leaves the edge more horizontally, B: the other, so on a cylinder's top rim A runs across the flat top and B down the wall), replace it when the round has two different sizes (an elliptical fillet: type a different Radius B in the panel) or its type needs two values (a Two Distances chamfer); each sets the size along its own face, on the same pointer-true rule. **B follows A until B is set on its own; A never follows B.** A fresh Fillet takes two radii as directly as one switched to Chamfer and back: Radius B typed in the panel (first or after A) keeps A as it is and brings handles A and B, and Radius A typed afterwards leaves B. In the handle's typed field, **Tab** from A goes to a B field on B's own handle, which comes up for it even while the two sizes are still equal (and goes again on Tab back to A if B was not set); the B handle then drags B alone. Only an armed Fillet with no size yet gives A the first B typed, so the round can preview. A re-edited plain round lets B follow A again; a re-edited two-size round keeps its B. A two-size fillet that cannot be built says which size is too large and the largest of it that fits there, e.g. *Radius B (25 mm) is too large for this edge: the fillet would run past the face beside it. Radius B fits up to 20 mm there.* (or *... would reach the axis the edge turns about* on a circular edge); the session stays open to change it. The handles shown when a drag starts stay until it ends. Every option stays in the panel (two sizes, Two Distances, Distance and Angle, Variable, Chord Length, edge sets); with the one handle, Radius / Distance A in the panel is the size of both faces, as the handle is (B has not been set on its own). Dragging any handle back past the edge turns the round into a chamfer, and forward past the edge again into a fillet, as the Type buttons do, the panel following live; zero itself is no size (nothing is previewed there and the type stays). The other size is kept: a fillet with different sizes becomes a Two Distances chamfer, one with equal sizes an Equal Distance chamfer, and dragging B always gives Two Distances; back to a fillet, Two Distances keeps both sizes and Equal Distance or Distance and Angle keeps one size for both faces. The radius type, and a chamfer type the drag started from, come back on the return trip.

**As in Plasticity: Auto Fillet, keys, right click.** These follow Plasticity's Fillet (its manual's *Fillet Shell* page, its *Auto-invoke commands* preference, and the keymap and gizmo behaviour of the open-source Plasticity); `src/round-auto.js` holds the rules.

- **Auto Fillet** (the **Auto Fillet** toggle in the SELECT bar, on by default, remembered in this browser like the grid): selecting edges starts Fillet at once, as Plasticity's Auto-invoke commands preference does. Its panel and handle come up for the selected edges (one body, all roundable, nothing else selected, no command open), but nothing is opened in the editor and nothing reaches the timeline: clicks, Ctrl/Shift+clicks, double-clicks (tangent chain) and boxes go on selecting, and the Fillet follows the selection. Measure, Press Pull and every other command still take the edge selection as before. It becomes the Fillet session (as **F** opens it) the moment something is set: the handle is dragged, **D**, **C**, **A** or **T** is pressed, or the panel is used; it then opens with no size (the handle starts from zero, where it is drawn), not at the 1 mm start size that **F** opens with. **Esc** puts an armed Fillet away and keeps the selection (as Esc aborts Plasticity's auto-invoked Fillet); a second Esc clears the selection. A Fillet session that ends without OK (Esc, Cancel) leaves its edges selected with the Fillet put away; any change to the selection arms it again. With Auto Fillet off, an edge selection is as it was: the handle alone, F starts Fillet, one Esc clears.
- **D** (fillet distance) and **C** (chamfer distance): the size follows the pointer with no button held, from where the pointer is, along the handle's line (pointer-true, 0.1 mm steps, Ctrl whole millimetres, Alt free), until a **left click** fixes it; the click selects nothing. D makes it a fillet that grows outwards, C a chamfer that grows back through the edge, both of the size the round had and with one size for both faces (a Two Distances chamfer becomes Equal Distance; Distance and Angle keeps its angle); the value stops at zero instead of crossing into the other kind. **Enter** also fixes it (a second Enter is OK), and typing a digit fixes it and types into the handle's field. `data-follow` on `#round-gizmo` says which key is active.
- **A** (chamfer angle): with a size set, makes the round a Distance and Angle chamfer whose angle follows the pointer turning about the handle (whole degrees, Ctrl 5°, Alt 0.1°, between 1° and 89°) until a click. With no size it asks for one; on an armed Fillet with no size, A stays the Appearance key.
- **T** toggles Tangent Chain (*Add tangent edges* in Plasticity), both ways; the panel checkbox follows.
- **A typed minus** in the size field (the panel's, or the handle's typed field) makes a **chamfer**, as Plasticity's *enter a negative value to chamfer*: the field keeps what is typed (`-2`), the round is a 2 mm chamfer; taking the minus away again while typing gives the type back. A positive size keeps the type shown, since the panel shows a chamfer's distance as positive (Fusion's way) and the Chamfer command types positive distances.
- **Right click** (a right press and release that moves less than 5 px) accepts the open Fillet, as Plasticity's does: what OK does; with no size at all it ends the Fillet with nothing made. A right press that moves opens the radial menu there (the **`** key opens it too). Outside a Fillet session, including an armed Fillet, a right press opens the radial menu as before.
- Inside the session, a click on the canvas also lets go of the handle's typed field, so these keys are the Fillet's again. Esc cancels the whole session, as everywhere here and as in Plasticity.
- Not done (yet): **V** (variable radius points on the canvas: use Radius Type Variable in the panel), **L** (range limit points), Plasticity's Conic/G2/Full shapes, tension and Y-blend options, copying a radius by clicking an existing fillet inside the session (a click on a rounded face outside a session reopens that round), and selecting the result after OK (the selection is cleared, Fusion's way).

**Too large during a drag.** A size the kernel refuses while a handle is dragged never shows an error: the drag holds at the largest size it has seen fit below the size it wants (the handle and its value stop there, `data-held` on the handle), the exact preview of that size stays on screen, and the sizes between it and the size wanted are tried in the background, one exact build at a time on the 0.1 mm grid (at most 24 builds, each superseded by anything newer, so the latest drag position wins). A refused size says nothing by itself about larger ones (OpenCascade has isolated sizes it cannot blend, and past a neighbouring face the kernel carries on another way, below), so the search bisects first and then tries the sizes left in the gap from the bottom up, and a fitting size found there moves the hold up: a failure island never becomes a ceiling. Some refusals do hold for every larger size, because what they measure only grows with the size (fillets overlapping across a face, a fillet's arc or a section crossing the axis of a circular edge, a round cutting into the body past the end of a face beside the edge); such a refusal is a ceiling and the sizes above it need no build. The handle and the status bar say *largest that fits* only once every grid size between the held size and the size wanted has been built and refused or lies above a ceiling; *largest found so far (searching…)* while the search runs, and *largest found that fits* (handle: *largest found*) when it used its builds before that. Dragging back below the refused size frees the handle again. When no size fits at all, the kernel's reason shows as before. A typed size is never held: one the kernel refuses shows its error and the last good value stays (`src/round-limit.js`). The switch is part of the session: OK makes it one Undo step with the sizes, Esc drops it. The model previews live through OCCT; **Enter/OK** makes one timeline feature (one Undo step), **Esc** discards, and releasing the drag commits nothing. Click a rounded face, or double-click its timeline tile, to bring the handles back and edit every option. The faces a round makes are outlined with thin dark lines.

- **Edges.** Any edge OpenCascade can blend: straight, circular, elliptical and spline edges, between flat or curved faces, outside (convex) and inside (concave). Seams and the tangent edges of an existing blend are not offered. A size too large for the edge is refused with a message and the last good value stays; when a flat face beside the edge is narrower than the blend needs and ends at a sharp edge, the message gives its measured width and the largest radius that fits (for example *a 3.1 mm radius needs 3.1 mm of the flat face beside the edge at (-25, -5, 0), but that face is only 3 mm wide there. Use a radius of at most 3 mm*, where the round reaching exactly to the face's far edge fits).
- **Every result is checked, and a round goes as far as the geometry allows.** OpenCascade's blend builder can say it is done with a result that is not a body (fillets round all four edges of a 12 mm face at 6.1 mm made more material, not less), and stops one 0.1 mm step short of a size that consumes a whole neighbouring face. So every route that builds a round (OpenCascade's builder, the open-ends recovery, and the two-size tools) checks its result before it is accepted: exactly one solid; material removed by an outside round and added by an inside one (the volume change, measured exactly from the changed faces); every picked edge has its blend, each blend face valid and facing out of the body. An unsound result is refused with the reason in plain words, as a refused size is (*The radius is too large for these edges: the result would gain material where the round should remove it*). Checks that need no build come first: fillets on the two edges either side of a face may meet in a full round across it but not overlap (*the fillets on the edges either side of the 12 mm face would overlap. 6 mm each meets in a full round across that face*), and the arc of a fillet on a circular edge may not cross the axis the edge turns about (*a 5.1 mm fillet does not fit on this 5 mm radius edge: its arc would cross the axis the edge turns about, which it reaches at 5 mm*; only the arc has to stay clear, so a knee that turns little takes a fillet far larger than the rod's radius: the 2.5 mm rod chamfered to a cone takes its 3.2 mm knee fillet, and up to about R / (1 − cos turn)). These two checks apply to constant and chord-length fillets of one size only (a two-size fillet is cut one set at a time and may be a sound body where its blends cross in a ridge), and they refuse only sizes that would fail anyway: `tests/round-precheck.test.js` builds sizes just inside and just outside each limit on seven shapes without them (just outside, OpenCascade fails or makes an unsound body and the other route below refuses too), and every round kind (constant, chord length, two sizes, variable, the three chamfer types) on straight edges, whole circles and part circles either side of each limit against the answers the app gave before the checks existed: whatever was one sound solid then builds with the same volume now. **An existing project rebuilds as it did:** the per-blend checks (every picked edge has a blend face, each one valid and facing out) are applied only to the round being edited, new or changed, and to a round whose size Change Parameters changes. A round rebuilt from the document (opening a file, Undo / Redo, an edit upstream, a re-edit that changes nothing but the edge references found again where an earlier step moved its edges) keeps OpenCascade's result whenever it is one solid that OpenCascade's analyser finds valid and whose volume moved the right way, as before; OpenCascade can report no blend face for an edge of such a result (a variable fillet on every edge of a box whose vertical edges were filleted first). The edited round that fails only the per-blend checks is refused with the reason, not built another way, so what OK commits is what every later rebuild of it gives (`tests/round-rebuild.test.js`: a project with rounds of each kind rebuilds with the volumes it had before the checks). They take well under a millisecond per round step (300 edges of a plate with 144 holes: about 7 ms), and the check of the result about 1 ms of a 4 ms fillet on a box, 2.6 ms of a 22 ms round step on a 36-hole plate rebuilt with 36 rounds, and 14–18 ms of 84–100 ms on a 262-face plate (whose meshing takes 3.6 s; `tests/round-check-benchmark.js`). All of it runs in the kernel worker's exact build: the instant picture of a drag (`src/round-proxy.js`) never waits for it. When OpenCascade refuses a constant fillet or a chamfer, or makes an unsound one, the kernel builds the round another exact way (`src/round-sweep.js`), on straight edges between flat faces and whole circular edges between flat, cylindrical or conical faces, whose ends meet no other picked edge and past whose ends the body does not go on: the corner wedge between the two faces and the section (an arc or the chamfer line) is swept along the edge or revolved round it and cut away (filled in on an inside edge, `src/round-elliptic.js`), and the result is checked as above, and also that every other face it changed is what is left of a face of the body. A **chamfer** is a plane: past the far edge of a neighbouring face it carries on, cutting what lies under it, until the body would split or nothing would be left (on a 12 × 12 mm bar the end chamfer goes on past 12 mm). Two **fillets** on the edges either side of a face reach exactly half its width, a full round across it (6 mm on a 12 mm face; the face is gone and the two blends are one half cylinder), and no further. A single **fillet past a face's far edge** keeps its arc: it stays tangent to the face it still touches and ends at a sharp edge where it leaves the body (a "cliff edge"); a rolling ball would instead roll on over the faces beyond, which is not done. That is not what the word Fillet promises, so while such a result is on screen the panel says so in a short note (*Past the end of a face beside the edge, this fillet ends in a sharp edge*); it is only ever the result for a size OpenCascade's own rolling-ball fillet refuses or builds unsound, never instead of one it builds. Autodesk Fusion was not run for this comparison: its own support staff describe a "blend too big" handling for constant-radius fillets, where the blend carries on over the neighbouring faces (not for variable or G2 fillets), and its refusal otherwise is *The fillet/chamfer could not be created at the requested size*; so a Fusion fillet past a face rolls on or is refused, and it is not claimed that ours matches it. A fillet that would touch neither face is refused, and so is one that would cut into material past the end of a face (on a counterbore rim, a fillet larger than the 12 mm wall would groove the flange below the floor). A fillet being edited (new, or with a changed size or edges) may change only the two faces beside its edge, the faces those meet and faces through its ends: one whose arc would carry on past a narrow face and come back into other material (a lower ledge beyond a step) is refused with where, and the size that ends on the narrow face (*the fillet would run past the face beside the edge and cut into another face of the body at (21.5, 10, 28): a 10 mm radius needs 10 mm of the flat face beside the edge at (0, 10, 30), but that face is only 3 mm wide there. Use a radius of at most 3 mm, ...*). This is told exactly from the body's topology (which faces the round changed), not from bounding boxes; a saved round that already did this rebuilds as before, and is held to it only when it is edited (`tests/round-stray.test.js`). A **fillet on a circular edge** never reaches its axis with its arc (a 10 mm cylinder's end takes at most a 5 mm fillet on its rim). The faces of a round built this way keep their persistent names: the trimmed faces keep theirs through the Booleans' history and each blend is named after its stored edge (`docs/TOPOLOGY_NAMING.md`), so a later round on one of its edges follows an upstream edit. OpenCascade's own result is kept whenever it is sound; the other route is tried only when it is not, and gives the same answer every time. Everything else (edges meeting at a corner of the round, other edge and face types, variable radius) is refused as before, with the reason. This other route is a Boolean on the whole body: 45 ms on a box, about 1 s on the 262-face plate, so a size past OpenCascade's limit previews more slowly than one below it.
- **Blends that run onto a neighbouring round, with open ends.** A constant (or chord) fillet whose blend is wider than the flat face beside the edge carries on over the rounded face that continues it tangentially, as a rolling ball does: the edge where a foot pad meets a body, with the pad's own bottom rim filleted just below, takes a 2.3 mm fillet on a 1.5 mm straight wall. OpenCascade computes such a blend but cannot close it at an open end (where the picked edges stop at a corner of the pad; it reports the end vertices as faulty), although the same edges as a closed loop work. The kernel then completes the chain across each such end with the edge that continues it (same convexity, sharing a face), fillets that with OpenCascade, and keeps the new blend only in the picked edges' zone: each open end is cut off flush on the plane of the face that closes it (as OpenCascade ends a blend when it can) and on the mitre plane to the next edge; corners between picked edges keep OpenCascade's own corner. The result is checked (one valid solid, volume between the body and the completed fillet, every picked blend present, no extra blend left) and is exact B-rep; nothing is stored differently (`src/round-ends.js`).
- **Fillet Radius Type.** *Constant*: one radius; two different sizes (A ≠ B) make a fillet with a true elliptical section (below). *Variable*: Start Radius at one end of each edge and End Radius at the other, linear along the edge (OpenCascade's two-radius law). *Chord Length*: the size is the straight width of the blend; it is turned into the exact radius from the angle between the faces, so the faces must meet at one angle along the whole edge (refused otherwise).
- **Chamfer Type.** *Equal Distance* (one distance), *Two Distances* (A along face A, B along face B; OpenCascade's two-distance chamfer) and *Distance and Angle* (a distance along face A and the angle of the chamfer face to face A; `BRepFilletAPI_MakeChamfer::AddDA`). All three work on outside and inside edges alike; on an inside edge the chamfer adds the triangle between the faces, with A and B on the same faces as the handles (for a wall standing on a plate, A runs across the plate and B up the wall).
- **Edge sets.** **+** starts another edge set with its own sizes in the same feature (a new set starts at the start size for the edges picked into it, not at the sizes of the set before); the numbered buttons pick the set that clicks and the size fields act on. All sets are built in one OpenCascade fillet or chamfer.
- **Tangent Chain.** On (default), an edge that runs on tangentially into others is blended along the whole chain, as Fusion does. OpenCascade always blends the whole tangent chain, so with Tangent Chain off such an edge is refused rather than silently extended.
- **Edits earlier in the timeline.** A round's edges follow changes to the steps before it, as in Fusion: each picked edge is stored with the persistent names of the two faces it separates (a Box's `+u`, a Cylinder's `side`, an Extrude's `end` or `side:<sketch line>`, an earlier fillet's blend, carried through Join, Cut, Intersect, rounds and Moves), so resizing the box a fillet sits on, the cylinder it joins, or the sketch an extrude came from keeps every fillet and chamfer on the same logical edge. Where the names cannot tell (faces that steps not converted yet, such as Shell or the face edits, made last), the edge is found by its exact position as before; an edit that really removes the edge still says *An edge this rounding sits on no longer exists*, and the round is never moved to another edge. Re-editing such a round shows its edges where they are now and stores their new positions on OK. Rounds saved before names existed are found by position, exactly as before. See `docs/TOPOLOGY_NAMING.md`.
- **Corner Type.** Rolling Ball only: OpenCascade has no setback corner, so Setback is listed but disabled.

**Instant preview.** Dragging a handle (or typing a size) redraws the round at once, before OpenCascade has rebuilt anything: on an outside (convex) edge the model before the round is drawn with the round's corner cut away exactly (per pixel, on the GPU) and the new chamfer band or fillet surface drawn in, from the same section maths the kernel uses; on an inside (concave) edge, where a round adds material, nothing is cut and the new surface and its boundary lines are drawn over the corner, with the section closed by a flat cap where a straight edge ends on an open side (none where it runs into a wall, which covers that end). The exact OpenCascade preview is built when the pointer rests and when it is let go, and replaces the instant picture when it arrives; meanwhile the status bar adds a quiet *refining…*. A typed size the kernel refuses shows its error and the instant picture goes away (a dragged one is held, above). OK/Enter always commits the exact OpenCascade result, whatever is on screen, and nothing instant is ever saved or exported. Covered: straight edges between flat faces and circular edges between flat, cylindrical or conical faces coaxial with them, outside and inside (equal, two-distance and distance-and-angle chamfers; chord-length fillets; one-size fillets, and two-size ones on outside edges; tangent chains; up to 16 edges). Other edges, two-size fillets on inside edges (the exact elliptical fill) and variable radius preview exactly: while such a handle is dragged, every exact OpenCascade result that arrives is shown at once (as long as it is newer than the picture on screen), one build at a time with the latest pointer position asked for next, so the picture follows the drag at the kernel's pace; a size already on screen or already being built is not asked for again. The same holds for any drag of another command that has no instant picture. OK/Enter evaluates the current size, never a picture shown on the way.

**Instant preview of Press Pull, Extrude, Box / Cylinder and Shell.** The same applies to the other drag-driven commands: the picture follows the handle (or a typed value) at once and the exact OpenCascade preview replaces it when the pointer rests or lets go. *Press Pull* (Move with one flat face) moves the face onto its new plane and lengthens or shortens the walls beside it, tilts included; that is exact while the face does not pass the far end of a wall. Several flat faces pushed together are drawn the same way, each onto its own moved plane (touching faces of different bodies, such as coplanar rings, move together). *Face Extrude* Join (outwards) and Cut (inwards) of a face whose walls run along its normal is drawn the same way; otherwise, and for *sketch profile Extrude* and a new *Box* or *Cylinder*, the prism is drawn over the model (Join, New Body) or cut out of it per pixel with its walls and floor drawn inside (Cut; a profile Extrude whose operation is still the inferred default is drawn as the Cut or Join the geometry suggests). *Shell* leaves out the removed faces and offsets the rest of the body's surface in (and out) with a rim at each opening (a Rounded shell's rounded corners show sharp until the exact preview arrives). Taper, Thin, To/From Object, All, Intersect and the other primitives are not drawn instantly and preview exactly as before. OK/Enter always commits the exact result; nothing instant is saved or exported.

OpenCascade only makes circular fillets, so a fillet with two different sizes is built from the exact elliptical section, swept along a straight edge between flat faces or revolved round a circular edge between flat, cylindrical or conical faces (`src/round-elliptic.js`). On an outside (convex) edge the region outside the ellipse is cut away. On an inside (concave) edge, such as where a wall meets a plate, the fill between the corner and the ellipse (A along face A, B along face B; area A·B(1 − π/4) at a right angle) is fused on instead; its flat sides lie on the two faces, which end where the ellipse touches them, and the fill stops flush on the flat face that closes each open end of the edge: an end face of the part, a wall the edge runs into, or a face slanted up to 60° from square to a straight edge (an arc must end on flat faces through its axis; a full circle, such as the foot of a boss, has no ends). Those pieces are then merged with the faces they continue, so the end face stays one face. One feature (or edge set) can mix outside and inside edges; each is built on its own. Where two filled edges meet at a corner the two fills overlap there and are joined as they are (no special corner blend). Refused with a message rather than approximated: other edge and face types (spline edges, a straight edge on a curved face), sizes that run off a face or reach the axis of a round edge, and an inside edge that ends on a curved face, on faces at different angles, or on a face more than 60° from square. A round without any of the new options is stored exactly as before (`{ type: 'round', body, edges, kind, size, size2? }`), so older projects and their round features open, rebuild and re-edit unchanged. The options are optional fields (`chamferType: 'angle'` with `angle`, `radiusType: 'variable' | 'chord'` with `endSize`, `chain: false`, `sets: [{ edges, size, size2?, endSize?, angle? }]`) and make a project file version 7.

## Shell

**Modify ▸ Shell** hollows one solid: faces picked are removed as openings (none: a closed hollow body), **Inside**, **Outside** or **Both** with their own thicknesses, **Sharp** or **Rounded** offset corners, **Tangent Chain** (details, selection and the session in [SHELL.md](SHELL.md)). The walls are made by OpenCascade's thick-solid offset (`BRepOffsetAPI_MakeThickSolid`, or two `BRepOffsetAPI_MakeOffsetShape` offsets for a closed body). Where that refuses or returns something that fails the checks, exact fallbacks are tried in turn (`src/shell-kernel.js`, `src/shell-skin.js`):

The opening faces are stored with their persistent names and found by them first, so a Shell follows an upstream resize, Move or rotation of its body; the shelled body's faces are named too (`<shell>:inner:` / `outer:` walls, `rim:` faces, kept faces keep their names), so what is picked on it afterwards follows upstream edits ([TOPOLOGY_NAMING.md](TOPOLOGY_NAMING.md)). A face that is really gone gives the repairable error; a file saved before names resolves exactly as before.

1. the same offset with OpenCascade's face-intersection pass on;
2. Sharp Inside: the Rounded offset with the region between each sharp inside corner's two flat faces and their offsets added, which turns the round inside corners into the sharp ones exactly;
3. blends no larger than the thickness taken off first (Delete's defeaturing): convex ones for Inside, concave ones for Outside. An offset by t of a sharp corner and of a blend of radius ≤ t round it coincide, so the offset of the defeatured body is used for the original one and the original's blends stay on the outside. This is what lets a body with 3–5 mm corner and pad-rim fillets be shelled 5 mm inward;
4. Inside: the walls built directly as the body within t of the kept faces, the union of a slab per face (a prism for a flat face, the exact region between a curved face and its offset otherwise), a cylinder or torus round every concave edge and a ball at its ends (Rounded), or the region between the two faces and their offsets at each concave edge (Sharp, straight edges between flat faces).

A fallback result is used only after an exactness check: one valid solid; for Inside a non-empty cavity at least the thickness from every kept face; every new wall face on the right side of the body, at least the thickness from the kept faces and exactly the thickness at one of its points (or on the plane of a kept flat face moved by the thickness, for Sharp corners); just past the wall behind every kept face there is cavity wherever that point is farther than the thickness from all kept faces (so no pocket of the cavity is silently left out); and every removed face is open. The cavity is the exact offset, so features on the far side of a wall show up in it: a 5 mm foot pad under a body shelled 5 mm inward makes a 5 mm deep pocket in the cavity floor over the pad, with walls of exactly 5 mm round it. When everything fails the message names the limit: a blend smaller than the thickness that could not be removed (with its radius, position and the largest thickness), a body too thin for the cavity, or what the exact construction cannot handle. Not covered: Outside offsets OpenCascade refuses on a body whose convex corners are not sharp edges between flat faces (the exact construction is Inside only), and offsets where the walls of two features would only touch (two pads 2t apart shelled t outward). Shell features are stored exactly as before.

## Press Pull, Offset Face, Draft, Scale, Split Face, Replace Face, Delete and Remove

These Modify commands share one docked panel whose rows follow the command. Each selection field is a button: click it to make it active, click on the canvas (or a Browser row) to pick into it, click again to deselect, **×** clears. Faces, bodies, planes and points are picked on the model as it was before the step, so a face stays pickable while the live preview has already changed it. The preview is the exact OCCT result; **OK/Enter** commits one timeline feature and one Undo step, **Cancel/Esc** restores the accepted model, and a refused input or kernel failure shows its reason in the panel and leaves the accepted model untouched (the step stays open to fix). Each step has its own timeline icon and re-edits from the timeline with every option restored; rollback, suppress, delete with dependents and Undo/Redo work as for every feature. Faces are stored as Shell stores them: a primitive's flat face follows upstream edits of the Box/Cylinder; any other face is found again by its exact index and centre, and if it no longer matches the step turns into a red, repairable error asking for the faces to be selected again (never a nearest-face guess). Solid Pattern in Features mode repeats Offset Face, Draft, Delete, Replace Face and Move Face by their exact material change, and refuses Split Face, Scale and Remove with a reason (pattern the body instead).

**Move Face** (`{ type: 'move-face', body, faces, translation, rotation? }`, or `{ type: 'move-face', bodyFaces: [{ body, faces }, ...], translation, rotation? }` for faces of several bodies). Faces of solids, flat or curved, on one body or several, moved rigidly: *X/Y/Z Distance* and an optional turn (*Rotate About* the X, Y or Z direction through the faces' centre, *Angle*); the neighbours extend or trim to follow, as Fusion's Move does with faces selected. Start it from Move/Copy with curved faces, or flat faces that face different ways, selected (Ctrl/Shift click), or with Move Object *Faces* and a click on a curved face; flat faces that all face the same way keep Move's push/pull (below). The *Faces* field picks faces of any solid body (click again to deselect) and the panel lists them by body with a count (*By Body*: "Body1 · 2 faces"). Every body's faces take the same transform in one step and one Undo; faces of one body are stored as before (`body`, `faces`), faces of two or more bodies as `bodyFaces` groups (file version 17). The step succeeds for every body or for none: if one body cannot be moved (a face no longer found after an upstream edit, neighbours that cannot follow) the step is a red, repairable error naming the body and the face ("Body f3, face 1 of 1: A face to move no longer exists…") and no body changes. It divides the space around each body by the old faces, the extended neighbours and the extended moved faces, and every cell touching an old or moved face becomes material exactly when it lies on the material side of the nearest moved face (exact projection onto its surface; with several moved faces the nearest is measured to the trimmed face, so parallel faces at different heights on one body each move only their own column): a hole moved sideways fills where it was and stays empty where old and new overlap. Refused when the neighbours cannot follow, when every face of a body is selected, or when nothing moves; file version 10 (17 across bodies).

**Press Pull (Q).** One command that does what the selection calls for, as in Fusion: a face (flat or curved) starts **Offset Face** with that face, an edge starts **Fillet**, a closed sketch profile starts **Extrude**. With nothing selected, Q waits for the next selection and routes it (Esc cancels). Press Pull stores no feature of its own, so there are not three ways to store the same thing: Offset Face (surface offset, neighbours extended), Extrude (a prism joined, cut or kept) and the existing flat-face Move (push/tilt a flat face; `type: 'face'`) stay distinct commands with distinct recipes. Q used to start Rectangular Pattern; it is now Press Pull, as in Fusion.

**Offset Face** (`{ type: 'offset-face', body, faces, distance }`). Moves one or more faces of one solid along their own normals by a signed distance (positive out of the body) and extends or trims the neighbouring faces to keep it closed. Planar, cylindrical, conical, spherical and toroidal faces are offset exactly (planes stay planes, radii change); spline faces too where OCCT can offset them. The distance handle on the first face drags the distance (releasing commits nothing). The other half of a face divided with Split Face gets a wall along the face normal, so offsetting part of a face makes a step. Refused: an offset that collapses the body or a face, one that would split it, and a face that blends tangentially into a curved neighbour (a fillet): select the blend too, or delete it first.

A curved face is never offset through zero. Positive is out of the body, so a positive distance narrows a hole's wall and a negative one thins a boss; a cylinder or sphere collapses when its radius reaches zero, a torus when its tube radius does, and a cone when its apex would pass the face's narrow end (radius × cos of the half-angle; a cone that already ends at its apex cannot be shrunk). A countersink or chamfer whose narrow end runs into a bore or boss of the same radius on the same axis is trimmed by it before the apex and has no such limit. With several faces the most restrictive one sets the limit. The limit is read from the exact surface when the model is built, so the panel refuses a typed distance at or past it at once, with the reason and, for a hole, how to close it ("select all of its faces and use Modify ▸ Delete"); OK stays disabled and no preview is shown. Dragging the handle stops just short of the limit (the last multiple of the drag's snap step below it, or the limit less 0.001 mm) and the label shows where it stopped. The kernel refuses the same offsets when a step is rebuilt, so an upstream change that shrinks the hole turns the step into a repairable error rather than reopening the hole. (OpenCascade's offset of a cylinder by more than its radius is the cylinder of radius |r − d| on the same axis, which used to reopen a hole being closed.) To close a hole use Delete, as in Fusion: it fills a simple, counterbored, countersunk or blind hole when all of its faces are selected (the walls, a counterbore's step and a blind hole's bottom).

**Draft** (`{ type: 'draft', body, faces, pull, angle, flip?, sides, angle2? }`). Type Fixed Plane: pick the **Pull Direction** (an origin plane, a construction plane, or a flat face; its normal is the pull direction and it is the neutral plane where the faces stay put), then the faces. A positive angle leans the faces in along the pull direction; **Flip Pull Direction** reverses it. **One Side**, **Two Sides** (the faces are split exactly at the neutral plane and the far side leans by Angle 2) and **Symmetric** (both sides by Angle). Uses OCCT's `BRepOffsetAPI_DraftAngle`, the same algorithm as Extrude's taper. A face that faces the pull direction, or one OCCT cannot draft, is refused by name. The Parting Line type is not offered.

**Scale** (`{ type: 'scale', bodies, point, kind, factor | factors }`). Bodies (canvas or Browser), a point (a vertex, or the origin with ⌖; stored as fixed coordinates), Scale Type **Uniform** (one exact similarity: analytic faces stay analytic). **Non Uniform** X/Y/Z factors are refused unless they are equal: OCCT does an affinity with `BRepBuilderAPI_GTransform` (which turns analytic surfaces into B-splines), and the replicad OpenCascade build used here does not include GTransform, `BRepBuilderAPI_NurbsConvert` or `Geom_RectangularTrimmedSurface`, so it cannot be done exactly. Sketches and components are not scaled. Every scaled body is checked for validity and for the exact scaled volume.

**Split Face** (`{ type: 'split-face', body, faces, tool, extend }`). Divides faces of a solid into several selectable faces without changing the body or its volume: by an origin or construction plane (canvas, or a construction plane's Browser row), by a flat or curved face of any body (Extend Splitting Tool grows it past its edges), or by all curves of a sketch projected along the sketch normal (the Sketch Curves list). Each face is divided by the exact section of the tool with it. Refused when the tool misses a face, only touches it, or ends inside it. Closest-point projection of sketch curves is not offered. Split lines survive this group's later steps; a later Join, Cut or Combine on the body still merges faces that lie on one surface (replicad's Boolean clean-up), as it always has.

**Replace Face** (`{ type: 'replace-face', body, faces, tool }`). Replaces faces of a solid by a target, an origin or construction plane (canvas, or a construction plane's Browser row) or a face of any body (extended past its edges), and extends or trims the neighbouring faces to meet it: material between the faces and the target is added where it lies outside the body and removed where it lies inside. Refused when the neighbours never reach the target (for example a plane parallel to the side walls). Built with the same exact method as Offset Face (below).

**Delete** (`{ type: 'delete-face', body, faces }`). Deletes faces of a solid and heals the gap by extending their neighbours (defeaturing): a fillet or chamfer (the sharp edge comes back exactly), a hole, a boss (select all its faces). This is how a hole is closed (a through, counterbored, countersunk or blind hole leaves the solid block exactly); Offset Face cannot close one, as it stops before the wall's radius reaches zero. Refused when the neighbours cannot close the gap (for example a box's top face alone, or a counterbore's two walls without the step between them).

**Remove** (`{ type: 'remove', bodies }`). Takes bodies (solid, surface or mesh) out of the model from this step of the timeline on, as a feature; unlike deleting the step that made a body, its history stays and the Remove step can be suppressed or deleted to bring the body back.

**Silhouette Split** is not implemented: this OpenCascade build only computes silhouettes through hidden-line removal (`HLRBRep`), which approximates them on general surfaces, so it would not be exact.

**How Offset Face, Replace Face and Delete are built.** The OpenCascade build has neither `BRepOffset_MakeOffset` (per-face offsets) nor `BRepAlgoAPI_Defeaturing`, so both are made from exact operations it does have (`src/face-ops-kernel.js`): the neighbours of the faces are extended (`BRepLib::ExtendFace`), each offset face is the exact offset of its face (`BRepOffsetAPI_MakeOffsetShape` on that face), a box round the body is divided by those faces and the chosen faces (`BRepAlgoAPI_Splitter`), and the bounded cells lying against a chosen face (found with exact point-in-solid queries just off the face) are fused into or cut from the body; faces left on one surface are merged again (`ShapeUpgrade_UnifySameDomain`), keeping edges that separated faces of one surface before (a Split Face line stays). The result must be one valid solid and, for an offset, reach every offset surface.

These steps work on bodies from every creating tool (Box, Cylinder, Extrude, Revolve, Sweep, Loft, imported STEP and converted mesh solids); unit tests check them on boxes, cylinders, a revolved tube and a lofted frustum against closed-form volumes. Project files that contain them are version 7.

**They follow upstream edits.** Every face these steps (and a Press Pull of flat faces) were picked on stores its persistent name
beside its index and centre: the faces changed, Draft's pull direction picked on a face (`pullName`), and the face that Replace Face
replaces with or Split Face splits by (`tool.name`). When an earlier step resizes, moves or turns the body, the step finds its faces
by name, works on them where they now are and brings its stored values up to date; a face that is really gone still gives the step's
repairable error (for example "A face to offset no longer exists. Select the faces again."), never a result on another face or on the
remaining faces only. The faces of a face-edited body keep or get names too (a moved, offset or replaced face keeps its own; a wall an
offset builds beside a coplanar neighbour, and the pieces Split Face or a two-sided Draft cut a face into, get names of their own),
so a Fillet, a sketch, a Shell or another face edit picked on it follows upstream edits as well (docs/TOPOLOGY_NAMING.md). Files
saved before open and rebuild as they did; a project holding a name picked on a face-edited body is file version 22 (see
*Persistent names in project files*).

## Move / Rotate (Fusion-style Move/Copy)

**Modify ▸ Move/Copy** (or the **M** key) moves and rotates one or more bodies with Fusion's
manipulator:

1. Select bodies: click **Body1…** rows in the Browser (Ctrl/Shift-click adds or removes), then
   start the command; or start it first and click bodies on the canvas (inside the command every
   click adds or removes a body). Selected bodies turn blue. Outside the command a canvas click
   selects faces, as before.
2. The gizmo appears at the centre of the whole selection and stays a constant size on screen, in
   three colours: X red, Y green, Z blue. Inside, around a white **pivot ring**, are three **arrows**
   (translate along a world axis) and three small **plane squares** (translate within a plane; a
   square has the colour of the axis it is square to, so it lies in the plane of the ring of that
   colour). Outside, on a larger circle, are three **rings** (rotate about a world axis), each drawn
   as the half of its circle facing you, so together they read as the outline of a ball; a ring
   seen nearly face-on shows its whole circle. Inside is move, outside is rotate. The handle the
   pointer would take is lit, brighter and thicker in its own colour, before you press: the pointer
   takes the nearest handle within a few pixels, not whichever is drawn on top, and an arrow drawn
   over a square wins where the pointer is on the arrow. A handle that cannot be dragged from the
   current view (an arrow pointing within about 17° of straight at or away from you, a square or a
   ring seen within about 14° or 12° of edge-on) is faded and takes nothing, so in Front, Top or
   Right view the axis facing you and the two edge-on rings and squares step aside for the rest.
   While a handle is dragged the others are hidden, a thin guide line in the axis colour runs through
   the pivot along the dragged arrow (a square: along its two axes), and a dragged ring shows its
   whole circle and the wedge it has swept. Drags snap to the zoom-adaptive length step (see *Drag
   snapping*) / 5° (hold Alt to disable snapping) and the camera stays put. All selected bodies move together as one rigid group.
   `npm run test:browser:move-gizmo` checks the colours, the picking and the hard views by pointer.
3. The **MOVE/COPY** panel mirrors Fusion: Move Object (**Bodies**, **Faces**, **Components**, **Sketch Objects**), Selection
   (with ×), Move Type (**Free Move**, **Translate**, **Rotate**, **Point to Point**, **Point to Position**), **Set Pivot**,
   X/Y/Z Distance, X/Y/Z Angle, **Create Copy** and OK / Cancel. Typing moves the objects live.
4. **Set Pivot** turns the arrows and plane handles into pivot controls: they relocate the rotation centre without moving the
   bodies. A click on the model snaps the pivot: a vertex, an edge midpoint, a sketch point or the origin keep the pivot axes;
   a straight edge snaps to its midpoint and a circular edge to its centre with the gizmo's Z along the edge or axis; a face
   snaps to its centre with Z along a flat face's normal. Turned axes are stored with the move (`pivotAxes`, display only: the
   typed X/Y/Z values stay world values); **⟲** resets them to the world axes.
5. **OK or Enter** adds one **Move · n bodies · …** timeline entry (one Undo step); **Cancel or
   Escape** discards. A Move that moves nothing adds no history.

**Typed handles.** While an arrow, plane handle or ring is dragged, a small dark pill beside it shows the value: the arrow's
X/Y/Z Distance, the plane handle's two distances, the ring's X/Y/Z Angle, exactly as the panel shows them, the axis letter in
the axis colour. When the drag ends
(or the handle is just clicked) the pill stays there as a field, focused with its text selected, so typing a number replaces
it; a plane handle has two fields. The field is the panel field seen on the canvas: typing in either changes the other, the
preview and the checks exactly as typing in the panel does, numbers and expressions alike. Enter and Esc are OK and Cancel; Tab
goes from a plane handle's first field to its second (and back), and from an arrow's field to the next arrow and on to the
rings, then round to the X arrow again: it stays on the canvas (the panel is a click away). A faded handle keeps its field (typing is the way to set the value along the axis facing you). Using another handle moves the field there. With the pivot axes turned onto an edge or a face
the fields read along the turned axes (marked X′, Y′, Z′) and write the world X/Y/Z values that make them. Set Pivot moves the
pivot, which no field shows, so it has no pill; Rotate about a picked axis, Point to Point and Point to Position have no gizmo
and keep their panel fields. A new Box, Cylinder or other primitive being placed shows the same pill and field at its arrows
and plane handles, holding Position X/Y/Z: the world coordinates the panel shows, not the distance dragged. The pill keeps
clear of the gizmo, the panels and the ViewCube and stays inside the canvas in a narrow window. Fillet / Chamfer (handles A
and B: the size fields; Tab from A reaches B even while a fillet has its one handle) and Shell (Inside and Outside: the thickness fields) use the same pill and field, which takes the place
of the handle's text label while it is shown. Commands with one value to type first open their field by themselves, focused
with its text selected, the moment their handle first shows: Fillet / Chamfer once an edge is picked (A), Shell once a face is
(Inside, or Outside when it is the only one), Press Pull and face Extrude at once (Distance), so the value is typed and Enter
applies it. It happens once per command: clicking more faces or edges, or going to a panel field, is left alone, and a field
already being typed in keeps the cursor. Offset Face (Q on a face) has its panel Distance ready the same way. Move waits for a
handle to be used: six values, none of them first.

**The face gizmo.** One flat face in Move/Copy (push/pull and tilt), face Extrude and the construction plane handle share a
second gizmo, drawn the same way. Its directions are the face's own, so each handle takes the colour of the world axis it is
drawn in: the push arrow the axis the face normal is parallel to, each tilt arc the axis it turns about (either sense, within
1°), and white when it is parallel to none; a box's top face shows a blue arrow with a red and a green arc, a face at an angle a
white arrow. The arrow is the size of a Move arrow; the two tilt arcs are short arcs with a grip dot on a circle of the Move
rings' size, outside the arrow's reach (inside is move, outside is turn), each in a plane through the arrow, so they never
cross it. Extrude's taper grip beside the arrow tip stays amber. As with Move, the pointer takes the nearest handle within a few
pixels, lit before you press; the arrow pointing within about 17° of straight at or away from you, or an arc seen within about
12° of edge-on, is faded and takes nothing (from Top, a top face's arrow and both arcs step aside). While a handle is dragged the
others are hidden, a thin guide line runs along the arrow, a dragged arc shows its whole circle faintly and the wedge it has
swept, and the pill shows the value. When the drag ends (or the handle is clicked) the pill stays as a field, the panel field
seen on the canvas: Press Pull's arrow is Distance and its arcs Tilt Horizontal and Tilt Vertical; face Extrude's arrow is the
panel's Distance (the number the panel shows, for Symmetric and Two Sides too) and its grip the Taper angle, which the field
shows in place of the grip's own label; the construction plane's arrow or arc is the panel's number, in the panel's unit (mm,
degrees, or the 0–1 position). With several faces pushed together the gizmo is the arrow alone. Tab goes push, tilt, tilt (Extrude: arrow, taper), then round to push again; a faded handle
keeps its field. The second arrow of a two-sided face Extrude, and the sketch profile Extrude arrows, are drawn in the same
colours and proportions, lit under the pointer and faded end-on (they stay draggable end-on along a stand-in vertical
direction, as before), and keep their own editable distance labels. `npm run test:browser:face-gizmo` checks it by pointer.

A Move is a feature `{ id, type: 'move', bodies: [ids], t: [x, y, z], r: [rx, ry, rz], pivot }`:
a point `p` of a named body lands at `pivot + R(p − pivot) + t`, with `R = Rz·Ry·Rx` (X, then Y, then
Z about the world axes through the pivot). The OCCT kernel replays the features in order, so Join and
Cut after a Move act on the moved geometry and bodies keep their ids. A downstream Move that loses its body remains as a repairable error; the edited step itself must be valid. A Move can be re-edited from the timeline even when later operations touch its bodies. Its panel fields remain available when historical gizmos would be misplaced. Editing an earlier Box/Cylinder replays every Move; because its
on-canvas handles live in its own frame, they give way to the panel fields once a Move follows it.

**Faces of moved bodies are placement planes, at any angle.** Placement planes are now either
axis-aligned (`{ axis, sign, offset }`, unchanged) or free frames `{ origin, right, up }` for a flat
face at any orientation. A face of a moved or rotated body can be picked for Box / Cylinder; a body
built there stands square on that face. Such a placement is stored as a fixed plane with the face's persistent name, so editing
the Move or the steps before it carries the new body along with the face (see *Faces that follow earlier edits* below).
The other move types and objects (file version 9; a plain Free Move or Translate of bodies is stored exactly as before):

- **Rotate**: pick an axis (a straight edge, a circular edge's axis, or the X/Y/Z origin axis buttons) and type the angle
  (right-handed about the edge from its start to its end). Until an axis is picked, Rotate turns about the world axes by the
  X/Y/Z angles and the arcs, as before. Stored as `moveType: 'rotate', axis, angle`.
- **Point to Point**: pick the origin point, then the target point: a vertex, an edge midpoint, a circle or arc centre, a
  sketch point or the origin. Stored as `moveType: 'point', from, to`; the move is the translation between them.
- **Point to Position**: pick a point, then type an **Offset** (X/Y/Z added to it) or an **Absolute** position. Stored as
  `moveType: 'position', from, position, positionMode`.
- **Create Copy**: the selected bodies stay and moved copies are added, with stable ids `<move>:copy:<source>` (like Mirror
  and Pattern instances). The copies are rebuilt from their sources on every rebuild, so they follow upstream edits; later steps
  reference them by id. Copying components also creates one new component per copied component, "<name> (Copy)", in the same
  Undo step. A copy that is not moved is still made (Fusion allows a coincident copy). A copy is drawn with its source's
  tessellation, face and edge records carried through the Move (as a Bodies pattern's copies are), in the preview, on OK and on
  reopening alike, instead of tessellating it again.
- **Shared geometry**: a Move, joint, Bodies pattern or import placement that only translates puts the motion on the body as an
  OpenCascade location, so a moved body or copy shares its source's surfaces, curves and triangulation instead of holding its own
  copy (`src/located-shape.js`). The exact body is the same (faces, face order, names, volume, later Booleans) and it comes back
  from the geometry cache bit for bit. A motion that turns still copies the geometry: OpenCascade reads a stored rotation back
  with its last bits changed, so a cached rotated body would differ from a rebuild.
- **Components**: a click on a body (or a component row in the Browser) adds or removes its whole component, nested components
  included. The bodies are stored with the component ids (`components`), so re-editing shows Components.
- **Sketch Objects**: whole sketches (a click on any of their curves, or their Browser rows). The sketch is carried rigidly:
  its plane turns and moves and its coordinates are re-expressed on the new plane, so every later step (profile extrudes,
  revolves, holes on its points) and the sketch display use the moved sketch, while steps between the sketch and the move keep
  the old one. A sketch with projected (linked) geometry is refused (its links tie it to the bodies it projects). Individual
  sketch entities are moved inside the sketcher (Sketch > Move/Copy).
- **Faces**: one flat face is pushed, pulled and tilted as before (`type: 'face'`). Several flat faces that all face the same
  way (coplanar, like two rings at the bottom of an enclosure, or parallel at different heights), on one body or on several,
  open the same push/pull gizmo with all of them, as Fusion's Press Pull and Move do with several faces: the arrow (or the typed
  Distance) pushes every face along their shared normal, with the live preview; there is no tilt (the arcs and tilt rows are
  hidden). The gizmo sits at the combined centre of the faces, the Selection chip counts them and *By Body* lists them by body.
  Ctrl/Shift-click on the canvas adds or removes a face of any body without leaving the command; a curved face, or one facing
  another way, turns a new step into **Move Face** with all the faces (a re-edit keeps the push/pull and says so). It is stored
  as one face edit with extra faces (`{ type: 'face', body, plane, faceRef, pivot, distance, tilt: [0, 0], extraFaces: [{ body,
  plane, faceRef }] }`, face-edit.js; `pivot` is the combined centre; file version 17) and built exactly as one rigid Move Face
  of all the faces by the shared normal × Distance, every body or none; re-editing it from the timeline reopens the gizmo with
  every face and body. Single-face edits are stored and built as before. Curved faces, and flat faces facing different ways,
  move rigidly with **Move Face** (above).

Point, axis and face references name exact topology by index into the body's OCCT edge or face list, with the picked geometry
and the body's edge (face) count: on a rebuild the entity at that index is used when it is still where it was picked, or when
the body's topology count is unchanged (an upstream dimension edit moved it); otherwise the step fails with a repairable error
("the vertex on f1 that this step references no longer exists"), never a nearby guess. Re-editing the step and picking again
repairs it. Construction axes and points are accepted through `src/move-construction-adapter.js`, which is not yet connected.
A reference picked on a named edge or face (Rotate's axis on an edge or a curved face, Point to Point's and Point to Position's
vertices, edge midpoints, circle centres and face centres, Align's From and To) also stores the item's persistent name: the edge's or
the face's, and for a vertex its edge's and that of another edge ending there (`move-pick.js namedRef`). The kernel finds the item
by its name first, so the step follows it through an upstream edit that moves it and changes the body's topology (a hole or a
chamfer inserted before it), where the index and count alone would refuse it; the stored index, count and picked geometry are
brought up to date in the same Undo step, so an older app reading the file finds the item from them. A named item that is gone, or no
longer gives what the step needs (an edge picked straight that is now an arc, a face no longer flat or no longer a cylinder, cone or
torus), is the repairable error, never another item; on a body that carries names, a named reference whose name is not found (its
item gone, or still there but without its name, or a lookup that fails) is taken only where it is still exactly as picked, never
whatever the stored index now gives. An edge found only as the nearest of several edges of its name is not found; of several edges
of one name told apart by their order, where an upstream edit changed how many there are, only the one still exactly where it was
picked is taken. References picked on bodies without names, and those saved before names, resolve exactly as before
(`docs/TOPOLOGY_NAMING.md`).

## Align

**Modify ▸ Align** moves bodies or components so that a piece of geometry on them (**From**) coincides with one on a target
(**To**), the way Fusion does it: click the From geometry on the part to move, then the To geometry on the target. Align opens
with **From** armed; the body the From pick is on becomes the moving object by itself (with **Objects = Components**, its
component), and **To** is armed next. Picking From again on another body (re-arm From, or clear it with ×) swaps the moving
object. The **Moving** row shows what moves (a body's or component's name, or "N selected"); it is optional: click it, then
bodies on the canvas or in the Browser, to move several together (clicking a Browser body row does the same at any time).
Bodies selected before Align starts are the moving objects too. When the objects were chosen like that, From must be on one of
them.

From and To can each be a point (vertex, edge midpoint, circle centre, sketch point), a straight or circular edge, a flat face,
or a **cylindrical, conical or toroidal face**, which counts as its axis (through the point of the axis nearest the face centre;
hovering such a face draws that axis). To may also be origin geometry. Points and edges near the pointer come before faces,
except a circle centre on the axis of the curved face under the pointer (it floats in the hole, over its far wall on screen);
the face taken is always the one in front, and a click on the model takes the model, not an origin plane's pick area in front
of it (origin planes are picked off the model). So a click on the wall inside a hole and then on the side of a rod seats the hole on
the rod: the hole's axis turns onto the rod's axis and the middle of the hole lands on the middle of the rod (Flip turns it end
for end; picking the two circular rim edges instead seats rim on rim). The pairings:

- point → point: the points meet; point → line / plane: the point moves onto its foot on the line / plane;
- line → line: the From direction turns onto the To direction and the From anchor (an edge's midpoint, a circle's centre, a curved
  face's axis point) lands on the To anchor; line → plane: the line turns into the plane and drops onto it; line → point: the line moves through the point;
- plane → plane: the face normals become opposite (face to face) and the face centres meet; plane → line: the plane turns to
  contain the line; plane → point: the plane moves through the point.

**Flip** reverses the direction (for planes: same side instead of face to face); **Angle** turns the result about the To line or
the To normal (⟳ cycles the four 90° orientations; any angle can be typed). The preview is live; OK/Enter adds one **Align N**
step (one Undo step), stored as a Move with `align: { from, to, flip?, angle? }` whose transform is re-made from both references
on every rebuild, so it follows upstream edits of either body. A reference that disappears makes the step a repairable error. A
From or To picked on a named face, edge or vertex stores its name and is found by it first, as Move's references are (above). The
To geometry may not be on a moving body. A line perpendicular to the plane it should lie in (or a plane perpendicular to the line
it should contain) is refused.

## Assemble (joints)

The **ASSEMBLE** ribbon group has New Component, **Joint (J)** and **As-built Joint (Shift+J)** as buttons, and a menu with every
command: New Component, Joint, As-built Joint, Joint Origin, Rigid Group, Drive Joints, Joint Limits and Motion Link (Enable
Contact Sets and Motion Study are listed but disabled: not built). Each command opens one docked panel whose rows follow it;
selection fields show the pick, re-arm on click and clear with ×; the model previews through OpenCascade; **OK/Enter** is one
timeline step (or one re-edit) and one Undo; **Esc/Cancel** leaves the model as it was. Code: `src/joint-math.js` (recipes and the
motion maths), `joint-graph.js` (which joint moves what), `joint-kernel.js` (the exact solve, in the CAD worker),
`assemble-session.js` / `assemble-ui.js` (panels, picking, drag, Ground), `joint-pick.js` (snaps), `assemble-glyphs.js` and
`assemble-browser.js`.

- **New Component**: Empty Component or From Bodies (the selected bodies, or pick them), a name and a parent. Components are
  metadata (one Undo step), as with the Browser's + button.
- **Joint**: pick a joint origin on the component that moves (**Component 1**), then one on the component it goes to
  (**Component 2**, or fixed geometry: the origin, a construction point or axis, a body of the root component). Snaps: vertices and
  edge midpoints (Z along the edge), circle and arc centres (Z along the circle's axis), face centres (Z along a flat face's normal,
  or along a cylindrical face's axis), construction points and axes, and stored Joint Origins. Component 1 moves so its origin meets
  the second, the two Z axes facing each other (faces mate face to face); **Flip** keeps Z the same way, **Angle** turns about Z,
  **Offset X/Y/Z** shifts along the second origin's axes. **Motion Type** and its axis: **Rigid** (no motion), **Revolute** (turn
  about Z, X or Y), **Slider** (slide along Z, X or Y), **Cylindrical** (turn and slide on one axis), **Pin-slot** (turn about one
  axis, slide along another), **Planar** (slide in the plane normal to the axis and turn about it), **Ball** (pitch, yaw, roll). The
  panel shows the value of each free motion; typing one previews it. Everything already jointed to Component 1 moves with it.
- **As-built Joint**: pick the two components where they already are, a motion type and (except Rigid) the joint **Position**
  (same snaps). Nothing moves; a value of 0 is the as-built pose.
- **Joint Origin**: a stored, named origin (Browser and timeline) snapped like a joint origin, **Simple** or **Between Two Faces**
  (moved to the mid-plane of two parallel flat faces), with Angle, Offset X/Y/Z and Flip. It sits on its geometry: it follows the
  face, edge or point, and a joint that uses it follows it.
- **Rigid Group**: pick two or more components (canvas or Browser); they keep their relative positions from then on: a later drive
  of a joint that carries one of them carries the others.
- **Drive Joints**: pick a joint (Browser row, its glyph, or a jointed component on the canvas), type the angle or distance of
  each free motion; **Go to Rest** uses the joint's rest values. **Dragging** a jointed component on the canvas (no command running)
  drives the joint that carries it along its free motion (Shift switches a Cylindrical or Pin-slot joint to sliding, a Planar joint
  to turning); every component jointed to it follows; release is one Undo step; a press that does not move is a normal click.
- **Joint Limits**: minimum, maximum and rest per free motion (blank = none). Drive Joints refuses a value outside them with a
  message; a drag stops at them; limits that the current value violates are refused.
- **Motion Link**: two joints, the linked motion of each and two values (for example 360° and 10 mm), optionally reversed; the
  second joint's value follows the first's (Drive Joints refuses driving the second directly). It is a timeline step after both.
- **Ground** (Browser component menu): the component is never moved by a joint or a drag. Grounding a component that a joint has
  already moved keeps it where it is: those joints now move their other side instead (stored as the side that moves and the
  transform the fixed side keeps), in the same Undo step. A new joint whose first component is grounded moves the second one.
- **Browser > Joints** lists every joint, as-built joint, joint origin, rigid group and motion link (also rolled-back, suppressed
  and broken ones) with an eye for its canvas glyph (the folder eye hides them all) and a menu: Edit, Drive Joints, Edit Joint
  Limits, Suppress/Unsuppress, Rename, Delete (with the dependents dialog of the timeline). Glyphs are round badges with the motion
  symbol and the free axis (dashed), drawn in screen pixels; joint origins are small X/Y/Z triads. Clicking a glyph selects the
  joint; double-clicking edits it.

**How joints are solved.** Joints are timeline steps and are solved in timeline order: at its step a joint resolves both origins
on the exact bodies (so an origin on a face follows that face through upstream edits and earlier joints) and moves the moving
group, the first component and everything connected to it by earlier joints and rigid groups. A chain or a tree is therefore solved
by composing the joints; a later joint whose origin is on a component an earlier joint moved follows it when that earlier joint is
driven. **Closed loops are not solved numerically**: a joint (or as-built joint) whose two components are already connected
through other joints is accepted only when the current positions already satisfy it (its own free values are then read back from
the poses); otherwise it is an error on that step naming it ("closes a loop…"), and a drive that would break a closed loop is
refused, never half-applied. A rigid group of components that are already connected is refused for the same reason. A reference
that disappears (a deleted body, a face index that no longer exists) makes the joint a repairable timeline error. Drive Joints and
drags are re-edits of the joint (one Undo step); a drive that would break any later step is refused with that step's message.

Joint positions are geometry: display, picking, Measure, Section, Interference (for example between jointed components after a
drive), Center of Mass, sketches placed on faces of moved components, 3MF and STL exports and saved projects all see the assembled
positions. Project files that use any Assemble step or a grounded component are **version 12** (`{ type: 'joint' | 'joint-origin'
| 'rigid-group' | 'motion-link', … }`, `grounded: true` on a component); older files open and rebuild unchanged.

**Differences from Fusion, and limits.** There are no component occurrences (linked parts, too, are copies: see *Linked parts*): a component is a set of bodies, and joints move the
bodies themselves at their timeline step. Consequently a body or sketch added to a component *after* a joint is modelled where it
is and does not follow a later drive of that earlier joint (as with Move); a joint lists its components' bodies when it is made or
edited. A joint origin's X axis is the world X axis carried by its body's motion (world Y when Z is along X), not the face's own
parametrisation. The axis choices are the joint origin's X, Y and Z (no custom axis pick). Joints are driven by typed values and
drags; there is no animation of the motion, no contact sets and no motion study. A drag drives one joint (the nearest one that moves
the dragged component), not a whole-assembly solve; dragging an unjointed component does nothing (use Move).

## Appearance

**Modify ▸ Appearance** (**A**) opens the appearance dialog: a library (Plastic glossy and matte in ten colours, Metal: aluminium,
steel, stainless, chrome, brass, copper, gold, titanium; Anodized aluminium colours; Paint gloss and matte; Rubber; Glass and
transparent plastic; Wood as flat colours) and a custom editor (colour, roughness, metalness, opacity). **Apply To** chooses
Bodies/Components or Faces. Drag a swatch onto a body or face, or click a swatch to arm it and then click bodies, faces or Browser
rows; with bodies, faces or components already selected, clicking a swatch applies it to them. **In This Design** lists what the
design uses, with ⇄ (replace every use by the next swatch clicked), × (remove) and ✎ (edit a custom appearance).

Precedence, most specific first: face > body > the body's physical material > component (nearest ancestor) > the component's
physical material > default. Split pieces, copies, Mirror and Pattern instances inherit their source body's appearance (copies
keep its face appearances too). Appearances are document metadata (`metadata.appearance`, file version 9): Undo-able, saved with
the project, no timeline step (as in Fusion). Faces are named by the same guarded exact reference as Move (index, centre, face
count), so they survive rebuilds that keep the topology. They are drawn with three.js standard materials (metals reflect a small
studio environment that only appearance materials use); selection, pre-selection, the round outlines, section and analysis
displays draw over them, and **Display Component Colors** shows component colours instead. 3MF export writes each body's
appearance colour (base materials) and face appearances per triangle.

## Physical Material

**Modify ▸ Physical Material** assigns a material to bodies or components (same interactions as Appearance): PLA 1.24, PETG 1.27,
ABS 1.04, ASA 1.07, Nylon PA12 1.01, Nylon 6 1.14, TPU 1.21, Polycarbonate 1.20, Aluminum 6061 2.70, Steel 7.87, Stainless 304
8.00, Brass 8.50, Copper 8.96, Titanium Ti-6Al-4V 4.43 g/cm³, each with a default appearance. **Manage Materials** adds and edits
custom materials (name, density, appearance) stored in the project. A body's right-click **Properties** shows its material,
density, exact OCCT volume and mass; Inspect ▸ Measure body and component rows and Center of Mass (Material density) use the same
density.

**One source of truth for density** (`bodyDensity` in `src/materials.js`): the body's own physical material (or that of the body it
was split, copied, mirrored or patterned from), else its component's or the nearest ancestor component's. A body with no physical material has no density and no mass. Mass is the exact volume times that density.

The document is an ordered list of features
`{ id, type, operation, placement, u, v, ...parameters }`. A box has
`length, width, height` (signed, non-zero); a cylinder has `diameter` (positive) and a
signed `height`. `placement` is an origin plane, a face of an earlier feature
(`{ feature, normal }`, so the new body follows that face when the earlier feature is
edited) or, for faces no feature owns such as a Cut's floor, a fixed plane (which, when the face has a persistent name, follows
the face too: *Faces that follow earlier edits* below). Sketch
coordinates are measured from the world origin projected onto the plane, so a body
follows its face along the face normal but keeps its own sideways position; an edit
that would leave a later Join with nothing to touch is refused as a whole. Invalid
values or kernel failures leave the accepted features untouched and stay retryable. Escape during a calculation replaces the worker
and fences late replies; rapid previews coalesce to the latest values.

**Faces that follow earlier edits.** A sketch (or a primitive) placed on a face, a face Extrude, a Hole placed on a face, an Extrude
From / To Object face and a construction plane on a face (Offset, Angle, Midplane, Perpendicular) stay on the same logical face when
an earlier step changes its size or position, as in Fusion: resizing the extrude or box under them, moving the body with an earlier
Move, or editing the sketch the face was extruded from. Each such reference stores the face's persistent name (a placement or a
construction plane only when it is a fixed plane: on a primitive's own face it already follows the primitive) (a Box's `+n`, an
Extrude's `end` or `side:<sketch line>`, a face Extrude's `beside:<the face beside it>`, carried through Join, Cut, Intersect, rounds
and Moves); the kernel finds the face by it first, and when an earlier step has moved the face the step is rebuilt on the face where
it is now and its stored plane, face index and centre are brought up to date in the same Undo step, so a file always says what the
model is. Where the name is not found, the reference is found as before (its fixed plane, the primitive face, or the face's index
and centre), and a face that is really gone still gives the repairable error (*The selected face no longer matches this body*, *The
picked face no longer exists*); it is never moved to another face: not onto a copy (Move with Create Copy names a copy's faces
under the Move that made it, so neither a copy of the body nor a copy of a body it went into carries its faces), not onto a sibling
body made by the same step, not onto a piece split off the body unless the reference's stored point lies on it (a point where the
split took the face away finds nothing), not onto the one face left of several faces of the same name. The name is looked for only on the reference's own body, or, when that body was merged into another
(a Join that kept the other's id), on the body it went into. A face cut in two by a step inserted before the reference: a Hole takes
the piece its point is on and an Extrude To / From Object face the piece its stored centre is on (neither, the repairable error); a
face Extrude extrudes every piece of the face, each stored as one of its faces, also after an earlier Move carries or turns the
part, and only faces that together are no larger than the picked face (a face of the same name Joined on from another body is not a
piece of it: the repairable error); when the pieces merge back into one face, it extrudes that face once. All of these references
follow a Move of their body inserted before them, whether it carries the body or turns it. Combine results carry no face names yet.
Pattern and Mirror copies are named under their instance (`<pattern>#<instance>:<the source face's name>`; a face a copy is fused
into carries the names of both), so a sketch, a Fillet or any other step picked on a copy follows upstream edits of the source, of
the count, spacing or angle, and of the steps before them; instance k keeps its names whatever happens to the others. A sketch's plane follows the face; its coordinates stay measured
from the world origin projected onto that plane, so a sideways move of the face does not slide the sketch, as before. References
saved before names existed, and faces of steps not converted yet (Revolve, Sweep, Loft, Combine), resolve exactly as before. See
`docs/TOPOLOGY_NAMING.md`.

## Parameters (Change Parameters)

**Modify ▸ Change Parameters** opens Fusion's Parameters dialog: a docked, non-modal table (collapse it to its title bar with **−**
to keep it open beside the model) with the columns Parameter, Name, Unit, Expression, Value and Comments, grouped as **Favorites**,
**User Parameters** and **Model Parameters** (one group per timeline feature). Every cell is edited in place and validated as you
type (the Value cell shows the value or what is wrong); **Enter** (or leaving the cell) commits, **Esc** restores the cell. **+** adds
a user parameter (name, unit, expression, comment, checked live); each user row has favourite ☆, move up/down and delete. The
filter box matches names, labels, expressions, comments and feature names. **Import CSV / Export CSV** read and write user parameters
in Fusion's column order (Name, Unit, Expression, Value, Comments, Favorite; a header row is recognised, existing names are updated).
Focusing a model parameter selects its feature on the timeline. Fusion has no default shortcut for Change Parameters and none is added.

**User parameters** have a name (a letter or `_`, then letters, digits and `_`; not a unit, function, `PI` or a model name `d1`…),
a unit (mm, cm, m, in, ft, deg, rad or No Units), an expression and a comment. Renaming one rewrites every expression that uses it;
deleting one that is used is refused, listing who uses it. **Model parameters** are every numeric input of every feature (`src/
parameters.js` `modelParameterSpecs`: primitive sizes and offset, Extrude distance/start/taper/side 2/Thin wall thickness, face edit, Move Face distances and angle,
Rib and Web thickness and depth, Joint angle/offsets/motion values/limits and Joint Origin angle/offsets, fillet/chamfer
sizes of every edge set, shell thicknesses, Split angle, Offset Face/Draft/Scale values, Pattern quantities, distances and angle,
Thread offset/length, Revolve/Sweep/Pipe/Hole values, construction plane/axis/point values, canvas/decal placement, Move/Rotate/
Position/Align values, every driving sketch dimension and sketch pattern quantity/distance/angle). They are named `d1`, `d2`, … in
creation order and keep their name for the life of the input: editing, inserting or deleting other features never renames one, and a
new input gets a number above every name in use or still referenced. Names are stored (`metadata.parameters.names`) only once they
differ from creation order. Editing a model parameter in the table is the same as re-editing that feature: one Undo step, and a
failure is refused with the feature's own message.

**Expressions** (`src/expressions.js`): numbers with units (`10 mm`, `1 in`, `45 deg`, `PI rad`), `+ - * / ^` (^ binds tightest and
is right associative; `-2^2` is −4), parentheses, unary minus, `PI` and `sqrt abs sin cos tan asin acos atan floor ceil round min max
pow log ln exp sign` (log is base 10, ln natural; trigonometric functions take an angle or a unitless number in radians, and
asin/acos/atan return an angle), and parameter names. A unit binds to the number or parenthesised group before it (`(2 + 3) in`;
`PI/2 rad` is π ÷ (2 rad)). Lengths evaluate to millimetres and angles to degrees, which is what features store. As in Fusion a bare
number takes the unit it is used in (`width + 5` adds 5 mm; `20` in an inch parameter is 20 in), but a parameter's own unit is never
converted: adding an angle to a length, a length in an angle field or a unitless parameter in a length field is a clear error. Unknown
names, division by zero, circular references (`Circular reference: w → d1 → w`) and references to a parameter of a later feature
are errors naming the parameter.

**Every dimension field takes an expression** through one shared helper (`src/expression-field.js`): the Box/Cylinder/Sphere/Torus/
Coil panels and their on-canvas fields, face and profile Extrude with all options including Thin (and the canvas distance fields), face edit, Move Face, Rib, Web, Joint and As-built Joint, Joint Origin, Drive Joints, Revolve,
Sweep, Pipe, Hole (sizes, depth, angles, reference distances), Fillet/Chamfer (every size and angle of every set), Shell, Split Body,
Offset Face, Draft, Scale, Move/Copy, Rotate, Point to Position, Align, solid Pattern (quantities, distances, angle, start), sketch
Pattern, Thread, construction planes/axes/points, sketch dimensions (the label shows `fx:`), the sketch's typed coordinates, sizes,
live dimensions and Modify values, and canvas/decal placement. A field holding an expression shows it in amber with an `fx: value`
badge beside it (or what is wrong, in red); the feature stores the expression beside the evaluated number
(`feature.expressions[path]`), a timeline re-edit shows the expression again, and dragging a handle writes a plain number and so
replaces the expression, as in Fusion. Typed values that only position geometry are evaluated but not stored as expressions: the
Box Position X/Y/Z fields (world coordinates turned into the placement; the Offset model parameter takes an expression), the
sketch's typed coordinates and sizes while drawing (an expression typed into a dimension is kept), SVG/DXF placement, and
Joint Limits and Motion Link values (evaluated, stored as numbers; limits are model parameters, link values are not, because their
unit belongs to the joints they link).

**Rebuild rules.** Every commit re-evaluates every expression in timeline order and rebuilds once. A parameter change (from the
dialog) is one Undo step; if any step that builds now would fail, or a parameter would get an error, the whole change is refused
with a message naming the feature ("Pattern 1: … quantity must be 1–100. Nothing was changed.") and the accepted model is untouched.
Sketch dimensions driven by expressions go through the sketch solver; an unsolvable value is a refusal. Solid Pattern (Features),
Mirror (Features) and Create Copy replay the features' current values, so a patterned extrude driven by `depth` follows `depth`.
Deleting a feature removes its model parameters; an expression elsewhere that used one becomes a timeline error on its feature
(`"d3" does not exist (its feature or input was deleted)`) instead of a stale number, repaired by re-editing that feature. Re-editing
a feature from its panel keeps the usual rule (later steps that can no longer build become timeline errors).

**Stored format.** A feature's `expressions` and `metadata.parameters` (`user`, `names`, `favorites`, `comments`). Project file
version 11 is written only when a document has user parameters or a stored expression; a document without them is written exactly
as before (version 10 is Thin Extrude, Rib, Web, Boundary Fill and the other Solid tab additions). An older app refuses a version 11 file instead of dropping the
expressions on its next save.


## Drawings (2D drawing sheets, stage 2: dimensions and notes)

Design choices, line work rules and file formats are in [DRAWINGS.md](DRAWINGS.md).

- **Workspace**: the switcher at the left of the ribbon (DESIGN ▾ / DRAWING ▾) offers Design, Drawing, **New Drawing** and **Open
  Drawing**; the command palette finds them and every Drawing command, so the workspace works with the ribbon hidden. The sheet is
  drawn as paper over the canvas: drag the paper (or the middle or right button) to pan, the wheel zooms, F or Fit fits the sheet.
  The modeling ribbon, timeline and model Browser rows step aside; **Finish Drawing** (or Design) returns to the model. Undo and
  Redo work in the workspace and share the model's history.
- **Sheets** are stored in the project (version 20, also when it has sketch text; a project without sheets is written as before) and listed in the Browser under
  **Drawings** (click to open). A4–A0 and ANSI A–D, landscape or portrait, first- or third-angle projection with the symbol in the
  title block; title block fields Title, Part number, Material (automatic from Physical Material), Scale (automatic from the first
  base view), Date, Drawn by and Sheet n of m. New Sheet, Sheet Settings, Rename, Duplicate and Delete Sheet; each change is one
  Undo step, never a timeline step.
- **Views**: Base View (front, back, top, bottom, left, right, isometric corners or the current model orientation; standard or
  typed scale, the first scale chosen to fit; all visible bodies, chosen bodies or a component), Projected View (click or drag out
  from a view: beside, above or below gives an aligned orthographic view in the sheet's projection angle, a corner an isometric
  view; several in one command), Isometric View. Drag to move (projected views stay aligned and move with their parent),
  double-click or Edit View to change orientation, scale, bodies, hidden lines (dashed or off), tangent edges (off, thin or full)
  and centre marks; Delete removes a view, the views projected from it and the dimensions and notes on them, as one Undo step
  (Delete View's tooltip and the status line say beforehand what goes, the message after it what went). Each command with a panel is an edit session: OK applies
  only what the panel changed, as one Undo step; Undo and Redo wait until the panel is closed.
- **Line work** is OpenCascade's exact hidden-line removal on the exact bodies, in a separate worker: visible and hidden edges,
  tangent edges and silhouettes, ISO 128 line widths, automatic centre marks and centrelines (for circles and cylinders covering at
  least half a turn: none on a fillet's face, seen along its axis or from the side). Views are computed one at a time with
  progress in the status line (Esc or Stop Updating stops; Update Views resumes or retries) and cached per document and model state
  (each document tab keeps its own results; they are let go when the tab closes); a view the model has changed under is shown faded
  and marked *Out of date* until it is recomputed, automatically while its sheet is open. Mesh bodies are left out with a note under
  the view naming them (as are chosen bodies no longer in the model); fitted curves are counted in the same note. A view with no
  body to draw says *No bodies to draw* in its note, on screen and in exports alike. Every drawn line
  keeps a link to its model edge or face (topology names where available).
- **Which model**: views draw the model as the timeline shows it (as the canvas does). When that is not the complete model, a note
  at the sheet's top left says so: *Drawn with the timeline rolled back to <step>: …* with the marker rolled back, *<step> failed
  and is not shown.* for a failed step.
- **Export**: **Export PDF (All Sheets)** (every sheet, one page each at its exact paper size, vector lines and Helvetica text,
  written by the app), **Export SVG (Open Sheet)** and **Export DXF (Open Sheet)** (one file holds one sheet: the open one, in millimetres; DXF layers VISIBLE, HIDDEN, CENTER, TANGENT, BORDER,
  TITLE and NOTES), and **Print** (through the PDF). An export waits for every view and refuses a view that failed. The notes (under a
  view, even a view whose every body is gone, and the sheet's own) are written on the exported sheet in all three formats, inside
  the border and off the title block. However many views the sheets have, the result cache does not evict their results while the
  export waits for them; it lets go of them once the export has collected them, before it writes the files.
- **Messages** (docs/MESSAGES.md, docs/DRAWINGS.md): the status line is information only. A problem with a drawing panel's input
  shows in that panel's own line; a command that cannot run now says why when pressed (the open panel's line, else the status line,
  until the next action); a refused action with no panel open, views of the open sheet that failed, and a failed step are the canvas
  notice, shown above the sheet and clear of an open drawing panel; the store's and linked parts' bars also show above the sheet, and
  keep clear of an open drawing panel too.
  OK in a drawing panel with nothing to change closes it with no message. An export or print that writes nothing is a file failure of its document (*Could not export the
  drawing as PDF: … Nothing was exported.*), kept until one of its exports works, Dismiss or its tab closing. The notes on a sheet
  are its content: the status line only counts views with a note, and the message after an export how many notes it carries.
- **Dimensions and notes** (ANNOTATE group; docs/DRAWINGS.md, *Dimensions and notes*): **Dimension** picks one or two things of a
  view (hover highlights what a click picks) and a click places it: a straight edge gives its length (or, with the label dragged
  beside it, the horizontal or vertical distance between its ends), a circle or a cylinder's silhouette its diameter (Ø), and an arc
  or a part of a cylinder its diameter when the directions it covers about its axis include some direction together with its opposite
  (it can be measured across) and its radius (R) otherwise, as drafting practice has it (a shaft with a keyway, a 200° pocket wall, a
  double-D shaft or a shaft milled square Ø; a fillet's face, a slot's half-round end, a bar end rounded by two quarter rounds R; a half
  round whose ends are off by up to 1e-6 rad, as imports can give, stays R; the directions are the union of the body's pieces of the
  circle or cylinder, so a hole made of two half faces, as some STEP files give, is Ø from either half, and two half holes at different
  heights on one axis are R; a dimension keeps the Ø or R it was placed with; **Diameter / Radius** switches a selected one, one Undo
  step, saved with it and kept on reopening; a diameter of an arc or of a part of a cylinder drawn on one side only is a single arrow to
  that side with its line shortened just past the centre), two points (edge ends, the centres of circles and arcs) a horizontal, vertical or aligned distance by
  where the label is, two parallel edges their distance, two other edges the angle between them in the sector of the two lines the label is in
  (stored with it, so a label dragged onto the vertex keeps it; edges so nearly parallel that they meet over 100 paper widths away are
  refused). Values are
  measured on the exact model, never the drawing: the true size at any view scale; distances and angles in the view's plane; in a pictorial or
  inclined view (not along a model axis) such a distance or angle whose geometry is not parallel to the view is marked *PROJ* (a
  projected size; a true size there has no mark); an edge seen at a slant gives its true length marked *TL*. Drawing dimensions never change the model. **Note** places free text, with an
  optional leader arrow to a picked line or point (Enter or a click elsewhere keeps the text, and that click starts no other note;
  text being typed when another tab is shown is kept in its own document); double-click or Enter edits its text. Dimensions and notes are selected by a
  click, dragged to move (the dimension line and text), deleted with Delete; every step is one Undo step, and the tool stays open
  (Esc drops its picks, then closes it). Sheet Settings sets the sheet's text height, arrow size, precision and units (millimetres by
  default, as the model; trailing zeros are not written; a tie is rounded as the value is written: 0.35 mm is 0.04 cm; a large value
  keeps every place asked for, and no value is written with an exponent). Moving or rescaling a view carries its dimensions; after a model edit each
  dimension finds its edges again by their persistent names, stored and resolved as every other pick's (then by an exact match of
  its stored geometry, on the same curve or surface), and shows the new value where the edge is now. An edge found only as the nearer
  piece of an edge split since is not taken, nor another face at the same centre (a tube's bore for its outer wall made flat); on a
  body without names any edit that moves the edge loses the dimension. One whose geometry is gone (or whose view draws no bodies now,
  or failed and has nothing to show) is kept where it was, in orange with its last value struck through (the last value it measured in this session, kept in
  memory only; after reopening, the value of its saved geometry; its tooltip says which), and the canvas
  notice says how many (the first by name, with why); **Re-attach Dimension** picks its geometry again, or Delete removes it.
  They are in every export (DXF layer DIMENSIONS: lines, SOLID arrowheads and TEXT), with *Dimensions in millimetres* (or the sheet's units) once in
  small text near the title block, in the first of a few places clear of the views, notes and dimensions, on screen and in every export. A project whose sheets have dimensions, notes or a dimension style is file version 24; others keep their version. A dimension or a leader picked on a pattern's copy, a Mirror's image or a nested copy stores the copy's names (marked `full: 23`, as every pick on a copy) and follows that copy through the pattern's count, spacing and direction and upstream edits; where the copy is gone it is lost, never moved to another instance.
