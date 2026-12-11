# STEP export

File ▸ **Export STEP…** writes the model's exact geometry as a STEP file, so a design can go to another CAD program or to a
manufacturer (machining, sheet metal and injection-moulding quotes all start from STEP). It complements the mesh exports (STL and
3MF, for printing), which write triangles.

Code: `src/step-export.js` (pure: the request, names, file name, the message), `src/step-export-kernel.js` (OCCT: the XCAF document
and the writer), `src/step-export-ui.js` (the dialog and the flow), wired in `src/project-ui.js`; the engine route is
`kernel.js` `exportMesh` with `{ format: 'step' }`, reached through `editor.exportModel({ step })`. Tests: `tests/step-export.test.js`
(real OCCT, read back through the app's own STEP import), `tests/step-export-browser.js` (`npm run test:browser:step-export`) and the
store scenario in `tests/project-store-browser.js`.

## What the pinned OCCT build offers

Checked against `replicad-opencascadejs` 1.1.0 (the `.d.ts` of the shipped WebAssembly, and by writing files with it):

| Needed for | In the build |
| --- | --- |
| Writing STEP | `STEPControl_Writer` and the XCAF writer `STEPCAFControl_Writer` (names, colours, assemblies) |
| The XCAF document | `TDocStd_Document`, `XCAFDoc_DocumentTool`, `XCAFDoc_ShapeTool` (`NewShape`, `AddShape`, `AddComponent`, `AddSubShape`, `UpdateAssemblies`), `XCAFDoc_ColorTool`, `TDataStd_Name`, `Quantity_ColorRGBA` |
| Schema and units | `Interface_Static` (`write.step.schema`, `write.step.unit`, `xstep.cascade.unit`) |
| Reading names and colours back | **Not in the build**: there is no `STEPCAFControl_Reader`, so Insert ▸ Import STEP (`STEPControl_Reader`) reads the geometry only |
| Quietening OCCT's transfer statistics | **Not in the build** (no message printer bindings): each export prints OCCT's statistics to the console, as STEP import does |
| The file header's name, author and organisation | **Not in the build** (`APIHeaderSection_MakeHeader` is not bound): OCCT's defaults are written |

replicad's own `exportSTEP` uses the same XCAF writer but writes a flat list of shapes with names and colours (and passes sRGB
colours where OCCT expects linear ones); it is not used here because the app needs the component tree.

## The file

- **Schema: AP242** (`write.step.schema` 5; the header says `AP242_MANAGED_MODEL_BASED_3D_ENGINEERING_MIM_LF`). The build writes it,
  and AP242 is what current CAD programs and manufacturers expect; it is a superset of AP214 for this content.
- **Units: millimetres** (`SI_UNIT(.MILLI.,.METRE.)`), the document's unit. Nothing is scaled.
- **Exact geometry**: each body's B-rep (planes, cylinders, cones, spheres, tori, B-spline surfaces as the model has them) as a
  `MANIFOLD_SOLID_BREP`; surface bodies as the open surfaces they are. Never a triangulation. The global OCCT settings are set for
  this file only and put back afterwards.
- **On copies**: every body is copied first (`BRepBuilderAPI_Transform` with copied geometry and no triangulation), so nothing drawn
  or cached is affected; the copy keeps the body's faces in the same order, so face colours apply to the right faces.

## Structure

The product tree follows the Browser:

```
<project name>                 top product (assembly)
├── Body1                      a body of the root component: a part
├── Arm                        a component: an assembly with its name
│   ├── Body2
│   └── Pin                    a nested component, nested in the file too
│       └── Washer             an imported body keeps its own name
└── Spare
    └── Body4
```

- One product per body, named as the Browser names it (`Body<n>` by its place in the model, or an asset's own name). The instance
  (`NEXT_ASSEMBLY_USAGE_OCCURRENCE`) carries the same name.
- Components that hold exported bodies (directly or below) become assemblies with their names, nested as in the Browser; empty
  components and the root component itself are not written (the top product, named after the project, stands for the root).
- Every instance is placed at the identity: bodies are written in model coordinates, where they are. Moves and joints are already
  in the exact shapes (joint steps move the bodies in the kernel), so a body moved by a joint is written where the model shows it.
  A body that appears several times (a pattern) is several parts, not one part instanced several times.
- **Colours**: the body's colour is exactly what 3MF writes (main.js `nameBodies`): its Appearance or its physical material's
  appearance, else the colour picked for its component; the automatic palette is a display aid and is not written. Face
  appearances are written as colours of those faces (XCAF sub-shapes). Colours are surface colours (`XCAFDoc_ColorSurf`),
  converted from the app's sRGB to OCCT's linear RGB so the file holds the same `#RRGGBB`. Opacity, roughness and metalness are not
  written.

## Not kept

The timeline and its parameters, sketches, construction geometry, joints and their motion (the bodies are written where they are),
physical materials and densities, and mesh bodies. A mesh body (an imported STL not converted to a solid) has no exact geometry, so
it is refused rather than approximated: it is left out by name, listed in the check before saving, and named in the message
afterwards. Insert ▸ Convert Mesh to Solid makes it exportable.

## Flow

1. The dialog asks what to export: the selected bodies (the default when something is selected) or the whole model, and, with a
   project store, where to save it. It shows what the file keeps and what it does not.
2. The complete model (every step, whatever the timeline marker shows; at the end of the timeline this is the model on screen and
   costs nothing) gives the bodies, their names and colours and what to ask: failed steps (Cancel is then the default), hidden bodies
   in a whole-model export (all, or visible only), a rolled-back timeline, mesh bodies left out. One dialog, only when something
   applies (`export-quality.js` `exportChecks`, shared with STL and 3MF).
3. The engine writes the file in the modeling worker from its exact bodies (the retained checkpoint of the complete document, else
   a replay that caches nothing). The editor is pending meanwhile: the status line says "Exporting STEP · writing the exact model…",
   no command starts, and **Stop** ends the export (the worker is replaced; nothing is written).
4. The file is saved to this computer (`<project>.step`, or `<body>.step` for one selected body), or into the project's Exports in
   the store (the store accepts `.step`, sent compressed, served as `model/step`). The status line says what was written: bodies,
   components, colours, the scope, and anything left out.

## Tests

`tests/step-export.test.js` writes files with the real kernel, reads them back with `readSTEP` and an import step (the app's own
STEP import), and compares with the exact bodies they came from: body count, volume (to 1e-9 relative), optimal bounding box (to
1e-7 mm) and face count; and, with a small STEP reader (`tests/step-structure.js`, since the build has no XCAF reader), the schema,
the unit, the product tree with its names and the colours. Cases: curved faces (cylinder, sphere), several bodies in nested
components with body and face colours, a selected body, a body moved by a joint, mesh bodies left out and refused, two exports
giving the same file, and the global OCCT settings restored.
