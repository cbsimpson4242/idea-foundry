# Bill of Materials

**Inspect > Bill of Materials** lists what the model on screen is made of: one row per item, with how many times it is placed, its
material and its mass, and a total. It is stage A2's bill of materials in [INSTANCES.md](INSTANCES.md) (decision 7 of the proposal:
one row per definition, plus one row per linked part and save; copies made by Move or a pattern are never counted together with
their source). The rules are pure (`src/bom.js`); the panel's presentation rules are pure too (`src/bom-view.js`); the panel is
`src/bom-ui.js` and `src/bom.css`. Nothing is stored in the project: the project file and its format version do not change (the
panel's view and width are remembered in the browser only).

## What a row is

Source: the evaluated model the editor accepted at the timeline marker: `mesh.bodies` (each body's exact OCCT volume, kind, link and
source) and `mesh.instances` (which body is an instance of which definition body), with the document's components and physical
materials (metadata) and its steps (for linked parts).

- **Placements.** Every body belongs to exactly one placement: a component (not the root) is one placement of the bodies it owns
  itself, and a body the root owns is a placement of its own. A component's sub-components are placements of their own, never part
  of their parent's row, so nothing is counted twice. A component that owns no body (only sub-components) has no row.
- **Items.** A placement's identity is the sorted list of its *base* bodies: an instance body stands for its definition body
  (`mesh.instances`), any other body for itself. Placements with the same identity are one item: a definition and its instances,
  however many bodies each has. A multi-body component is one row. *Bodies per unit* includes each body, even when two placements of the same definition share a component.
- **Independent copies are their own items.** Paste New and Move with Create Copy (`<step>:copy:<body>`), Bodies pattern copies
  (`<step>:<key>:<body>`) and an instance after Make Independent are ordinary bodies with their own ids. Nothing is grouped by
  geometry, so equal geometry never merges two rows. After Make Definition the former definition is an ordinary body, its own item.
- **Mixed components.** A component that holds instance bodies and other bodies is its own row and says so. So is a definition that
  gained a body after its instances were placed (the instances then have a different identity: a row of their own, named after the
  definition's component, *1 instance of a definition listed elsewhere*).
- **Linked parts.** When a placement's base bodies are exactly the bodies one linked-part insertion made (an `import` step with a
  project link: `part-model.js createdIds`, each body's link and source naming that step), the item is the part and its save:
  every insertion of the same part and save is one row (*Linked part, save 3*), and an instance of an insertion joins it. Another
  save of the same part is another row. A component that has lost or gained bodies since its insertion is listed as a component.
  A pattern or Move copy of a linked body has its own id and is its own item.
- **Materials.** Each body's physical material is the one Center of Mass weighs it with (`materials.js bodyMaterial`: the body's own,
  or the one of the body it was split, copied or patterned from, else its component's or the nearest ancestor's). Placements of one
  item with different materials are separate rows, each noting it. An instance takes its material from its own component (or the
  ones above it), not from its definition's bodies: assign it to the instance's component, or to a parent of both.
- **Mass.** Each body's exact volume (the kernel's `measureVolume` of the solid, `mesh.bodies[].volume`) times its density; a
  placement's mass is the sum over its bodies, a row's *Total mass* the sum over its placements. No mass is guessed: a body without a
  physical material, a surface body (no closed volume) or a mesh body (no exact solid) has none, and neither has its row; the note
  says which body and why. The total is then the sum of the rows that have a mass, marked *known*, and says how many items have none.
- **Changed linked parts.** A Boolean into a linked part's body (a cut or a join in this design) makes it an ordinary body: the kernel
  drops its link and source. That insertion is then no longer the saved part and is listed as its component.
- **Placements that differ.** As a safeguard, placements of one item whose exact volumes differ (relative 1e-7) are split into rows
  that say so (for a linked part: *changed in this design*). Instances of one definition always have equal volumes.

Rows are listed in the order of their first body in the model.

## The panel

A non-modal panel over the canvas (a `section` with `role="dialog"`, so the app's shortcuts, Undo and Redo keep working while it is
open). It follows the accepted model: a new step, an edit of a definition, Undo, Redo, a moved timeline marker or a material change
show at once; while the model is rebuilding it says *Updating…*. With the marker rolled back it says which step it shows. It opens
beside a running command (it changes nothing) and is enabled whenever the model has a visible body.

- **Docked** (the default): a column at the left of the canvas, below the selection-mode buttons and as tall as the canvas, 340 px
  wide at first; it leaves at least 200 px of canvas beside it (at 1280 × 720 it covers about a quarter of the canvas). Its right edge
  is a resize handle (`role="separator"`): drag it, or focus it and use Left / Right (Shift for larger steps), Home and End. On a
  canvas narrower than 640 px it is a sheet along the bottom half of the canvas instead. The list is compact: quantity, name and
  total mass; the name is a button that expands the row's details (type, material, bodies per unit, unit volume, unit mass,
  placements, notes).
- **Full table** (a toggle in the header, `aria-pressed`): every column, over the canvas, as wide as the window allows.
- The view and the docked width are remembered in this browser (`localStorage`; a blocked store gives the defaults).
- A table with a caption (items, placements, bodies), column headers, the item name as each row's header, and the total in the
  table's footer; when some items have no mass the total says *known* and the footer says how many are left out. Esc or Close
  closes it and returns focus to where it was opened from.
- **Keeping the reader's place.** A redraw (a moved marker, an edit, Undo, the *Updating…* state) keeps the scroll container and
  finds rows again by identity (`bom-view.js resolveRow`): the row's key, else a placement it keeps (a component, or the body of a
  body outside components), else, when it has disappeared, its nearest surviving neighbour (the next one, then the previous one).
  The row at the top of the list stays at the same offset, and keyboard focus stays on the same row's control (or moves to that
  neighbour). Open details follow their rows. Up / Down / Home / End move between rows.
- **Highlight.** Pointing at or focusing a row highlights its bodies on the canvas through the Browser's own hover preview: only
  shown bodies, so hidden ones stay hidden, and nothing is selected or added to Undo. It works while clicking selects (no command
  open).
- **Missing materials.** The bodies whose mass wants only a physical material (`row.missingBodies`; a mesh or open body needs more)
  are said once above the list (*No physical material: 3 items (5 bodies): …*); each row's note is then short. **Assign material to
  N bodies…** (and the row's own button) selects the shown ones and opens **Modify ▸ Physical Material**, where choosing a material
  assigns it to the selection in one Undo step; hidden bodies are not selected, and the status line says how many. Where Physical
  Material cannot start (another command is open), the status line says so. The CSV keeps every row's full notes.
- **Copy CSV** writes the bill to the clipboard (`bomCsv`): RFC 4180, CRLF line ends, every cell quoted with quotes doubled (commas,
  quotes and line breaks in a name stay in their cell), text cells that a spreadsheet would read as a formula (starting with `=`,
  `+`, `-`, `@`, even after whitespace, or starting with a tab or line break) prefixed with an apostrophe, numbers without units or exponents (volume in mm³, mass in
  g, in the column headers), and a total line. Where the browser refuses the clipboard, the CSV is shown selected for Ctrl+C.

## Tests

`tests/bom.test.js` (the rules on hand-made models: instances of a multi-body definition, independent copies, mixed components,
sub-components, linked parts and saves, materials, missing masses, CSV escaping), `tests/bom-kernel.test.js` (models the real kernel
evaluated: instances, Paste New and pattern copies, a definition edited after its instances, linked parts with two saves and an
instance of an insertion, an insertion cut in this design; through the editor: the timeline marker, Undo / Redo, Make Independent, Make
Definition), `tests/bom-view.test.js` (the docked view's place and width, rows found again by identity, the reading position, the
short and grouped notes, the remembered view), `npm run test:browser:bom` (the panel in the app: docked by default, rows that expand,
keyboard row navigation, the canvas highlight, resizing, Full table, open from the Inspect menu, Paste of an instance, an independent
copy, Undo / Redo and an edit updating the open panel, Copy CSV, Esc; at 1280 × 720 with 31 items: the share of canvas covered, the
scroll position and focus kept across marker moves including a disappearing focused row, the missing-material note and Assign
material through Physical Material, the narrow sheet).

## Limits

- Only the model at the timeline marker: suppressed, failed and later steps are not in it.
- An item's identity is its bodies, not its history: a linked-part body that a step changed while keeping its link (a step other than
  a Boolean, if any does), in an insertion with no unchanged insertion of the same save to compare with, is still listed as the part
  and save.
- Placements are flat: there is no indented (structured) view by component tree, no per-item part numbers or descriptions, and no
  export other than CSV.
- Hidden bodies and components are included (hiding is a display filter); they are not highlighted or selected from the panel.
- The highlight is the idle hover preview: while a command is open it does not show.
