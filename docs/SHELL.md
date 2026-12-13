# Shell

Modify > Shell hollows one exact solid body. Select faces first to remove them as
openings, or select a body in the Browser to keep a closed exterior. The command
also supports picking afterward, toggling faces on the canvas, switching bodies,
and clearing the selection. Mesh and open surface bodies are unavailable.

Inside preserves the exterior. Outside preserves the original cavity. Both uses
independent Inside Thickness and Outside Thickness, measured from the original
surfaces; a removed planar face keeps its original opening plane. Enter exact
millimetres or drag the I/O canvas handles (0.1 mm snap, Alt for free dragging).
Sharp Offset intersects offset surfaces; Rounded Offset creates circular corner
transitions. Tangent Chain expands openings across exactly shared, tangent edges.

The CAD worker computes the preview. Releasing a handle does not accept anything.
OK/Enter commits one feature and one Undo step; Cancel/Esc discards the draft.
Bad thicknesses leave the command open for correction. A shell must remain one
valid solid with a real cavity and the requested clearance from every retained
wall. A kernel result that silently returns the original stock or turns an inward
offset inside out is rejected.

Selection uses the frozen input body, so a removed face stays selectable while
its preview is visible. Timeline double-click/Edit Feature reconstructs that
input. Shell supports rollback, suppress/unsuppress, rename, deletion, Undo/Redo,
and insertion at the timeline marker. An opening face picked on a named face stores
its persistent name beside its index, exact centre and plane
([TOPOLOGY_NAMING.md](TOPOLOGY_NAMING.md)): it is found by that name first, on the
Shell's body, so it follows an upstream resize, Move or rotation of the body, and the
stored index, centre and plane are brought up to date with it. A face that is really
gone (its name is found nowhere on the body) gives the repairable error, never another
face. Without a name (a file saved before names, or a body a step without names made
last), primitive-owned planar opening faces follow upstream dimensions and placement
when they resolve uniquely, including a box or cylinder on a tilted plane whose faces
are keyed `+r`/`+u`/`+n` (and their opposites) rather than a world axis, and other
references use guarded exact face index and centre, exactly as before; topology
changes or ambiguous faces may require clearing and selecting the opening faces again.

The shelled body's faces are named, so a Hole, sketch, face Extrude or Fillet picked
on it afterwards follows upstream edits too: a face lying on a face the Shell kept
keeps that face's names, walls offset inside or outside from a kept face are
`<shell>:inner:<root>` / `<shell>:outer:<root>` (a Rounded corner: the roots of the faces
that meet there, joined by `&`), and the face a removed face leaves round the opening is
`<shell>:rim:<root>`. They are read from the finished result's exact geometry, so the
same faces get the same names whichever way (offset or fallback) built the walls. Historical handles are
hidden after a downstream Move/face edit that would put them in the wrong place.

## Geometry limits

This uses OCCT, not Autodesk's geometry kernel. It implements the Fusion-style
workflow and tested geometric semantics, not an assertion of equal success on
all Fusion models. Unsupported/self-intersecting offsets are refused atomically.
When OCCT's thick-solid offset refuses, exact fallbacks are tried ([FEATURES.md](FEATURES.md), Shell):
the intersection pass, Sharp from Rounded plus corner regions, blends no larger
than the thickness removed first, and for Inside the walls built directly from
face slabs, edge pipes and vertex balls; every fallback result passes an
exactness check (wall thickness, offset faces, no missing cavity) before use.
For example, terminating an offset at the tangent boundary of a fillet may fail
with Tangent Chain off; turning it on to remove the connected tangent faces can
succeed. One body per feature; thickness minimum 0.01 mm. A shell that splits into
separate pieces is refused. No save/export or deployment behavior is added.

## Implementation and verification

`src/shell.js`: recipe and validation. `src/shell-kernel.js`: exact operations,
tangent-chain expansion, cavity validity and clearance checks. `src/shell-session.js`:
selection and handle math. `src/shell-gizmo.js`, `src/shell.css`, and `src/shell-ui.js`:
command controls and integration. Shell is an edit in `document.js` and is replayed
by `kernel.js`; existing editor and timeline transactions own history.

Commands: `npm test`, `npm run build`, `npm run test:browser:shell`,
`npm run test:browser`, `npm run test:browser:timeline`. Browser tests use the real
CAD worker and real pointer/keyboard actions in development and production, with
`CHROMIUM_PATH` pointing to an installed Chromium executable.
