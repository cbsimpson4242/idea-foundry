# Surface Inspect analyses

Five retained session analyses extend the shared Inspect coordinator: Curvature Comb Analysis, Curvature Map Analysis, Environment Map Analysis, Isocurve Analysis and Zebra Analysis. Alongside Measure, Section Analysis, Interference and Center of Mass, the registry contains nine working commands. None edits model features, history or the editor selection.

## Selection and association

Comb accepts solid B-rep edges. Click an edge in the viewport or choose the labelled exact edge in its list; remove selections with the chips. Sketch curves are excluded. Isocurve accepts whole bodies and individual B-rep faces together; its viewport filter switches between Bodies and Faces. Finished sketches are not surface faces. Other surface analyses accept bodies.

Bodies follow their stable body identifiers through model edits. Until persistent topology naming exists, face and edge references retain their original complete document revision. Any geometry edit makes them stale, with a reselect instruction; Undo to that source revision restores them. The Browser supports visibility, Edit, Delete and its context menu. Editing replaces one item; Cancel restores the previous retained display. Enter in an edited numeric field first commits that value; after its matching preview is ready, OK or another Enter accepts it. Analyses are session-only and do not persist across reloads.

## Exact queries and display

The read-only OCCT worker batches core and surface operations together. Fine surface packets contain exact first/second surface derivatives evaluated at sampled mesh vertices. Principal and Gaussian curvature come from differential geometry, not triangle angles. Undefined/singular samples remain grey and unclassified. The convention is positive curvature on convex outward-oriented solid surfaces. Gaussian units are 1/mm²; principal and curve curvature units are 1/mm.

Standard surface tessellation uses linear/angular tolerances 0.06 mm / 0.12 rad; High Quality uses 0.015 mm / 0.04 rad. The analyzed face skin replaces the corresponding original face material in the display. Original B-rep picking is preserved and the canonical model triangle count excludes analysis triangles. Geometry packets stay in an external bounded cache; retained store results contain small summaries. Opacity, colors, repeats, reflection choices and other style-only changes reuse geometry.

A body/face sample budget of 750,000 vertices and isocurve budget of 3,000 requested curves bound work. This is sampled visualization, not a proof of global extrema or full surface continuity.

## Tools

- **Curvature Comb:** density 2–100 teeth, scale in mm²; exact curve derivatives, baseline, teeth and segmented envelope. Closed circles avoid duplicate endpoint teeth. A radius-10-mm circle reads 0.1 1/mm. Straight lines have zero curvature and no nonzero teeth. Missing or singular derivative samples break the envelope.
- **Curvature Map:** Gaussian signed cool/green/warm colors, Smooth/Bands and saturation scale; Principal Minimum with Maximum Limit and Principal Maximum with Minimum Limit. Green meets the selected bound and red violates it. Opacity blends back toward the normal body color. A labelled legend, units, convention, sample counts and unclassified diagnostics accompany the map.
- **Environment Map:** three original procedural floating-point HDR environments: Softbox Studio, Strip-light Studio and Open Sky. These are distinct radiance maps, not Autodesk assets. Rotate changes the reflected environment. Mirror finish defaults on; off retains the chrome material without the environment reflection.
- **Isocurve:** U, V or both, 1–50 curves per direction per face, optional curvature combs with density and scale. OCCT intersects each true surface isoparametric edge with the bounded face; holes split curves rather than being bridged by display lines.
- **Zebra:** Vertical/Horizontal reflected stripes, 1–100 repeats, 0–100% opacity, Lock Stripes and High Quality. Stripes use the reflection of the observer vector about exact sampled normals, rather than position-painted bands. Unlocked stripes respond to view changes; Lock captures the observer position until unlocked/relocked.

When visible skins overlap, the newest visible item of each style wins for that style. Environment provides reflective material, curvature map supplies the base colors, and zebra blends over the resulting reflection/light. Highest available tessellation is used per face. Hiding/deleting one style reveals the remaining styles; hiding all restores the original body materials. Curve overlays and skins obey active sections. Skin depth testing preserves solid occlusion; section caps keep their exact picking semantics. Center-of-Mass points remain Measure snaps and obey section clipping.

GPU geometry/materials are disposed on display replacement and all procedural textures are released on viewport disposal. Rendering is demand-driven. A picked flat-face section now retains its face-center pivot, so tilts and the triad stay at the selected face rather than the projected world origin.

## Verification

Commands:

    npm test
    npm run build
    npm run test:browser:surface
    npm run test:browser:analysis
    npm run test:browser:inspect

The surface browser suite executes both development and production with sandboxed Chromium/SwiftShader and fails on page, console or shader errors. It uses real pointer/keyboard selections and read-only DOM observations. Numerical tests additionally prove sphere/cylinder/plane curvature, trimmed-hole gaps, exact circle curvature and mixed face/body targets. Browser screenshots are written under .cache/surface-analysis/ui-evidence/.

Primary Autodesk references:
- [Inspect tools](https://help.autodesk.com/cloudhelp/ENU/Fusion-Model/files/SLD-INSPECT-TOOLS.htm)
- [Zebra](https://help.autodesk.com/cloudhelp/ENU/Fusion-Model/files/GUID-650F81AF-3744-460B-87DE-F2082E86FE5C.htm)
- [Curvature Map](https://help.autodesk.com/cloudhelp/ENU/Fusion-Model/files/GUID-11FD0802-0100-4131-88D7-37A41F74C6FB.htm)
- [Curvature Comb](https://help.autodesk.com/cloudhelp/ENU/Fusion-Model/files/GUID-45E6FC17-EF98-4BD5-9ECE-BD18CF3948C7.htm)
- [Isocurve](https://help.autodesk.com/cloudhelp/ENU/Fusion-Model/files/SLD-REF-ISOCURVE-ANALYSIS.htm)
- [Environment Map](https://help.autodesk.com/cloudhelp/ENU/Fusion-Model/files/SLD-ENVIRONMENT-MAP-ANALYSIS.htm)
