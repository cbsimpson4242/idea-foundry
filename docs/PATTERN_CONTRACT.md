# Solid pattern backend contract

A pattern is one timeline edit; `resolveFeatures` preserves its record and the kernel resolves all references against its exact input state. No display meshes are copied to make geometry: every copy is an exact transformed solid. A Bodies-pattern copy is drawn with its source's display record (tessellation, volume, face and edge records) carried through the copy's rigid transform (`sourceDisplay` / `instanceDisplay` in `src/kernel.js`, `transformedDisplay` in `src/moved-display.js`), for any exact solid source: a body with no `kind` or a `kind:'solid'` body (imported STEP / BRep solids, linked and library parts, fasteners, converted meshes). Surface and mesh bodies cannot be patterned. Mirror tessellates its copies.

```js
{ id:'p', type:'pattern', kind:'rectangular'|'circular'|'path',
  objectType:'bodies'|'features'|'components', objects:['body-or-feature-or-component-id'],
  bodies:['body-id'], // Components only: the bodies its components own at the step
  compute:'identical', suppressed:[],
  booleans:'combined', // optional, Features only: see "Combined Booleans" below
  // rectangular:
  directions:[{reference:{origin:'X'},count:3,spacing:20}], // 1 or 2 directions
  // circular:
  axis:{origin:'Z'}, count:6, angle:360,
  // path:
  path:[{sketch:'s',entity:'line-id'}], count:4, spacing:10,
  startOffset:0, reverse:false, orientation:'identical'|'path'
}
```

**Components** (`src/component-pattern.js`, docs/INSTANCES.md A2): `objects` are component ids (metadata, never read by the engine
or the timeline's reference graph) and `bodies` the bodies they own at the step. Each non-seed, unsuppressed instance places every
body again as an *instance* (`src/instance-kernel.js`), id `pattern-id:instance-key:body-id`, placement the instance's rigid transform
(`patternPlacement`), faces named `<pattern id>#<key>:<name>`; it is reported in `mesh.instances` with its `key` and follows every
later edit of its definition body. A body that is itself an instance places its definition from where it is. Mesh bodies and more
than 1000 instance bodies are refused; `booleans` is refused. The step's components (`<pattern>:<key>:<component>`) are committed in
the same Undo step by the panel (`componentPatternMetadata`). Project file version 26.

Counts include the original seed (index zero), bounded to 100 total lattice positions and 256 selected objects, with a second limit of 1000 generated solid/tool applications per pattern. Exact geometrically coincident copied solids are refused (overlap without full coincidence is allowed). Rectangular instance keys are `i,j` (one-direction uses j=0); circular/path keys are `i`. Seed keys `0,0` / `0` cannot be suppressed. Suppression omits instances without renumbering others. Body copy IDs are `pattern-id:instance-key:seed-body-id`, collision checked. Circular full turns use angle/count; partial sweeps use angle/(count-1). Rectangular spacing is signed mm. Angles are signed degrees. Path spacing is positive arc length in mm; startOffset is nonnegative distance from the directed start. Seed remains unchanged; copy displacement is path(startOffset+i*spacing)-path(startOffset). Path-following orientation rotates about the start sample using the minimal tangent-aligning rotation, then translates; corners use the outgoing tangent. Reverse reverses chain order and each curve. Closed paths may wrap once but repeated seam instances are refused. Only `compute:'identical'` (or omitted) is supported; optimized/adjust modes are explicitly rejected.

References:
- `{origin:'X'|'Y'|'Z'}` world axes, origin at world zero.
- `{vector:[x,y,z],point:[x,y,z]}` explicit fixed world direction/axis (point defaults to zero).
- `{sketch:'id',entity:'id'}` associative sketch line direction or circle/arc centerline, resolved on its evaluated plane, including tilted planes.
- `{body:'id',edge:{a:[...],m:[...],b:[...]}}` exact selected edge using existing round-edge selector coordinates. Straight edges supply directions; circular edges supply rotation axes. Paths accept straight/circular body edges.
- `{body:'id',face:{center:[x,y,z]}}` unique cylindrical face by geometric center; its analytic centerline supplies the axis.
- A parametric topology axis, the `LineRef` of `src/move-refs.js`: `{kind:'face-axis',body,face,n,at:{point,dir}}` (the axis of a cylindrical, conical or toroidal face, through the point of the axis nearest the face centre), `{kind:'edge',body,edge,n,at:{point,dir}}` (a straight edge's line, or a circular/arc edge's axis through its centre), `{kind:'axis',axis:'x'|'y'|'z'}` and `{kind:'construction-axis',construction,at}`. `face`/`edge` index the body's exact OCCT face/edge list at the pattern's step, `n` is the list's length and `at` the line when picked: the entity at the index is used when it is still there or the count is unchanged (an upstream resize or move carried it), otherwise the reference has gone (a repairable step error). Resolved by `resolveRefGeometry` in `src/move-kernel.js`, the same resolver as Move's Rotate axis, Revolve's axis and joint axes. Directions accept straight edges only. The UI stores a picked face or edge as the older shape extended with that guarded topology, `{body,face:{center,index,n,axis:{point,dir}}}` / `{body,edge:{a,m,b,index,n,axis:{point,dir}}}` (`asLineReference` in `src/pattern.js` turns it into the LineRef the resolver uses); without `index` the shapes keep their older exact-geometry meaning, so existing files rebuild identically and an older app reads a new file by its centre/coordinates (same result until the body moves, then a repairable refusal). Origin and construction axes keep `{origin}` / `{construction}`. Revolve's axis takes the same shapes. A Pattern's pick also stores the face's or edge's persistent name in it, `face.name` / `edge.name` (`patternAxisReference(ref, hover, { named: true })`, docs/TOPOLOGY_NAMING.md): before the step is built the kernel finds the face or edge by that name on the reference's body and brings `index`, `n`, `axis` and `center` (or `a`, `m`, `b`) up to date (`face-names.js namedReferences`, `kernel.js namedLine`; reported in `mesh.faceRefresh` like every brought-up-to-date reference), so the index guard then finds it even where an upstream edit changed the body's topology and moved it; a name not found on a body without names in its view leaves the reference to that guard; on a body that has names it takes Move's strict rule: the face or edge at the stored index only where it is still exactly as stored, unambiguous and not named as another one, else the repairable error (`kernel.js lineStillStored`), never whatever the index now gives. Validation checks a stored name (`validFaceName` / `validEdgeName`); no released version reads or checks it there, so it needs no file version. A path's body edges store no name.

Path is an explicitly ordered, connected, unbranched array of sketch line/arc/circle and/or body-edge references. Each segment may set `reversed:true`. Curves are exact analytic geometry; line and circular arc distances are analytic, not tessellation distances. Missing/ambiguous/nonanalytic references and disconnected chains fail visibly instead of choosing a nearest replacement.

Feature object selection uses earlier timeline IDs. Supported geometry operations are primitive New/Join/Cut, flat-face and sketch-profile extrusions, Combine Join/Cut/Intersect, and round/face edits. Extrusions and Booleans replay transformed exact operation tools, including cut tools, on existing bodies; they do not duplicate the resulting stock. Round/face edits in Identical mode replay their exact OCCT added/removed material deltas (not a fresh radius or face-target solve per instance). Combine tools are fused as one operation, allowing late bridging tools. Grouped Move features carry selected operation tools with their affected bodies. Move alone, sketch/plane features as solid objects, and nested pattern-feature selection are rejected explicitly. Intersect replays intersection against the union of the transformed tools, preserving the original target identity and refusing an empty final result atomically. Original selected operations remain in place; each nonseed transform replays selected operations in timeline order. New-body operation results receive the stable pattern instance namespace. Non-new operations preserve normal target IDs and fail when they affect no material / cannot join. Pattern instances do not add UI feature records.

## UI adapter API (concrete exports)

`src/pattern.js` exports `isPattern`, `validatePattern`, `patternEqual`, `describePattern`, `patternKeys(feature)`, `patternInstanceId(featureOrId,key,seedId)`, `transformPatternPoint(transform,worldPoint)`, and `patternTransforms(feature,context)`.

`src/pattern-references.js` exports plain-descriptor constructors:
```js
originPatternReference('X')
vectorPatternReference([1,0,0], [0,0,0])
sketchPatternReference('sketch-id', 'entity-id')
edgePatternReference(meshEdgeRecord) // {body,a,m,b,...} from existing mesh.edges
cylindricalPatternReference('body-id', [worldCenterX,worldCenterY,worldCenterZ])
```
References may have `reversed:true`. The exact resolver `createPatternReferenceResolver(resolvedPrefix,exactBodies)` is kernel-only (it requires BRep shapes); always dispose it. `patternTransforms` takes `{axis(reference,mode),path(references,reverse)}` supplied by that resolver. Each instance descriptor is `{key,seed,suppressed,translation:[x,y,z],rotation:{degrees,axis:[x,y,z],point:[x,y,z]},anchor:[x,y,z],point:[x,y,z],tangent:null|[x,y,z]}`. Apply rotation around rotation.point first, then translation. `anchor` is the rotation axis point / directed path start sample / world zero for rectangular; `point` is its transformed position. UI may apply `transformPatternPoint` to its source-body center to place suppression labels.

Mesh face records also expose their exact OCCT `center` as a world tuple, their `index` and `faceCount`, and the surface `axis`. The UI picks axes through `src/axis-pick.js` (`pickAxisCandidate`, built on `pickReference` of `src/move-pick.js`): a face record gives `faceAxisRef(mesh, face)`, a selection edge record `edgeLineRef(edge)`, both from the model before the pattern's step (`viewport.pickInputFace`), never from a clicked wall point or tessellation bounds. `cylindricalPatternReference` remains for code that builds the older centre shape.

Feature picks (Object Type = Features) ask the modeling worker which step made a face: `kernel.faceFeature(features, query)` (`src/kernel-client.js`; worker message `kind:'face-feature'`; evaluator method `faceFeature` in `src/kernel.js`). `features` is the resolved document before the pattern (the model the input mesh shows). `query` is `{ body, face, n, center }` (a face record of that mesh: its exact face index, the body's face count and its exact centre, which must agree; a face whose index moved is found again by its centre) or `{ feature }`, or `{ op:'prepare' }` to build the answers ahead. The answer is `{ feature, faces:[{body,index}] }` (the step that made the face and every face it made) or `{ reason:'several'|'none'|'stale', features:[ids] }` (`several` names the steps whose shapes hold part of the face). It is read-only: no checkpoint or preview cache changes; the evaluator keeps the last asked document's records until another is asked or it is disposed. Display mesh face records are unchanged (`ref` still describes flat primitive faces for placement only).

**Names of the results** (docs/TOPOLOGY_NAMING.md, *Propagation*). Every face a pattern or a Mirror makes is named: a copy's faces carry its source face's names behind its instance, `<pattern id>#<key>:<name>` (the instance key above: `i,j` or `i`; a Mirror's image `1`), keeping every copy or instance prefix the source's name already has (a copy of a body holding copies: `m1#1:p1#1,0:b2:+n`), so no two faces of a copy carry the same names. A Bodies copy's names are carried through its rigid transform with no face read (the copy's display record still comes from the source's, `sourceDisplay` / `instanceDisplay`); a Features instance's tool carries the names its step gave its own tool (`featurePatternTools`, each record shape's `toolNames`, plain data a geometry-cache entry keeps with the shape), and its Boolean with the body hands them to the faces it makes or merges, as a Join's tool does; a Combined pattern names its one Boolean through its history. Since the instance key is the instance's own, a change of the count, the spacing or an upstream edit renames no instance that remains, and a suppressed instance shifts no other's names. These names are none of the names version 22 gave (it left copies unnamed and a combined body unnamed): a pick on them stores its name marked `full: 23` (project file version 23).

Successful pattern mesh output additionally carries `patterns:[{id,instances:[...]}]` including seed and suppressed layout entries; body IDs and ordinary mesh fields are unchanged. Prefer that authoritative preview layout for handles and suppression.

### Distribution controls

Top-level `mode:'spacing'|'extent'` defaults to spacing. Each rectangular direction can override it with its own `mode`. For extent, spacing fields carry overall distance and the engine divides by count-1. `distribution:'one-direction'|'symmetric'` defaults to one-direction. Each rectangular direction may override it with `directions[i].distribution` using the same two values; omitted direction values retain the top-level fallback (and then one-direction). Invalid overrides fail validation. Distance mode and direction distribution are independent; mixed one-direction/symmetric, signed distances and per-direction extent are supported. The current legacy symmetric layout uses stable seed-first signed slots `0,+1,-1,+2,-2,...` with the same step. Thus the total extent spans count-1 steps; even counts have one extra positive-side slot. Circular full/partial is inferred from `abs(angle)===360`, and `distribution:'symmetric'` works for both. Path supports `startPercent:0..100` instead of `startOffset` (do not set both), plus the same extent/symmetric controls; an open symmetric path must have enough room on both sides of the chosen start.

Patterns are associative to upstream parameters and input geometry. Fresh and cached evaluators must agree. Failure must leave the accepted evaluator checkpoint unchanged. Copied bodies are exact OCCT solids and participate in existing Move, Combine, face Extrude and round paths. Sketch-pattern backend/API is separate; document sketch equality includes optional `patterns` so pattern-only sketch changes are retained.

## Combined Booleans (Features)

Without `booleans`, each instance of a Features pattern is applied with its own Boolean, in order, so a body that many instances
change is cut (or joined) again and again while it gains faces: a belt pulley with 100 grooves took 39 s that way. With
`booleans:'combined'` each body is cut or joined once with every instance that changes it (`combinedPatternBodies` in
`src/kernel.js`). The solid is the same (the same bodies and ids, volume, area, faces and edges), but OpenCascade numbers the
faces and edges of one Boolean's result differently from those of many. (The faces carry the same public names either way: each instance's
names through the one Boolean's history as through each of many; see *Names of the results* above. The marks kept inside the kernel
differ: version 22 left a Combined result unnamed, so every name of it is one version 22 did not give, and a pick on any of its faces
stores its name marked `full: 23`, where one Boolean each leaves the body's own faces with the names version 22 gives them.) Face and edge references (face Extrude and edits, Shell,
face steps, joints, pattern axes) and face appearances name faces by index, guarded by their centre or the body's face count, so
switching an existing step would leave references made after it pointing at other faces or refused. That is why the choice is
stored on the step and never made for it silently: a step without it (every existing one) keeps one Boolean per instance, and the
Pattern panel's Booleans row (Features only) switches it. A new Features pattern starts at Combined (`NEW_PATTERN_BOOLEANS` in
`src/pattern-speedup.js`): nothing after it can refer to its faces yet, and the combined path gives the one-by-one solid or falls
back to it (below). A file using it is version 15, which an older app refuses to open, so Combined is stored only where it applies:
the row offers it only for a pattern whose selected steps are all Cut or all Join (`combinesBooleans`; a Hole without a thread is
a Cut), and a pattern of any other step (a Fillet, a new body, mixed Cut and Join) stores no choice and keeps the file version it
had. For the default the panel also follows the kernel's verdict on the shown preview (`mesh.patternBooleans`, the same reasons as
`patternBooleanReport`): when the kernel falls back for that candidate (instances that touch, say), the new step stores One per
instance, until its objects change. A choice made in the row, or an existing step's, is kept as it is. (OK pressed before the first
preview has answered still stores the default.)

The combined result is used only when it provably equals the one-by-one result apart from that numbering. Otherwise the step
falls back to one Boolean per instance and gives exactly its usual result or error: when the selected operations are not all Cut
or all Join, an instance carries a thread, two instances' tools touch or overlap (within 1e-4 mm), an instance removes no material
(or less than 1e-7 of a body's volume while not clearly none) or touches other than exactly one body to join, a changed body
would split or vanish, or the combined body is not a valid solid with the volume its instances remove or add (1e-6). Every check
uses non-destructive Booleans, so a fallback starts from the step's untouched input. `setPatternBooleans` (tests, benchmarks)
overrides the step's choice; `patternBooleanReport` says what each combined pattern did.

### Speeding up existing patterns

*Speed Up Pattern* (`src/pattern-speedup*.js`) switches an existing step only after proving the switch changes nothing. It is
offered for an active, unsuppressed Features pattern without `booleans` whose selected steps are all Cut or all Join (a Hole without
a thread counts as Cut): on the step's timeline menu, and for every such step from Modify ▸ *Speed Up Patterns* (so the command
palette). For each step, in timeline order, the editor resolves the whole document (every step, whatever the marker, with its
expressions applied) and a candidate with that step, and every step already accepted in this run, combined, and asks the modeling
worker (`kernel.patternSpeedup(baseline, candidate, { patterns, appearances })`, worker message `kind:'pattern-speedup'`, evaluator
method `patternSpeedup`). The worker builds the baseline (the cached result when it is the accepted document) and replays the
candidate from a checkpoint before the step, so the step is rebuilt and reports what it did, and compares the two on their exact
OCCT bodies (`src/pattern-speedup-kernel.js`), never on a display mesh:

- the step really combined (`patternBooleanReport` says `combined`; a step that falls back gains nothing and is left as it is);
- every step that builds now still builds: a step that fails in the candidate refuses the change, naming that step (a step after
  the marker that already fails in the document is left out of both builds, as a rebuild leaves it out);
- the same bodies: count, ids and order, kind, validity (`BRepCheck_Analyzer`), volume and surface area (relative 1e-6), exact
  bounding box (`BRepBndLib::AddOptimal` without triangulation) and centre of mass (1e-6 of the body's diagonal), face and edge
  counts, and the same faces as a set (surface type, exact centre and area of each face, whatever their numbers). A later reference
  guarded only by a count (a picked edge or face axis, a face appearance) that would quietly name another entity changes a body
  here and is refused;
- the same sketch projections, joint and Boundary Fill reports (numbers within relative 1e-7);
- no face appearance (`metadata.appearance.faces`, resolved as `faceAppearanceMap` resolves it) would land on another face.

A candidate that passes is retained by the worker as a result checkpoint, so the commit replays nothing. The steps that pass are
committed together with `editor.replaceDocument` (one Undo step, marker kept); the others are left as they are and named, with the
first difference, in the summary. Nothing is committed if the document changed while it was checked.

A check runs two builds in the modeling worker, and the user's own edits wait behind it, so it can be cancelled: the note's
**Cancel**, or Esc while no command is open, aborts the check's `signal`. The kernel client abandons that request alone (the
worker's own cancellation: its reply is dropped, the worker is kept, and if an edit is waiting behind it and it is still running
after the grace period, the worker is replaced and the edit moves to the new one); `cancel()` from an editor session never touches
it. Nothing is committed, not even a step that already passed. A check is never started over on a fresh engine without the user
knowing: when the worker is replaced or restarted while a check runs (a crash, Stop, Restart geometry engine, or a grace-period
replacement), the client rejects it (`replaced`, `crashed` or `cancelled`) instead of sending it again, and between two steps' checks
the session compares the engine (`kernel.engine`) with the one that answered last; either way the run ends with a short note
(nothing changed; run it again to check from the start). Once the steps that pass are being committed, the commit is the editor's
own operation: Cancel goes, and Esc or Stop stops it as any.

A slow pattern is noticed while opening or rebuilding: the editor's progress updates (`{ phase: 'step', featureId }`, one per
replayed step) time each step (`createStepTimer`); when the operation ends, an offered step that took `SLOW_PATTERN_MS` (3 s) or more
gives one quiet hint offering the command, at most once per document per session (a document is a new or opened one: the state its
history starts from). A step restored from the geometry cache is not replayed, so it gives none.

Independently of that choice, a Cut, Join or Intersect skips the Boolean for a body whose bounding box is apart from the tool's
(nothing can change there), and the pieces a cut leaves keep their body's box, so a pattern measures each body once. That alone
halved the time to open a large assembly, with every body and face exactly as before.

## Deliberate limits

- Only Identical compute; no Optimized or Adjust (combined Booleans give Identical results; they are not Fusion's Optimized). Dress-ups use their exact material delta, not a per-instance target solve.
- Curved paths are analytic circular arcs/circles only; no splines, ellipses, helixes or surface-following frames. Path-following is minimal start-tangent alignment, not a transported Frenet frame.
- The older body edge/cylindrical-face selectors (`{body,edge:{a,m,b}}`, `{body,face:{center}}`) are exact geometric references, not invented persistent OCCT topology IDs. If upstream changes destroy their selected coordinates/center or make them ambiguous, selection must be repaired; the backend refuses instead of drifting to a nearby edge. New picks store the guarded topology LineRefs above with the face's or edge's persistent name, which follow resizes, moves and topology changes (a name not found falls back to the index guard only on a body without names; on one with names, to the exact-as-stored rule above). Path body edges keep their exact coordinates and no name. Symbolic sketch/entity references update with the stored solved sketch geometry and plane.
- A later Move carrying only some of the bodies changed by a selected operation is ambiguous and refused. Move alone has no material operation to repeat. Pattern-of-pattern is available through body selection; selecting a pattern feature as an operation is not supported.
- Feature-tool capture reconstructs the complete prefix when needed for correctness, including cached starts; no new feature-pattern latency claim is made.
- The core implementation is not UI/browser interaction qualification, persistence or export.

## Independent backend review notes

- Reversal now operates on the connected, orientation-reconciled path, so a native backward edge does not disconnect an otherwise valid reversed chain.
- Target-scoped feature patterns use actual Boolean body lineage, never a textual body-ID prefix. Split body IDs are allocated against all active bodies, including bodies outside the operation scope. Downstream rigid edits retain that lineage; body copies start their own identity.
- The current solid symmetric layout and sketch symmetric quantity/extent conventions differ. This review **does not establish Fusion parity** for either convention: solid even quantities are visibly unbalanced (`count:4` gives `0,+1,-1,+2`); sketches count each side including the seed and extend to each extreme. No speculative quantity migration was made. The unresolved acceptance gate is listed under "Open numerical equivalence gate" in `PATTERNS.md`.
