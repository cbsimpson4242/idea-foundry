# Components, assets, hardware and the local library (Inspect, final four tools)

This completes the Inspect catalog (see [INSPECT.md](INSPECT.md) for the first thirteen tools) and adds the prerequisites the last four tools need:
real components, STL and STEP import, imported-solid validation, custom fasteners and a local component library. Everything below is implemented
in the browser UI and exercised through real clicks, keys and file choosers by `tests/component-inspect-browser-runner.js`. The exact geometry comes from the
backend (`src/components.js`, `asset-features.js`, `asset-kernel.js`, `asset-analysis.js`, `mesh-import.js`, `imported-brep.js`,
`fastener-kernel.js`, `library-geometry.js`, `local-library.js`, `inspect-kernel.js`, `solid-analysis.js`); the frontend never computes a
geometric result itself.

## The seventeen Inspect commands

`ANALYSIS_COMMANDS` (src/analysis.js) lists exactly the commands that exist. The four added here:

| Command | Kind | Shortcut | What it is |
| --- | --- | --- | --- |
| Display Component Colors | view toggle | Shift+N | Paints every body by its owning component on the canvas. Browser and Timeline swatches stay when the canvas is off. |
| Display Mesh Face Groups | view toggle | Shift+F | Paints each generated face group of imported meshes. Group colors win over component colors on a mesh. |
| Fastener Stack Analysis | retained | - | Bearing contacts, thread engagement, protrusion and bolt/part interference of inserted custom hardware. |
| Find Similar Components | transient | - | Searches the local component library (see below). |

View toggles are a new `retention: 'view'`: they hold no result, never create an analysis item and never enter history. **Validate** is not a
catalog command; it is contextual (**Inspect > Validate Imported Body...**, enabled for one selected imported BRep body).

## Components

- Browser > **Components** shows the real tree stored in `state.metadata.assembly`. Each row has an eye (visibility), a color swatch (click = cycle),
  the name (click selects its bodies, nested components included), a body count and an actions menu (right click or the ... button):
  Select Bodies, New Child Component, Assign Selected Bodies, Move Component..., Cycle Color, Plastic Rule..., Rename (F2), Move Into..., Delete (Del).
- Every change is one `editor.setMetadata` call: one **global Undo/Redo step**, no geometry replay, no second history. Actions are refused while a
  draft or a pending evaluation exists. Deleting a component moves its bodies and children to its parent.
- **Component Move** selects the component's bodies and opens the existing Move command; the resulting `move` feature names those bodies.
- **Visibility** filters the mesh the viewport and Measure see (`src/display-mesh.js`), so a hidden body is not drawn, hit-tested, depth-tested or
  snapped to. The accepted document and analyses of it are unchanged.
- **Timeline swatches**: each feature shows one swatch per owning component of the bodies it made or edited (a Move across two components shows both).
- **Plastic Rules**: Document Settings > Plastic Rules now has *Component rules*: each non-root component can name a rule or inherit. The nearest
  explicit rule wins, then the root rule, then the design default. An assignment whose rule was deleted is an error, never a silent fallback.
- **Measure > Components** is a real selection filter: click a body (its component is measured) or a Browser component row. The worker measures the
  exact compound of the component's solid bodies (volume, area, centroid, faces, body count, minimum distances). Metadata edits re-resolve the
  component's bodies and re-query; face and edge references are not invalidated by metadata alone.
- **Interference** and **Center of Mass** choose *Bodies* or *Components*. Component references keep the component id; the body list is resolved at
  query time. Interference between components lists only pairs of bodies from different selected components.
- **Center of Mass > Mass**: *Uniform density* (volume-weighted, no mass) or *Material density (plastic rules)*: every body takes its component's
  rule density in g/cm3; mass = volume x density / 1000 and the mass-weighted center are computed by the worker. A rule without a density refuses.
- **Interference > Create Components**: tick overlap rows with positive volume, then Create Components. The exact overlap solids are inserted as one
  imported-geometry history step together with one new component per overlap. The original bodies are not edited.
- **Design Advice** judges the analyzed body by its component's rule; changing a component's rule or ownership makes a finished review stale
  (Reanalyze required).

## Insert menu

**Insert** (ribbon) is a real menu: Import Mesh (STL)..., Import STEP..., Generate Mesh Face Groups..., Custom Bolt/Nut/Washer..., Component Library....
Each asset command is an editor draft: the panel previews through the kernel, **OK/Enter is one global history step**, **Esc/Cancel leaves the
document untouched**, and an optional *New component* is created in the same apply transaction. Blank numeric fields are errors, never zero.

### Import Mesh (STL)
Real binary or ASCII STL via the file chooser (a binary header may begin with "solid"). Choose the file's units (mm, cm, m, in, ft) and the
face-group angle; the panel shows format, triangle count, size and the face-group, boundary, non-manifold and inconsistent-edge counts. Mesh
bodies keep their original triangles; overlays never count as model triangles. **Generate Mesh Face Groups** (a selected mesh body) re-groups
by angle and connectivity tolerance and is its own history step.

### Import STEP and Validate
STEP is read in the worker (units converted by OpenCascade to mm). Closed solids become separate bodies, loose faces stay a surface (no volume is
invented), holes are preserved. **Validate** runs Basic (BRepCheck) or Standard (adds bounded face-overlap and section-curve tests) on one
imported body, shows before/after diagnostics, previews the repair (sewing and closed-shell promotion; missing faces are never filled), and
**Apply Repair** commits a `validate` feature only when the repair changed something. Cancel preserves the original.

### Custom fasteners
Bolt (diameter, pitch, length under head, thread length, head diameter and height, **required minimum engagement**, optional minimum protrusion,
hand), nut and washer, all with the user's dimensions: no ISO/DIN catalog claim and no helical thread (cosmetic thread metadata on a nominal
cylinder). Place by typing origin and axis, or **Pick hole, edge or face** (a straight edge gives its direction; a circular edge gives the hole
centre and normal; a flat face gives its centre and normal). A new component is created per part.

### Fastener Stack Analysis
Retained analysis (Browser > Analysis). *Parts*: all solids, or selected bodies/components. *Advanced*: engagement detection distance as a multiple
of the nominal diameter. Results list each stack with members, thread overlap against the required engagement, grip, protrusion, issues
(missing nut, bearing gap, thread mismatch, insufficient engagement, short bolt, interference), unclassified items and unpaired nuts; *Show issues
only* filters the view. A document with no bolt cannot be analyzed ("Insert a custom bolt..."); an unchecked part is shown as unclassified,
never as passing. A retained stack is out of date when its hardware is deleted or edited into a different part, and current again after Undo.
Its axis lines are hidden while any command is active.

## Local component library

Stored in this browser (IndexedDB, up to 100 components / 50 MB, 100 versions each) and **local only**: nothing leaves the computer and there is no
cloud search. Open **Insert > Component Library...**.

- **Add from document**: a selected *leaf* component of plain solids (no child components, mesh, surface or hardware). Geometry is stored with
  its centroid as the library origin. **New Version from Selection** adds a version.
- **Insert Reference...**: serialized BRep + `{id, version}` link + your placement (position and rotation) + a new component, in one step.
- **Replace Selected**: replaces the selected component's geometry (same component id and name; extra pieces join it; vanished bodies leave its
  ownership list) in one step.
- **Update to latest** (In this document): re-links a component to a newer version, preserving its recorded rigid placement chain; refuses when
  the component's bodies do not share one chain.
- **Open in New Tab** builds a new document in a real new browser tab from the persisted record (`?library=<id>&version=<n>`); the original
  document is untouched.
- **Delete** removes the library source only. Documents keep their frozen geometry and show *Missing source* (also a `lib` marker in Browser).
- **Export / Import** versioned JSON. Import validates every component first and is atomic; an id conflict is refused.

### Find Similar Components
Inspect > Find Similar Components searches the local library with a chosen leaf component (or selected bodies). It is labelled as a local search:
exact geometry descriptors rank candidates and an exact bounded rigid-motion Boolean check verifies **Duplicate**; descriptors alone never claim a
duplicate. Results show status (Duplicate / Highly similar / Similar), score, shape and size scores, the verification text and a real mini
preview of the library revision's tessellated geometry. Filters: name, project, type (current local library) and status. From a result:
Open in New Tab, Insert Reference..., or Replace Selected Component (a verified duplicate uses the exact rigid placement found by the search; a
merely similar part is centred on the component and says so).

## Source map (frontend)

`src/component-model.js`, `component-ui.js`, `display-mesh.js` (components and visibility); `asset-model.js`, `asset-ui.js` (Insert commands);
`stack-panel.js` (stack panel rules) with the stack and component branches in `solid-analysis-ui.js`; `library-model.js`, `library-ui.js`,
`mini-preview.js` (library and Find Similar); `inspect.js` / `inspect-ui.js` (Measure Components); viewport display colors in `viewport.js`.
Pure units: `tests/component-model.test.js`, `asset-model.test.js`, `stack-panel.test.js`, `library-model.test.js`, `inspect-components.test.js`.

## With the editable modeling timeline

Inspect, components, assets and the library run on top of the timeline (`src/timeline*.js`, `src/editor.js`); they do not replace it.

- **One model on screen.** `geometryFeatures(state)` (`state.activeFeatures`) is the raw features before the marker that are not suppressed and could
  be built; `state.features` is the complete list. Every kernel query goes through `activeDocument()` in `main.js`: Measure topology and picks,
  Section, Center of Mass, Interference, surface and manufacturing maps, library capture/search/preview, STEP import and Validate. A rolled-back,
  suppressed or broken step is therefore never pickable, measurable or captured. The complete list is used only for ordinals, names and indices
  (timeline tiles, Edit Feature, deletion).
- **Query tokens.** `geometryToken(state)` identifies that model (labels excluded). Measure, the Analysis store (`reconcile`), Design Advice and Find
  Similar compare it, not `state.features`, so latest-only cancellation, retained staleness and result invalidation follow the marker, suppression,
  deletion, failure and Undo. Retained items keep their original references: they turn stale when their geometry leaves the model and resolve again
  when it returns (marker, Unsuppress, Undo). A finished Design Advice review is passive and never locks the timeline; any other running command does.
- **Components are metadata.** Ownership, names, colors and visibility are `state.metadata`, committed with `editor.setMetadata` or in the same
  `editor.apply(feature, { metadata })` transaction as an inserted asset. They share the global Undo/Redo history and restore the marker they were made
  at; a rolled-back marker is preserved by every metadata step. Feature ids are never reused (`highWaterId`), so a body made after a deletion can never
  inherit the ownership record of a deleted step. Tiles show one swatch per component that owns a body the step made or edited (none while the step is
  outside the model).
- **Assets are timeline steps.** `import`, `mesh`, `mesh-groups`, `fastener` and `validate` steps open `asset-ui.js` (never a primitive editor), insert at
  the marker with their component in one transaction, preserve later steps, and take part in suppression, deletion and dependency lists (a library
  replacement names its replaced bodies as sources). `import`, `mesh` and `fastener` need a name: it can be renamed, never cleared.

## Limits

Documents are still session-only (no model-file persistence); only the library persists. The worker analyses one request at a time, so opening the
library while a retained analysis is recomputing can make one of them retry. Hidden components remain in analyses of the document, except Section Analysis, which cuts only the bodies that are shown (its provisional GPU fill, drawn while the exact caps are computed, also uses only those bodies).
