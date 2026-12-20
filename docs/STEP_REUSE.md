# Step reuse: rebuild only what an edit affects

`src/step-reuse.js`, used by `createDocumentEvaluator` in `src/kernel.js`.

## The problem

The evaluator keeps checkpoints of the body list after some steps (kernel.js, Checkpoints). A checkpoint is a prefix: it is
found by the keys of every step before it. Editing, suppressing, deleting or previewing step 5 of 300 therefore replays steps
5 to 300, although in a typical document (many parts, each built by a few steps) most of those steps work on other bodies and
would give exactly what they gave before.

## What it does

Every step a replay runs is recorded: what it read and what it made. A later replay that reaches the same step with the same
inputs takes the recorded result instead of running OCCT. The replay still walks every step in order; a reused step costs a few
map lookups and new handles on shapes the recording holds. The result is exactly what running the step gives, because a step
is a deterministic function of what it reads. The whole difficulty is knowing what it reads, and the rule is: a step is reused
only when it is shown to read nothing that changed. Anything that cannot be shown replays.

## Accepting a settled preview

On Apply the editor offers the last settled display to the worker by number. The client owns the transferred
buffers. The evaluator checks the final recipe as usual, including stricter checks for edited rounds, then
compares the complete ordered checkpoint keys, session and preview number. A match lets it pin the exact
accepted bodies for Inspect and Export and acknowledge the existing display without assembling or sending
a second copy of its arrays and face records. Only that next evaluation can use the number.

Inference, refreshed face references and provisional displays carried through a Move require a full display.
The client discards preview-only pattern verdicts and replaces preview timing with the final evaluation's timing.
If a worker restarts, it has no matching checkpoint and builds the display normally. The interaction benchmark
records this path as `reusedDisplay` and measures how long the reply takes to reach the editor.

## What a step reads

- **Its own resolved feature**: its step key (kernel.js `stepKey`), the same key checkpoints use.
- **Bodies.** A body record is never changed once made: a step that changes a body makes a new record. So a body's state is
  named by a token held for the record object (a `WeakMap`). A checkpoint's copy of a record (new handles on the same shapes)
  carries the token (`carryToken`); anything else, such as a body read from the geometry cache, gets a new token that no
  recording holds. A step reads a body fully when
  - its feature names the body (any string in the feature equal to the body's id), or
  - the step reads every body (scope `all`), or
  - the step is a `box` step and its Boolean actually reached the body (below), or
  - the step consumed the body (did not hand it back), or a body it made carries the body's id in its lineage.

  Nor may a step change a body's shape. OpenCascade's Booleans (replicad's and `namedBoolean`, in their default destructive
  mode) may raise the tolerance of their arguments' edges and vertices in place: a face Extrude's tool shares its source face's
  edges, a Join, Cut or Intersect fuses or cuts every body it reaches, a Shell cuts its walls out of its body and a modeled
  Thread cuts the body's own shape. Checkpoints and recordings hold the bodies a step was given, so an evaluation that resumes
  there would start from a body changed by a step that may since have been edited or deleted, and its next Boolean can come
  out differently from a fresh rebuild (found by the randomized run: a face Extrude joined after one that was deleted gave the
  same solid with its faces' triangles in another order). So Join, Cut, Intersect (`join`, `cut`, `intersectBodies`: what
  primitives, Extrudes, Revolve / Sweep / Loft, Holes, Mirror, Rib and Features patterns do with their tools), face Extrude
  (an Extrude of sketch profiles and faces together included: its faces' and its profiles' tools are both built inside the call,
  on the copies), Shell and modeled Thread work on independent copies of the bodies they may change (kernel.js `onCopies`: the same topology
  in the same order, the face names carried over), and a body passed through is handed back as it was (its copy freed). Their
  Booleans run on the copies in the same order, so the result is the solid the bodies give; it differs from what earlier
  versions built only where a Boolean that left a body in place (a Join test that found no contact, a Cut that removed nothing)
  used to raise that body's tolerances, at the level of rounding (a face centre in its last digits, the order of a face's
  triangles). A cosmetic thread makes no Boolean, and a tapped Hole threads the bore its own cut just made. Combine, Rib's
  trim, the extents of Extrude, Revolve, Sweep and Loft that run to a body, and Features patterns' own intersect still do
  their own Booleans on the bodies they are given, and a step's tool is not copied (a tool that shares edges with a held body,
  such as a Features pattern's tool cut from one, is not covered).

  A copy is used as it is only by the Booleans of the call that made it (a face Extrude's Join, the Join of each tool of a
  mixed Extrude and its merged Cut or Intersect). The bodies a step makes from
  copies are copied again by its next Boolean: every instance of a Features pattern that is applied instance by instance,
  every tool of a multi-profile Join. Measured on a 400 × 60 × 5 plate with a Features pattern of 100 instances in a row
  (Node, one core, the median of four builds, against main before this change): copying is 97 ms of a 4.8 s build of
  separate Ø2 holes and 157 ms of a 9.3 s build of overlapping Ø4 holes (9.5 s on main, within the spread between runs),
  and 100 overlapping Ø4 bosses joined to the plate build in 13.0 s instead of 28.4 s. Skipping the copies of shapes the step
  made itself (copied once per step instead of once per instance) gave the same results but took the bosses back to 28.8 s, so
  the copies stay.
- **The body list's skeleton**: every body's id, kind, whether it has a shape, its lineage and its pattern layouts, in order.
  This decides id allocation, Boolean targets found by lineage and the layouts every new body inherits. Any change of the
  skeleton before a step means the step replays.
- **History**: the resolved features before the step that its feature names, and transitively what those name; or all of them.
  A pattern also reads every Move before it (a Move carries the tools a Features pattern repeats).
- **Reports**: re-projected sketches the feature names, the pattern records (kernel.js `stepFacts`) of the steps it repeats,
  and the Booleans override.
- **Timeline order** (`order`): a Shell and a face Extrude name the faces they make after the step that made a face first in the
  timeline (topology-names.js `stableRoot`, `timelineRank`), so they read the order of the steps whose ids appear in the face names
  of the bodies they read, whether or not their feature names those steps. The key holds those ids in timeline order
  (`orderSig`), so a reorder that changes it replays the step.

### Declarations per kind of step (`stepReach`)

| Steps | Scope | Why |
| --- | --- | --- |
| Box, Cylinder, Sphere, Torus, Coil as New Body | `ids` | They read nothing but their own feature and named references. |
| The same as Join, Cut, Intersect; Extrude, profile Extrude, Revolve, Sweep, Loft, Pipe; Hole (to a depth, not tapped) | `box` | Their Boolean tests every other body by its reach box first and passes a body whose box is apart from the tool's through unchanged. A face Extrude also reads the timeline order (above). An Extrude of sketch profiles and faces together is a face Extrude here: its feature names its sketch, so the sketch (and what it is placed on) is part of the history it reads. |
| Pattern of Features or Bodies | `box`, reads Moves and the records of what it repeats | As above; bodies it leaves alone come back as new records with its layout (`patternKept`). |
| Fillet, Chamfer, Combine, Shell, Thread, Move | `ids` | They read only the bodies they name (a Shell also the timeline order, above). |
| Anything with an extent of All, Hole Through All, tapped Hole, Mirror, joints, rigid groups, Split, imports and meshes, linked parts, Scale, Rib, Web, Boundary Fill, sketches, face edits other than those above, and any kind not listed | `all` | They read every body, or reports, or were not audited: reused only when every input is the same. |
| Every step whose input holds an instance body, and the instance steps themselves (docs/INSTANCES.md) | `all` | A step that changes a definition body changes its instances too, whatever the step names. |

### Boolean reach (`box` steps)

While a `box` step runs, the kernel's `reachBox` and `apart` (and the pattern coincidence test) are watched. Each input body
ends up either *near* (its box overlapped the tool's, or the test could not be decided) and then read fully, or *far*, with the
list of tool boxes it was found apart from. A far body may change freely: the recording is reused if the far body's token is the
same, or if its new reach box is still apart from every box it was tested against, which is exactly the test the step itself
would make, so the step would again leave the body as it is.

A body a Cut's box test reached but whose material the tool misses is near: it was read, and changing it replays the Cut.

Several bodies can hold the same box: the pieces a Boolean splits a body into share their parent's reach box array, and clones
share their source's shape. The watcher therefore maps a shape (by identity and by `isSame`) and a box array to *every* input
position that holds it, and a test on a shared box counts for all of them. Two further rules keep a test the watcher cannot
attribute from being read as "apart": a test between two boxes that both belong to inputs (pieces tested against each other)
makes both near, and an input whose box was measured during the step but never appeared in a recorded test is near when the
step ends (`settle`).

A Cut gives the pieces it leaves their parent's reach box and marks them sound (`cut`, `unsoundReason`). Every new handle on a
shape keeps both marks (`cloneShape`): the bodies of a reused step, those of a resumed checkpoint (`cloneBodies`; on main they
lost them too) and those read back from the geometry cache (each kept body's record carries `shapeMarks`; `CACHE_FORMAT` 2). So
a later Cut measures and checks a piece exactly as in a full replay, and never refuses a piece a full replay cuts.

### Checks on every recording

A recording is refused (the step then simply runs every time) when the step broke its declaration:

- an input it neither named nor reached nor read came back changed or not at all;
- a step that may not write reports wrote one (only `all` steps may, and the writes are replayed with the result);
- a body a pattern passed through is not exactly what `patternKept` makes of the input;
- a pattern record the step should have written is missing;
- two inputs are the same record object or carry the same id (the watcher could not tell them apart);
- anything unexpected while analysing the recording.

## Tokens

The tokens of a step's outputs are made from the recording's key (the base key and the tokens of what it read). So a step that
runs again with the same inputs gives its outputs the same tokens, kept or not, and the steps after it are still reused. A body
a pattern passed through gets a token from the input's token, the pattern's layout and the skeleton, so it keeps its token
however the pattern's own tools changed. Tokens never repeat: they carry a per-evaluator prefix and numbers that are never
reused.

## Equivalence

`tests/step-reuse.test.js` compares the evaluator's result after each edit with a fresh `evaluateDocument` of the same features:
the whole mesh (bodies in order, ids, volumes, faces and face names, edges, display records), or the same error message. The
documents are every project fixture, generated multi-part assemblies (`tests/assembly-model.js`) and targeted cases for Cut
with no target, a body reached but whole, Combine, Move of several bodies, Mirror, Features and Bodies patterns, joints, a step
that fails after an early edit, parameters used by many steps, and the editor's edit, preview, Undo, Redo, suppress, unsuppress,
delete, reorder and marker moves. A Boolean step (face Extrude join, cut, new body and two faces; a Join that reaches another
body; a Shell; a modeled Thread; a primitive Cut and Intersect) leaves the bodies of the checkpoint it resumed from exactly as
they were, written losslessly before and after; and every copy such a step works on is freed (a face Extrude new body, a Join
that reaches a body it does not touch, a Cut that takes nothing from a body it reaches, a refused Join), counted once the
evaluator is disposed. Further cases: the pieces of a split body (a Move inserted before a later Cut that reaches
one piece, and a Fillet inserted on a piece ahead of a Bodies pattern), inserting new steps (a body, a Move carrying an unnamed
body into a later Boolean's reach), Intersect, Join and Extrude limited to listed bodies (the Objects list, by id and lineage),
tapped Holes (cosmetic and modelled, Through All), imports and linked parts (including an update of the linked part), a sketch
that projects model edges and the extrude of its profile, a Move preview and Apply with a pattern after it, and opening from
the geometry cache and then editing early steps. `tests/step-reuse-naming.test.js` does the same for steps that find faces by name
(docs/TOPOLOGY_NAMING.md) and the faces a Shell names: a Shell whose removed face is found by name after an upstream resize, warm
(after earlier evaluations recorded the steps) and cold, with a Hole and a Fillet on faces the Shell made; a Thread on a moved
cylinder, cosmetic and modelled; the same after opening from kept shapes and editing an early step; a removed face that is really
gone (the same repairable error warm and cold); and a reorder of steps whose names a Shell reads. Each result is compared with a
fresh full replay including the refresh patch the evaluation reports (`faceRefresh`). The same is done for the face edits (Press
Pull, Offset Face, Move Face, Draft, Split Face with a face tool, and a Fillet on the face-edited body): found by name after an
upstream resize, warm, cold and with reuse off; a pushed face that is really gone; and opened from kept shapes. A face edit is an
`all` step (it reads every body and the whole history): the names it resolves are on the body records it reads, and the timeline
order its new faces' names are made by (`stableRoot`) is in the history it reads, so nothing more is declared for it. The cache
format is unchanged: a kept body's record already carries its names (as a shelled body's does), and entries are kept per engine
build, so the version before's entries (whose face-edited bodies are unnamed) are never read by this one.
`tests/step-reuse-mixed.test.js` does the
same for an Extrude of sketch profiles and faces together: reused after an edit of a body it does not read, rebuilt after an edit
of its sketch, of a body in its Objects list or of the body its face is on; its face found by name on a shelled body (a rim the
Shell named) and on a threaded cylinder after upstream edits, warm and cold.

`tests/step-reuse-names.test.js` covers face references by name with reuse: a Sketch on a named face (and the Extrude of its
profile) whose reference an upstream edit brought up to date, reused on the next evaluation whether or not the reported patch
(`faceRefresh`) was stored; Holes, face Extrudes and construction planes on named faces under resizes, Moves and a rotation;
references to the faces of a Create Copy (`f3:copy#f2:end`); and a face that a later edit removes, where the repairable error
is the same with reuse on, off and in a fresh rebuild, and the document builds and reuses again once the face is back.

`tests/step-reuse-paths.test.js` reaches the paths no document takes, with a stand-in for what the kernel lends: a recording
whose analysis throws, a step that consumes an input it never read, a step that deletes a report (and the report writes a step
that reads everything may make), a reuse that fails half way (what it made so far is freed, the inputs and the recording stay),
and the reset past the interned-key bound (`internedKeys`, lowered for the test; also inside an evaluator, which stays exactly a
full replay). It also checks that a kept failure of the rebuilt document (`geometry-cache.js keptFailure`, as the worker answers
with it) never answers an evaluation with a round being edited.

`tests/step-reuse-fuzz.test.js` (`tests/step-reuse-fuzz.js`) runs seeded random sequences on generated assemblies: edits of
sizes, Move distances, pattern counts and Extrude distances; inserted Moves, Cuts and bodies; cuts that sever a block in two and
Moves of the pieces (half of them onto another part, into the reach of the Cuts after them); Moves with Create Copy, Bodies
patterns, Mirrors, Intersects, Extrudes limited to listed bodies and Fillets / Chamfers on a block's edges, all on the bodies
the current document really has; Sketches (with the Extrude of a profile), Holes and face Extrudes on named faces of a block or
of a Create Copy of one, followed by resizes of that block and Moves (with or without Create Copy, some rotating) inserted before
them; a sketch text with the Extrude of one letter, and edits of the string; Extrudes of a block's top and a sketch profile
together (with edits of that sketch); resized rounds; deletions, suppressions, reorders, Undo and Redo. Each result is compared
with a fresh rebuild; when an evaluation reports a face refresh, the patched recipe is stored (as the editor does) and compared
with a fresh rebuild again. A new or resized round is previewed or applied as being edited (`edited`), and compared with a fresh evaluator's
cold replay given the same edited set; later evaluations rebuild it without. The unit suite runs two seeds of 70 operations (in
its own file, about a minute and a half, with a time limit of five minutes a seed); `FUZZ_SEED` and `FUZZ_OPERATIONS` run one seed, and a failure prints the
command that replays it. `FUZZ=300 FUZZ_SEED=100 FUZZ_SEEDS=6 node tests/step-reuse-benchmark.js` runs the long version on a
larger model, one process per seed, prints its own replay command and writes a failing seed's documents to
`.cache/step-reuse/`.

## What still replays in full

- **A change of the body list's skeleton**: suppressing or deleting an early step that makes a body (later ids, order and
  lineage change), or an edit that changes whether a Boolean touches a body (the body's lineage changes). Every later step
  replays, as before.
- **`all` steps** run again after any change before them. Bodies they hand back as they are keep their tokens; bodies they make
  get new ones, so the steps that read those run again too.
- **The first edit after an open from kept shapes** (`src/geometry-cache.js`): nothing was recorded yet, and kept shapes hold
  only the complete document's checkpoint, so it replays once from the start, as before; from then on edits reuse. A production
  build keeps the shapes of an open whose steps took `WORTH_MS` (3 s) or more, so whether a later open of the same document
  starts like this depends on how long the earlier one took (`tests/step-reuse-browser-runner.js` checks its `?stepReuseCheck`
  preview in a browser profile of its own for that reason).
- **The step a preview infers its operation for** (`inferProfileOperation`) is never recorded.
- **A Fillet / Chamfer being edited** (`edited`, editor.js) always runs: it gets stricter checks than one rebuilt from the
  document and may be refused where a recording made without them was kept. It is recorded as usual, and that recording may
  stand in for the round once it is no longer edited: the stricter checks only refuse, never build a round another way, so a
  round that passes them is exactly what a plain replay builds. Checkpoints follow the same rule: a checkpoint remembers which
  of its steps were edited rounds built with the stricter checks (`strict`), and an evaluation with a round being edited
  resumes only from a checkpoint before that round or one that built it strictly. A retained result or kept shapes of the
  rebuilt document therefore do not skip the edited round (its refusal is not missed), while applying a previewed edit still
  resumes from the preview's result. Kept shapes never hold `strict`. A failure the geometry cache kept for the rebuilt
  document does not answer an evaluation with a round being edited either: the stricter checks may refuse an earlier round.
- **Inspect analyses** rebuild in their own worker (`analysis-client.js`) without recordings.

## Turning it off and checking it

- **Engine > Rebuild Only What Changed** (also in the command palette) turns step reuse off without rebuilding the app. The
  setting is kept in the browser (`idea-foundry.step-reuse` in local storage) and every engine of the page restarts: every
  document tab's and the hidden ones that build linked parts (a part being built then stops and can be inserted again). Each
  engine keeps the setting it started with until it restarts (`kernel-client.js`), so none keeps checkpoints or recordings of the
  other setting. With it off every evaluation replays as before step reuse (checkpoints work as they always did). Use it to check
  a suspected wrong result against a plain replay.
- Kept shapes (`geometry-cache.js`) are kept apart by the setting: an engine with reuse off has its own engine key (`plain`), so
  it never reads or writes shapes kept by engines with reuse on, and the other way round. The switch leaves the kept shapes
  in place (Restart Geometry Engine still deletes them all). Shapes shared through the project store (`geometry-share.js`) are
  indexed by the same engine key, so an entry uploaded with the other setting (or by another build) is never fetched, and an
  entry of the cache format before marks (1) is not either. The marks of a kept shape (its reach box and sound mark) are part
  of the entry, so they travel with a shared one (`tests/step-reuse-share.test.js`).
- `?stepReuse=off` (or `?stepReuse=on`) in the page address overrides the setting for that page load; tests use it.
- In development builds, `?stepReuseCheck` (or `idea-foundry.step-reuse-check` set to `on`) makes the worker, once it is idle,
  rebuild every result that reused steps with a plain `evaluateDocument` and compare the two meshes. A difference is reported to
  the console with the path of the first differing value; every check is also listed in `globalThis.__stepReuseChecks`.
  A preview carries the verdicts of its Features patterns (`patternBooleans`; a pattern resumed from a checkpoint has none):
  each one it has must be the full replay's for that pattern, and the rest of the two meshes must be the same
  (`checkAgainstReplay`). Production builds never check.
- `evaluate(features, { stepReuse: false })` turns reuse off for one evaluation; `createDocumentEvaluator({ stepReuse: false })`
  for an evaluator.

## Memory

Recordings hold new handles on shapes the steps made, shared with checkpoints and the display where they are the same shapes.
They are counted in the evaluator's retained estimate (each shape once, by hash and identity) and evicted under the same bound
(`retainedBytes`, 256 MiB by default): first recordings the latest evaluation did not use, then checkpoints as before, then any
recording, least recently used first. At most `stepCount` recordings (8192) are kept. Recordings made by previews are dropped
at the end of the next evaluation that does not use them, and all of an edit session's preview recordings when the session
ends. The bound also holds during an evaluation: the room for recordings is what the bound leaves next to the retained
checkpoints and those the evaluation has made so far (rungs, the end-prefix, the session input), measured again each time it
makes one; after each step, and after each new checkpoint, the least recently used recordings are evicted down to it. The
statistics (`retainedDetail().steps`) record the peak before each trim (`peak`), how far the recordings passed their room
(`over`: at most the step just recorded), the checkpoint bytes beside them (`held`) and the largest recording. The geometry cache
stores the complete document's checkpoint, not recordings.

Peak WebAssembly heap of a cold open (Node, the real kernel, one process each, the same document on main and on this branch;
the heap never shrinks, so its size after the open is the peak):

| Document | Bound | main | this branch | recordings (peak, at the end) |
| --- | --- | --- | --- | --- |
| 294-step benchmark assembly | 256 MiB | 286.7 MiB | 286.7 MiB | 19.4 MiB, all kept |
| same | 8 MiB (recordings exceed the room) | 286.7 MiB | 286.7 MiB | 5.8 MiB, none |
| one plate, 200 separate hole steps | 256 MiB | 412.9 MiB | 412.9 MiB | 124.8 MiB, all kept |
| one plate, 300 hole steps (recordings exceed the room) | 256 MiB | 1135.1 MiB | 1135.1 MiB | 165.2 MiB, 53.0 MiB |
| one plate, 400 hole steps (the checkpoints alone exceed it) | 256 MiB | 1079.1 MiB | 1079.1 MiB | 165.3 MiB, none |

In the 300 and 400 hole cases the room left for recordings shrinks as the evaluation makes checkpoints, and they are trimmed to
it; before that fix the branch kept 241.7 and 227.9 MiB of recordings at the end of those opens.

## Measuring

`npm run bench:step-reuse` (`tests/step-reuse-benchmark.js`) builds a generated assembly (`PARTS`, `COUNT`; default 40 parts,
two circular patterns of 90, late steps on faces of early ones: 294 steps, 44 bodies) and times a cold rebuild, an early edit
(two previews and the apply), Undo and Redo, suppress and unsuppress, an early block edit, marker moves and an edit of a
pattern's source. `REUSE=off` runs the same with step reuse turned off.

One run of each on the same host (294 steps, 42 bodies, Node, the real kernel; "ran" is the steps that ran OCCT):

| Operation | Off: ran / ms | On: ran / reused / ms |
| --- | --- | --- |
| Open (cold rebuild) | 294 / 15427 | 294 / 0 / 14114 |
| Early edit (part 1's first hole): first preview | 294 / 13631 | 7 / 287 / 396 |
| Early edit: second preview | 293 / 14866 | 7 / 286 / 410 |
| Early suppress | 293 / 15134 | 6 / 287 / 366 |
| Early block height edit: apply | 294 / 13702 | 8 / 286 / 396 |
| Marker to step 20 (from the end) | 20 / 268 | 0 / 20 / 70 |
| Edit of a pattern's source (90 instances): apply | 274 / 14153 | 2 / 272 / 5390 |
| Apply after a preview, Undo, Redo, unsuppress, marker to the end | 0 / 240 to 400 | 0 / 0 / 250 to 320 |

The pattern-source edit is the pattern's own 90 Booleans. The WebAssembly heap after the whole run was 1211 MiB without step
reuse and 496 MiB with it (fewer replays leave less garbage behind); the evaluator's retained estimate was 98.6 MiB and 39.3 MiB.
Recording costs no measurable time on a cold rebuild.
