# Persistent topological naming

A reference to a face or an edge must still mean the same face or edge after an earlier step of the timeline changes, the way
Fusion 360, Onshape and FreeCAD 1.0 (its toponaming fix) keep fillets and sketches attached when a dimension upstream changes.
Before this, a Fillet / Chamfer remembered each edge only by its world coordinates (`round.js`: ends `a`, `b` and midpoint `m`,
matched to 1e-4 mm), so resizing an earlier box moved the edge and every later round on it failed with "An edge this rounding
sits on no longer exists".

This document is the scheme, what stage 1 implements (Fillet and Chamfer), what stage 2 has converted so far (the face references
of a sketch on a face, face Extrude, Hole on a face, Extrude From / To Object and a construction plane on a face; then Shell and
Thread; then the face edits: Press Pull, Offset Face, Move Face, Draft, Delete Face, Replace Face and Split Face; then patterns and
Mirror: the names of their copies and the axes, directions and plane they were picked on; then the references of Move, Align and
construction axes, points and planes picked on a body's edge, vertex or face) and what is left.

## Names

**Faces.** Every face gets a name from the step that creates it: `<feature id>:<role>`.

| Step | Roles |
| --- | --- |
| Box | `+u` `-u` `+v` `-v` `+n` `-n`: the axis of the box's plane (right `u`, up `v`, normal `n`) its outward normal runs along, with its sign |
| Cylinder | `top` (the cap it grows toward), `bottom`, `side` |
| Extrude (profile) | `start`, `end` (the caps, by whether they face back or along the extrusion), `side:<sketch entity id>` for each side face |
| Extrude (face) | `start`, `end`, `beside:<root>` for each side face, after the face across the source face's edge it was swept from: `<root>` is the root of that face's names (copy prefixes, earlier `beside:` names and Shell prefixes taken off them; a name version 22 did not give, a copy's, keeps its copy and instance prefixes, so the sides beside two copies of one face differ) of the step that made the face first in the timeline (`topology-names.js stableRoot`; among roots of one step, the first in sorted order), so a later step that merges a face of another name into it (a Join of a coplanar face) does not rename the side (`f5:beside:f2:side:e2`; a push of the top of `f5` again gives `f6:beside:f2:side:e2`), and names keep one length however often a face is pushed. Versions before stage 2 left these sides unnamed; the first group's version took the first root in sorted order, which an added earlier-sorting name changed: where that version chose otherwise, its choice is kept in the earlier view (*Two views* below). |
| Extrude (profiles and faces) | each face's tool as a face Extrude's, each profile's tool as a profile Extrude's; its face references are stored and followed as a face Extrude's, by the same code (`face-names.js` `namedReferences` takes every `extrude` step), so a face a Shell or a Thread named is followed too (`tests/step-reuse-mixed.test.js`) |
| Shell | `inner:<root>` / `outer:<root>` for a wall offset inside / outside from a kept face, after that face's root (several roots joined by `&`, sorted, for a face offset from where faces meet: a Rounded corner, `f3:outer:f2:side:e2&f2:start`); `rim:<root>` for the face a removed face leaves round the opening, after the removed face. A face of the result lying on a face the Shell kept keeps that face's names. Versions before left the shelled body unnamed. |
| Fillet / Chamfer | `blend:<set>.<edge>`: each blend face, after the stored edge reference (set index, edge index) it rounds |
| Offset Face, Move Face, Replace Face | `wall:<root>&<root>` for a wall built along an edge between a changed face and a coplanar neighbour it leaves (the other half of a split face), after both faces' roots (`f4:wall:f2:end`, the two roots the same there). A changed face keeps its own names on its new place (an offset face on its offset surface, a moved face where it moved, each piece of a Replace Face's target takes the names of the faces it replaces that it covers: those its cell of the divided space lies against, by a point of each moved just off it, exact); a neighbour that is extended or trimmed keeps its names. Versions before left a face-edited body unnamed. |
| Split Face; Draft Two Sides / Symmetric | `front:<root>` / `back:<root>` for each piece of a face it cuts, on the side of the tool the tool's normal points to or the other side (a plane's normal, a face tool's outward normal, a Draft's neutral plane's own normal: never the pull direction, so Flip, which leaves a Symmetric draft as it is and turns a Two Sides draft's angles over, does not swap the halves' names), beside the face's own names, which every piece keeps (`f2:end` and `f3:front:f2:end`). A piece whose side cannot be told exactly (a sketch tool's pieces, a point at a face tool's edge, or a plane's piece whose outline does not leave the plane) has only the face's names. |
| Press Pull, Delete Face, Draft One Side | no new face: the pushed or drafted face keeps its names, the neighbours theirs; the faces a Delete Face closes the gap with are the neighbours, extended |
| Pattern, Mirror | no role of their own: each face a copy makes carries its source face's names behind the instance that made it, `<step>#<key>:<name>` (*Propagation* below). Versions before left a pattern's and a Mirror's copies unnamed. |

A role is worked out from the exact face (its outward normal, its surface type, a point in it taken back onto the sketch plane), never
from its position in OpenCascade's face list, so it does not change when a dimension does. A side whose source curve cannot be told
exactly (ellipses, splines, tapered or thin walls) gets no name: the side is unnamed, which is what every face was before. A face
Extrude's side is named only where it is a straight wall over exactly one edge of the source face, and that edge's other face is named.
A Join usually merges such a side with the wall below it, which then carries both names (`b:+u` and `x:side:b:+u`); an edge name
stored before face Extrude sides were named (`[['b:+u'], ['x:end']]`) still finds that edge, because its names meet the edge's
(resolveEdge's second rule).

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
- Move (and joints): a rigid motion keeps every face and the face order, so the names are carried over unchanged.
- Create Copy: the copy's faces take the source's names under the Move that made the copy, `<move id>:copy#<name>`
  (`f4:copy#f2:end`; `topology-names.js copyNames`), so a copy never carries the names of the faces it was copied from, and a copy
  joined back onto its source does not carry the same names twice. A name version 22 gave has one copy prefix at most, as version
  22 gives it: a copy of a copy replaces the inner prefix (`f4:copy#f2:end` copied by f6 is `f6:copy#f2:end`), so those names stay
  the same length however deep copies of copies go (a name may be 200 characters). The prefix is a feature id then `:copy#`, at the
  start of a name only. Each copied set is stored as any face's names are (sorted, no repeats): a merged face of a body and its copy
  joined on, [`f1:bottom`, `f3:copy#f1:bottom`], copied again by f5 carries `f5:copy#f1:bottom` once.
  Those copy names stop at one Move: one Move with Create Copy applied to a body and to its own copy, or a copy of a body that already
  has its copy joined on, gives both halves the same names (`f5:copy#f1:bottom` on each), as version 22 gives them, and a name stored
  among them is read as version 22 reads it. A reference picked on one of them is told from the other as any faces or edges of the
  same names are: by its stored order among them, or for a face reference by its stored point; one that cannot be told apart, or a
  face that is really gone, gives the repairable error, never the other half. A name version 22 did not give (a pattern's or a
  Mirror's copy's, below) keeps every prefix it has under the Move's (`f6:copy#p1#1,0:f2:end`, `f6:copy#f4:copy#p1#1,0:f2:end`), so
  those names of the two halves differ.
- Shell: from where each face of the result lies against the body before it, with exact distances (`shell-kernel.js shellNames`;
  points inside the face, BRepExtrema), not through the offset builder's history. replicad's binding does expose
  `BRepOffsetAPI_MakeThickSolid`'s `Modified` / `Generated` / `IsDeleted`, but a Shell is built in several ways (the thick-solid
  offset, two `BRepOffsetAPI_MakeOffsetShape` offsets and a Cut for a closed body, a Fuse of the inside and outside walls, and the
  exact fallbacks: the intersection pass, Sharp from Rounded plus corner regions, small blends deleted first, walls built directly),
  and which one succeeds can change with an upstream edit; reading the result geometrically gives the same faces the same names
  whichever way built them. A face on a kept face keeps its names; one on a removed face (or, Outside, on a removed flat face's
  plane within that face's extent: its exact box grown by the thickness, so a face on the same plane away from the opening is not
  its rim) is its rim; one whose points lie at exactly the thickness from the kept faces (and no nearer to any) is the wall offset
  from the face at that distance (from several: a rounded corner); any other face is left unnamed: a face that cannot be matched
  with certainty has no name. The roots have their Shell prefixes taken off, so a Shell of a body a Shell made gives names of one
  length (`s2:inner:f2:start`, never `s2:inner:s1:inner:...`). This runs on every Shell, also of a document saved before names, so
  it is made cheap without changing what it decides (*Cost* below): surfaces are compared before any distance is asked.
- Thread: a cosmetic thread does not change the body, which keeps its names (as before). A modeled thread's Booleans (the blank
  resized to the thread's diameter, then the grooves cut) are named through OpenCascade's history as every Boolean is
  (`namedBoolean`, unsimplified as replicad's `{ simplify: false }` for the grooves): the faces it does not replace keep their names,
  a face it cuts keeps its name on its pieces (the cylinder's unthreaded ends), and the groove faces are unnamed.
- Face edits (`face-ops-names-kernel.js`), through each builder's own history: the splitter that divides space round the body into
  cells (`BRepAlgoAPI_Splitter`, whose history gives every piece of a splitting tool: an extended neighbour's pieces are that
  neighbour, an offset surface's or a moved copy's are the face they change, a Replace Face target's are the faces it replaces that their cell lies against, a wall's are the wall; the chosen
  faces' own pieces nothing), the Booleans that fuse or cut the cells (unsimplified, as before, `namedBoolean`), Press Pull's Booleans
  (the half-space's face on the new plane is named after the pushed face before them), the draft builder (`BRepOffsetAPI_DraftAngle`:
  its `Modified` list, and for a drafted face, which that list leaves out, its `ModifiedShape`) and the splitter that cuts faces (Split
  Face, a two-sided Draft: each piece is `Modified` from its face). The merge of one surface's faces that follows most of them
  (`ShapeUpgrade_UnifySameDomain`, whose history this build does not hand to JavaScript) is followed by a bounded exact match: a face it
  kept as it was keeps its names, every other face before it gives its names to the one face after it that a point inside it lies on
  (by box and analytic surface first, then one exact distance; a point on no face or on several gives nothing). A piece's side of a
  splitting plane (a Split Face's plane, a two-sided Draft's neutral plane) is read from its outline (the piece lies wholly on one
  side: the outline point farthest from the plane, against the plane's own normal); of a splitting face, from a point inside it
  straight along the face's normal at the nearest point. A face that cannot be matched with certainty stays unnamed. Every name of the result is
  of the public view alone and chooses no root beside a name that version gave (`joinedNames`, *File format* below): versions before
  left a face-edited body unnamed. A step on a body without names names nothing
  and computes nothing more.
- Patterns and Mirror: a copy's faces take the source's names under the instance that made it, `<step id>#<key>:<name>`
  (`topology-names.js instanceNames`): a Rectangular pattern's key `i,j` (`f5#2,0:f1:+n`), a Circular or path pattern's `i`, a
  Mirror's `1` (its one image, `f7#1:f1:+n`). The key is the instance's own (pattern.js `patternKeys`), so a change of the count,
  the spacing or the angle, an upstream edit, or a suppressed instance renames no instance that remains: instance 2 is `#2` whatever
  happens to instance 1. A copy's name keeps every copy and instance prefix its source's name has (a Mirror of a body holding a
  pattern's instances: `m1#1:b2:+n` for the image of the source boss, `m1#1:p1#1,0:b2:+n` for the image of instance 1; a pattern of
  that image `p2#1,0:m1#1:p1#1,0:b2:+n`), so different faces of a copy never carry the same names: none is told from another by its
  order alone, which an edit that reorders the instances (a direction reversed, a mirror plane moved across its source) would move
  onto another face. The prefixes nest only as deep as the timeline's copying steps; a face one of whose names would pass 200
  characters takes none of its copy's names (it is unnamed in the copy: a reference on it is found by its stored coordinates or
  today's guard, never among other faces by an order). The sides, walls and rims a later step names after a copy's face (a face
  Extrude's `beside:`, a Shell's `inner:` / `outer:` / `rim:`, a face edit's `wall:` / `front:` / `back:`) are named after the copy's
  name with its prefixes (`s1:inner:m1#1:p1#1,0:b2:+u`), so those of two copies differ too. A Bodies pattern's and a Mirror's New Body copy is the source's
  shape under a rigid motion, which keeps every face and their order, so the names are carried over without reading a face (one shape
  hash per copy, the record keyed to it). Where the copies go into a body (a Features pattern, one Boolean per instance or Combined,
  a Mirror that joins, a Mirror of a feature), each instance's tool carries the names the step gave its own tool (a primitive's,
  an Extrude's caps and sides, a Combine's tool bodies', a dress-up's or a face edit's material change, named through the Boolean
  that took it from the body), under its instance, and the Boolean naming above hands them on: a merged face carries the names of
  what merged (`f1:+n` and `f5#1,0:f2:end`), as for a Join. A Combined pattern's one Boolean is named through its history in the same
  way; the version before left a combined body unnamed, so every name of its result is marked as one it did not give (below). A
  Hole's, a Revolve's, a Sweep's, a Loft's and a Pipe's tool are unnamed in their own step, so their instances are unnamed too.
- Combine records only its target in the result's lineage and keeps no face names: its results are unnamed until a later stage
  (see the table at the end).

**Edges.** An edge is named by the unordered pair of its two faces' name sets. A face Extrude side's name is left out of a face
that has a name of its own (a side merged into a wall of the body is that wall): every edge that versions before stage 2 named has
the name they gave it, and a pick on it stores that name; a face that is only a side (a New Body push's side) keeps its side name. Where several edges of the body have the same pair
(a rib whose top meets a cylinder on both sides of the cylinder's seam, a face split in two), the edge also stores its order among
them: `index` of `of` edges, sorted by their midpoints along the world axis `axis` along which those midpoints spread the most.
A plain pair (no copy name and no face Extrude side name in it) is counted among every edge with the same names as versions before
stage 2 gave them (copy prefixes taken off, side names left out: a copy then carried its source's names, and a face Extrude's
sides had none), as those versions counted it; any other pair among edges of the same pair.

**Two views.** Names now reach faces that the version before this one left unnamed (a shelled or threaded body and every face
that passes through such a step, and a face Extrude side whose name it chose otherwise). So that every edge name and face name that
version stored is still read as it gave it, a body's names keep both views (`topology-names.js`): the names as they are (the
*public* view: what a face record of the mesh shows and a reference picked now stores) and the names that version gave (the
*earlier* view). A name of one view only carries a mark at its end inside the kernel (`NEW_ONLY`, `EARLIER_ONLY`; and `JOINED_ONLY`
for a name of the public view that the version before the face edits did not give, *The prior view* under *File format* below); the marks are
part of the name string, so they travel through every step that carries names (Booleans, rounds, Moves, copies, the B-rep
hand-over) exactly as names do, and they never leave the kernel: the mesh, a drawing view's line sources (a silhouette names its
face by its public names, `drawing-kernel.js`), Inspect's answers, the refresh patches and every reference get the views. Only
the kernel's own body records keep them: the exact bodies one engine hands another (`brep-transfer.js`: the page passes them on
and reads nothing in them) and the geometry cache's entries (kept shapes, read back only by an engine), so both views read back
exactly. `tests/naming-marks.test.js` walks everything the page receives for a shelled, pushed and threaded model, and every
reference a pick stores, for strings with a mark (and the same for two face-edited models, which have every face edit between them:
Delete Face, Replace Face, a Move Face of two bodies and a two-sided Draft among them; and a patterned, combined and mirrored model
with a Fillet and a sketch on a copy). A Shell, a modeled Thread and every face
edit mark every name of their result new-only (`newOnly`: that version left the body unnamed; a face edit's names also choose no
root beside a name that version gave, `joinedNames`, *File format* below); a side whose name differs between the
views gets one name of each. A fourth mark (`INSTANCE_ONLY`, *The view of version 22* under *File format* below) sets apart the
names version 22 did not give: a pattern's and a Mirror's copies'.

- **Edges.** An edge the earlier view names gets exactly the name, and the order among edges of its names, that version gave it
  (`edgeNames` runs that version's naming on the earlier view first); an edge only the public view names (one of its faces is a
  Shell's or carries names only through a Shell or a Thread) takes the public view's. So no edge named before is renamed, and new
  names appear only where there was none. A pair with a Shell name in it is not a plain pair (it is compared with names as they
  are, as a copy's or a side's is).
- **Faces.** A face's public names are shown and stored; a stored face name without the `full` mark (*Which names a reference was
  stored against* below) is found on a face whose public *or* earlier set is the stored one (`face-names.js faceNameIndex`,
  `faceCandidates`), so a name stored on such a face by the version before still finds it. A name marked `full` was made from the
  public names, and is compared with those alone.

## References and resolution

A round's edge reference keeps everything it stored before and adds the name:

```
{ a, m, b, d?, name?: { faces: [[names of one face], [names of the other]], index?, of?, axis? } }
```

`topology-names.js resolveEdge` finds the edge on the body the round sees:

A stored pair with no copy name and no face Extrude side name in it (every pair saved by versions before stage 2, and a pick on
faces that are neither a copy's nor such a side) is compared throughout with the edges' names as those versions gave them: copy
prefixes taken off, and side names left out (a face that had only a side name had no name then, and its edges are not candidates).
So a round saved then finds the same candidates, and by its stored order the same edge, as it did then: on a copy joined onto its
source, and on a face a face Extrude's side has merged into since. A pair with a copy or side name in it is compared with the names
as they are.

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

Rules 1 to 3 compare the stored name with one list of the edges' names, which the stored name itself says (*Which names a reference
was stored against* under *File format* below): a name marked `full` with every edge's names as they are, any other with the names
the release (the version before the face edits) gives the edges. Where no face of the body has a name the release does not give, the
two lists are the same.

When a round is re-edited, the session asks the model before the round for its edges and moves each named reference to the edge's
current position (`refreshEdgeRefs`), so the edges are outlined and picked where they are now, and OK stores the new coordinates.
An edge still where it was stored keeps its reference unchanged. When any edge moved, the moved round is a new candidate and its
exact preview is asked for at once (`round-ui.js` `beginRound`), whether or not a size was typed before the model arrived; otherwise the
instant preview would stand in for it and the command would never settle.

## Face references (stage 2)

A face reference picked on a named face stores the face's name beside what it stored before (`face-names.js`):

```
name: { faces: [names of the face], index?, of?, axis?, body? }
```

`index` / `of` / `axis` are there only when several faces of the body carried the same names when it was picked (a face cut in two
keeps its name on both pieces): its order among them along the world axis their exact centres spread on. `body` is stored where the
reference does not name its body itself.

| Reference | Where the name is stored | What it stored before (today's guard) |
| --- | --- | --- |
| Sketch (or primitive) placed on a face | `placement: { frame, name }` (`name` with `body`); a primitive's face keeps `{ face }` with no name, as it already follows its primitive | a fixed plane `frame` |
| Construction plane on a face (Offset, Angle, Midplane, Perpendicular) | `faceNames: { [slot]: name }` beside `{ frame }` slot references (with `body`; the slot references keep their strict one-key shapes) | the same as a placement |
| Face Extrude (each face) | `faceRef: { index, center, name, bounds }` (`bounds`: the face's exact box when picked, `[[min], [max]]`) | the face index, its exact centre and the stored plane |
| Extrude From / To Object face, Hole face, Hole To object face | `{ kind: 'face', body, index, center, planar, source?, name }` | the face index and its exact centre (or the primitive face `source`) |
| Shell removed face | `faces[i]: { index, center, plane?, source?, name }` (no `body`: the Shell's `body`) | the primitive face `source` (an unmoved primitive's face), else the face index and its exact centre |
| Thread cylinder face | `faces[i]: { body, center, name }` | the complete cylinder of the Thread's gender at the stored exact centre |
| Press Pull face (and each face pushed with it) | `faceRef: { index, center, name, bounds }` beside `body` and `plane` (`extraFaces[i]` alike) | the face index, its exact centre and the stored plane |
| Offset Face, Move Face, Draft, Delete Face, Replace Face, Split Face faces | `faces[i]: { index, center, plane?, source?, name }` (`bodyFaces[g].faces[i]` for a Move Face of several bodies; no `body`: the step's or group's) | the primitive face `source` (an unmoved primitive's face), else the face index and its exact centre |
| Replace Face target, Split Face tool face | `tool: { kind: 'face', body, index, center, source?, name }` | as the faces |
| Draft pull direction picked on a face | `pullName` (with `body`) beside `pull: { frame }` (a plane reference keeps its one-key shape; a primitive's face, `pull: { face }`, follows its primitive and stores no name) | the fixed plane |
| Mirror plane picked on a flat face | `plane: { kind: 'face', body, index, center, planar, source?, name }` (a face object: the pick stored the name before; it is now looked for) | the face index and its exact centre |
| Pattern axis (Circular) or direction (Rectangular) picked on a cylindrical, conical or toroidal face, or on an edge | `{ body, face: { center, index, n, axis, name } }`, `{ body, edge: { a, m, b, index, n, axis, name } }` (an edge's `name` is an edge name, *References and resolution* above) | the face or edge index, the body's face or edge count and the line when picked (`move-refs.js` LineRef guard) |
| Move's Rotate axis, Point to Point's and Point to Position's points, Align's From and To, picked on an edge: a straight or circular edge's line, an edge's midpoint, a circle's centre | `{ kind: 'edge' \| 'midpoint' \| 'center', body, edge, n, at, name }` (an edge name), and on an edge's line `straight` (picked on a straight edge or a circle) | the edge index, the body's edge count and the geometry when picked, `at` (`move-refs.js` PointRef / LineRef guard) |
| The same, picked on a vertex | `{ kind: 'vertex', body, edge, end, n, at, name, meets }`: the names of the vertex's edge and of another edge ending there (*Move, Align and construction references* below) | the edge index, its end, the count and the point |
| The same, picked on a face: a flat face's plane, a face's centre, a cylindrical, conical or toroidal face's axis | `{ kind: 'face' \| 'face-center' \| 'face-axis', body, face, n, at, name }` (a face name without `body`) | the face index, the body's face count and the geometry when picked |
| Construction axis, point or plane: a fixed snapshot of a body's straight edge, vertex, circular edge or curved face (Axis Through Edge, Axis Through Two Points, Axis Through Cylinder/Cone/Torus, Point at Vertex, Point Through Two Edges, Point at Center, Point at Edge and Plane, Point Along Path, Plane at Angle, Plane Through Two Edges, Plane Through Three Points, Tangent Plane, Plane Perpendicular to Plane, Plane Along Path) | `refNames: { [slot]: { body, name, meets? } }` beside the slot's `{ segment }`, `{ xyz }`, `{ curve }` or `{ surface }` (Plane Through Three Points' slots `p0` to `p2`; the slot references keep their strict one-key shapes) | the fixed snapshot, which never followed its body |
| Construction axis or point on a face picked for a plane slot (Axis Through Two Planes, Axis Perpendicular to Face at Point, Point Through Three Planes, Point at Edge and Plane), and the face of Axis Perpendicular at Point | `refNames: { [slot]: { body, name } }` (a face name without `body`) beside the slot's `{ frame }` or `support: { plane: { frame }, at }`; the slot's `faceNames` entry, which the version before stored and never read, is still written and not read (*Move, Align and construction references* below) | the stored plane `{ frame }` |

A Shell face is looked for on the Shell's body only; a found face that another removed face of the same Shell already stands on
(two merged since) is not taken. A reference whose stored values contradict each other is treated as corrupt and resolved by
today's guard only (`face-names.js shellNameUsable`): a pick stores the name, index, exact centre and (for a flat face) plane of one
face, and the kernel brings them up to date together, so a flat face's centre lies in its plane; a centre off its plane was written
by neither (an edited or damaged file), and since it cannot be known which of the values still means the face, the name is not
trusted to move the reference. This guards no case a pick makes: a curved face (a cylinder's side: no plane) and every picked flat
face use their name (tests/shell-thread-naming.test.js). The Shell kernel itself (`shellBodies`) also asks the name first, before
the primitive `source` and the index and centre. A Thread face (it stores no index) is still where it was stored when its body and
exact centre are; the found face must be a complete cylinder of the Thread's gender, or today's rule decides. Two walls of one body
can share their exact centre (a tube's bore and its outside): a thread's record on the body keeps the public names of the face it
is on, and a face already has a thread only when an earlier one is at its centre and, where both have names, shares a name with it,
otherwise has its radius (`thread-kernel.js sameThreadFace`), so each wall takes its own thread, with or without names. Nothing
stored changes: a Thread face reference is `{ body, center, name? }` as before, and two references in one Thread are the same face
when their body, centre and name (or both no name) are (`thread.js validateThread`), so a file without names reads as before.

**Pattern axes and directions** (`face-names.js namedReferences`, `kind: 'line'`; `kernel.js namedLine`). The face or edge is looked
for by its name on the reference's own body only (no other body: a pattern's reference names its body, and a body gone gives today's
guard): a face as a face reference is found (`findNamedFace`, then its axis as `move-kernel.js faceAxisLine` reads it, the picked
sense kept), an edge as a round's edge is found (`resolveEdge` on the body's roundable edges by the view its mark says, by its name
alone: its exact name, its stored order, or the one edge meeting it, never the clearly nearest of several (`name-near`) nor by the
stored coordinates, as a Move's reference). Found at its stored index and on its stored
line, nothing changes; found elsewhere, the reference's `index`, `n` (the body's count now), `axis` (the line now, as today's
resolver gives it) and the face's `center` or the edge's `a`, `m`, `b` (what an older app reads) are brought up to date and the step
resolved again, so today's resolver (`resolveRefGeometry`, index guard) finds it. Found, but no longer giving a line of the kind
picked (the face no longer cylindrical, conical or toroidal; the edge, picked straight or circular, no longer so: a straight edge's
ends and midpoint stored in one line), the step is refused with the repairable error (*The ... on <body> that this step references
no longer exists*), never handed to the index guard, which with the same face or edge count would take whatever face or edge is now
at the stored index (`tests/pattern-names.test.js`: e2's side made flat while another arc's side took its index). Where the body has
no names in the view the stored name is read against, nothing can be told by names and today's guard decides as before names. Where
it has names and the name is not found (the face or edge is gone, or lost its name), or the lookup throws, the reference takes the
strict rule of a Move's (`kernel.js lineStillStored`): the face or edge at the stored index is taken only where it is still exactly as
stored (its line, and a face's centre or an edge's ends and midpoint), no other face or edge of the body is exactly as stored too
(unambiguous), and its own name does not say it is another one (named in that view, a face sharing no name with the stored one, an
edge not meeting both of the stored faces' names); otherwise the repairable error. The second half of today's guard (with the count
unchanged, whatever the stored index now gives, wherever its line is) is never used for a reference that stores a name: a lost name
no longer moves a pattern onto another face or edge without a word (`tests/pattern-strict-names.test.js`). A pattern saved with a name
whose face or edge is still found by it resolves as before; one whose name is lost resolves as before where its face or edge is
exactly as stored, and otherwise now asks for the reference to be picked again instead of turning about another line. The recipe is
unchanged, so no file version is involved.
A path's body edges (`{ body, edge: { a, m, b } }`, no index) store no name and are found by their coordinates, as before.

**Move, Align and construction references** (`face-names.js namedReferences`, `kind: 'item'`; `reference-names-kernel.js
namedItem`). The item is looked for by its name on the reference's own body only (the reference names it; a body gone gives today's
guard), and only by name: an edge as a round's edge is found (`resolveEdge` by the view its mark says, through the body's name index)
but by its name alone, its stored order or one edge meeting the name (`by: 'name'`), never by coordinates or the clearly nearest of
several edges of the name (a Move's reference stores no edge coordinates; a construction snapshot's are where the edge was); a face as
a face reference is found (`findNamedFace`, with the stored centre where the reference has one: a face's centre or a flat face's
origin; a face's axis stores none, so of several pieces of the name none is taken). An edge name stored with its order among several
edges of the same names, where another count of edges carries those names now (one of them gone, or one more split off), is guarded
as a face's is: of the edges of exactly the name, only the one still exactly where the reference stored it (its line, midpoint, centre,
the vertex at its end, a snapshot's ends or circle) is taken, never the one the order now gives (`topology-names.js edgeByName`), so
the reference stays on its own edge when another of its name goes and is not found when its own goes.

- **A vertex** has no name of its own. A pick on it stores the name of its edge (`name`) and of another named edge ending there that
  shares exactly that one end with it (`meets`, the first such edge record of the body; `move-pick.js otherEdgeAt`): the vertex is
  the end of the first edge where the second ends. Both are found by their names; where they no longer meet at exactly one end (a
  chamfer inserted between them took the corner) the vertex is gone. Where no other named edge ends at the vertex (two edges that
  share both their ends, such as the two arcs of a circle Split Face cut in two, with only unnamed edges besides), nothing is stored
  and today's guard decides. An end told by its edge's direction (`end: 'start' | 'end'`, OpenCascade's orientation of the edge) or by
  the order of its ends' coordinates was not used: either can turn round with an upstream edit that rebuilds the edge (a Boolean, a
  reversed extrusion), which would put the reference on the other end of the same edge without a word.
- **Found**, the item gives what the reference needs, read as today's resolver reads it (`move-kernel.js resolveRefGeometry`: a
  vertex's point, an edge's midpoint, a circle's centre, a straight edge's line through its midpoint from its start to its end, a
  circular edge's axis, a face's centre, a flat face's plane, a curved face's axis through the point of it nearest the face's centre
  with the picked sense), from the part of the body's edge table the lookup reads and the face facts kept with its name index (*Cost*
  below). Found at its stored index, end and geometry, nothing changes; found elsewhere, the reference's `edge` or `face`, `n`, `at`
  (and a vertex's `end`) are brought up to date and the step resolved again, so today's resolver finds it from them. A construction
  snapshot found where it no longer is takes what a pick on the item now stores: a straight edge's ends (in the stored order: the
  segment keeps its sense, so a plane through it faces the same way), a vertex's point, a circular edge's `curve` made from exact
  points along the edge as a pick makes it from the display's samples (run the way the stored curve runs; a full circle starts at its
  seam, as a pick's does), a curved face's `surface` (its axis with the picked sense, its zero direction and radius); its `refNames`
  are kept.
- **Found but no longer giving what it needs**: an edge's line picked straight (`straight: true`) that is now a circle's axis, or the
  reverse; a circle's centre on an edge no longer circular; a flat face no longer flat; a face's axis on a face no longer a cylinder,
  cone or torus; a snapshot's straight edge no longer straight, circular edge no longer circular, or surface no longer of its kind:
  the step is refused with the repairable error (*The ... on <body> that this step references no longer exists. Edit the step and
  select it again.*), never handed to today's guard.
- **Not found.** Where the body has no names in the view the stored name is read against (a step not named yet made it last, or the
  release's view of a face-edited body), nothing can be told by names and today's guard decides, unchanged: the index guard for a
  Move's reference, the fixed snapshot for a construction step. Whether it has names is read from its faces: for a face name, the
  views `faceCandidates` reads (`face-names-kernel.js faceNamesInView`: the earlier view's names count for a name without a mark
  only), for an edge name the faces named in the view `viewOf` gives (`topology-names.js namedInView`). Where the body does have
  names there, the named item is gone, and so is an item that lost its name (the body keeps names, the item has none): a Move's
  reference is taken only where it is still exactly as stored (the item at its stored index, still at its stored geometry: the first
  half of today's guard), and a snapshot not at all; otherwise the repairable error. So an item that lost its name and then moved is
  refused, where today's guard, with the count unchanged, would take it. The second half of today's guard (with the count unchanged,
  whatever the stored index now gives, wherever it is) is never used for a reference that stores a name: it is the weak spot noted for
  patterns above (an edge of the same count of edges at the stored index, `tests/move-names.test.js`), and no file saved before holds a
  name here, so no earlier file resolves differently. An edge that only the clearly nearest of several edges of its name could be (a
  round's `by: 'name-near'`) is not found, so it takes the same rule.
- **An error while the item is looked for** (an exception in the lookup) says nothing about the item: the reference takes the rule of
  a name not found on a body that has names (taken only where still exactly as stored, a snapshot not at all, else the repairable
  error), never today's guard (`namedItem`; `refreshStep` refuses a named item whose finder itself throws).

A construction axis's or point's plane slots picked on a face (Axis Through Two Planes, Axis Perpendicular to Face at Point, Point
Through Three Planes, Point at Edge and Plane) stored the face's name in the step's `faceNames` already on the version before this
stage, as a construction plane's, but that version never read them (nor brought those planes up to date): it keeps the stored plane
`{ frame }` whatever an upstream edit does to the face. Those names stay unread here (and are not checked, as there), so a file it
saved rebuilds exactly as it rebuilds it, before and after any upstream edit (`tests/construction-face-names.test.js`, against
`tests/fixtures/construction-face-names-main.json`, recorded on that version with steps as its Construct tool saved them). This
build's Construct tool still writes `faceNames` for those slots exactly as that version wrote it (unread, it changes nothing, and an
older build sees the field it wrote), and stores the names it follows where that version never wrote: the slot's `refNames` entry
`{ body, name }` (the face's name without its body). Such a slot is found and brought up to date as a construction plane's face is
(found, the slot's plane is that face's; not found, the stored plane stays). Axis Perpendicular at Point (`support: { plane, at }`), a
point clicked on a face, stores the same entry for its face (that version stored no name for it): the kernel brings the stored plane
up to date and keeps the stored point `at` (in the plane's own coordinates), so the axis follows the face along its normal and turns
with it, but does not follow the face sliding within its plane (a face moved or resized sideways leaves the axis where it was, which
may then be off the face).

`tests/fixtures/move-main-values.json` was recorded by `tests/move-main-record.js` on the version before this stage, before any of
its changes, for every reference shape a Move, an Align, a construction axis, point or plane stores on a body (34 steps), picked as
that version picks them, on a block and a cylinder before and after a resize, a hole inserted upstream, a chamfer inserted upstream
(the bodies' edge and face indices shift) and a reversed direction: the moved block's box, the resolved line, point or plane, what
was brought up to date, or the refusal. `tests/move-main.test.js` checks that every one of them stored without a name gives the same
here, value for value, that the construction planes' face names, followed then, are followed the same way, and that an axis's and a
point's face names, stored but not read then, leave them where that version leaves them after every edit. `tests/move-names.test.js`
picks the same steps with names: each follows its item through every edit (compared with a fresh pick of the item that carries the
name on the edited model), is refused where the item is gone (a chamfer on the picked edge, the cylinder made a box), where a found
item no longer gives what it needs (a D-shaped profile whose arc becomes a line), and where the index guard alone would take another
item of the same count; resolves by today's guard on a body without names; stores the right mark on a pattern's copy, a Mirror's image,
a shelled and a face-edited body, with the file versions above; and saves, opens and saves again unchanged. `tests/move-names-cases.test.js`
adds the vertices of a D shape and of a circle Split Face cut in two, a `meets` edge split upstream, edge names with an order, an edge
only the nearest of its name could be and an item that lost its name, and picks made through `move-pick.js`, `construct-scene.js` and
the Construct tool themselves; `tests/reference-names-kernel.test.js` makes the lookup fail (through the edge table it is given) and
checks the parts of the edge table against the whole table on real shapes; `tests/reference-names-subset.test.js` checks that the
parts find what all of the edges find, on generated bodies with every kind of name.

A face edit's face (`faces[i]`, a face tool) is found on the body the step names only, as a Shell's: a face found on another body, or
where another face of the same step already is (two merged since), is left to today's guard. The pieces of a face cut in two are told
apart as a face reference's are (its stored centre on one piece); a face edit does not take the pieces together as a face Extrude does.
A Draft's pull direction is a plane reference: found, it is that face's plane; not found (the face is gone), its stored plane stays, as
a placement's does.

The interface copies the name from the picked face record: the kernel adds `name` to each face record of the mesh from the body's
names (`kernel.js meshBodies`, `face-names.js faceNameRecords`), as it does for edges.

**Resolution.** Before a step is built, the kernel looks for each of its named references on the bodies the step sees
(`face-names-kernel.js findNamedFace`). The rule throughout: a reference resolves to the face it means, or not at all, in which case
today's guard decides; it is never moved onto another face.

1. **Which body.** The body the reference names, while a body of that id exists, and only that body: a face gone from it is not
   looked for elsewhere. Only when no body has that id any more (it went into another body: a Join that kept the other body's id)
   is the name looked for on the bodies that it went into, those whose lineage names it, and it must be found on exactly one. Never
   on a copy: a copy's faces are named under the Move that made it (`<move id>:copy#<name>`, see Propagation), so neither a copy of
   the referenced body nor a copy of a body it went into, nor anything made from such a copy later, carries the name, although its
   lineage names the referenced body. A piece split off the body (a Cut or Split cut it in two: one piece keeps the id, the other is
   `<id>.2`, whose lineage names `<id>`; the piece that kept the id went on into another body since) is a sibling of the face's body
   rather than its continuation. A face reference stores a point (a Hole's point, else the stored centre): when the name is found
   on several of those bodies, or a sibling piece is among them (the body was cut in two before it went on), only the face that
   point lies on is taken; a point where the cut took the face away (on neither piece) finds nothing, and today's guard gives the
   repairable error, even when only one body has a face of the name. A plane reference stores no point: it never takes a sibling
   piece, and found on exactly one body it is that face's plane. Separate profiles made as New Bodies by one step (`<step>`, `<step>.2`) all carry `<step>:start` /
   `<step>:end`, and their lineage does not name each other: a reference to one is never looked for on the other while it exists.
   Combine keeps no names (its results are unnamed), so a face of a body combined into another is not followed: today's guard.
2. **Name.** The faces of that body whose name set is the stored one, otherwise those whose names meet the stored ones (a merged face
   split again, or two faces merged since). Stored with an order (`index` / `of` / `axis`) and as many as when it was picked: the
   stored one in order along the stored axis. Stored with an order and another count now (one of the faces removed, or one more split off): whichever is left
   is **not** taken; a plane reference keeps its stored plane, a face reference takes only a face whose exact centre is still the
   stored one (today's geometric guard). The faces' names compared are those the stored name says, as for an edge (*Which names a
   reference was stored against* below; `face-names.js faceCandidates`).
3. **One face or several.** One face: that face, wherever an earlier step has moved it. Several (the face was split since it was
   picked): a plane reference takes them when they all lie in one plane (a face cut in two is still one plane); a face reference
   takes the face still at its stored index and exact centre, otherwise only the piece on which its stored point lies (a Hole's
   placed point, an object face's stored centre, taken onto the piece's plane; exact, BRepExtrema), never the nearest; no such piece,
   and today's guard decides. A face Extrude of a face that is now in several pieces extrudes **every piece** of it: the user chose
   that face, and every piece of it is that face. Which faces carrying the name are its pieces is decided in two ways. (a) A face
   *fits* when it still faces as the stored face did and either a stored centre lies on it (stored pieces stay pieces when an
   earlier edit makes the part larger) or it lies inside what the picked face covered: its exact box (BRepBndLib::AddOptimal on the
   face's geometry, not the display mesh), seen in the face's plane (its two in-plane axes, frames.js), within the stored `bounds`
   (the box the face covered when picked, or of the faces stored), within a micrometre plus a millionth of its size
   (`face-names.js insideExtent`). When every face fits, they are the pieces. (b) Otherwise (an earlier Move carried the part a
   little or far, or turned it, flat or onto its side; or a face of the same name that is not a piece of it is there, a sibling
   body's top Joined on since or another New Body's of the same step) they are the pieces only when they lie in one plane and
   together within the size of what the stored faces covered: no two points of their outlines (each edge's ends, quarter points and
   middle, exact) further apart than the diagonal of the stored boxes (`face-names.js withinSize`). That does not depend on where
   the part is or how it is turned, and a face beside the picked one makes the faces together larger than it was. If not, none is
   taken and today's guard decides, which gives the repairable error where the face is gone, never the other face. The box is a
   world box: a frame carried with the body (its pose) would not do, as a Join or a Cut starts its result with no pose. The pieces
   are stored as the Extrude's face and more `extraFaces` with the same name and their own `bounds` (each found again at its own
   stored index, centre and plane next time; a turn about the face's own centre keeps its index and centre, so the plane is
   compared too); when they merge back into one face, the Extrude takes it once and `extraFaces` is removed from the recipe.
4. **Guard.** Not found: nothing changes, and today's guard decides as it always did (the fixed plane, the primitive face, the index
   and centre); a face that was really removed still gives the repairable error (*The selected face no longer matches this body*,
   *The picked face no longer exists*), and is never replaced by another face.

**Copies are prefixed.** Earlier, a copy kept its source's names, and rule 1 told a copy from its source by its `:copy:` id. That
did not hold for copies of the bodies a face went into, nor for bodies made from them later (their ids are not copy ids, their
lineage names the referenced body), nor for a copy joined back onto its source (the same names twice on one body). Naming a copy's
faces under the Move that made it settles all of them at the name: a copy is a new part of the model whose faces no reference
picked on the source means. A reference picked on the copy stores the prefixed names and follows the copy. Face names stored on a
reference are new with stage 2, so no file saved before copies were prefixed has a face name to read otherwise; an edge name saved
then is read as it was then (*References and resolution* above).

When the face is found and it is no longer where the stored values say (its plane, for a plane reference; its index and exact
centre, for a face reference), the step's stored values are **brought up to date** with the face as it is now (`face-names.js
namedReferences`, the patches): a placement becomes `{ frame: <the face's plane now>, name }`, a construction slot `{ frame }`, a
face Extrude's `faceRef`, `plane` and gizmo `pivot` (carried with the face's centre, on its plane) the face's (a Press Pull's alike), a face object's `body`,
`index` and `center` the face's, a Shell face's `index`, `center` and `plane` the face's, a Thread face's `body` and `center` the
face's. The step is then resolved again with everything after it (`face-names-kernel.js reresolveFrom`,
document.js `resolveFeatureStep`: a sketch on the face, a profile Extrude of the sketch, a plane on a plane on the face, ...), so
the kernel builds exactly what the brought-up-to-date recipe describes, and today's code finds the face from its stored values.
The planes agree when they face the same way and their offsets are within 0.1 µm (a plane picked from the display mesh and the same
face's exact plane agree far better; an upstream edit moves a face far more), so a document whose upstream steps were not edited
is never brought up to date and rebuilds exactly as before.

The kernel reports what it brought up to date as `mesh.faceRefresh` (step id → the recipe fields that changed, and under
`$removed` the names of fields removed, as `extraFaces` when a face Extrude's pieces merge back into one face), and the editor
stores it (`editor.js`, `face-names.js applyFaceRefresh`): in the new history entry of a commit (one Undo step with the edit that
moved the face), in place in a history entry it revisits, and in a project it opens. So the recipe always says what the model is:
the pure resolver (the sketch on the canvas, picking, snapping, construction planes drawn) agrees with the kernel, and the
evaluator's checkpoints, whose keys are taken from the brought-up-to-date steps, serve the stored document again without a rebuild.
While an earlier step is being edited (a preview), the model is built on the faces where they are; the sketch curves drawn on the
canvas move to the new plane when the edit is committed.

A sketch's plane follows its face; its coordinates stay measured from the world origin projected onto that plane (frames.js), so a
sideways move of the face does not slide the sketch, as for a primitive's face before. A Hole's point is projected onto its face as
it is now, as before.

## Where names live

- **Recipe.** The round's edge references (`name` above) and the face references of stage 2 (`name`, `faceNames`).
- **Runtime.** A body may carry `names: { hash, faces }`: `faces[i]` is the name set of face `i` of the body's exact face list
  (`edge-table-kernel.js shapeFaces`, OpenCascade's explorer order) and `hash` the hash (TShape and location) of the shape they were
  made for. They are rebuilt on every regeneration, step by step, and used only while the body's shape still has that hash
  (`topology-names-kernel.js namesOf`). So any step that makes a new shape without naming its faces (every step not converted yet)
  leaves a record that no longer fits, and the body is unnamed from there on; references on it resolve by coordinates as before. A
  clone has the same hash (checkpoints, a pattern's working copies); a Move re-keys the names to the moved shape, and a pattern's or a
  Mirror's copy gets a record of its own for its shape (its instance's names); a body read back from binary B-rep (the geometry
  cache, Inspect's hand-over) gets them re-keyed to the shape read (`brep-transfer.js`), since the face order is kept. Only names
  that fit the shape written are handed over (`writeExactBodies`, `namesOf`), so a body unnamed where it was made stays unnamed where
  it is read: before this stage a pattern's copy carried its source's record, which the reader re-keyed, so a copy read from the
  geometry cache showed its source's names where a cold build showed none (`tests/record-names.test.js`,
  `tests/naming-marks.test.js`).
- **Display.** The kernel adds `name` to each roundable edge record of the mesh (and the selection edge records), from the body's
  names; the display record itself (tessellation, cached per exact shape) holds no names. The interface copies the record's `name`
  into the reference it builds (`round-ui.js edgeReferenceOf`).

## File format

No new project version for names as such (stage 1 and stage 2; version 22 is only for a name marked `full`, and version 23 only for
a name marked `full: 23`, *Which names a reference was stored against* and *The view of version 22* below; version 24 is drawing
dimensions and notes, which store names as every picker does). An app that does not know names reads a round's `a`, `m`, `b`, `d` as before and ignores `name`; those
coordinates are the edge's position when the file was saved, so it opens the same model. (It keeps the field when it saves again;
the field stays true for as long as the coordinates do.) Files without names rebuild exactly as before: a reference without a name is
resolved by its coordinates only (tests/topology-naming.test.js checks a legacy fixture value for value).

Stage 2 follows the same rule: an older app reads a face reference's plane, index and centre and ignores `name` (a placement's,
a face reference's and a face object's validation accept fields they do not know) and the construction plane's `faceNames` (a field
it does not validate). Because the stored values are brought up to date whenever the kernel finds the face elsewhere (above), they
are the face's position when the file was saved, so an older app opens the same model; only a later upstream edit made in that
older app would leave the reference where it was, which is the stage-1 situation. Files without names rebuild exactly as before
(tests/face-naming.test.js checks a legacy fixture value for value).

Shell and Thread follow it too: an older app reads a Shell face's index, centre, plane and `source`, and a Thread face's body and
centre, and ignores `name` (neither validation rejects a field it does not know); the stored values are brought up to date whenever
the face is found elsewhere, so they open the same model. Files saved before Shell and Thread names (no `name` on their faces)
rebuild exactly as before, also after an upstream edit (tests/shell-thread-naming.test.js checks two fixtures saved as that version
saves them, value for value, against what that version gives). The marks of the two views are internal to the kernel and never
saved.

A Shell face covering two kept faces of one surface was named after one of them (the one under a point inside it) by the version
before the face edits, and after both now (`shell-kernel.js coveredAlso`). So a face that version named keeps its name and takes
more, and another face may still carry exactly that name with no Boolean before the Shell: a front of the sketch lines e1 and e5 in
one line, crossed by a notch, extruded (both e5 pieces are `side:e5`) and shelled closed has a face F over e1 and the first e5 piece
(that version: `side:e5`; now both names) and a face G over the second (`side:e5`). The top edges of F and G had the same pair, so a
pick stored its order among them; now one of them has exactly that pair. Taken alone, a Fillet stored on F's top edge would round
G's, and with a second notch across G (G1 and G2, both `side:e5`) G1 and G2 alone would be as many as stored, and it would round
G1's.

**The prior view.** The names a face takes that the version before the face edits (the release) did not give it carry a third mark
inside the kernel (`JOINED_ONLY`, put before `NEW_ONLY`, never shown or stored, as the other two): the names a Shell face takes beyond
those of the face under its point, every name a face edit leaves (the release leaves a face-edited body unnamed), and a name a later
step builds from a face that has only such names (a face Extrude's side beside it, a Shell's wall or rim offset from it: the release
leaves those unnamed). A face's names without the marked ones are exactly the names the release gives it (`topology-names.js
withoutJoined`, `priorSets`), and edge names built from them (`priorEdgeNames`) are the names, and the order among edges of the same
names, that the release gives each edge.

**The view of version 22.** Version 22 (the version with the face edits' names and the `full` mark, before this stage) left a
pattern's and a Mirror's copies unnamed and gave a copy's faces fused into a body no names of their own. Every name this stage adds
carries a fourth mark inside the kernel (`INSTANCE_ONLY`, put before `JOINED_ONLY`, so the name is also none of the release's and of
the public view alone; never shown or stored): every name of a copy (`instanceNames`), every name of a Combined pattern's result
(`instanceMarked`: version 22 left it unnamed), and a name a later step builds from a face that has only such names (a face
Extrude's side beside it, a Shell's wall or rim offset from it, a face edit's wall or piece of it: version 22 left those unnamed;
`derivedView` says which mark such a name takes). A face's names without the marked ones are exactly the names version 22 gives it
(`withoutInstances`, `mainSets`), and edge names built from them (`mainEdgeNames`, in the same pass as the others,
`edgeNamesWithPrior`) are the names, and the order among edges of the same names, that version 22 gives each edge. Such a name
chooses no root (`stableRoot`) while the face has a name version 22 gave, as a `JOINED_ONLY` name chooses none while it has a name
the release gave: so a side, a wall or a piece beside a face version 22 named is named as version 22 named it, with that view's mark.

So a name has three readings, and a stored name says which (*Which names a reference was stored against* below): without a mark,
against the release's names (version 21); marked `full: true`, against version 22's names (all of the names version 22 gives: the
names without `INSTANCE_ONLY`), which is how version 22 reads every `full` name it stored; marked `full: 23`, against all of the
names. A pick stores `full: 23` where the item's names (as a pick sees them) differ from version 22's, `full: true` where they are
version 22's but differ from the release's, and nothing where they are the release's. The kernel hands each record `mainName`
(version 22's name) where it differs, as it hands `priorName`, except on a copy whose every name is `INSTANCE_ONLY` (a Bodies
pattern's or a Mirror's New Body copy): neither earlier view names any of its faces, every pick on it stores `full: 23`, and a name
stored against those views (it holds no copy's name) matches none of its names either way, so its records carry neither field
(`kernel.js meshBodies`; a many-instance pattern's records stay as light as they were). Thread faces (`thread.js
threadSupportFaces`) and a re-edited round (`refreshEdgeRefs`, a `full: true` name still where it was stored under version 22's
name) read the three views alike.

**Which names a reference was stored against.** A stored name cannot by itself tell whether it was made from all of an item's names
or from the names the release gives, and the two can be the same strings for different items: two blocks of one box (a slot cut
through it), one block's top pushed up (every face of it then has names only this version gives) and a block joined under both,
making them one body; the pushed block's top-front edge is, as the names are, the first of two edges of the names `f1:+n` and `f1:-v`,
while the release names the other block's edge alone so. Every way of guessing which names a stored name was made from has been found
to land on another item after some upstream edit (three such blocks, the middle one pushed and the box then made longer; a block
pushed and joined into the other later, `tests/stored-view.test.js`). So the stored name says it:

- **The mark.** Where an item's names (as a pick on it sees them: the face record's names, the edge's `edgeNames`) differ from those
  the release gives it, including where the release gives it none, the name a pick stores carries `full: true` (`face-names.js
  storedFaceNames`, `topology-names.js storedEdgeNames`; the kernel puts it on the record's `name`, `kernel.js meshBodies`, and every
  picker copies the record's name: `storedFaceName`, `round-ui.js edgeReferenceOf`). A field of the name object, beside `faces`, `index`,
  `of`, `axis` and `body`, so it travels with the name and nowhere else: a reference whose name is replaced (a re-edited round) takes
  the new name's mark with it. Where the names are exactly the release's (the same sets and the same order), a pick stores exactly
  what the release stores, unmarked: so a document whose bodies have no name the release does not give stores nothing new.
- **A marked name** is matched against the names its mark says: `full: 23` against all of each item's names (each face's public
  names; the edges' `edgeNames`), `full: true` against the names version 22 gives (`mainSets`, `mainEdgeNames`), by the rules
  above (exact matches, the count against `of`, the stored order, the stored coordinates, the clearly nearest, the refusals), exactly
  as the release treats a name of its own among its own names. In the three blocks the middle block's edge stores the second of three
  along x, and is found by that order before and after the box is made longer. In the later join the first block's edge stores no
  order (it is alone on its body); once the join reaches the other block two edges have its names, no order was stored to tell
  them apart, and the one at the stored coordinates is taken, which is still the first block's; a sketch on that block's top finds
  two tops of its name in two planes and keeps its stored plane (today's guard). Had the first block's edge also moved, the clearly
  nearest of the two edges to where it was is taken, else the repairable error: the release's own rule for a name that two of its
  edges carry, never a pick it would not make among its own names.
- **A name without the mark** (every name the release stores, and one stored here where the names are the release's) is matched
  against the names the release gives, with the release's rules unchanged (`resolveEdge`'s `byName` is the release's function body, given an index that only skips edges
  sharing no face name with the stored one;
  `faceCandidates` reads the index of the release's names, `faceNameIndex(...).prior`). That is the whole compatibility contract: a
  file the release saved resolves here exactly as the release resolves it. There is no fall back to all of the names: where the
  release falls back to the coordinates (a face reference: today's guard) or fails, so does this version. A name the release stored on
  a body that a face edit inserted upstream since leaves unnamed in the release (it leaves a face-edited body unnamed) is found by its
  stored coordinates alone, as there, and after a further upstream edit that moves the edge, it gives the repairable error, as there.
- **Brought up to date with the mark.** A re-edited round (`refreshEdgeRefs`) resolves each stored edge as the kernel does (the
  records' `name`, all of the names; `priorName`, the release's name where it differs; and `mainName`, version 22's name where it
  differs), and a reference that is found and is not still where it was stored under its own name (or under version 22's name with
  `full: true`) takes the edge's place and the name a pick on it stores now: marked where that is not the release's, `full: 23` where
  it is not version 22's. So a name the release stored, found by its coordinates or by the release's names, is found by all of the names from
  then on. Only a reference that `resolveEdge` finds is changed (by its name with the release's rules, or by exactly one edge at its
  coordinates; never a refused one), and the change is part of the round's edit: one Undo step with it, which puts the old reference
  back. Face references are not given the mark by the kernel's refresh (`refreshStep` brings a face reference up to date only when
  its name finds the face, and then only its index, centre and plane; it keeps the stored name): the face is found by the release's
  names there, and will be again by them, so nothing is gained, and the files the release saved (*Files that version saved*, below)
  are compared with the release's brought-up-to-date values field for field, names included.
- **A Thread face** (`thread.js threadSupportFaces`, among the faces of the Thread's gender at the stored centre): the one whose names,
  in the names its stored name says (a record's `name` for a name marked `full: 23`; its `mainName` where present, else its `name`,
  for one marked `full: true`; its `priorName` where present, else its `name`, for an unmarked one), are exactly the stored ones; else
  the first. It has no partial match and no order (neither has the release).

The kernel hands the page each edge and face record's `name` (what a pick stores, marked where it is not the release's), `priorName`
only where the release's name differs and `mainName` only where version 22's name differs (`null`: that version gives none; neither on
a copy whose every name is version 23's, *The view of version 22* above).

**Drawings.** A drawing view's model table (`drawing-kernel.js`) gets its records' names from the same helpers as the mesh
(`topology-names.js edgeRecordNames`, `face-names.js faceRecordNames`: `name`, `priorName`, `mainName`, the copy records light as
above), so a dimension or a note's leader stores a name, with its mark, exactly as a pick on the model does (`docs/DRAWINGS.md`). It
is resolved on the table through the shared resolvers (`edgeResolver` / `resolveEdgeIn`, `faceRecordIndex` with `faceCandidates`),
which choose the list of names by the stored name's mark as `viewOf` and `faceCandidates` do, for all three readings: `full: 23`
against all of the names, nested copies' prefixes included; `full: true` against version 22's (`mainName` where a record has one);
unmarked against the release's (`priorName`). The resolver's index keys each edge by every face name it has, whole, and by the name
`byName` compares with a plain stored name (`earlierName`: its copy prefix taken off; none for a copy's, a side's, a Shell's or a
face edit's name), so it finds exactly what a walk over every edge finds (`tests/record-names.test.js`, on the patterns', Mirror's
and nested copies' models too). `resolveEdge(ref, candidates, names, matches, { prior, main, resolver })` takes the lists and the
index as options. A dimension picked on a pattern's copy, a Mirror's image or a nested copy follows that copy through the count, the
spacing, the direction and upstream edits, and is lost where the copy is gone, never moved to another instance
(`tests/drawing-dimensions.test.js`).

**The property.** `tests/pick-names.test.js` takes every face and edge record the kernel hands the page, for the two blocks, the three
blocks and the later join (each before and after its upstream edit), the Shell notch models and the face-edit models (each step) and
a pattern of a face-edited body, and resolves the name a pick on it stores on the same model, with the kernel's own face name index
and edge names recomputed from the body's face name sets: every one is found by its name (an edge `{ by: 'name' }`; a face alone,
unguarded), and is marked exactly where its name is not the release's. For the models with an upstream edit (the three blocks made
longer, the later join reaching the other block, the two blocks' push made higher and the box made longer) every reference a pick
stored before the edit is resolved after it, edges as the kernel resolves a Fillet's and faces by the kernel's `findNamedFace` on the
exact bodies: each finds the same item, told by geometry (the edge on the moved line holding the moved midpoint, the face facing the
same way whose box holds the moved centre), or none; never another.

The pattern and Mirror models (`tests/naming-models.js`: a Rectangular pattern of a body, a Features pattern of a boss fused into its
body, a Circular pattern of a body, a Combined pattern of a pocket, a Mirror of a body and a Mirror of a boss) each have a Fillet and a
sketch picked on a copy, never the source. Each is checked as above, with the marks of all three readings (every record's name is
marked `full: 23` exactly where it differs from version 22's names and `full: true` exactly where it is version 22's but not the
release's, computed from the body's names by the kernel's own views); and after each upstream edit (the instance count up and down,
the spacing, the angle or the mirror plane moved, the source resized, a hole inserted upstream) every reference picked before finds
the same item (told by geometry; a copy turned by the edit is told by its turned normal) or none, the Fillet rounds the same edge of
the same copy and the sketch lies on the same face (brought up to date where it moved). `tests/pattern-names.test.js` checks a
pattern's axis and direction picked on a face or an edge: followed by name where the hub or the block moved and gained faces (where
the index guard alone refuses), refused where the face is gone or no longer gives its line, and the file versions.

**Copies of copies.** Every way two different faces of one body could end with the same names after patterns and Mirror has a model
(`tests/naming-models.js`, `tests/pick-names.test.js` *nested copies*), with a Fillet and a sketch picked on a copy (never the
source) and edits that reorder or renumber the instances: the direction reversed, the count up and down, an instance suppressed, the
spacing changed so that instances merge and come apart, a mirror plane or a copy moved across its source. No name of version 23's
view in them carries an order; every record's name finds it; every reference picked before an edit finds the same item (told by the
part of the model it lies in, moved as the edit moves that part) or none; the Fillet rounds the same edge or is refused.

| Case | Why the names differ, or why the stored name cannot move |
| --- | --- |
| A Mirror of a patterned body (the image holds the source boss and the instances) | the image keeps the instance prefixes: `m1#1:b2:+n`, `m1#1:p1#1,0:b2:+n` |
| A pattern of a Mirror's image fused into the body (a Features pattern of a boss and of its Mirror) | `p1#k,0:b2:*` and `p1#k,0:m1#1:b2:*` |
| A pattern of a mirrored body (the image joined to the source, patterned as a body) | `p2#j,0:b2:*` and `p2#j,0:m1#1:b2:*` |
| A pattern whose source holds a body and its copy (a Move copy joined back on) | `p2#j,0:b2:*` and `p2#j,0:f3:copy#b2:*` |
| Move with Create Copy of a patterned or mirrored body | `f5:copy#b2:*` (version 22's name) and `f5:copy#p1#k,0:b2:*` |
| A pattern of a patterned body | `p2#1,0:b2:*` and `p2#1,0:p1#k,0:b2:*` |
| A Combined pattern, or one Boolean each, of a feature another pattern repeats too | each pattern's own id: `p1#k,0:b2:*`, `p2#0,j:b2:*` |
| Instances merged with their neighbours | a merged face carries the union of its pieces' names, which no other face has; coming apart, a merged face's name meets several pieces and is told by the stored point or the clearly nearest, or refused (rules 2 and 3), never by an order. A merged edge keeps the name version 22 gives it (no instance names), so a Fillet stored on one instance's edge before the merge is refused after it, as version 22 refuses it |
| Sides, walls and rims built on two copies' faces (a face Extrude of both, a Shell of a patterned body) | their roots keep the copies' prefixes: `s1:inner:m1#1:b2:+u`, `s1:inner:m1#1:p1#1,0:b2:+u` |
| One Move copying a body and its own copy, or a body joined to its copy | version 22's names: the same names on both halves, as version 22 gives them, read as there (above, Create Copy); the names version 23 adds keep their prefixes and differ |

**Version 22's names, recorded on it.** `tests/fixtures/pattern-main-values.json` was recorded on version 22 (commit 9987403) by
`tests/pattern-main-record.js` for six models (a Features pattern fused into its body, a Combined pattern, a Bodies pattern, a Mirror
of a feature, a Mirror of a body joined to it, a Mirror as a new body): every face and edge record's stored name (with its order and
mark) and release name, the bodies it leaves unnamed, and a Fillet and a sketch picked on the source and on a copy, with what each
build gives before and after three upstream edits. `tests/pattern-main.test.js` checks that this version's view of version 22 (a
record's `name` where it is not marked `full: 23`, else its `mainName`) is every recorded name exactly, and that the recorded picks
give the same blend faces, the same brought-up-to-date sketches and the same refusals; no difference was found.

A Shell notch front (`tests/shell-notch-main.test.js`): a pick on F's top edge stores all of F's names,
`[['f2:end'], ['f2:side:e1', 'f2:side:e5']]`, marked; F's edge alone has them, so it is found by them, also after an upstream edit that
moves F's middle point onto e1 or cuts G again. A pick on G's top edge stores `[['f2:end'], ['f2:side:e5']]` marked (G's edge is alone
of those names as they are; the release names F's and G's alike, the second of two), and is found among all of the names. A Fillet
the release stored on F follows the release's result in each of the edits tested (the second notch, e1 made longer, both, and the
upstream edit of `shell-notch-main-values.json`): after a second notch across G it stays on F (three faces of the name against two
stored: the stored coordinates), the Fillet on G is refused, and a sketch, a face Extrude and an Offset Face stored on F stay on F;
after e1 is made longer (the release then names F `side:e1`) every Fillet stored on F or G rounds G's edge, as the release rounds it;
and where both happen, the count matches by coincidence (G1 and G2) and the stored order picks G1 and G2, as there. The values are
recorded by running `tests/shell-notch-main-generate.js` on the release (`tests/fixtures/shell-notch2-main-values.json` names the
commit).

**The release opening a file this version saved.** A file whose steps hold no marked name is written as before (the lowest version
that describes it) and the release reads every name in it as its own, by its own rules. A file whose drawing sheets have dimensions,
notes or a dimension style is project version 24 whatever names its steps and references hold (`docs/DRAWINGS.md`, *File format*);
this version reads every version up to 24. Otherwise, a file with a name marked `full: 23` is project version 23 (`face-names.js fullNamesVersion`, `project.js`): version 22's `validEdgeName` and `validFaceName` accept only
`full: true`, so it would refuse the step (and the file) with a validation message; version 23 says it in plain words, as 22 does
for 21. A file with a name marked `full: true` and none marked `full: 23` is project version
22 (`face-names.js usesFullNames`, `project.js`): the release (version 21) refuses it as saved by a newer Idea Foundry, before reading
any step. It could not read it otherwise: its `validEdgeName` and `validFaceName` accept only the fields they know (`faces`, `index`,
`of`, `axis`, `body`), so a name with `full` fails its validation (*A rounded edge is not valid.*, *The placement face name is not
valid.*, ...), and its `validateProjectDocument` refuses the whole file on the first such step. So the mark is never ignored, kept or
dropped by the release; the version says so in plain words instead of a validation message. (Had it been read, the release would
have matched the marked name's names against its own: for a name holding a name the release does not give, the faces sharing a
name and then the stored coordinates, as for any name it does not know; but for a name made of names the release gives other items,
such as the middle block's edge above, the release's own order among those items, which is the confusion the mark removes.)

A name stored in a pattern's axis or direction reference (*Pattern axes and directions* above) needs no version, marked or not: no
released version reads or checks a field it does not know there (`pattern.js validatePatternReference`), so `fullNamesVersion` does
not count those names; such an app reads the reference by its stored index, count and line, which the kernel keeps up to date.

**Move, Align and construction names.** No new project version. Every earlier build accepts the fields these names add and reads the
references as before: `move-refs.js validateRef`, as on the version before this stage and on the first public release alike, checks
only the fields of each reference kind (`body`, `edge` / `face`, `n`, `end`, `at`) and ignores any other, so a Move's or an Align's
`name`, `meets` and `straight` are ignored and the reference resolved by its index, count and `at`, which the kernel keeps up to date;
`align.js validateAlign` checks the references the same way. A construction step's slot references are strict one-key shapes
(`construction.js isLineRef`, `isPointRef`, `isPathRef`, `isRevolvedRef`, `isCylinderRef`; `construction-axes.js isFacePointRef`, two
keys), so a name inside them would make an older build refuse the step and the file: the names are a field beside them, `refNames`,
which neither `validateConstruction` nor `validateAxisPoint` of any earlier build looks at (they check the method's references and
values, and the version before this stage a plane's `faceNames` only). A plane's `faceNames` stays what that version validates (a
plane slot's face name with `body`): the names of a plane's edges, vertices and cylinder go into `refNames`, not into `faceNames`,
which that version would refuse for a slot that is not a plane. An axis's or point's `faceNames` is written exactly as the version
before wrote it (its plane slots picked on a face) and read by no build; the names of an axis's or point's faces that this build
follows (its plane slots and Axis Perpendicular at Point's `support`) are `refNames` entries. So an older build opens the file, reads every snapshot and index as
stored (brought up to date by the last build that resolved them), and keeps the names when it saves. The marks still say which
reading a name needs, exactly as on every other reference: `fullNamesVersion` sees these names (every object of the step but a
pattern's axis, direction and path references is looked at), so a project holding a Move's, an Align's or a construction step's name
marked `full: 23` is file version 23, one marked `full: true` (and none `full: 23`) version 22, and one holding only unmarked names the
version its steps need otherwise (9 for a reference-driven Move, 8 for a construction axis or point): an older build that cannot
read a marked name does not open the file, as for a Fillet's or a sketch's name (`tests/move-names.test.js`).

**For later stages.** A later stage may give names to a face an earlier release already named, or to a face it left unnamed, only
with the mark (or a mark of its own read the same way), so that the names that release gave can be read back from the names kept,
and every stored reference keeps resolving as the release that saved it resolved it.

The marked names are shown and stored as any public name, but choose no root (`stableRoot`) while the face has a name without the
mark, so a face Extrude's side, a later Shell's wall or rim, or a face edit's wall beside F is named after the name that version
gave F (`f4:beside:f2:side:e5` beside F and G both): that keeps the names built from F's what that version built, which the release's
matching of the names it stored needs.

The same holds where a face-edited body is joined into a face of a shelled body: that version left the face-edited body unnamed,
so the merged face had only the shelled body's names, and now carries the face-edited face's too (`f1:-v` beside `f4:side:e5`); its
edge and face names stored with an order are found as above. Every name a face edit leaves carries the same mark (`joinedNames`),
so where it joins a face that version named, it chooses no root either: without it, a face Extrude's side beside that face would be
named after the face-edited box when the box was made first in the timeline (`f6:beside:f1:-v`, where that version named it
`f6:beside:f4:side:e5`, as the side beside G), and a Fillet that version stored there by its order would round the side beside G.
On a face-edited body alone every name has the mark, so its roots are chosen as before. (Without a Shell the earlier view already
keeps these names as that version gave them; a Shell makes every name of its result one of the public view, where only the mark
tells them apart.) Files that version saved
(`tests/fixtures/shell-merged-main.foundry.json`: a closed Shell of a block whose front is two faces of one plane, a fillet on two
edges of the merged front and a boss sketched on it; `tests/fixtures/shell-notch-main-*.foundry.json`: the notched front with a
Fillet on F's top edge, on G's and on both, a boss sketched on F, the top pushed out as a new body with a Fillet on the side beside
F, and the face-edited box joined into F, with a Fillet on its front's top edge and with the top pushed out beside it) rebuild value for value as that version gives them (each Fillet's blend faces where it
put them), nothing is brought up to date, they save the same bytes, and after an upstream edit the Fillets and the sketches follow
as they do in that version (`tests/shell-thread-naming.test.js`).

The face edits follow it too: an older app reads a face edit's face index, centre, plane and `source`, a face tool's body, index and
centre, and a Draft's `pull`, and ignores `name` and `pullName` (none of their validations rejects a field it does not know; this
version checks a name where there is one). Pickers of the version before already stored a face's name on Offset Face, Move Face,
Draft, Delete Face, Replace Face and Split Face faces (the Shell's face reference), which that version did not read: with nothing
upstream edited, the name finds the face where its index and centre are, so such a file rebuilds as before. Files saved before
(`tests/face-edit-naming.test.js`: two fixtures with every face edit, each followed by Fillets or Chamfers, sketches on faces and
Shells, saved as that version saves them) rebuild value for value as that version gives them, every edge name it gave is given
unchanged, nothing is brought up to date, and saved again they are the same bytes. Those fixtures are kept in
`tests/fixtures/face-edits/`; `tests/timeline-plan.test.js` compares the timeline planner over them as over every fixture in
`tests/fixtures/`, with a reference planner of its own that reads the bodies of a Move Face of several bodies and of a Press Pull
across bodies as the planner does (`face-ops.js multiBodyIds`).

## Cost

Names are a face list walk per Boolean or round result, an identity lookup per input face (OpenCascade's history is asked only about
faces the result does not keep as they are) and one pass over the displayed edges. On an 80-step part (a cylinder hub with 12 ribs,
12 holes and 32 rounds, `tests/naming-rebuild-benchmark.js`, a cold `evaluateDocument` with no checkpoints, median of 5) measured in
three alternating pairs on one machine: without names 2719, 2830 and 2770 ms, with names 2884, 2844 and 2845 ms. That is about 3%
(85 ms) per full rebuild, less than the spread between runs of the same code; an edit rebuilds only the steps after a checkpoint, so
the cost there is smaller still.

Face references (stage 2) look a name up in an index of the body's names built once per body shape (`face-names-kernel.js`, kept
with the shape, so a checkpoint's unchanged bodies are not indexed again), read only the faces a name points at (a plane reference
reads a face's plane from a point and its normal, without the exact centre, an integral over the face), look on no other body while
the referenced body exists, and key each step resolved again once as the replay reaches it (not every later step on every step
brought up to date). `tests/face-names-benchmark.js` (40 boxes, 50 sketches placed on their tops by name; the evaluator's `names`
timing phase, the face-name work alone, median of 9 rebuilds; preview frames of the first box's height dragged are alike):

| Case | Before | After |
| --- | --- | --- |
| every name found where it was stored | 8.2 ms | 4.2 ms |
| no name found on its own body (as after a step that wipes names) | 57.7 ms | 0.4 ms |
| every reference brought up to date (all boxes taller) | 14.9 ms | 5.3 ms |

against 150–200 ms for the rebuild itself (the same document without names: 0.1 ms of face-name work).

Shell names are read from the finished Shell (`shell-kernel.js shellNames`), on every Shell. The version that introduced them
asked, for each face of the result, several points inside it (four checks), whether one lies on any nearby input face, the distance
to the whole input solid (which side), and distances from three points to every nearby kept face. Now: a face OpenCascade handed
through unchanged is the input face itself (no distance); a point is looked for on an input face only when the face's surface (an
analytic plane, cylinder or sphere; any other surface is always looked at) passes through it and its box holds it; a flat input
face with several holes is asked in pieces (its outer outline, and only the holes whose box holds the point), since one distance to
the whole face classifies the point against every hole's edges (these only skip work). A face lying on a kept face takes the names
of every kept face of that surface it covers: kept faces of the same analytic surface whose box meets it are each asked whether a
point inside them lies on it (none for an ordinary face), so a face a simplified fuse or the directly built walls made over two
kept faces is named after both, as the earlier vote named it. A wall is settled at once when it lies on the offset of the surface
of exactly the input face nearest its point, at the thickness, with no other face as near and the side read from that face's
normal at the nearest point. That decides from one point where the full rule takes a vote over up to three, so it is not the same
rule: a face whose points agree is named as the vote names it, but a face whose other points would find another face at the
thickness first is named after the face at its first point. Only a face this does not settle (a rounded corner) goes through the
full rule, with the distance to the input solid. One distance tool is kept per input face for all the points asked of it; a result
face's own tool is released as soon as that face is named.
`npm run bench:shell-naming` (`tests/shell-naming-benchmark.js`: a plate with a grid of through holes shelled 0.5 mm Inside, its top removed; the Shell step's
time, and the naming inside it, which is what turning names off saves; Node, one machine shared with other work and without a GPU,
so the times are indicative):

| Body (input / result faces) | Shell step | Naming before | Naming now | Exact distances before / now |
| --- | --- | --- | --- | --- |
| 2 x 7 holes (20 / 53) | 0.5–1.1 s | 109 ms (14.5%) | 24 ms (5%) | 345 / 103 |
| 8 x 12 holes (102 / 299) | 4.1–6.3 s | 659 ms (13.5%) | 118 ms (2.9%) | 1909 / 597 |
| 26 x 19 holes (500 / 1493) | 60–80 s | 8.3 s (12%) | 0.66 s (1.1%) | 9471 / 2985 |

`tests/shell-thread-naming.test.js` bounds the count for the small plate (at most two exact distances per face of the result).

Face edits are named on every face edit of a named body. History costs a walk of the faces each builder hands on (an identity
lookup per face, its history asked only about faces not kept as they are); the merge that follows (`unifyNames`) asks a point inside
each face it did not keep as it was and one exact distance to the face after it that the point may lie on (by box and analytic
surface first), so the distances grow with the faces a step changes, not with the body (Offset Face and Move Face of one side: 20 on
every plate below); a Split Face by a plane and a Draft ask none (a piece's side is read from its outline). The naming time is
measured inside the kernel (`face-ops-names-kernel.js faceEditNamingCost`: every naming function, including the history walks of the
face edits' Booleans) and set against the same step on the same plate unnamed (scaled by 1 first, which drops the names), since
the step-time difference of two such runs is within their spread. `npm run bench:face-edit-naming`
(`tests/face-edit-naming-benchmark.js`: a plate with a grid of through holes; Press Pull of the top 2 mm, Offset Face 2 mm, Move Face 2 mm and Draft 3° of
its right side, Delete Face of one hole's wall, Replace Face of the top by a plane 2 mm above it, Split Face of the top by a plane;
median of 3, each step in its own process; Node, one machine shared with other work and without a GPU, so the times are
indicative):

| Step | 20 faces: naming / step | 102 faces | 500 faces | Exact distances (20 / 102 / 500) |
| --- | --- | --- | --- | --- |
| Press Pull | 3 / 101 ms (3%) | 11 / 532 ms (2.1%) | 52 / 4987 ms (1.0%) | 0 / 0 / 0 |
| Offset Face | 10 / 76 ms (13%) | 26 / 312 ms (8.3%) | 87 / 4148 ms (2.1%) | 20 / 20 / 20 |
| Move Face | 10 / 75 ms (13%) | 27 / 305 ms (8.9%) | 87 / 4019 ms (2.2%) | 20 / 20 / 20 |
| Draft | 1 / 13 ms (8%) | 3 / 66 ms (4.5%) | 15 / 549 ms (2.7%) | 0 / 0 / 0 |
| Delete Face | 6 / 67 ms (9%) | 20 / 289 ms (6.9%) | 81 / 3525 ms (2.3%) | 8 / 8 / 8 |
| Replace Face | 23 / 192 ms (12%) | 90 / 1628 ms (5.5%) | 490 / 59589 ms (0.8%) | 76 / 404 / 1996 |
| Split Face | 3 / 38 ms (8%) | 15 / 193 ms (7.8%) | 75 / 1389 ms (5.4%) | 0 / 0 / 0 |

On the smallest plate the fixed part (the identity lookups of a few Booleans, a few distance tools) is up to an eighth of a step of
under 0.1 s; from 100 faces on it is a few percent, and on 500 faces 1 to 5%. Replace Face of the top joins every hole's wall to its
extension above (two faces each before the merge), so its distances are about four per face. `tests/face-edit-naming.test.js` bounds
the count on a 30-face plate: at most two per face of the result for Press Pull, Offset Face, Move Face and Delete Face, four for
Replace Face, none for Draft and a Split Face by a plane. Telling which replaced faces a piece of a Replace Face target covers
(`coverNames`) asks each replaced face about each piece with at most three of its points (`COVER_TRIES`), so at most three exact
distances per replaced face and piece, whatever the number of points a face is sampled with (up to 25); a face the piece covers is
found by its first point there in every case measured (twelve replaced faces apart, or one face's twelve strips under one piece:
twelve distances each), and one not found by then gives the piece none of its names (fewer names, never another face's). If that
naming fails, the pieces are left unnamed and the failure counted, as for the other naming of the face edits.

A Features pattern that repeats a face edit runs the step once on copies of the bodies before it, to take its exact material change;
only that material and the step's marks are read from the copies, so they are handed to the step unnamed (`kernel.js
deltaReplayInput`; a Fillet's copies keep their names, which it finds its edges by), and the face-edit naming runs once, for the step
itself. On the 500-face plate, an Offset Face of one hole's wall patterned three times along X ran the face-edit naming twice before
(about 100 to 110 ms in the naming functions each time) and once now, with the same volume; the pattern step's own time (1.3 to
1.5 s on that machine under load) moves within its spread.

Meshing gives each face and edge record its names (`meshBodies`; the `meshRecords` phase of an evaluation's timing). The edge names
and the names the version before the face edits gave the edges are made in one pass (`topology-names.js edgeNamesWithPrior`: the
earlier view's names are the same in both, so only the public view of the prior sets is added), and records are compared without
JSON. Measured on the 500-face plate with its side offset (every name marked, so the prior view is empty): all of the naming, 3.7 ms
before and 3.8 ms after (the least of 40 runs); with an unedited box joined on (both views on one body), 4.7 ms before and 4.1 ms
after; the mesh phase of that plate is about 11.5 s either way. Marking the names a pick stores (*Which names a reference was stored
against*, under *File format* above) compares each record's name with its prior name, which the records already carry: one pass over
the records, no resolution. Resolving a stored name reads one list of names, the one it says, so it makes at most the release's one
pass over the body's edges (a face name: one look-up in the body's name index); the two-way match it replaces made two where the
first found no exact match. Measured on the 500-face plate with its side offset, and with an unedited box joined on, before and after
the mark (the least of 8 evaluations of the `meshRecords` phase, which also copies the records; every named record's stored name
resolved on its own model with the kernel's rules, the least of 7 passes; Node, one machine shared with other work): mesh records
46.1 and 44.4 ms before, 43.9 to 46.6 and 45.3 to 45.5 ms after (two runs); resolving, 667 and 929 µs per name before, 647 to 739
and 915 to 984 µs after. Both are within the spread of runs of the same code.

Patterns and Mirror name every face they make, and a many-instance Bodies pattern draws its copies from its source's display record
(`moved-display.js`): naming them reads no face, only each copy's shape hash, and a copy whose names are all its instance's skips the
views it has no names in (`edgeNamesWithPrior`, `meshBodies`), and its records copy each name without `structuredClone`. Measured with
the evaluator's own timing (`timing`; the editor's preview of the final count and its Apply, driven in Node against the real kernel as
the worker runs it; one machine without a GPU, shared with other work, three runs each, alternating with the version before):
a 10 x 10 Bodies pattern of a box with its four top edges filleted (1000 faces), and a 50-instance Features pattern of a Ø4 hole
through a plate (one Boolean per instance, and Combined):

| Case (faces) | Preview, before | Preview, after | Apply, before | Apply, after |
| --- | --- | --- | --- | --- |
| 10 x 10 Bodies pattern of a filleted box (1000) | 323, 293, 327 ms (mesh records 84, 86, 80) | 327, 324, 309 ms (112, 109, 84) | 99, 104, 91 ms | 103, 95, 94 ms |
| 50-instance Features pattern of a hole, one Boolean each (56) | 3304, 2701, 3019, 3366, 2581, 3057 ms | 3253, 2991, 3461, 2928, 3316, 2725 ms | 7 to 11 ms | 11 to 14 ms |
| the same, Combined (56) | 891, 1045, 1089 ms | 937, 1028, 1271 ms | 7, 10, 15 ms | 8, 11, 12 ms |

Apply serves the preview's result (no rebuild), so it is the records and the mesh. Before the light records of a copy, the Bodies
pattern's mesh records took 144 to 205 ms (95 to 107 before naming) and its Apply 169 to 224 ms: every copy's records were made for
all four views and each name copied by `structuredClone`. Now every difference is within the spread of runs of the same code (the
Features pattern was run six times for that reason: medians 3038 and 3122 ms). The Bodies pattern still draws its copies from the
source's display record (`pattern:instances`, 106 to 139 ms either way): naming a copy reads none of its faces.

Copies of copies keep every prefix (*Propagation*, Patterns and Mirror): `instanceNames` now adds one prefix to each name (no prefix
is looked for or taken off, and a too long name drops its face's set at once), so it does no more work than before.
`npm run bench:pattern-naming` (`tests/pattern-naming-benchmark.js`: the preview in a session, then Apply, through `createDocumentEvaluator` as the worker runs it;
the branch before this change against it, alternated, three runs each unless said; Node, one machine without a GPU, shared with other
work, so the times are indicative):

| Case (faces of the result) | Preview, before | Preview, after | Apply, before | Apply, after |
| --- | --- | --- | --- | --- |
| 10 x 10 Bodies pattern of a filleted box (1000) | 480, 429, 381 / 512, 418, 396 ms | 509, 545, 410 / 508, 472, 397 ms | 100 to 132 ms | 94 to 122 ms |
| 50-instance Features pattern of a cylinder cut, one Boolean each (56) | 4719, 4222, 4024 / 4439, 3377, 4067 ms | 4613, 3920, 3246 / 4465, 4079, 4044 ms | 8 to 14 ms | 9 to 14 ms |
| the same, Combined (56) | 1165, 1242, 1332 / 1422, 1296, 1097 ms | 1357, 1289, 1342 / 1318, 1356, 1391 ms | 8 to 12 ms | 10 to 15 ms |
| Bodies pattern, 50 copies of a plate with a 10 x 10 Features pattern of 19-sided holes (95300; 1906 a copy) | 106, 209, 801 / 102, 1344 s | 81, 93, 91 / 63, 66 s | 131, 11, 67 / 13, 688 s | 12, 12, 11 / 9, 9 s |

The first three are within the spread of runs of the same code. In the last, before this change every copy's 100 holes carried the
same names (`p9#1,0:h1:side:e3`, the Features pattern's prefix taken off), so each copy's records held 100-strong groups of one name
told apart by their order; the meshing of the records (`meshRecords`: 14 to 16 s on a first run) then grew to 572 and 1247 s on later
runs as the process's heap filled (about 5.7 GB). Now each hole keeps its own names (`p9#1,0:p1#3,4:h1:side:e3`), meshing takes 9 to 13
s and no run grew. The names: 666500 in the records of either; the longest 19 characters before, 26 now (one more prefix). The
nested cases of the tests are as short: `m1#1:p1#2,0:b2:+n` (17), `p2#1,0:m1#1:b2:-v` (17), `f5:copy#p1#1,0:b2:+n` (20); each copying
step adds its prefix (`<id>#<key>:`, 5 to 10 characters), so a name passes 200 characters only after some twenty nested copying steps,
where its face is left unnamed in the copy.

Move, Align and construction references read what a found item gives from the body's edge table (its ends, midpoint, kind and
circle) and the face facts kept with the body's name index, and find an edge by its name through an index of the edge names
(resolveEdge's `resolver`): no walk over the body's edges or faces per reference. The first version walked the body's exact edges
for each reference as today's resolver does (replicad's `shape.edges`), and on the plate below its `names` phase took 9.1 s. The
second worked out the body's whole edge table (every edge's records) and kept it for meshing to reuse; but meshing reuses only the
tables of the shapes it displays, and a reference on a shape a later step replaces (an Align's From or Point to Point's From on the
moving body, a Rotate about the body's own edge, a reference on a body that later gets another hole) built the whole table on every
replay that rebuilt the body, about 750 ms on the plate, for nothing else. Now the lookup reads parts of the table
(`topology-names.js edgeByName`): first the edges between the faces carrying the name's first face set and those carrying its
second (one edge, usually), and only where that does not find the edge by its exact name or order, every edge of those faces. Each
part holds every edge the lookup by name depends on (the edges of exactly the name and of its stored order's group lie between those
faces; every edge whose name meets the stored one has a face among them), so it finds the edge the whole table finds
(`tests/reference-names-subset.test.js`). A part is made by walking the body by hash and identity alone (each sub-shape's index and
each edge's two faces, as the whole table walks it) and making records only for its own edges (`edge-table-kernel.js tablePart`, the
same records in the same order: `tests/reference-names-kernel.test.js`); the whole table is used where the body's display record
already holds it. One edge's names cannot be had without that walk: this build of OpenCascade offers no map from an edge to the faces
it bounds, and an edge's name is its two faces' names with its order among the edges of the same names.

`npm run bench:move-naming` (`tests/move-names-benchmark.js`: a plate with a 10 x 10 Combined Features pattern of ten-sided through
holes and one round hole, 1007 faces; the version before this stage, whose kernel ignores the names, against this one, alternated,
five runs each; Node, one machine without a GPU, so the times are indicative). `reference`: a block rotated about a named edge of the
plate and moved from a named vertex onto a named face's centre, and a construction axis through the round hole's cylinder, through
one evaluator: the steps appended to the plate's checkpoint, and the whole document rebuilt after the plate is made 0.1 mm longer,
which brings two references up to date. The other four put the named reference on a shape a later step replaces, and each run
edits the plate's round hole (the plate a new shape, the named item where it was stored): the plate moved from its own named vertex
(Point to Position), the plate rotated about its own named edge, a construction axis on a named edge of the plate with a hole cut in
the plate after it, and the block rotated about a named edge of the plate with a hole cut in the plate after it.

| Case | Before this stage | This stage, whole edge table | This stage, parts | `names` phase: whole table, parts |
| --- | --- | --- | --- | --- |
| `reference`, steps appended (found where stored) | 8995 ms (8777 to 9277) | 9096 ms (8911 to 9464) | 8981 ms (8401 to 9393) | 98 to 112 ms, 109 to 114 ms |
| `reference`, rebuilt after the plate is made longer (brought up to date) | 16360 ms (15893 to 17036) | 17012 ms (16544 to 17396) | 16568 ms (16106 to 17368) | 840 to 889 ms, 215 to 237 ms |
| the plate moved from its own vertex | 12861 ms (12652 to 13577); 11895 in the first session | 13222 ms (12731 to 13614) | 13625 ms (13474 to 14069) | 784 to 829 ms, 69 to 80 ms |
| the plate rotated about its own edge | 12667 ms (12549 to 13420); 12604 | 13797 ms (13405 to 14439) | 13592 ms (13293 to 13981) | 722 to 819 ms, 74 to 81 ms |
| an axis on the plate's edge, then a hole | 3763 ms (3737 to 3923); 3956 | 4611 ms (4467 to 4797) | 4023 ms (3981 to 4165) | 721 to 764 ms, 68 to 79 ms |
| a Rotate about the plate's edge, then a hole | 8532 ms (8225 to 8689); 8572 | 9648 ms (8946 to 10690) | 9016 ms (8748 to 9404) | 681 to 905 ms, 63 to 72 ms |

Medians of five runs (the range in brackets). The parts column and the first column's first medians were measured alternately in
one session; the whole-table column of the last four rows in an earlier one, alternated with the version before (its medians given
second in the first column), and that of the `reference` rows in the measurement made when the whole table was introduced (the
version before then: 8873 and 16828 ms). In both sessions every phase of the evaluation but `names` (finding named
references) takes as long as on the version before; the remaining differences of the totals are within the spread of the rebuilds
themselves (the plate's Booleans), which also moved the version before's own medians by up to 1 s between sessions.

## Stage 2: the other references

Done (first group, *Face references (stage 2)* above, Shell and Thread, the face edits, patterns and Mirror, and Move, Align and
construction references):

| Reference | Files | Done |
| --- | --- | --- |
| Sketch on a face, face Extrude, Hole on a face, Extrude From / To Object face, construction plane on a face | `face-names.js`, `face-names-kernel.js`, `kernel.js` (`refreshNamedFaces`, `meshBodies`, `faceExtrusionTool`), `editor.js`, `primitive-ui.js` (`supportFromPick`), `move-ui.js` (`flatFaceEntry`), `construction-ui.js` (the Construct picks), `construction-tool.js`, `face-reference.js`, `extrude-options.js` (`faceObject`) | a face name on each reference; found by name before the step is built and the step's stored values brought up to date (so `findFlatFace`, `objectFace` and the pure resolver find the face from them unchanged); face Extrude's side faces named after the source face's neighbours, by the name the neighbour had from its own creating step (stable when a later step merges a name into it) |
| Shell | `shell.js` (`shellFaceReference`), `shell-kernel.js` (`shellBodies`, `shellNames`), `face-names.js` (`namedReferences`, `shellNameUsable`) | the removed faces' names stored beside index, centre and plane; found by name first and the stored values brought up to date; the result's faces named (kept faces keep their names, `inner:` / `outer:` walls, `rim:` faces), so faces and edges picked on a shelled body follow upstream edits |
| Thread | `thread.js` (`threadFaceReference`), `thread-ui.js`, `thread-kernel.js` (`threadBodies`, `resizeBlank`), `face-names.js` | the cylinder face's name stored beside body and centre; found by name first and the stored values brought up to date; a modeled thread keeps the names of the faces it does not replace |
| Earlier view | `topology-names.js` (`publicNames`, `earlierNames`, `newOnly`, `besideNames`, `edgeNames`), `face-names.js` (`faceNameIndex`) | names that reach faces only through Shell or Thread, or a side named otherwise than before, are kept apart so edge names and face names stored before are read exactly as they were given |
| Face edits: Press Pull, Offset Face, Move Face (one body or several), Draft, Delete Face, Replace Face, Split Face | `face-names.js` (`namedReferences`), `face-ops.js` (validation), `modify-session.js` / `modify-ui.js` (`toolOfFace`, `pullNameOfFace`), `move-ui.js` (`faceEditPick`), `face-ops-kernel.js`, `face-ops-names-kernel.js`, `kernel.js` (`editFace`), `topology-names.js` (`faceEditName`), `face-sample-kernel.js` | the names of every face a step was picked on (the faces changed, a Draft's pull direction, a Replace Face target, a Split Face tool face) stored beside today's references; found by name before the step is built and the stored values brought up to date; the result's faces named through the splitter, Boolean and draft builders' history and a bounded exact match through the merge of one surface's faces, with new `wall:`, `front:` and `back:` faces, so references picked on a face-edited body follow upstream edits |

| Move / Align / Rotate references, construction axes, points and planes on a body's edge, vertex or face | `move-refs.js` (validation of `name`, `meets`, `straight`), `move-pick.js` (`namedRef`, `otherEdgeAt`, `snapshotName`; `pickReference` `named`), `align-ui.js`, `move-ui.js` (Move picks), `construction-ui.js` (the Construct picks), `construct-scene.js`, `construction-tool.js` (`refNames`), `construction.js` / `construction-axes.js` (validation of `refNames`), `face-names.js` (`namedReferences` `kind: 'item'`, `snapshotOf`, `faceSlotOf`, `slotPath`, `validRefNames`), `reference-names-kernel.js` (`namedItem`), `topology-names.js` (`edgeByName`, `facesNamed`, `facePairsNamed`, `namedInView`, `exactlyNamed`), `edge-table-kernel.js` (`tablePart`), `face-names-kernel.js` (`refreshStep` `namedItem`, `faceFacts`, `faceNamesInView`), `kernel.js` (`edgeTableOf` `only`) | a pick on a named edge, vertex or face stores its name beside the index, count and `at` (a vertex: its edge's and another edge's ending there) or beside a construction step's fixed snapshot or an axis's or point's plane slot (`refNames`); found by it first on the reference's body and the stored index, count and `at`, the snapshot or the plane brought up to date; an item gone or no longer of the kind the reference needs refused; on a body with names, a name not found (or an item that lost it, or a lookup that fails) is taken only where it is still exactly as stored; an axis's or point's face names stored by the version before (`faceNames`) stay unread, as there |
| Pattern (Bodies, Features, Combined; Rectangular, Circular, path), Mirror (bodies, features) | `topology-names.js` (`instanceNames`, `instanceMarked`, `INSTANCE_ONLY`, `mainSets`, `mainEdgeNames`, `derivedView`, `viewOf`), `kernel.js` (`patternBodies`, `applyRepeatedTool`, `combinedPatternBodies`, `featurePatternTools`, `mirrorBodies`, `mirrorFeatures`, `namedLine`, `meshBodies`), `face-names.js` (`namedReferences`, `fullNamesVersion`), `face-names-kernel.js` (`refreshStep`), `axis-pick.js` (`patternAxisReference`), `pattern.js`, `pattern-ui.js`, `shell-kernel.js`, `face-ops-names-kernel.js`, `brep-transfer.js`, `project.js` (version 23) | every copy's faces named under its instance (`<step>#<key>:`), fused copies' names handed to the merged faces, a Combined result named through its one Boolean; all of them kept out of version 22's names (`INSTANCE_ONLY`), with `full: 23` on a pick that differs from version 22's; a pattern's axis and direction picked on a face or an edge store its name, found by it first and brought up to date; a Mirror's plane picked on a face found by its name |

Left for patterns and Mirror: a path's body edges store no name (they keep their exact coordinates); a Hole's, a Revolve's, a Sweep's,
a Loft's and a Pipe's tools are unnamed in their own steps, so their instances are too; an Intersect repeated by a Features pattern
on its target alone (a Combine Intersect) leaves its result unnamed, as before; a pattern's reference whose body id is gone (joined
into another body) is left to today's guard; Move, Align, Rotate and construction axes and points (the same LineRef and PointRef
shapes) were the next row (done: *Move, Align and construction references* above).

Left for Move / Align / construction: a reference whose body id is gone (joined into another body) is left to today's guard (it names
its body; the index guard then reports the body gone, and a snapshot stays fixed), and a construction snapshot is not looked for on
another body; a vertex where no other named edge ends sharing just that end (an isolated corner of unnamed edges, the end of a closed edge alone, the two arcs of a split circle) stores no
name and stays on today's guard; a Move's or an Align's reference on a body without names and Joints' origins (`joint-pick.js`, the
row below) store none; Revolve's axis picked on a body keeps the pattern's shape without its name (`axis-pick.js
patternAxisReference` without `named`); Set Pivot's snapped point and a translation along a picked edge or face normal store no
reference at all (the transform only), so there is nothing to name; an edge's direction (a straight edge's start to end, a circular
edge's axis) is the edge's own, as today's resolver reads it, so an upstream edit that rebuilds the edge reversed (a reversed
extrusion) turns a Rotate about it the other way, as it does without names (a face's axis keeps its picked sense, as before);
a full circle brought up to date starts at its seam as a pick on it does, so a Point Along Path or Plane Along Path on it measures
from where the seam now is; Axis Perpendicular at Point keeps its stored point in its face's plane coordinates, so it follows the face
along its normal and its tilt but not a slide of the face within its plane (a face moved or resized sideways leaves the axis where it
was, which may then be off the face); the timeline does not count a construction step's named body as a dependency (its snapshot
never did).

Left for Shell and Thread: a Shell picked on a body whose faces have no names (a step not converted yet made it last) resolves as
before; Shell names are given only where a face lies on a kept face, a removed face's surface or at the thickness from the kept faces
(a face of a fallback that is none of these, if any, is unnamed); a removed face is not looked for on another body once the Shell's
body id is gone (the Shell names one body, so today's guard decides); a hole's tapped thread (`holeBodies`) still finds its wall by
centre, as it is placed by the Hole itself; the groove faces of a modeled thread are unnamed.

Left for this group: Revolve, Sweep and Loft face objects store the name (`faceObject`) but do not resolve it yet; a face picked on
a body an unconverted step made last has no name and resolves as before (the rows below).

Left for the face edits: a Split Face or Replace Face plane tool picked on a face is not possible in the interface (a face is always
picked as a face tool), so a plane tool stores no name; a Split Face by sketch curves gives its pieces no side name (only the face's
names, told apart by their order); Scale and Remove change whole bodies (Scale is unconverted: a scaled body is unnamed); a face a
step's builder history does not reach and the merge's point match cannot place (none seen in the tests) stays unnamed; a face-level
Modify step whose body id is gone (joined into another body) is not looked for on that body (the step names its body, so today's guard
reports it; a Press Pull, as a face Extrude, is found on the body its body went into).

Each of these still references topology by coordinates, centres or list indices and should move to names, in this order of user
impact. The pattern for each: store the face (or edge) name beside today's reference, resolve name first and today's guard second.

| Reference | Files | Today | Needs |
| --- | --- | --- | --- |
| Inspect, Section Analysis, Surface / Solid analysis | `inspect-kernel.js`, `analysis-geometry.js`, `solid-analysis.js`, `docs/SURFACE_ANALYSIS.md`, `docs/SOLID_ANALYSIS.md` | the whole source revision (stale on any edit) | face / edge names, so a reference survives an edit that keeps the face |
| Assemble joint origins on faces / edges | `joint-pick.js`, `joint-kernel.js` | geometry snapshot | names |
| Primitives not named yet (Sphere, Torus, Coil), Revolve, Sweep, Loft, Pipe tools, Combine, Split, two-size (elliptical) fillets and fillets rebuilt by `round-ends.js` | `create-kernel.js`, `form-kernel.js`, `kernel.js` (`combineResult`, `ellipticRound`), `split-kernel.js`, `round-ends.js` | their bodies are unnamed after the step | role names for their faces; history through their builders |
