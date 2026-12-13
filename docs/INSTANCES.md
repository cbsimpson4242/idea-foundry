# Instances

One component placed several times, each placement following the definition's edits (Fusion's occurrences). This document
describes what is built: stage C1 (shared geometry for rigid motions), stage A1 (instance steps, Copy / Paste, Make Independent,
Make Definition), stage A2 (edits through placements, Pattern > Components and [Inspect > Bill of Materials](BOM.md)) and the export
part of stage A3 (STEP parts and 3MF objects placed several times). See [FEATURES.md](FEATURES.md) for how to use them. Remaining
work includes the following.

- **A3**: inserting a linked part that is already in the document as an instance of the first insertion.
- Not planned now: nested instances (an instance of a component holding instances), Edit In Place, mirrored instances, converting
  existing copies into instances.

## C1: rigid motions as locations (`src/located-shape.js`)

A Move, joint, Bodies pattern copy or import placement that only translates puts the motion on the shape as an OpenCascade location
(`TopoDS_Shape.Located`) instead of copying its geometry (`BRepBuilderAPI_Transform` with copy, which replicad's `translate` /
`rotate` do). The moved body shares its source's surfaces, curves and triangulation.

- The location is one datum (the shape's own translation plus the motion), never a chain, written as `gp_Trsf::SetValues` writes it
  (identity matrix, scale 1).
- **Why translations only.** The geometry cache stores bodies as OCCT binary B-rep (`brep-transfer.js`), which reads a location
  back through `gp_Trsf::SetValues`. That divides by the cube root of the determinant and re-orthogonalises, so a rotation comes
  back with its last bits changed, and repeating it need not settle (measured: about 40% of random rotations still changed after 20
  rounds). A cached rotated body would then differ from a rebuild, which the cache must never allow. A translation in
  `SetValues`' own form reads back exactly. So a motion that turns keeps the deep copy it always had.
- What it keeps: faces and face order, face names (re-keyed to the new shape's hash, as before), volumes, the results of later
  Booleans, the binary round trip. OpenCascade's hash and `IsSame` include the location, so a moved body and each copy are
  different shapes, as deep copies were; `IsPartner` (same geometry, any location) is true between a source and its located copies
  and is not used by the engine. Shared sub-shapes were already normal (clones, checkpoints and Booleans share them; Booleans that
  may change tolerances in place work on copies, docs/STEP_REUSE.md).
- A Move's copy is drawn from its source's display record carried through the Move (`kernel.js` `sourceDisplay` /
  `instanceDisplay`), in every evaluation, as Bodies pattern copies already were. A body moved in place keeps the earlier rule
  (carried only in a preview), because carrying it in an exact evaluation would make the record depend on what was cached.
- Tests: `tests/located-shape.test.js` (located against deep copies for moved bodies, Move copies, patterns, imports and later cuts;
  hashes; the binary round trip bit for bit; the carried Move copy record), `tests/geometry-cache.test.js` (a cache entry with
  located bodies resumes to exactly a rebuild).

## A1: instance steps

### Steps (`src/instance.js`)

| Step | Fields | Effect |
| --- | --- | --- |
| `instance` | `of` (the definition's component), `bodies` (its bodies when placed), `transform` (`{ t, r, pivot }`) | One instance body per definition body, id `<step>:<body>`, placed by `transform` from where the definition body is at this step. |
| `make-independent` | `bodies` (instance bodies) | From here on the bodies are ordinary bodies (ids, shapes and names kept). |
| `instance-definition` | `bodies` (instance bodies) | Each body becomes the definition its definition body was; the other instances of that body follow it; the old definition is an ordinary body. |

The instance's component is ordinary component metadata (`components.js`), created in the same Undo step as the step
(`editor.insertFeatures`). Nothing in the metadata says it is an instance; the evaluated model does (`mesh.instances`:
`[{ body, of, step, place }]`, present only when there are instances). Project version 25 is written only when a document has one
of these steps (`project.js`).

### Engine (`src/instance-kernel.js`)

An instance body record carries `instance: { of, prefix, place }`: its definition body, the step whose copy prefix names its faces,
and its placement `place`, the rigid transform from the definition body as it is now to the instance. Its shape is the definition's
shape carried by `place` (`located-shape.js`: a location when `place` only translates), its face names are the definition's under
`prefix` (`topology-names.js copyNames`, as a Move copy's), its display record is the definition's carried by `place`. It has no
lineage to its definition, so a reference picked on the definition never resolves on an instance, and one picked on an instance
means that instance.

Every step runs through `guard` (kernel.js `applyFeature` and the Extrude inference path):

- Instance steps are applied there.
- A step of a kind that may name an instance (Move, joints, rigid groups, joint origins, sketches, construction geometry, canvases
  and decals, Remove) runs on every body. Any other step that names an instance body fails; otherwise it runs without the instance
  bodies (so no Boolean, extent or pattern reaches one), which are handed on after its own bodies.
- Afterwards each instance follows its definition:
  - a rigid step (Move, joint, rigid group) that moved the definition: the motion `M` (from the definition's `pose` before and
    after) is absorbed by the placement, `place · M⁻¹`, so the instance stays where it is;
  - a rigid step that moved the instance: `movedBody` gives it `M · place`. Create Copy drops the link, as does Paste New;
  - any other step that changed the definition (a different shape): the instance is made again from the definition and `place`;
  - a step that removed a definition body, or made new bodies from one (a split), fails with the step named.

Step reuse (`step-reuse.js`) reads every body for every step once a body is an instance: a step that changes a definition changes
its instances too, whatever it names.

### App (`src/instances-ui.js`)

Copy / Paste / Paste New (Ctrl+C, Ctrl+V, Ctrl+Shift+V; `keyboard-shortcuts.js`, reserved in `keymap.js`), the component menu items,
the Browser marks (`component-ui.js` hooks `instanceOf`, `instanceMenu`, `beforeRemove`) and the Delete Component dialog. Pure rules
(what Paste may place, names, marks, refusal text) are in `instance.js`.

### Tests

`tests/instance-kernel.test.js` (placement, edit propagation, moves of either side, Move copies of instances, refusals, removal and
split of a definition, Make Independent, Make Definition, step reuse, previews, checkpoints and the geometry cache against a cold
rebuild), `tests/instance.test.js` (recipe, names, Paste rules, the file version and round trip), `npm run test:browser:instances`
(Copy, Paste, Paste New, Make Independent, Undo and Delete Component of a definition in the app).

## A2: Pattern > Components

### Step (`src/pattern.js`, `src/component-pattern.js`)

A Solid Pattern with `objectType: 'components'`: `objects` are the picked component ids, `bodies` the bodies they own at the step (as
Move stores `components` beside `bodies`). Every other field is the pattern recipe (docs/PATTERN_CONTRACT.md): rectangular, circular
and path layouts, distributions, modes, suppression, expressions. `objects` are metadata: the timeline's reference graph reads the
step's sources from `bodies` (`timeline.js featureReferences`), and the step changes none of the bodies it places again, so a later
step on the definition does not depend on it (`dependencyGraph`), as for an Instance step. Project version 26 is written only when a
document has one (`project.js`); every other document keeps its version.

### Engine (`src/instance-kernel.js` `patternInstances`)

The step is handled by `guard` before any other rule, as an instance step for each instance of its layout (`kit.patternLayout`:
`patternTransforms` with the step's references resolved, as a Bodies pattern resolves them). For each non-seed, unsuppressed
instance `k` and each body `b`:

- an instance body `<pattern>:<k>:<b>` (the id a Bodies pattern gives its copy), `instance: { of, prefix: <pattern>, key: k, place }`;
- `place` is the instance transform as `{ R, t }` (`patternPlacement`), composed with `b`'s own placement when `b` is itself an
  instance (its definition is placed again from where `b` is, as Paste does);
- its faces carry the definition's names under the instance, `<pattern>#<k>:<name>` (`topology-names.js instanceNames`, the names
  a Bodies pattern's copy gets), so a quantity or suppression change renames no instance that remains;
- every body carries the layout (`patterns`), so `mesh.patterns` drives the panel's handles and suppression as for any pattern.

From then on the instance is an A1 instance: it follows its definition after every step, moves on its own, is refused by steps that
would change it, becomes independent with Make Independent, Move with Create Copy or Paste New, and may become the definition.
`mesh.instances` entries carry `key`. Refused at the step: a missing body, a mesh body, more than 1000 instance bodies, a generated id
that exists; at a later step, as in A1, removing or splitting the definition. Step reuse replays the step and every step after it
(`stepReach` gives a Components pattern no narrower reach).

### Metadata (`component-pattern.js`, `editor.js`)

Each instance of each picked component has its own component, id `<pattern>:<k>:<component>` (stable through quantity and
suppression edits), named as Paste names an instance (`Bracket:2`, the first free name), under the picked component's parent. The
editor commits them with the step after evaluating parameters (one Undo step): `componentPatternAssembly` keeps the
components of instances that remain (name, colour, visibility, grounding), adds components for new instances and removes those of
instances that are gone, unless the user has since given one other bodies or child components. Picking (`componentPatternSources`)
refuses the root, a component with sub-components, one with a mesh body or no bodies at the step, and the pattern's own results. An
existing step keeps the bodies it stored while its components are unchanged.

### Tests

`tests/component-pattern.test.js` (recipe, placement against `transformPatternPoint`, picking rules, components through quantity and
suppression edits, the reference graph, version 26 and the round trip), `tests/component-pattern-kernel.test.js` (placement and names,
circular against a Bodies pattern, edits before and after, quantity and suppression, moves, Move copies, Make Independent and Make
Definition, a pattern of an instance, refusals, deletion impact, step reuse, previews, checkpoints and the geometry cache against a
cold rebuild, Bodies and Features patterns unchanged), `npm run test:browser:component-pattern` (the panel in the app: refusal,
Browser pick, preview, OK, Undo/Redo, quantity edit, Esc, suppression, an edit of the definition).

### Known limits of Pattern > Components

- Components with sub-components (nested instances) are refused, as in A1.
- Suppressing a whole step keeps its Browser rows for restoration. Deleting it or switching object type removes its empty rows and leaves any added bodies and child components in place.
- A component the step made keeps its id when unsuppressed again, but a new component (fresh name and colour) when it was removed.
- Rotated placements copy geometry (C1: only translations share it).

### Known limits of A1

- Fillets, chamfers, shells, threads and face edits were picked on the definition only; A2 below takes them on an instance.
- A step refused because it names an instance names the body id in its message, not the component.
- Step reuse replays more once a document has instances (every step after the first instance reads every body).
- The Inspect and drawing hand-overs and the merged display mesh still hold one copy per instance (C2, C3 in the proposal). The STEP
  and 3MF files write one part per definition (A3 above).

## A3: exports that place one part several times

STEP and 3MF write a definition and its instances as one part (one mesh object) placed several times, as Fusion writes a component's
occurrences. STL still writes each body with its own triangles.

### Which bodies share (`src/export-placements.js`, pure)

- **Identity, never geometry.** Bodies are grouped by the engine's instance records only (`body.instance` in the worker,
  `mesh.instances` in a model): a definition and the instance bodies placed from it (Paste, Pattern > Components, an instance moved,
  a definition edited after the instance step: the instance is made again from it and still shares). Two bodies that merely look
  alike are never merged, and a Make Independent or Move copy has no record, so it stays independent.
- **Appearance.** Within a definition's family, bodies with the same body colour and the same face colours (by face index: a rigid
  placement keeps face order) form one group; another colour makes another group, so every colour is kept. A group of one body is
  written as before.
- **Placement.** The group's first body written (its leader: the definition when it is written, else the first instance) holds the
  geometry; every other member is placed by `applied(member) · applied(leader)⁻¹`, where `applied(place)` is the placement the
  engine actually applied (`transformOfMove(moveOf(place))`, kernel.js places an instance through `moveOf`). A placement that is not
  a finite rotation with determinant +1 is not grouped.
- **What is exported decides the leader.** With hidden bodies left out (visible bodies only) or a selection, only the written bodies
  are grouped: instances of a hidden definition still share among themselves.

### STEP (`src/step-export-kernel.js`)

The leader is written as before (an unlocated copy, its location built in, so a located source shape keeps its name and colours);
each other member is one more `AddComponent` of the same XCAF part label, in its own component (the Browser tree is kept), named after
its body, with a `TopLoc_Location` of its relative placement (`CONTEXT_DEPENDENT_SHAPE_REPRESENTATION` with an
`ITEM_DEFINED_TRANSFORMATION` in the file). Once shared, the part is named after the definition (`partName`, from
`step-export.js stepRequest`). Body and face colours stay on the part. Before a member is added it is checked, vertex by vertex, to be
the leader carried by that placement (1e-6 mm plus 1e-9 of the coordinate, same face and vertex counts); one that is not is written
as a part of its own and reported (`separate`, and in the message). The report adds `parts`, `shared` (bodies written as occurrences
of shared parts, the leaders included) and `sharedParts`; `products` still counts bodies.

### 3MF (`src/threemf.js` `sharedObjects`)

Every body is still meshed and welded on its own (`export-mesh.js`), so the watertight checks, the check before saving and the
warnings are exactly those of before. A member shares its leader's `<object>` when its own welded mesh has the same watertight
findings, volume (to 1e-5 relative), extent (to twice the chord tolerance), and matching exact face centres by index
(within 0.00001 mm after placement). Missing centres or different material names, even for the same colour, also prevent
sharing. Each shared placement is a `<build>` `<item>` of the leader's object with `transform` (3MF's row-vector 3×4 matrix, `m00 … m32`), and
keeps its body id as `partnumber`. Otherwise it keeps its own object (`separate`). Object colours and per-triangle face colours are the
leader's, which are the member's by construction. The result adds `meshes`, `shared` and `separate`; `objects` and `triangles` still
count bodies and their triangles.

### Tests

`tests/step-export-editor.test.js` checks that exporting selected instances while the marker is rolled back preserves the
displayed model and its marker, both before and after the complete model has been built.

`tests/export-placements.test.js` (real kernel): the pure grouping, relative placements, rigid checks and the 3MF matrix; STEP with
translated, turned (one axis and three axes) and edited instances read back through OCCT's `STEPControl_Reader` (every solid exactly
where its body is, to 1e-7 mm vertex by vertex; one shared geometry; `PRODUCT`, `MANIFOLD_SOLID_BREP` and
`NEXT_ASSEMBLY_USAGE_OCCURRENCE` counts; the component tree with its names); a Components pattern beside an independent copy and an
instance of another colour; visible instances of a hidden definition; located source shapes and a placement record that does not hold
(written separately); 3MF objects, items, transforms (each item's transformed mesh against the body's own mesh), body and face
colours, visible only and the fallback; STL byte for byte with and without instance records. `npm run test:browser:instances` exports
STEP and 3MF after a Paste in the app and reads both files.

### Limits

- Only instances share. Bodies of a Bodies pattern or Move copies are independent bodies and stay separate parts and objects.
- A body with a colour other than its definition's (a component colour picked for one instance) is its own part or object.
- Nested instances are not supported (A1), so each shared part sits directly under the components of its placements.

## A2: edits picked on an instance

Fillet, Chamfer, Shell, Thread, Offset Face and Delete Face picked on an instance are stored against the definition, so they edit
every instance (decision 3 of the proposal). How it behaves for the user: docs/FEATURES.md, *Instances*, *Edits picked on an instance*.

### Mapping a pick (`src/instance-edit.js`, pure)

A pick on an instance body is replaced, before the command's session sees it, by the definition body's own record of the same face
or edge, read from the same evaluated model (`mesh.instances` gives each instance's definition body and placement `place`, the move
that carries the definition body as it is now onto the instance). The step is then exactly the one a pick on the definition makes:
the definition's body id, face index, exact centre, plane, edge coordinates and persistent names (no copy prefix to strip, so a
definition whose own faces carry copy or pattern names keeps them as they are). Nothing new is stored, so there is no file version.

- **A face**: the definition's face of the same exact index (a rigid placement keeps face order, docs C1), taken only when its exact
  centre carried by `place` matches the picked face's centre and both bodies have the same face count. Face and edge
  comparisons use a fixed tolerance of 0.00001 mm regardless of distance from the origin.
- **An edge**: the only definition edge, in the list the pick was made in (selection edges or roundable edges), whose ends and
  midpoint carried by `place` are the picked edge's (ends in either order: a carried record sorts its ends again).
- **A body** picked whole (Shell's closed body, a Fillet's Browser row): its definition body.
- Anything else (no placement reported, a different face count, no edge or several at the place, a record from another evaluation)
  is refused with *This face on Bracket:2 could not be matched to the same face of Bracket, its definition: pick it on Bracket, or
  use Make Independent first*. The pick is never moved onto another face or edge. Within one command, the same item picked on the
  definition and on an instance is one item.

### Commands (`src/instance-edit-ui.js` and each command's UI)

- Fillet and Chamfer (`round-ui.js roundTargetEdges`): the command started on a selection, the armed (auto-invoked) Fillet and its
  idle handles, edge and face clicks in the session (the session's body and its instances are pickable) and Browser rows.
- Shell (`shell-ui.js`): faces and the closed body, from a selection or clicked. Thread (`thread-ui.js`): selected and clicked
  cylinders. Offset Face and Delete Face (`modify-ui.js`): selected and clicked faces.
- Draft, Split Face, Replace Face and Move Face refuse a face of an instance (`placedFaceRefusal`): their pull direction, tool or
  motion is in world coordinates, and moved onto the definition it would mean another direction or place. A pull direction or tool
  face picked on an instance is refused as well (the step would name the instance). Scale, Press Pull and the other steps keep the
  A1 refusal in the engine, with Make Independent offered.
- The session holds the definition's references, so the selection outline and the handles stand on the definition's face or edge.
  The exact preview, OK (one Undo step), Esc, re-edit from the timeline, replay and save / open are those of an edit of the
  definition; the engine's `after` makes every instance again from the edited definition (A1).
- The warning (`render.js` → `renderInstanceEditWarnings`): in the open Fillet / Chamfer (also armed), Shell, Thread or face edit
  panel, a status line *Edits all N instances of Bracket* whenever the step changes a definition body that has instances in the
  session's input model or the current model; N counts every placement, the definition included (Fusion counts occurrences so).
  Several definitions are listed one after the other.

### Engine change

A step that keeps the definition's shape but changes what an instance carries of it (a cosmetic Thread: its thread records; marks, a
fastener or link record) now hands those on to each instance (`instance-kernel.js after`, `CARRIED`). Before, such a step left the
instances without the cosmetic thread.

### Tests

`tests/instance-edit.test.js` (real kernel: every face and edge of a turned and of a moved placement of a two-body component maps onto
the definition's record; stale and ambiguous picks refused; Fillet and Chamfer, Shell, Offset Face, Delete Face and a cosmetic Thread
built from mapped picks equal those picked on the definition and reach every placement; the step names no instance and saves, opens
and replays unchanged; a step naming an instance is still refused; the warning text), `npm run test:browser:instance-edits` (real
pointer picks on a turned placement: Offset Face, Fillet with the warning before OK, one Undo and Redo, Shell cancelled, Thread,
Split Face refused, save and open again). Run the same scenario with the original component hidden with
`INSTANCE_EDITS_HIDE_DEFINITION=1 npm run test:browser:instance-edits`.

### Limits of A2 as built

- Draft, Split Face, Replace Face, Move Face and Press Pull are not taken on an instance (see above); pick them on the definition.
- The selection and handles appear on the definition. When it is hidden, use the panel to change the value.
- Re-editing a step made before the Instance step still shows the warning only when the current model reports instances of its body.
- Nested instances (an instance of a component holding instances) remain out of scope (option B); patterns of components and the bill
  of materials are separate parts of A2.
