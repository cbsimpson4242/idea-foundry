# Manufacturing Inspect

This checkpoint adds Draft Analysis, Accessibility Analysis, Minimum Radius Analysis and Design Advice to the nine existing Inspect commands. Design Advice takes its process thresholds from fields in its own panel. All geometry is queried from accepted OCCT bodies without adding model features.

## Retained analyses

Open the tool from Inspect, select bodies, adjust its parameters, then choose OK. The Browser Analysis item supports visibility, Edit and Delete. Cancel restores the previous item. Analyses are session-only and separate from modeling Undo/Redo.

- **Draft Analysis:** choose an origin axis, straight B-rep edge, planar face normal or valid construction plane normal; Flip reverses it. Gradient start/stop are degrees within ±90 and the legend shows the actual start, midpoint and stop. The optional tolerance interval is yellow. Opacity blends with the body color. High Quality refines sampling. Grey means unknown.
- **Accessibility Analysis:** choose the same kinds of direction, Flip, Direction 1, Direction 2 or Both Directions, opacity and High Quality. Green is accessible, red is inaccessible, grey is unclassified. Classification uses exact solid-ray occlusion against all current solid bodies, including unselected bodies. A Section clips drawing only; its hidden material still blocks the analysis. Sample counts and effective/requested lattice divisions are reported.
- **Minimum Radius Analysis:** enter Minimum Radius and Maximum Tool Radius in mm, opacity, optional Sharp Curves and High Quality. Only concave curvature is classified as a tool radius. Convex and planar surfaces are not radius zero. Actual identified sharp concave edges may be displayed with radius zero. The sampled minimum is not a proof of a global minimum.

A chosen edge or face direction retains the original document reference. An edit that changes that document makes it stale rather than silently choosing a replacement. Undo can restore the original reference. Origin and construction directions resolve symbolically. Bodies retain stable IDs.

## Design Advice thresholds

Design Advice judges the body against one set of thresholds for the whole analysis, typed in its own panel: nominal, minimum and maximum wall thickness (mm), maximum thickness variation (% of nominal), minimum draft (degrees) and knife-edge gap (mm; 0 skips the check). The first time they hold generic starting values (nominal 2 mm, minimum 1 mm, maximum 3 mm, variation 25%, draft 1°, knife gap 0.5 mm), and the panel says they are editable starting values, not a material standard. The values used for an Analyze are remembered in this browser (browser storage, `idea-foundry.last-values`, never in the project) and prefill the next Design Advice. Invalid values (not positive, a nominal outside the range, a draft over 90°) are refused with a message naming the field. `src/design-advice-thresholds.js` holds the defaults and validation; the worker validates them again.

(Plastic Rules, the earlier per-component rule library, were removed. A project saved with `plasticRule` assignments still opens; the field is ignored. A rule library left in browser storage is no longer read.)

## Design Advice

Select exactly one solid, an origin pull axis and optional Flip/High Quality. Set the thresholds (see above). Analyze runs explicitly and then opens a passive review panel. The panel releases command ownership so the existing modeling tools can be used while review stays open. A model edit clears obsolete Advice geometry and marks the review stale; choose Reanalyze explicitly. Changed thresholds also require Reanalyze. Cancel during a pending request discards that analysis request and preserves model edits.

Summary cards and tabs show Thickness, Undercuts, Minimum Draft and Knife Edges. Select an alert to highlight its affected sample region and read its concrete recommendation. Ignore/Restore affects the review only. Isolate shows the affected region, hides other bodies and analysis skins, and restricts viewport hit/depth/snap tests to the visible region. Show all or closing review restores drawing and picking. The canonical B-rep records are preserved.

Thickness offers a full-range gradient or Alerts Only, with Too thin, Too thick and Variation filters. Full-range colors use actual classified sample extrema. Unclassified thickness remains grey, never zero. Variation is exactly `100 * (sampled maximum - sampled minimum) / nominal thickness`. The displayed thickness is a sampled material interval along the local normal, validated by midpoint boundary clearance. Ambiguous lengthwise spans and boundary rims are unclassified. It is not a global wall-thickness solver.

Knife-edge alerts use actual sampled void gaps in mm, including appropriate periodic circular faces. Undercuts use exact occlusion along the pull direction. Alert groups are connected affected sample regions; sample regions and gap lines are display approximations over the exact queried body.

Review reports classified, unknown and boundary-excluded thickness samples, actual minimum/maximum/variation and the effective/requested lattice. Advice is transient and is never placed in the retained Analysis folder.

## Shared computation and display

One coordinator batches all core, surface and manufacturing operations through the existing lazy, read-only analysis worker. Numeric/style changes invalidate older replies; pressing Enter commits the current input before acceptance, and cannot retain a result for the previous value. Empty numeric fields are errors even when zero is a valid value.

Geometry arrays live in a bounded external cache, not the retained store. Store summaries contain only small metadata. Display skins replace covered original face groups; canonical picking is preserved except for explicit temporary Isolate visibility. The last manufacturing item covering a face supplies its manufacturing skin, ahead of a surface skin. Active retained previews participate in that ordering. Passive Advice appears over the retained maps when no other shared Inspect dialog owns the view. Sections clip all display skins; display sampling never changes body geometry or the model triangle counter. Owned geometries/materials are disposed on replacement.

Accessibility budgets are at most 10,000 samples standard / 20,000 High Quality, with per-body caps of 3,000 / 6,000. Advice is capped at 3,000 / 6,000. The requested lattice is 4 / 8 divisions and may be reduced before sampling. The actual returned coverage is shown, including budget-limited cases. Higher quality remains bounded and does not guarantee detection of every small feature.

## Verification and remaining scope

`tests/manufacturing-ui.test.js` checks validation, original directions, occluder queries, strict atomic rule imports, numeric legends and actual alert masks. `tests/analysis-view.test.js` checks temporary isolation, occluded original geometry, selected-patch hit mapping and restoration. `npm run test:browser:manufacturing` exercises the real interfaces in development and production and is included in the full smoke run.

This is a thirteen-tool checkpoint. Validate, assembly/fastener/component/library-dependent tools, mesh inspection and related modeling prerequisites are still later work. Document persistence, component density/mass/inertia and Autodesk-hub integration are absent.
