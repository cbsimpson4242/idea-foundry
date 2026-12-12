# Thread

Create > Thread (or the Thread ribbon button) adds a timeline feature to exact solid bodies.
Select one or more whole cylindrical walls in the viewport; clicking a selected face removes it.
The first face suggests a thread size appropriate to its diameter (M45 for a 44.721 mm shaft; its actual external major is 44.687 mm). A remembered, unrelated small size does not override that suggestion. Explicit size changes update the modeled region.

- ISO Metric profile: M2–M64 at the sizes and pitches listed in src/thread.js.
- Unified Screw Threads: #4–1/2 inch, UNC/UNF at the listed sizes.
- External classes: 6g / 2A; internal classes: 6H / 2B.
- Right or left hand; full length or offset and length from either end.
- **Modeled (physical geometry) is the default for new Thread sessions in the UI.** Cosmetic is
  appearance only: a depth-tested helical line indication on the original geometry. It cuts no
  grooves, so the solid, its volume and its silhouette are unchanged and look like a smooth
  cylinder. This is expected for cosmetic threads (Autodesk documents cosmetic as appearance and
  modeled as an actual cut: https://help.autodesk.com/cloudhelp/ENU/Fusion-Model/files/GUID-7BD8CD24-27C1-4427-8499-29CC6827B902.htm).
  Defaulting to Modeled is an intentional difference from Fusion, chosen because physical threads
  are what is wanted here; it is not a claim of exact Fusion parity. The pure `defaultThread()` API
  is unchanged (`modeled:false`); only the panel starts checked.
  The panel states the mode in a bold readout at the top ("Modeled — physical geometry…" or
  "Cosmetic — appearance only: no physical grooves…"); the checkbox is labelled Modeled (physical).
  After OK the status line summarises committed threads ("threads: 1 modeled (physical)" or
  "1 cosmetic (appearance only, no grooves)") and the timeline tile's title and accessible text
  end in Modeled or Cosmetic. To change a cosmetic thread, double-click its timeline tile and check Modeled.
- The last mode applied with OK is remembered in its own browser key
  (`idea-foundry.thread-mode.v1`, `{version:1,modeled:boolean}`, validated on read), independent of
  Remember Size. Unchecking Modeled stays possible and is respected next time. Editing an existing
  thread always shows that feature's stored mode; Cancel changes neither feature nor preference; an edit
  records a preference only if it changed the mode. A legacy Remember Size record that holds
  `modeled:false` is ignored for the mode, so an old cosmetic setting cannot silently override.
- Modeled cuts a swept 60° profile into the actual BREP. Dimensions come from
  src/thread-profile.js: separate major, pitch and minor diameters, a rounded tangent root on
  external threads and a flat root on internal ones. The internal groove is half a pitch out of
  phase with the external one, so a default bolt/nut pair is complementary.
  Each one-turn helical tool is kept as a bounded surface domain; the turns are fused with a
  small pitch-scaled seam tolerance and clipped to the specified axial interval. A single
  long periodic sweep, or a bare compound of touching turns, was not reliable in this OCCT build
  (see THREAD_RESEARCH.md). The result must be one valid solid.
  The threaded region is first resized to the actual external major (or internal minor) diameter
  of the chosen profile, not its nominal size; material outside the requested interval is preserved.
  The mesh tolerance is relative to pitch so fine grooves stay visible.
- The panel shows the nominal designation and the actual major, pitch and minor diameters,
  pitch and 60° angle, plus the profile basis. Resizing is shown as
  Ø(current) → Ø(actual) with the nominal size, e.g. Ø44.721 → Ø44.687 mm for nominal M45.
- Preview changes no accepted history. OK commits one transaction; Cancel discards.
  Double-click the timeline tile to edit. Suppression, rollback, deletion dependencies,
  Undo/Redo, library/document JSON replay and subsequent rigid moves are supported.
- Remember Size saves the thread definition, class and direction in this browser (no longer the mode; see above).

## Scope and fit limits

Two profile bases are reported (`dimensions.basis`) and shown in the panel:

- **Reference dimensions**: M6 × 1 and M45 × 4.5 use the published Fusion thread-library values
  documented in THREAD_RESEARCH.md (external 6g and internal 6H). That is a stored copy of those
  records, not the current Fusion library.
  M6 × 1 external: major 5.884, pitch 5.268, minor 4.7435. M45 × 4.5 external: 44.687, 41.8962, 39.5358.
- **Basic profile with standard clearance**: every other size is the basic 60° maximum-material
  profile with an ISO 965-1 fundamental allowance (metric, external) or a small fixed allowance
  (Unified). The class (6g/6H/2A/2B) is retained as a label; the full class tolerance tables are
  not applied.

This is not the full Fusion thread engine or library, a certified fit calculation, or support for
tapered, interrupted, perforated or partial cylindrical walls. Gauge conformance or printer-specific
fit is not claimed. Mating pairs have been verified mathematically in the exact BREP (see
`tests/thread-mechanics.test.js`); physical fabrication has not been tested.
Modeled threads adjust a nonstandard shaft or bore to the actual profile diameter, including
adding or removing material as required. Cosmetic threads remain annotations on the original
geometry. Resizing is reported in the panel; no separate confirmation is required. Duplicate threads on the same face are refused.
A support face picked on a named face stores the face's persistent name beside its body and
exact centre ([TOPOLOGY_NAMING.md](TOPOLOGY_NAMING.md)): it is found by that name first, so the
thread follows an upstream move or resize of its cylinder, and the stored body and centre are
brought up to date with it. A support without a name (a file saved before names) is found by its
exact face centre as before; a support that is really gone, or ambiguously replaced, fails with a
repair message; repair by reopening and reselecting. A modeled thread keeps the names of the faces
it does not replace (its Booleans are named through OpenCascade's history), so a face picked on a
threaded body afterwards, its cap for example, follows upstream edits too. Two walls with the same exact
centre (a tube's bore and its outside) each take their own thread: a wall already has a thread only when an
earlier thread is on a face of its names (by its radius where there are no names).
Modeled threads are limited to 80 turns per face and eight selected faces per operation.
No tapered leads, runouts, or automatic chamfers are generated.

## Interactive preview

A modeled full-length external thread on one simple capped cylinder shows a provisional
physical surface while the exact BREP build is still running. The body must be one external
cylindrical wall, two end planes, and the solid volume of that cylinder. The surface uses the
same `axialThreadRadius` profile and the same minimal Z-to-axis placement as the kernel,
including a reversed thread that starts at the far cap. The panel reads
"Interactive preview · calculating exact geometry". OK stays disabled until the exact result
matches the current candidate. The provisional mesh is display-only: it is not the accepted
mesh, and it is not written into history, export, or the frozen face-pick topology. Other
bodies keep their triangles and groups. Partial threads, internal threads, cosmetic threads,
more than one face, an existing cosmetic thread on that body, and any body whose volume no
longer matches the plain cylinder keep today's exact preview with no provisional surface.

On one development machine an M12 × 1.75 × 25 mm provisional surface was 66,146 vertices
in 27 ms, with a measured chord of 0.0158 mm against the pitch/64 tolerance of 0.0273 mm.
A hand change in headless Chromium updated the drawn buffer in the synchronous UI handler
in 66 ms (generation 29 ms, viewport upload and render 8 ms). Timings vary with hardware.

## Verification

- node --test tests/thread.test.js: exact OCCT internal/external solid geometry, both hands,
  axial clipping from both ends, arbitrary orientation, multiple bodies, failure recovery,
  cosmetic volume, moves/patterns/visibility, JSON replay and editor transactions.
- node --test tests/thread-profile.test.js and tests/thread-mechanics.test.js: catalogue profile
  checks, BREP axial sections at two angles (60° flanks, root curvature, pitch), and bolt/nut
  engagement: coupled rotation plus pitch advance has zero overlap; rotation without advance interferes.
- CHROMIUM_PATH=<path> npm run test:browser:thread: real UI and worker, face picking,
  validation recovery, modeled/cosmetic, timeline edits, cancel, Undo/Redo and narrow viewport.
  Also the fresh Modeled default, mode kept by the first face pick, explicit Cosmetic remembered
  independently of Remember Size, edit conversion, Cancel, legacy stale preference, and the
  confirmed drawn Ø10 × 25 mm XZ M10 × 1.5 shaft in both modes (volumes, overlay, measured silhouette).
  tests/thread.test.js adds the same shaft through the real kernel mesh (vertex radii).
  Includes the reported 44.721 mm horizontal shaft, Modeled before face pick, stale M3 settings,
  M45 suggestion, the actual-dimension and profile-basis readout (reference for M6/M45, basic
  clearance for M42), increased rendered helical mesh and explicit resizing to M42.
- node --test tests/thread-preview.test.js: provisional mesh frame, cylinder detection,
  profile positions, closed caps, outward normals, untouched bodies, and native BREP sections
  for hand, reversal, -Z, +X and a tilted axis.
- CHROMIUM_PATH=<path> node tests/thread-performance-browser.js: withholds the exact worker
  reply, changes hand and size, and checks the provisional label, disabled OK, unchanged
  accepted volume and feature count, the latest exact volume, and Cancel. The existing rapid
  M16/M12 queue check still passes. Set MACHINE_LABEL to tag its JSON output with the machine it ran on.
  The full Thread browser runner covers partial, cosmetic, M45/M42 resize, and the confirmed
  Ø10 × 25 mm shaft.
- After building, the runner exercises development and built bundles; set THREAD_BROWSER_DEV_ONLY=1 to skip the built bundle.
