# Sketch Text

Design notes for **Sketch ▸ Create ▸ Text** (behaviour: `docs/FEATURES.md`, *Sketch Text*). Autodesk Fusion's sketch Text is
the reference; text on a path, fit-to-frame text, letter spacing and Explode Text are out of scope.

## Modules

| Module | Role |
| --- | --- |
| `src/sketch-text-model.js` | The entity's fields, validation, the font catalogue, profile keys (`text:<id>`), helpers that need no font |
| `src/sketch-text-fonts.js` | Reading the bundled fonts through OpenType.js: faces, glyph outlines in font units, kerning, overlap checks |
| `src/sketch-text-font-data.js` | Registers the bundled font files in the browser and the kernel worker (Vite `?inline`) |
| `src/text-geometry.js` | Bezier maths for outlines: subdivision, exact areas, intersection tests, display sampling |
| `src/sketch-text.js` | Layout, placed outlines, text components for profile detection, profile picking (`pickProfiles`, `profilePicked`, `profileTargets`) |
| `src/sketch-text-edit.js` | Pure sketch operations: create a text with its baseline, change its fields and angle |
| `src/sketch-text-ui.js`, `src/sketch-text.css` | The Text panel, placement, Edit Text, the context menu and the drawing of text in the sketch being drawn |

Everything except the UI module runs in Node without a DOM; Node reads the font files from `src/fonts/` directly.

## Font reading

The pinned `replicad` depends on `opentype.js` 2.0.0, which is therefore already installed and pinned in `package-lock.json`; it is
used directly, and no package is added. The bundled fonts are TrueType, so their glyphs are closed contours of lines and quadratic
Béziers (`glyph.path.commands`: M, L, Q, Z; C is accepted too). A contour is kept as those segments in font units; zero-length
segments are dropped and a quadratic whose control point lies on its chord becomes a line. Kerning uses the font's own table
(`getKerningValue`).

Bundled fonts (SIL OFL 1.1, unmodified, with their licence files in `src/fonts/`): Cantarell (Regular, Bold, Italic, Bold Italic;
about 45 KB each) and B612 Mono (Regular; about 140 KB). Both cover printable Latin-1. Larger families were not taken to keep the
download small; fonts whose licence notices carry personal contact details were not taken either.

## The entity

```
{ id, kind: 'text', line, text, font, height, bold?, italic?, halign, valign, mirror?, construction }
```

- `line` is the text's **baseline**: an ordinary construction line of the same sketch, owned by the text (one text per baseline;
  deleting either deletes both; its construction flag cannot be toggled). Its start point is the anchor and its direction the
  writing direction. This puts the text under the existing solver without new constraint kinds: Coincident, Fix, Horizontal,
  Vertical, Distance, Angle and the rest act on the baseline. Its length is set when the text is placed (the first line's width,
  at least the height) and has no meaning afterwards.
- `height` is the capital height in millimetres (`os2.sCapHeight`, or the height of "H"). Line pitch is the font's
  `hhea` ascender − descender + line gap.
- `halign` / `valign`: each line is placed left of, centred on or right of the anchor; the block's last baseline (bottom), first
  capital height (top) or the middle of the two sits on the anchor. `mirror` reflects the layout about the anchor's vertical.
- `bold` / `italic` are stored only when set, and only when the family has that style.
- A height expression is stored in the sketch's `expressions` under `text.<id>.height` (`parameters.js`), the same mechanism as
  a dimension's `dim.<id>`.

Projects with a text entity are file version 19 (version 18 is Extrude participating bodies, so a file with both is version 19);
the version rules are in the header of `src/project.js`.

## Geometry

Layout produces glyph origins in font units; placing maps font units to millimetres (scale `height / capHeight`, optional mirror)
and then rigidly onto the baseline. All three steps are similarity maps, so every line stays a line and every Bézier stays the
same Bézier with mapped control points: the outlines are exactly the font's curves. Profiles hand the kernel lines and cubic
Béziers (quadratics raised by one degree, an exact identity); the kernel builds them as exact `Geom_BezierCurve` edges, the same
path Insert SVG / DXF and fit-point splines use. Polygons sampled from the curves (tolerance height × 10⁻³) are used only to draw,
to test containment and to find a point inside a region.

### Profiles

General sketch curves go through the pairwise arrangement (`sketch-arrangement.js`). Text contours do not: a few hundred
characters are thousands of segments, and contours of a font never cross. Instead each contour becomes a component of its own
with one face (keyed `text:<id>:<char>.<contour>`), and nesting with the other components (and the other contours) is done by
the usual smallest-enclosing-region rule. A region is **ink** when it lies inside an odd number of its text's contours; the
counter of an "O" is then a hole in the "O" and a region of its own, as Fusion offers it.

What is refused, with a message, instead of repaired:

- a character the font lacks (the message names every missing character);
- a glyph whose own contours meet (some fonts draw accented letters with overlapping parts; none of the bundled Latin-1 glyphs do);
- letters that touch or overlap each other (tested pairwise on neighbouring glyphs whose boxes meet, by recursive Bézier
  subdivision to a tolerance of height × 10⁻⁶);
- a text whose outlines cross or touch another sketch curve, or another text.

The key `text:<id>` stands for all ink regions of the text. A single click picks it, so an Extrude stores that one key and follows
the string through later edits; Alt+click stores the key of one region.

### Performance

- The local outline (layout, contours, ink parity, interior points, touching checks) is cached by value of the fields that shape
  it; moving or turning the text re-places that outline only.
- Placed geometry and each text's components are cached by value and position; profile analysis is cached by sketch value
  (`analyzeSketchCached`).
- Host search (which region contains a contour) uses bounding-box prefilters; crossing tests against other curves use exact boxes
  for lines and padded boxes for curves before the exact test.
- In the sketch being drawn, a text's screen path and profile paths are re-projected only when the view or the text changes.
  Finished sketches draw text outlines and fills through the GPU sketch path (`sketch-drawing.js`), with one invisible pointer
  target per text.

Measured in a development build (headless Chromium, software rendering): 318 characters inside a plate profile give a preview in
about 0.1 s after typing, about 4.5 ms per pointer move in the sketch being drawn, and 60 frames per second while the camera
moves over the finished sketch. Profile analysis of that sketch in Node is about 25 ms.

## Decisions where the brief left a choice

- Placement is a click (or Local X / Y); a dragged frame is not offered because the frame follows from height and alignment.
- Single click picks the whole text (Fusion's behaviour); Alt+click picks one region. One region is one contour's area (a dotted
  "i" is two regions).
- Mirror and Sketch Pattern refuse text (patterning outlines would need pattern-owned texts); Move/Copy moves and copies text with
  a baseline of its own; the panel's Mirror flag flips a text.
- Construction text is drawn but makes no profiles.
