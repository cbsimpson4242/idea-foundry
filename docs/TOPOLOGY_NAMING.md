# Persistent topological naming

A reference to a face or an edge must still mean the same face or edge after an earlier step of the timeline changes, the way
Fusion 360, Onshape and FreeCAD 1.0 (its toponaming fix) keep fillets and sketches attached when a dimension upstream changes.
Before this, a Fillet / Chamfer remembered each edge only by its world coordinates (`round.js`: ends `a`, `b` and midpoint `m`,
matched to 1e-4 mm), so resizing an earlier box moved the edge and every later round on it failed with "An edge this rounding
sits on no longer exists".

This document is the scheme, what stage 1 implements (Fillet and Chamfer), and what stage 2 converts.

## Names

**Faces.** Every face gets a name from the step that creates it: `<feature id>:<role>`.

| Step | Roles |
| --- | --- |
| Box | `+u` `-u` `+v` `-v` `+n` `-n`: the axis of the box's plane (right `u`, up `v`, normal `n`) its outward normal runs along, with its sign |
| Cylinder | `top` (the cap it grows toward), `bottom`, `side` |
| Extrude (profile) | `start`, `end` (the caps, by whether they face back or along the extrusion), `side:<sketch entity id>` for each side face |
| Extrude (face) | `start`, `end` (side faces: stage 2) |
| Fillet / Chamfer | `blend:<set>.<edge>`: each blend face, after the stored edge reference (set index, edge index) it rounds |

A role is worked out from the exact face (its outward normal, its surface type, a point in it taken back onto the sketch plane), never
from its position in OpenCascade's face list, so it does not change when a dimension does. A side whose source curve cannot be told
exactly (ellipses, splines, tapered or thin walls) gets no name: the side is unnamed, which is what every face was before.

**Propagation.** Names follow faces through the operations that change a body, by OpenCascade's own history of that operation
(`BRepBuilderAPI_MakeShape::Modified`, `Generated`, `IsDeleted`):

- Join, Cut and Intersect (of primitives, Extrude, Revolve, Sweep, Loft, Pipe, Hole and the other Boolean users): each face of the
  result takes the names of every input face it came from. The Booleans are built exactly as replicad builds them
  (`BRepAlgoAPI_Fuse` / `Cut` / `Common`, then `SimplifyResult`, whose merges are part of the history), so the geometry is unchanged.
  A face cut in two keeps its name on both pieces; two coplanar faces of different steps merged into one carry both names (a
  face's names are a sorted set). The tool's faces bring the tool's names (a Cut's pocket floor is `<cut id>:end`).
- Fillet and Chamfer: the trimmed faces keep their names (Modified), the blend faces get their `blend:` name (Generated from the
  rounded edge), so a fillet picked on an earlier fillet's blend also follows upstream edits. A round OpenCascade's blend builder
  refuses and `round-sweep.js` builds with Booleans instead (a chamfer past a neighbouring face, a full round, a fillet past a face)
  is named the same way: its cuts (`BRepAlgoAPI_Cut` / `Fuse`, unsimplified) carry the names through their history, the merge of
  same-surface faces that follows (`ShapeUpgrade_UnifySameDomain`, whose history is not reachable from JavaScript) gives a merged
  face the names of every face that went into it, found by a point of each, and each face the round made on an edge's section takes
  that edge's `blend:<set>.<edge>` name (a full round's one half cylinder carries both edges' names).
- Move (and Create Copy, joints): a rigid motion keeps every face and the face order, so the names are carried over unchanged.

**Edges.** An edge is named by the unordered pair of its two faces' name sets. Where several edges of the body have the same pair
(a rib whose top meets a cylinder on both sides of the cylinder's seam, a face split in two), the edge also stores its order among
them: `index` of `of` edges, sorted by their midpoints along the world axis `axis` along which those midpoints spread the most.

## References and resolution

A round's edge reference keeps everything it stored before and adds the name:

```
{ a, m, b, d?, name?: { faces: [[names of one face], [names of the other]], index?, of?, axis? } }
```

`topology-names.js resolveEdge` finds the edge on the body the round sees:

1. **Name.** The edges whose pair of name sets equals the stored one. One: that edge. Several and the same count as when it was
   picked: the stored `index` along `axis`.
2. If no edge has exactly the stored names, the edges whose faces each share a name with the stored ones (a merged face split again,
   or two faces merged since). One: that edge.
3. Several candidates by name: the one at the stored coordinates exactly; otherwise the one whose midpoint is clearly the nearest to
   the stored midpoint (less than half as far as the next). Every candidate here lies between the right two logical faces.
4. **Coordinates.** Today's exact match of ends and midpoint over all roundable edges (an old file, a body whose faces have no names,
   or a step that was deleted and made again under another id at the same place).
5. Otherwise the repairable error, unchanged: "An edge this rounding sits on no longer exists. Edit the feature and select the edges
   again." An edge that was really removed (the rib no longer reaches the cylinder) is never replaced by another edge: no candidate
   has its names, and nothing is at its coordinates.

When a round is re-edited, the session asks the model before the round for its edges and moves each named reference to the edge's
current position (`refreshEdgeRefs`), so the edges are outlined and picked where they are now, and OK stores the new coordinates.
An edge still where it was stored keeps its reference unchanged. When any edge moved, the moved round is a new candidate and its
exact preview is asked for at once (`main.js` `beginRound`), whether or not a size was typed before the model arrived; otherwise the
instant preview would stand in for it and the command would never settle.

## Where names live

- **Recipe.** Only the round's edge references store names (`name` above). Nothing else in a project file changes.
- **Runtime.** A body may carry `names: { hash, faces }`: `faces[i]` is the name set of face `i` of the body's exact face list
  (`edge-table-kernel.js shapeFaces`, OpenCascade's explorer order) and `hash` the hash (TShape and location) of the shape they were
  made for. They are rebuilt on every regeneration, step by step, and used only while the body's shape still has that hash
  (`topology-names-kernel.js namesOf`). So any step that makes a new shape without naming its faces (every step not converted yet)
  leaves a record that no longer fits, and the body is unnamed from there on; references on it resolve by coordinates as before. A
  clone has the same hash (checkpoints, patterns); a Move re-keys the names to the moved shape; a body read back from binary B-rep
  (the geometry cache, Inspect's hand-over) gets them re-keyed to the shape read (`brep-transfer.js`), since the face order is kept.
- **Display.** The kernel adds `name` to each roundable edge record of the mesh (and the selection edge records), from the body's
  names; the display record itself (tessellation, cached per exact shape) holds no names. The interface copies the record's `name`
  into the reference it builds (`main.js edgeReferenceOf`).

## File format

No new project version. An app that does not know names reads a round's `a`, `m`, `b`, `d` as before and ignores `name`; those
coordinates are the edge's position when the file was saved, so it opens the same model. (It keeps the field when it saves again;
the field stays true for as long as the coordinates do.) Files without names rebuild exactly as before: a reference without a name is
resolved by its coordinates only (tests/topology-naming.test.js checks a legacy fixture value for value).

## Cost

Names are a face list walk per Boolean or round result, an identity lookup per input face (OpenCascade's history is asked only about
faces the result does not keep as they are) and one pass over the displayed edges. On an 80-step part (a cylinder hub with 12 ribs,
12 holes and 32 rounds, `tests/naming-rebuild-benchmark.js`, a cold `evaluateDocument` with no checkpoints, median of 5) measured in
three alternating pairs on one machine: without names 2719, 2830 and 2770 ms, with names 2884, 2844 and 2845 ms. That is about 3%
(85 ms) per full rebuild, less than the spread between runs of the same code; an edit rebuilds only the steps after a checkpoint, so
the cost there is smaller still.

## Stage 2: the other references

Each of these still references topology by coordinates, centres or list indices and should move to names, in this order of user
impact. The pattern for each: store the face (or edge) name beside today's reference, resolve name first and today's guard second.

| Reference | Files | Today | Needs |
| --- | --- | --- | --- |
| Sketch on a face, face Extrude, Hole on a face, Extrude To Object face | `document.js` (`matchFaceRef`), `face-reference.js`, `extrude.js`, `extrude-kernel.js` (`startOf`, `resolveObject`), `kernel.js` (`findFlatFace`), `hole.js`, `construction.js` (`plane: { face }`) | a flat face by plane, or `{ index, center }`; only on bodies no Move or face edit has touched | a face name on the reference; `findFlatFace` resolves it; face Extrude's side faces named after the source face's neighbours |
| Shell | `shell.js`, `shell-kernel.js`, `shell-session.js` | face index plus exact centre and bounds | face names on the removed faces; Shell propagates names (BRepOffsetAPI_MakeThickSolid history) |
| Face edits: Press Pull face, Offset Face, Draft, Delete Face, Replace Face, Move Face, Split Face | `face-edit.js`, `face-ops.js`, `face-ops-kernel.js`, `modify-session.js` | `faceRef` `{ index, center }` or plane | face names on the references, and each operation propagating names through its builder's history (several use a splitter or `BRepOffsetAPI` builders that have it) |
| Pattern (Features / Faces / Bodies picks), Mirror of features | `move-refs.js`, `pattern-references.js`, `pattern.js`, `docs/PATTERN_CONTRACT.md` | edge / face index into the body's list plus list count, and `at` geometry | names in LineRefs / PointRefs; patterns and Mirror propagating names to the copies (`<pattern>#<instance>:` prefix) |
| Move / Align / Rotate references, construction axes and points | `move-refs.js`, `move-kernel.js` (`edgeReferenceData`), `construction.js`, `construction-axes.js` | index + count + `at` | as Pattern |
| Thread | `thread.js`, `thread-kernel.js` | cylindrical face by its cylinder | face name of the cylinder |
| Inspect, Section Analysis, Surface / Solid analysis | `inspect-kernel.js`, `analysis-geometry.js`, `solid-analysis.js`, `docs/SURFACE_ANALYSIS.md`, `docs/SOLID_ANALYSIS.md` | the whole source revision (stale on any edit) | face / edge names, so a reference survives an edit that keeps the face |
| Assemble joint origins on faces / edges | `joint-pick.js`, `joint-kernel.js` | geometry snapshot | names |
| Primitives not named yet (Sphere, Torus, Coil), Revolve, Sweep, Loft, Pipe tools, Combine, Split, two-size (elliptical) fillets and fillets rebuilt by `round-ends.js` | `create-kernel.js`, `form-kernel.js`, `kernel.js` (`combineResult`, `ellipticRound`), `split-kernel.js`, `round-ends.js` | their bodies are unnamed after the step | role names for their faces; history through their builders |
