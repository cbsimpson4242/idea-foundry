# Instances (occurrences): design proposal

Status: proposal for a decision. No code has been written for it. Section 6 lists the choices only the owner can make.

**Instance** here means what Fusion calls an occurrence: one component definition placed several times. Each placement has its
own position. Editing the definition changes every placement. The timeline holds the definition once, and the geometry is built
once and shared. Idea Foundry has none of this today. Section 1 shows why, from the code. Section 2 describes what a user would
get. Section 3 sets out three ways to build it, section 4 gives measurements, and section 5 recommends one way.

## 1. Today

### 1.1 What each thing is

| Thing | Stored in the project file | In the engine | Code |
| --- | --- | --- | --- |
| **Body** | Not stored. Bodies are made by the steps. Ids come from the step that made them: `f7`, `f7.2`, `<move>:copy:<source>`, `<pattern>:<key>:<seed>`. | One record per body in one flat list: `{ id, shape, names, display, pose, lineage, link, ... }`, with its own OCCT shape in world coordinates. | `kernel.js replayBodies`, `move-refs.js copyBodyId`, `pattern.js patternInstanceId` |
| **Component** | `metadata.assembly`: `components: [{ id, name, parent, hidden, color, grounded? }]` and `owners: [{ body, component }]`. Each body belongs to at most one component. | Nothing. The engine never reads components. Joints copy a component's body ids into the step when the joint is made. | `components.js validateAssembly`, `component-model.js`, `joint-math.js` (header: `bodies`, `bodies1`) |
| **Library item** | In the browser's IndexedDB, outside the project: the solids as serialized B-rep plus a shape descriptor. Inserting one adds an `import` step that **embeds the B-rep text** and `link: { id, version }`. | The import step deserializes its solids into new bodies `f<n>`, `f<n>.2`, ... and moves them by `transform`. | `library-geometry.js captureLocalComponent`, `library-model.js referenceFeature`, `asset-kernel.js applyAssetFeature` |
| **Linked part** (insertion) | One `import` step per insertion. It embeds the part's built solids (up to 50 MB of B-rep text per step), with `link: { kind: 'project', id, version, name }`, `bodyNames`, `partLooks` and `transform`. It also creates a new component. Get Latest adds an update step per insertion (`targets` = the bodies it replaces). | The same as a library item. The part's history never enters the host's engine. | `part-model.js` (header, `insertFeature`, `insertionsOf`, `planUpdate`), `parts-ui.js` |
| **Move with Create Copy** | A `move` step with `copy: true`. Copying a component also adds a component named "<name> (Copy)" to the metadata. | New bodies `<move>:copy:<source>`, each a **deep copy** of its source's B-rep. Face names get the prefix `<move>:copy#`. | `kernel.js moveBodies`, `topology-names.js copyNames`, docs/FEATURES.md (Create Copy) |
| **Bodies pattern** | One `pattern` step (docs/PATTERN_CONTRACT.md). | Deep copies `<pattern>:<key>:<seed>`. For a native body, a copy's display record is the source's tessellation carried through the copy's transform. A body with a `kind`, which includes every imported, library or linked-part solid, is tessellated again for each copy. Every copy still gets its own arrays. | `kernel.js patternBodies`, `transformedPatternShape`, `sourceDisplay` / `instanceDisplay` |

How placement works today: every rigid motion becomes new geometry. `kernel.js moveSteps` / `movedBody`, `transformedPatternShape` and
`asset-kernel.js transformShape` call replicad's `translate` / `rotate`. Those call
`new BRepBuilderAPI_Transform(shape, trsf, true, false)`, which **copies the geometry** (replicad's bundled `casting-*.js`). So a
body that has been moved, copied, patterned or placed by an import holds its own copy of every surface and curve. A body's `pose`
records the motion it has been carried by (`kernel.js carriedPose`). Only rigid groups, as-built joints and face provenance for
Features patterns read it.

Copies already follow edits made **before** them. Move copies and pattern copies are rebuilt from their sources on every replay
(docs/FEATURES.md, Create Copy), so changing a sketch dimension that the source depends on changes the copies too. What a copy does
not get is any step **after** the copy step: a fillet added to the source later in the timeline does not reach the copy. Edits made
on a copy never reach the source either. That is the behaviour gap instances close.

### 1.2 Where "one definition, many placements" is impossible now

1. **A body can be in only one component, and a component has no geometry or position of its own.** `validateAssembly` refuses a
   body with two owners ("Each body can belong to only one component"). A component record is only id, name, parent, visibility,
   colour and grounding. Nothing can say "component B again, over there".
2. **Position is baked into the shape.** Moves, joints (`kernel.js assemblyBodies` → `movedBody`), patterns and import transforms
   all rewrite the B-rep (above). There is no transform separate from the geometry that a second placement could vary.
3. **The engine replays one flat list of steps over one flat list of bodies.** Every body has its own shape, and steps name bodies
   by id (`kernel.js applyFeatureGeometry`, `replayBodies`). Ids are local to the document. There is no "same body as X, placed
   by T": the only way to repeat a body is to make another one.
4. **The display is one merged mesh.** `kernel.js meshBodies` copies every body's vertices, normals and triangles into one set of
   arrays, with a face record per triangle range. The viewport draws them as one `THREE.Mesh` (`viewport.js`, the `model`). Picking
   maps a triangle index to a face record and then to a body (`viewport.js`, the body and face pick paths). N copies are N copies
   of the arrays, sent from the worker and uploaded to the GPU N times.
5. **Every stored form duplicates.**
   - Each insertion of a part embeds its own B-rep text (docs/FEATURES.md, Linked parts: "each insertion is its own step and
     component with its own copy of the solids").
   - The geometry cache and the hand-overs to the Inspect and drawing workers write each body separately with
     `BinTools.Write` (`brep-transfer.js writeExactBodies`).
   - STEP export writes a body that appears several times as several parts (docs/STEP_EXPORT.md, Structure).
6. **Joints move bodies, not components.** A joint stores body id lists and rewrites those bodies' shapes at its step.
   docs/FEATURES.md (Assemble, Differences from Fusion) states that there are no component occurrences.
7. **A linked part's definition is only its solids.** The part's history is replayed in its own project and engine, never in the
   host (`part-model.js` header). A host can place the part's built solids, but it cannot re-run the part's steps.

## 2. What the user would get

| Behaviour (Fusion's term) | What it does here |
| --- | --- |
| **Copy / Paste** of a component (Fusion: Copy, Paste) | Adds an instance named `Bracket:2`, `Bracket:3`, and starts Move on it, as Insert Part does. Ctrl+C / Ctrl+V are reserved and unused today (`keymap.js`). |
| **Paste New** | An independent copy: today's Move with Create Copy on a component. |
| **Edit one, edit all** | A step that changes the definition's bodies changes every instance from that point in the timeline on, wherever the instances were placed. Section 3, option A, explains which body holds the definition. |
| **Per-instance position** | Move, Align, joints, rigid groups, Ground and dragging act on one instance and never on the definition's shape. |
| **Per-instance visibility, colour, name** | Each instance is its own row in the Browser with its own eye, swatch and name. Today's component metadata does this unchanged. |
| **Instances of linked parts** | Inserting a part that is already in the document adds an instance: no second copy of its solids in the file, and one Get Latest updates all of them. |
| **Pattern of components** | A new Pattern object type, Components. It makes instances, not copies. |
| **Bill of materials** | Inspect ▸ Bill of Materials: one row per definition (or per linked part and save) with its count, material and mass. It can be copied as CSV. |
| **Make Independent** (Fusion: Make Independent) | Turns an instance into an ordinary copy, which can then be edited on its own. One Undo step. |

**Out of scope** for the recommended plan:
- Nested instances (an instance of a component that itself contains instances).
- Edit In Place on an instance: adding material by sketching on an instance's face.
- Mirrored instances (Fusion's mirror occurrences). Mirror keeps making independent copies.
- Per-instance suppression of features, configurations, Derive, and flexible subassemblies.
- Converting copies and insertions in existing files into instances automatically.

## 3. Options

### A. An instance step: place an existing component again

**Model.** A new step type places a component that already exists:
`{ id: 'f40', type: 'instance', of: 'component-3', transform: { t, r, pivot } }`. A component Pattern step stores the same `of`
inside a pattern record.
- The component being placed is the **definition**. Its bodies are the definition's bodies, and it is also occurrence 1.
- Each placement makes one body per definition body, with id `f40:<definition body>`. A pattern uses
  `<pattern>:<key>:<definition body>`, as today.
- The same Undo step adds one component to `metadata.assembly` for the instance (`Bracket:2`) and assigns those bodies to it. So
  visibility, colour, grounding and the Browser need no change to the metadata schema.
- Project version **22** is written only when a document has an instance step. Other documents are written as before.

**Engine.** An instance body is a real body. Its shape is the definition body's shape **under another OCCT location**
(`TopoDS_Shape.Moved`). That shares every surface, curve and triangulation with the definition and costs a few hundred bytes.
1. After each step, an instance whose definition body got a new record (any step that changed it) is given the new shape under its
   location again. That is how "edit one, edit all" works at every timeline position.
2. The location is the instance's placement times the inverse of the definition body's frame. The frame is the body's carried
   `pose` (`kernel.js carriedPose`). So moving occurrence 1 later does not move the other instances.
3. The pose must be kept through every step that keeps a body's id, as `kernel.js withLayouts` already keeps `threads` and
   `lineage`. Today that is not checked for Booleans and face edits. It is the first test to write.
4. A Move, Align or joint whose target is an instance changes the instance's placement, not its shape, so no geometry is copied.
5. A definition body that disappears (Combine took it into another body) leaves the instance with nothing to show. The instance
   step fails with a repairable error, the same as "Body X no longer exists" today.
6. Display: an instance uses its definition body's display record under a matrix. In the first stage that is the
   `instanceDisplay` / `transformedDisplay` path patterns already use. Real GPU instancing (section 3, option C, stage C3) can come
   later.

**Topology names.**
- An instance's faces carry the definition's names under the placement's prefix, in the same form as a copy's
  (`f40:copy#f2:end`, `topology-names.js copyNames`). A pattern needs a prefix form whose id part may hold its key (the copy prefix
  pattern `^[^#:]+:copy#` does not allow `:`).
- A reference picked on an instance stores the instance's body id and its prefixed name, so it means **that instance**. That is
  what joint origins, Measure and drawing dimensions need.
- A modelling step picked on an instance (stage A2) is stored against the definition body, with the prefix removed
  (`withoutCopyPrefix`), so it means **all instances**. The panel says so: "Edits all 4 instances of Bracket".
- Make Independent keeps the body id and the prefixed names. It becomes exactly what Move with Create Copy makes, so the existing
  copy rules apply (docs/TOPOLOGY_NAMING.md, Propagation and Resolution).
- An instance body gets no `lineage` to its definition. A reference to the definition therefore never resolves on an instance
  (Resolution rule 1).

**Step reuse and caches.**
- The instance step reads only the definition bodies it names (scope `ids` in docs/STEP_REUSE.md).
- An instance's token is derived from its definition body's token and its placement. An edit to the definition gives the definition
  body a new token, the instances get new tokens cheaply, and only steps that read the instances replay.
- The geometry cache (`geometry-cache.js`, `CACHE_FORMAT` 3) stores an instance as its record without a shape and rebuilds the
  location on read. Shared geometry (`geometry-share.js`) follows automatically, because it carries cache entries.
- Until C2, the hand-overs to the Inspect and drawing workers still write every instance in full. `BinTools.Write` runs once per
  body, so a shared shape is written again for each one.
- Until C3, the merged display mesh still holds one copy of the arrays per instance. Only the tessellation work is shared.

**What each command does with an instance** (A1 is the first stage, A2 the second):

| Command | A1 | A2 |
| --- | --- | --- |
| Move / Align / Rotate | Moves that instance (its placement). Create Copy on an instance makes another instance of the same definition. | Same. |
| Assemble: joints, rigid groups, Ground, drag | Joint origins may be picked on an instance. The joint moves that instance's placement. | Same. |
| Pattern | Bodies patterns refuse instance bodies. The new Components object type makes instances. | Same. |
| Mirror | Refused on instance bodies, with a Make Independent offer. | Same. |
| Combine, and Extrude / Hole / primitives as Join or Cut | An instance is never an automatic target. Naming one as target or tool is refused, with **Make Independent** offered, as one Undo step. | Same. |
| Fillet, Chamfer, Shell, Thread, face edits | Refused on an instance, with "edit Bracket (the definition)" or Make Independent. | Allowed: stored against the definition, applies to all. |
| Sketch on an instance face | Allowed for reference only: Project and construction planes. Material made from it is a new body, not added to the definition. | Same. Adding material to the definition is Edit In Place (option B). |
| Measure, Interference, Section Analysis, Center of Mass | Work unchanged: an instance has a real exact shape. | Same. |
| Drawings | Work unchanged. The drawing worker gets each instance as a body. | Same. |
| STL / 3MF | Work unchanged. 3MF could write one object and several build items. | Same. |
| STEP export | Each instance stays its own part (today's rule). | One part, placed by several `NEXT_ASSEMBLY_USAGE_OCCURRENCE`s, using XCAF `AddComponent` with a location. docs/STEP_EXPORT.md, Located bodies, must be revisited so that names and colours still reach the file. |
| Component Library capture, Save as Part | Capture the definition. | Same. |
| Linked parts | An insertion of a part already in the document is an instance of the first insertion's component. Get Latest updates the definition once. | Same. |

**Old files.** Their meaning is unchanged: there is no instance step in them, and copies and insertions stay copies. An older app
refuses version 22. A conversion command ("Make these copies instances") is possible later but is not planned.

**Risks.**
- Moving every rigid motion onto located shapes (stage C1, which A needs) changes what `hashCode` returns, because the hash
  includes the location. Topology names are keyed by that hash and re-keyed by Move (docs/TOPOLOGY_NAMING.md, Where names live),
  so that path is already handled. Code that compares shapes with `isSame` / `IsPartner` (about 26 lines in `src/`) must be
  checked one by one.
- Located solids already occur today (imported STEP assemblies, library parts; docs/STEP_EXPORT.md), so OCCT's handling of them is
  exercised. The checks in section 4 found no difference from deep copies for face order, volume, Booleans or the binary B-rep
  round trip.
- A definition body that some step replaces with a new id (for example a Join that keeps the other body's id) breaks its
  instances. The error must name the step that did it.
- The pose-as-frame rule (Engine, points 2 and 3) is the subtle part. Fuzz it with step reuse's random runs
  (`tests/step-reuse-fuzz.js`), extended with instance steps.

**Size.** Calibration: Topology names stage 2b was about 1.8k lines with tests, and Drawings stage 1 about 5.5k.

| Stage | Contents | Estimate |
| --- | --- | --- |
| A1 | Instance step and file version 22; Copy/Paste, Paste New, Make Independent; Browser rows; refusals; Move, joints and Align on placements; the pose carried through every id-keeping step. Needs C1. | 3–4k lines, 2 PRs |
| A2 | Edits picked on an instance go to the definition. Component Pattern. Bill of materials. | 2–3k lines, 1–2 PRs |
| A3 | Linked-part instances; STEP export with real instances; 3MF build items. | 2k lines, 1–2 PRs |

### B. Definitions and an occurrence tree (Fusion's full model)

**Model.**
- `metadata.assembly` version 2 holds **definitions** (`{ id, name }`) and an **occurrence tree**
  (`{ id, definition, parent, transform, hidden, color, grounded }`).
- Every step gets a `context`: the occurrence path that was active when it was made (Fusion's Activate Component). Picks are
  mapped into the definition's own coordinates through that path.
- Body ids become `<occurrence path>/<body>`.
- Joints and Move change occurrence transforms, not shapes.
- A linked part becomes an external definition that occurrences refer to.
- Nested instances and Edit In Place follow naturally.

**Engine.** Each definition is replayed in its own coordinates. An assembly pass then composes the occurrence transforms into
located shapes. Every reference resolver (`move-kernel.js resolveRefGeometry`, `face-names-kernel.js`, `joint-kernel.js`,
`pattern-references.js`) takes an occurrence path. Step reuse, checkpoints, the geometry cache and Inspect's hand-over are keyed
per definition.

**Names.** Names are definition-local and carry no prefixes. A reference is (occurrence path, body, name). A modelling step means
its definition; a placement step means its occurrence.

**Commands.** Everything in section 2, plus nested instances and Edit In Place. STEP export writes a true product tree.

**Old files.** Each component becomes a definition with one occurrence at the identity. But today's joints and Moves baked their
motion into shapes, and later steps (a cut through a jointed body) depend on those baked positions. A converter would have to
rebuild every old document and prove it gives the same solids. The alternative is to keep the old evaluator for old files.

**Risks.** This rewrites the core: the evaluator's body model, Move, joints, every reference resolver, step reuse, both caches,
picking and drawings. It touches most of `kernel.js` (3.4k lines) and `main.js` (8.2k lines). Test coverage would be rebuilt along
the way.

**Size.** Roughly 25–40k lines over 10–15 PRs, most of which cannot be used before the last ones merge.

### C. Keep copies, share their build and mesh behind the scenes

**Model.** No change to what users see or what files mean.
- **C1.** Rigid motions (Move, Create Copy, Bodies pattern copies, import `transform` / `transforms`, joints) build
  `TopoDS_Shape.Moved(location)` instead of `BRepBuilderAPI_Transform` with copy. Copies share the source's geometry and
  triangulation.
- C1 also carries the source's display record to **every** rigid copy: Move copies, a body moved by a Move, and patterns of
  imported bodies, which `sourceDisplay` skips today. The pattern path already does this for native bodies (`instanceDisplay`).
  Section 4 shows this is where the time goes.
- **C2.** The geometry cache and the worker hand-overs write a document's bodies as one `BinTools` stream, which stores shared
  geometry once (`CACHE_FORMAT` 3).
- **C3.** The worker sends one display record per shared shape plus a matrix per body, and the viewport draws the copies with a
  `THREE.InstancedMesh`. This rewrites the single merged mesh (`viewport.js`). Picking, selection and tool colours, section caps and
  highlights all assume one geometry with triangle ranges today.
- **C4** (optional). Repeated insertions of the same part store the B-rep text once in the file (project version 22).

**Names, step reuse, commands.** All unchanged. A copy is still a copy, and its names keep the copy prefix.

**What it does not give.** "Edit one, edit all", per-instance meaning, a bill of materials, or STEP instancing.

**Risks.** The `hashCode` / `isSame` points of option A, without A's semantics to test against. C3 is the largest piece: it changes
every pick path.

**Size.**

| Stage | Estimate |
| --- | --- |
| C1 | 1–1.5k lines |
| C2 | about 1k lines |
| C3 | 3–5k lines |
| C4 | about 0.5k lines |

Each stage merges and is useful on its own.

## 4. Measured

How the numbers were taken:
- In Node, against the real kernel (`createDocumentEvaluator`, `evaluate(..., { timing: true })`), on a shared development
  machine. The figures are rough, but the ratios hold.
- Two test bodies:
  - **Native**: a 200 × 200 × 5 mm plate with 10 × 10 holes (106 faces), built by a Box, a Cylinder cut and a combined Features
    pattern.
  - **Imported**: the same plate with 14 × 14 holes (202 faces), as an `import` step, as a library item or linked part would be.
- Copies are 250 mm apart.
- The scripts were throwaway and are not in the repository.

| Case | Total | Per extra copy | Display arrays sent to the page |
| --- | --- | --- | --- |
| Native, 1 body | 6.6 s (mostly building the holes) | — | 0.9 MB |
| Native, Bodies pattern of 10 | 7.3 s | 0.07 s (tessellation carried from the source) | 9.2 MB |
| Native, Bodies pattern of 50 | 11.1 s | 0.09 s | 45.9 MB |
| Native, 9 Moves with Create Copy (10 bodies) | 18.8 s | 1.35 s (every copy tessellated and its faces and edges read again) | 9.2 MB |
| Imported, 1 body | 6.1 s | — | 1.8 MB |
| Imported, 10 by a Bodies pattern, by Move copies or by 10 insertions | 36–43 s, the same for all three | about 3.4 s | 18 MB |

Kernel only (imported plate):

| Measure | Deep copy (today) | Located shape (`Moved`) |
| --- | --- | --- |
| Make 10 copies | 340 ms | 14 ms |
| Make 50 copies | 850 ms | 2 ms |
| Binary B-rep of 10 copies in one stream | 1.77 MB | 0.24 MB (the size of one) |
| Same faces, face order, volume, Boolean result and binary round trip | — | identical (checked on a filleted, holed plate) |

What this shows:
1. **The time goes into display records, not into copying geometry.** Each copy's tessellation, face records and edge records
   cost 1.3–3.4 s here. Copying its B-rep costs 10–35 ms.
2. **Patterns of native bodies already avoid that cost.** Move copies, repeated insertions and patterns of imported, library or
   linked-part bodies do not. `kernel.js sourceDisplay` skips any body with a `kind`, and `asset-kernel.js importedParts` gives
   imported solids `kind: 'solid'`. Carrying the display record for every rigid copy is the largest cheap gain available, with
   or without instances.
3. **Located shapes remove the B-rep memory per copy, but not the meshing work.** A located shape reuses the source's
   triangulation, but replicad's `mesh()` time here is mostly reading triangles out into arrays (1.8 s against 2.1 s per copy of
   the imported plate). The display has to be carried, as in point 2.
4. **The page still receives one copy of the arrays per body** (0.9–1.8 MB per copy here, 46 MB for 50). Only GPU instancing (C3)
   removes that.

## 5. Recommendation

Build **C1, then A1, then A2, then A3**. Do not build option B now.

- **C1 first.** It is small, it changes no behaviour, and it can be checked against today's results by the existing equivalence and
  fuzz tests (`tests/step-reuse*.test.js`). It is also exactly the machinery A needs: an instance is a located shape of its
  definition. Its measured gain on its own:
  - B-rep memory per copy drops to almost nothing.
  - The display record is carried: about 1.3–3.4 s saved per Move copy, per insertion, and per pattern copy of an imported body.
    Ten copies of the imported plate are expected to take about 7 s instead of about 40 s (an estimate from the native-pattern figures).
- **A1 next.** It gives the behaviour users ask for: Copy/Paste as instances, "edit the definition, all follow", per-instance
  position, joints, visibility and colour. It keeps the evaluator's flat model. Instances are ordinary bodies with shared shapes,
  so Measure, Section Analysis, drawings and export work on day one.
- **A2 and A3** add edits through an instance, the component pattern, a bill of materials, linked-part instances and STEP instancing.
- **C2 and C3** follow only if measurements on real documents show the need. C3 (GPU instancing) is the only route to drawing
  hundreds of instances quickly, and it is a viewport project in its own right.
- **Option B** is the only route to nested instances and Edit In Place. A's stored form converts cleanly into B's: each instanced
  component becomes a definition, and each instance step an occurrence. So choosing A now does not block B later. B's cost is
  justified only once A is in use and those two features are actually wanted.

## 6. Decisions for the owner

1. **What do Copy and Paste make?** Recommended: Ctrl+C / Ctrl+V on a component makes an instance (as in Fusion), and Paste New
   makes an independent copy. Cost of changing later: small. It is a menu default, and files keep what each step made.
2. **Should Move's "Create Copy" and today's Pattern of bodies keep making independent copies?** Recommended: yes. Existing files
   keep their meaning, and instances come from Copy/Paste and the new Pattern ▸ Components. Cost of changing later: small. New steps
   would store their kind, and old steps keep theirs.
3. **When you pick a face or edge on an instance and add a fillet, should it change every instance?** Recommended: refuse at first
   (A1), then change every instance with a clear "edits all N" note (A2), as Fusion does. Cost of changing later: none for files.
4. **Booleans on an instance** (cutting into it, joining it to something): refuse and offer Make Independent (recommended), or
   make it independent silently? Cost of changing later: small.
5. **Inserting a linked part that is already in the document:** add an instance (recommended) or another separate copy as today?
   Cost of changing later: moderate. Files would then hold both kinds of insertion, and Get Latest has to handle both for good.
6. **The original component holds the definition.** Recommended: deleting it is refused while instances of it exist, and the
   message offers "Make Bracket:2 the definition". Cost of changing later: small.
7. **Bill of materials counting:** one row per definition, plus one row per linked part and save (recommended)? Should copies made
   by Move or Pattern count as the same item when their geometry is identical? Recommended: no, only instances count together.
   Cost of changing later: small. It is a report.
8. **Nested instances and Edit In Place** (option B): leave them out now? Recommended: yes, and revisit once instances are in use.
   Cost of changing later: B is a rewrite whenever it is done, and A's files convert into it.
