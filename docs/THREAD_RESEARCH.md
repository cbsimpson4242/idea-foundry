# Thread geometry research and mechanical audit

This is an implementation audit, not a claim to know Autodesk's proprietary geometry algorithm.
Research was performed against public Autodesk documentation, a published thread-data snapshot,
standards material and the actual OCCT BREP produced by this application.

## Documented Fusion behavior

[Autodesk ThreadInfo API](https://help.autodesk.com/cloudhelp/ENU/Fusion-360-API/files/fusion_ThreadInfo.htm)
describes a table lookup from type, designation, class and gender. It exposes separate major,
pitch and minor diameters, pitch and angle. API lengths are centimetres; this application uses
millimetres throughout. These units must not be mixed.

[Thread reference](https://help.autodesk.com/cloudhelp/ENU/Fusion-Model/files/GUID-C37E8172-DE94-4EB0-AFE3-9D3172328441.htm)
distinguishes cosmetic and modeled geometry, whole cylindrical face selection, full length,
offset/length and hand. The [Fusion threading guide](https://www.autodesk.com/products/fusion-360/blog/how-to-create-threads-in-fusion/)
explains the suggested standard size and changing the model when a different size is chosen.
[Manage Threads Library](https://help.autodesk.com/cloudhelp/ENU/Fusion-Model/files/SLD-MANAGE-THREADS-LIBRARY.htm)
documents built-in public definitions and custom hub definitions; their storage system is not
a reason to hard-code nominal diameter as all three profile dimensions.

[Autodesk's metric XML dimensional explanation](https://www.autodesk.com/jp/support/technical/article/caas/sfdcarticles/sfdcarticles/kA9Kf000000oOGc.html)
has an indexed summary stating that representative dimensions use tolerance-band midpoints
based on ISO 68-1 and ISO 965-1. The full article was not retrievable here (HTTP 403); this is
not a substitute for inspecting the current installed Fusion thread library.

## Public dimensional references and explicit limits

[NBK basic metric profile](https://www.nbk1560.com/images/en/product/technical_data/meternezi_NBK/meternezi_NBK_1.pdf)
shows the 60-degree axial profile. With pitch P and fundamental triangle H = sqrt(3) P / 2,
basic pitch diameter is D - 3H/4 and basic internal minor diameter is D - 5H/4.
These basic values alone do not reproduce a tolerance-class representative thread.

The M6x1 6g / 6H triples below match the observed Fusion XML quoted in this
[firsthand Autodesk forum example](https://forums.autodesk.com/t5/fusion-manufacture-forum/m49x1-thread/td-p/12481956).
The [public ISOMetricprofile.xml snapshot](https://gist.github.com/PolGuixe/e04304b95d3e1f09b44b573b1a351598)
contains the M45x4.5 record used to investigate the user's shaft. Only these compared
records were selected; the snapshot is not presented as Autodesk's current authoritative library.
Its raw revision is 50e9f8863e2b47a30448aaadab3cbbe47b7ef64a.

| Designation / gender | Major diameter | Pitch diameter | Minor diameter |
| --- | ---: | ---: | ---: |
| M6x1 external 6g | 5.884 | 5.268 | 4.7435 |
| M6x1 internal 6H | 6.147 | 5.425 | 5.035 |
| M45x4.5 external 6g | 44.687 | 41.8962 | 39.5358 |
| M45x4.5 internal 6H | 45.4823 | 42.2347 | 40.4636 |

Other listed metric sizes use a clearly identified basic maximum-material profile with
external fundamental allowance, rather than falsely claiming the same representative midpoint.
Allowance values are taken from the g column in the publicly available Table 1 of
[ISO 965-1:2013 preview](https://cdn.standards.iteh.ai/samples/57778/765c17fc0f7946ff850db22b43920f09/ISO-965-1-2013.pdf).
Unified sizes use a basic 60-degree profile with an explicit small allowance; they do not
claim complete ASME class 2A/2B tolerance-band reproduction. This distinction is returned
as the profile basis. No certification, gauge conformance or printer-specific fit is implied.

## Newly confirmed root cause of the "line-like threads" reports

The user's most recent screenshot (volume 1963.495 mm³) was **not** a Modeled thread. The user has
confirmed Modeled was unchecked. A drawn Ø10 × 25 mm XZ cylinder with cosmetic M10 × 1.5 keeps
volume 1963.4954084936207 mm³ and a smooth silhouette with line overlays; enabling Modeled on the same
feature gives 1604.6960775835328 mm³ with physical grooves. Earlier statements that the user's screenshot showed a modeled thread are superseded.
Cosmetic appearance on a smooth cylinder is expected, and Autodesk documents it that way:
[Autodesk: cosmetic threads are appearance, modeled threads cut geometry](https://help.autodesk.com/cloudhelp/ENU/Fusion-Model/files/GUID-7BD8CD24-27C1-4427-8499-29CC6827B902.htm).
The contributing cause was the UI: every command reset to `modeled:false`, and Remember Size also
stored the mode, so an old cosmetic choice could override. The UI now starts Modeled (an intentional
difference from Fusion, not a parity claim), remembers the applied mode separately and labels which
mode is active. No profile or kernel geometry was changed. This is not the full or current Fusion
thread library and makes no certified-fit claim.

## Findings from the previous implementation

1. The old axial section did have approximately the expected nominal 60-degree flanks
   and pitch. A screenshot alone was insufficient to diagnose mechanical correctness.
2. It ignored separate class-dependent diameter triples and used a flat external root.
   It did not establish a complementary bolt/hole phase or test the engagement.
3. Two matching M6 specimens at the application's original common starting phase had
   12.420332 mm3 solid interference. A half-pitch rephasing removed that interference:
   phase alignment is necessary, not evidence that arbitrary starting phases must mate.
4. Both the outer and inner faces of an annular nut can have the same geometric center.
   Center-only lookup therefore rejected a perfectly reasonable nut face as ambiguous.
5. A long periodic swept cutter could pass BRepCheck yet produce an unchanged Boolean cut
   at particular rotations. The reproducible probe gave correct removal at 0/90 degrees,
   no meaningful removal at 180 degrees, and correct removal again for a one-turn cutter.
   Disabling inverted-solid checking and changing Boolean fuzzy tolerance did not repair it.
   This is evidence from this OCCT build, not a general assertion about Fusion or all kernels.

## Revised construction

The cutter now uses the three profile diameters. Straight axial flanks retain 60 degrees.
External roots are circular and tangent to both flanks; the radius is derived from the
specified minor/pitch diameters. Internal roots remain flat. Their groove is half a pitch
out of phase with the bolt groove so the default common-origin pair is complementary.

[OCCT pipe-shell documentation/source](https://github.com/Open-Cascade-SAS/OCCT/blob/master/src/ModelingAlgorithms/TKOffset/BRepOffsetAPI/BRepOffsetAPI_MakePipeShell.hxx)
documents the available sweep frames. We keep Frenet transport after measuring its axial
sections, rather than assuming a frame change would solve a Boolean classification failure.

Instead of one long periodic pipe face, we sweep one complete turn, translate matching copies,
unite the copies using a pitch-scaled numerical seam tolerance, and clip the requested axial
interval. Cuts retain bounded surface domains. Merely collecting touching turns in a compound
was not sufficient; it left seam artifacts that failed the section and screw-motion tests. This maintains the same helical kinematics while avoiding the observed long-face
classification failure. The complete result still must be one valid positive-volume solid.
Thread mesh tolerance is relative to pitch so fine grooves are not flattened by a fixed
coarse display tolerance. Cylinder references are disambiguated by internal/external gender.

## Required mechanical evidence

- Inspect exact BREP axial sections at more than one angular plane; measure flank angles,
  major/minor radii, root curvature and repeated pitch.
- Test common-axis bolt/nut interference, then rotate by an angle and translate by
  pitch * angle / 360 with the appropriate hand. The pair must remain non-interfering.
- Use negative controls: rotation without its matching translation, wrong hand and wrong pitch.
  Those controls must interfere, otherwise the test could be passing empty or unrelated shapes.
- Include the user's M45 case and a Unified pair, annular nuts, partial axial bounds,
  arbitrary orientation and document transactions.
- Browser screenshots are supplementary display evidence, not a mechanical fit test.

Physical fabrication and a comparison with a current installed Fusion thread library have not been done.
