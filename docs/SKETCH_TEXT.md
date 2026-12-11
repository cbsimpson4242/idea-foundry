# Sketch Text

Design notes for **Sketch ▸ Create ▸ Text** (behaviour: `docs/FEATURES.md`, *Sketch Text*). Autodesk Fusion's sketch Text is
the reference; text on a path, fit-to-frame text, letter spacing and Explode Text are out of scope.

## Modules

| Module | Role |
| --- | --- |
| `src/sketch-text-model.js` | The entity's fields, validation, the font catalogue, profile keys (`text:<id>`), helpers that need no font |
| `src/sketch-text-fonts.js` | Reading the bundled fonts through OpenType.js: faces, glyph outlines in font units, kerning, overlap checks |
| `src/sketch-text-font-loader.js` | Browser only: fetches a bundled font file on first use (Vite `?url`, a hashed asset), once, and hands workers copies |
| `src/sketch-text-font-provider.js` | Where the engine-worker clients (`kernel-client.js`, `analysis-client.js`) pass a worker's font request |
| `src/sketch-text-font-worker.js` | In an engine worker: which fonts a request needs, asking the page for them, receiving the bytes |
| `src/sketch-text-kernel.js` | Exact union of touching letters (OCCT Boolean fuse) when a profile face is built |
| `src/text-geometry.js` | Bezier maths for outlines: subdivision, exact areas, intersection tests, display sampling |
| `src/sketch-text.js` | Layout, placed outlines, text components for profile detection, profile picking (`pickProfiles`, `profilePicked`, `profileTargets`) |
| `src/sketch-text-edit.js` | Pure sketch operations: create a text with its baseline, change its fields and angle (carrying letter identities) |
| `src/sketch-text-ui.js`, `src/sketch-text.css` | The Text panel, placement, Edit Text, the context menu and the drawing of text in the sketch being drawn |

Everything except the UI module runs in Node without a DOM; Node reads the font files from `src/fonts/` directly.

## Font reading

The pinned `replicad` depends on `opentype.js` 2.0.0, which is therefore already installed and pinned in `package-lock.json`; it is
used directly, and no package is added. The bundled fonts are TrueType, so their glyphs are closed contours of lines and quadratic
Béziers (`glyph.path.commands`: M, L, Q, Z; C is accepted too). A contour is kept as those segments in font units; zero-length
segments are dropped and a quadratic whose control point lies on its chord becomes a line. Kerning uses the font's own table
(`getKerningValue`).

`tests/sketch-text-dependency.test.js` fails with a plain message if that transitive package goes missing, is no longer the one
replicad uses, or changes major version (the code relies on the 2.x API).

Bundled fonts (SIL OFL 1.1, unmodified, with their licence files in `src/fonts/`): Cantarell (Regular, Bold, Italic, Bold Italic;
about 45 KB each) and B612 Mono (Regular; about 140 KB). Both cover printable Latin-1. Larger families were not taken to keep the
download small; fonts whose licence notices carry personal contact details were not taken either.

### Loading

The font files are not in any script bundle. `sketch-text-font-loader.js` imports each with Vite's `?url`, so the build emits them
as hashed files in `dist/assets/` (served as `font/ttf`, immutable and gzip-compressible by `deploy/serve.py`, and by `vite
preview` in the browser gate's production mode). Nothing is fetched at start-up. Layout asks for a font it lacks
(`sketch-text-fonts.js` `fontFace`): the page then fetches the file once, and layout reports the text as *loading* (a
`FontLoading` error with `fontLoading`), a state that no cache keeps. When the bytes arrive, listeners (`onFontsChanged`) draw the
sketch and the Text preview again. Opening the Text tool asks for the font last used, so the preview is ready by the first click.

An engine worker (the kernel worker, the analysis worker) checks each request: if the features hold text in a font it lacks, it
posts `{ type: 'font-request', files }` once per file and holds the request; the client passes it to the loader, which answers
with a copy of the page's bytes, transferred (`{ kind: 'font', file, bytes }`), or with the reason it could not load the file. The
worker takes font answers straight from its message event (its request queue is the thing waiting), registers the bytes and runs
the request. A file is fetched over the network once per page however many workers use it.

Bundle sizes (production build, bytes, before → after moving the fonts out): main script 3,256,741 → 2,835,312; kernel worker
1,599,529 → 1,177,076. The five font files are 322,000 bytes together and load only for documents with text.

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
- `charIds` / `nextCharId` (see *Letter identities*) are stored only once the identities differ from the positions.
- A height expression is stored in the sketch's `expressions` under `text.<id>.height` (`parameters.js`), the same mechanism as
  a dimension's `dim.<id>`.

### Letter identities

Each character (code point, line breaks included) has an identity, and a letter region's key is
`text:<id>:<identity>.<contour>`. A new text numbers its characters 0, 1, 2 …; while they are still the positions nothing extra is
stored. When the string changes (`updateText`), the characters the edit keeps carry their identities over, found by the common
prefix and suffix of the old and new strings and a longest common subsequence of the rest (bounded: beyond 4 × 10⁶ cells the
middle simply gets new identities); new characters get fresh identities from `nextCharId`. So a picked "B" in "AB" is still the
same key in "XAB", and a picked key whose character was deleted or replaced resolves to nothing: the feature fails with *The
picked letter is no longer in this text: select the letter again.* rather than taking another letter. The counter of an "O" is
`.1` of the "O"'s identity; changing "O" to "B" gives the "B" a new identity, so the old counter is refused too.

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
characters are thousands of segments, and contours of a font never cross. Instead each glyph (or cluster of touching glyphs,
below) becomes a component of its own, each contour a face (keyed `text:<id>:<identity>.<contour>`), and nesting with the other
components (and the other contours) is done by the usual smallest-enclosing-region rule. A region is **ink** when it lies inside an odd number of its text's contours; the
counter of an "O" is then a hole in the "O" and a region of its own, as Fusion offers it.

What is refused, with a message, instead of repaired:

- a character the font lacks (the message names every missing character);
- a glyph whose own contours meet (some fonts draw accented letters with overlapping parts; none of the bundled Latin-1 glyphs do);
- a letter that reaches into another letter's counter (the two letters are named);
- touching letters whose union is not one exact face (they meet only at a point, or OCCT cannot fuse them): named by character;
- a text whose outlines cross or touch another sketch curve, or another text.

### Touching letters

Letters of one text may touch or overlap (in the bundled fonts: "fï" in every Cantarell style, a row of em dashes in every style,
and many bold or italic pairs such as "Tï"; "ff", "fi", "rt" and "____" do not touch in any of them). Glyphs whose boxes meet are
tested pairwise by recursive Bézier subdivision (tolerance height × 10⁻⁶); a union-find groups touching glyphs into a
**cluster**. Within a cluster, nesting ignores the other glyphs' contours, and the contours that meet (directly or through each
other) form a **union**. The profile of every contour in a union carries `unite: '<text>#<n>'` and `uniteLabel` (the characters,
quoted), and a host region whose holes include united contours carries the same mark on them.

Picking merges profiles with the same `unite` into one profile with `parts` (`sketch-text.js` `united`). The kernel builds that
profile (`sketch-text-kernel.js`) by fusing the parts' exact faces with `BRepAlgoAPI_Fuse`, then `SimplifyResult(false, true)`:
coplanar faces are merged, edges are left alone, so every edge is still the font's exact line or Bézier (merging edges would
approximate them; it changed an area in the fourth decimal). A host with united holes is its outer face minus the fused holes
(`BRepAlgoAPI_Cut`). The result must be exactly one valid face (BRepCheck), or the profile is refused with the characters named.
The kernel tests compare the volumes with inclusion–exclusion of the letters' exact areas to 10⁻⁷.

The key `text:<id>` stands for all ink regions of the text. A single click picks it, so an Extrude stores that one key and follows
the string through later edits; Alt+click stores the key of one region.

### Performance

- The local outline (layout, contours, ink parity, interior points, touching checks) is cached by value of the fields that shape
  it; moving or turning the text re-places that outline only.
- Placed geometry and each text's components are cached by value and position; profile analysis is cached by sketch value
  (`analyzeSketchCached`).
- Host search (which region contains a contour) uses bounding-box prefilters. For crossing tests every other curve is cut into
  chunks (256 samples, each chunk's box padded by half its chord plus 10⁻⁶ mm, which covers the arc between samples); a glyph,
  then a contour, then a segment is tested exactly only against the chunks its box meets. A 289-character text inside a circle
  analyses in about 36 ms (about 900 ms when every piece was tested against the whole circle), 26 ms after moving it.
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
- Construction text is drawn but makes no profiles; in a finished sketch its letters are a double-click target that opens Edit Text.
- Revolve and Sweep pick the whole text like Extrude; Loft keeps one region per section, since a whole text is many sections.
- Letters that meet only at a point are refused rather than united: their union is not one face.
