# Sketch Text

Design notes for **Sketch ▸ Create ▸ Text** (behaviour: `docs/FEATURES.md`, *Sketch Text*). Autodesk Fusion's sketch Text is
the reference; text on a path, fit-to-frame text, letter spacing and Explode Text are out of scope.

## Modules

| Module | Role |
| --- | --- |
| `src/sketch-text-model.js` | The entity's fields, validation, the font catalogue, profile keys (`text:<id>`), helpers that need no font |
| `src/sketch-text-fonts.js` | Reading the bundled fonts with Replicad's OpenType.js: faces, glyph outlines in font units, kerning, overlap checks |
| `src/sketch-text-font-urls.js` | The font files' URLs (Vite `?url`: hashed assets), for the loader and the geometry cache key |
| `src/sketch-text-font-fetch.js` | Fetching one font file: stall timeout, 404 / 410, the messages |
| `src/sketch-text-font-loader.js` | Browser only: fetches a bundled font file on first use, once, and hands workers copies |
| `src/sketch-text-font-provider.js` | Where the engine-worker clients (`kernel-client.js`, `analysis-client.js`) pass a worker's font request |
| `src/sketch-text-font-worker.js` | In an engine worker: which fonts a request needs, asking the page for them, receiving the bytes |
| `src/sketch-text-kernel.js` | Exact union of touching letters (OCCT Boolean fuse) when a profile face is built |
| `src/text-geometry.js` | Bezier maths for outlines: subdivision, exact areas, intersection tests, display sampling |
| `src/sketch-text.js` | Layout, placed outlines, text components for profile detection, profile picking (`pickProfiles`, `profilePicked`, `profileTargets`) |
| `src/sketch-text-edit.js` | Pure sketch operations: create a text with its baseline, change its fields and angle (carrying letter identities) |
| `src/sketch-text-ui.js`, `src/sketch-text.css` | The Text panel, placement, Edit Text, the context menu and the drawing of text in the sketch being drawn |

Everything except the UI module runs in Node without a DOM; Node reads the font files from `src/fonts/` directly.

## Font reading

The pinned `replicad` carries OpenType.js 2.0 inside its own bundle, and the page and the engine already load Replicad. Fonts are
parsed with that copy, through `replicad.loadFont(buffer, family, true)` and `getFont(family)` (`sketch-text-fonts.js`
`parseFont`): Replicad reads an ArrayBuffer before its first `await`, so the font is there when the call returns. Importing the
`opentype.js` package instead put a second copy of the parser (about 245 KB) into each bundle. No package is added. The bundled fonts are TrueType, so their glyphs are closed contours of lines and quadratic
Béziers (`glyph.path.commands`: M, L, Q, Z; C is accepted too). A contour is kept as those segments in font units; zero-length
segments are dropped and a quadratic whose control point lies on its chord becomes a line. Kerning uses the font's own table
(`getKerningValue`).

`tests/sketch-text-dependency.test.js` fails with a plain message if a Replicad update changes that contract (no `loadFont` or
`getFont`, or a font registered only after an `await`) or the parser's API that sketch text uses.

Bundled fonts (SIL OFL 1.1, unmodified, with their licence files in `src/fonts/`): Cantarell (Regular, Bold, Italic, Bold Italic;
about 45 KB each) and B612 Mono (Regular; about 140 KB). Both cover printable Latin-1. Larger families were not taken to keep the
download small; fonts whose licence notices carry personal contact details were not taken either.

### Loading

The font files are not in any script bundle. `sketch-text-font-urls.js` imports each with Vite's `?url`, so the build emits them
as hashed files in `dist/assets/` (served as `font/ttf`, immutable and gzip-compressible by `deploy/serve.py`, and by `vite
preview` in the browser gate's production mode). Nothing is fetched at start-up. Layout asks for a font it lacks
(`sketch-text-fonts.js` `fontFace`): the page then fetches the file once, and layout reports the text as *loading* (a
`FontLoading` error with `fontLoading`), a state that no cache keeps. When the bytes arrive, listeners (`onFontsChanged`) draw the
sketch and the Text preview again. Opening the Text tool asks for the font last used, so the preview is ready by the first click.

An engine worker (the kernel worker, the analysis worker) checks each request: if the features hold text in a font it lacks, it
posts `{ type: 'font-request', files }` once per file and holds the request; the client passes it to the loader, which answers
with a copy of the page's bytes, transferred (`{ kind: 'font', file, bytes }`), or with the reason it could not load the file. The
worker takes font answers straight from its message event (its request queue is the thing waiting), registers the bytes and runs
the request. A file is fetched over the network once per page however many workers use it. A document opened in a fresh page is
therefore first built with its text: no model without it is shown or kept (the sketch text browser scenario opens a saved
document in a new browser context and checks every volume shown).

Failures (`sketch-text-font-fetch.js`): a fetch that receives nothing for 20 s (`FONT_STALL_MS`; a slow link that keeps
delivering is not cut off) is aborted with *The font file … did not arrive (nothing received for 20 s). Check the connection; it
is tried again with the next change.*; a file the server no longer has (404, 410: the page belongs to a release that has since been
replaced) says *… Save your work, then reload the page.* The message reaches layout (the sketch shows it instead of the text) and
the waiting worker (the request fails with it). The file is fetched again the next time it is asked for: the next change of the
document, or the Text tool opening. While the page has not answered a worker's font request, `kernel-client.js` does not count
the worker as hung: its grace rule (an abandoned request still running after 2 s gets the worker replaced when something waits)
starts the period again, because a new worker would only wait for the same file.

The geometry cache (`geometry-cache.js`) keys its entries by the engine build, which was the hashed worker file name. The fonts are
no longer inside the worker, so the key also carries a digest of the font files' hashed names (`engineKey({ fonts })`): replacing a
font file in a release misses the entries built with the old one. A font name without a content hash turns the cache off.

Bundle sizes (production build, bytes; gzip in brackets):

| | Main script | Kernel worker |
| --- | --- | --- |
| `main` at the last merge (15b8264) | 2,563,917 (804,495) | 936,209 (305,263) |
| This branch, previous review (0b81c5c) | 2,846,738 (886,902) | 1,185,908 (376,615) |
| This branch now | 2,607,783 (821,295) | 961,276 (315,511) |
| Now against `main` | +43,866 (+16,800) | +25,067 (+10,248) |
| Now against the previous review | −238,955 (−65,607) | −224,632 (−61,104) |

The previous review's build was made on an older `main`, so the difference against it also holds what `main` itself has added
since. What text adds to the start-up bundles is its own code; the five font files (321,960 bytes together) load only for
documents with text. Before the fonts moved out (first review) the bundles were 3,256,741 and 1,599,529 bytes.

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
`text:<id>:<identity>.<path>` (the path is described under *Region paths*). A new text numbers its characters 0, 1, 2 …; while they are still the positions nothing extra is
stored. When the string changes (`updateText`), the characters the edit keeps carry their identities over, found by the common
prefix and suffix of the old and new strings and a longest common subsequence of the rest (bounded: beyond 4 × 10⁶ cells the
middle simply gets new identities); new characters get fresh identities from `nextCharId`. So a picked "B" in "AB" is still the
same key in "XAB", and a picked key whose character was deleted or replaced resolves to nothing: the feature fails with *The
picked letter is no longer in this text: select the letter again.* rather than taking another letter. The counter of an "O" is
`.o0/1h0/1` of the "O"'s identity; changing "O" to "B" gives the "B" a new identity, so the old counter is refused too.

### Region paths

A font or style change keeps the identities, so the rest of the key must not depend on the font's own contour order either (one
font draws the dot of an "i" first, another the stem). The path names what the region is in its letter (`regionKeys` in
`sketch-text.js`): one step per nesting level inside the letter, `o<k>/<n>` for the k-th of n outlines (islands) and `h<k>/<n>` for
the k-th of n holes in the outline above it. "i" is `o0/2` (stem) and `o1/2` (dot); "B" is `o0/1`, with counters `o0/1h0/2`
(lower) and `o0/1h1/2` (upper); "O" is `o0/1` and `o0/1h0/1`. Siblings are ordered by the centres of their boxes in the glyph's
own units, before mirroring: bottom to top when their centres are at least 0.15 of the capital height apart, left to right when
they are within 0.05 of it in height and at least 0.1 apart across. The counts are part of the key, so a letter drawn with
another structure has no region for an old key: in Cantarell Bold the "®" has two holes where Regular has one hole holding an
island, and a picked region of it is refused after the change. Siblings that neither rule orders (the two halves of the counter
of an "ø", split diagonally) cannot be matched in another font: their steps also name the font file (`~Cantarell-Regular`), so
they hold in that font and style only and are refused after a change. In the bundled fonts that is "ø" and "Ø" (all or some
styles) and "®" in bold; every other printable Latin-1 region keeps its key through every change of font and style that keeps its
letter's structure, and a check over all of them found no region whose key moved to another part of its letter.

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
below) becomes a component of its own, each contour a face keyed `text:<id>:<identity>.<path>` (the region path, see *Region
paths*), and nesting with the other components (and the other contours) is done by the usual smallest-enclosing-region rule. A
region is **ink** when it lies inside an odd number of its text's contours; the counter of an "O" is then a hole in the "O" and a
region of its own, as Fusion offers it.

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

The instant Extrude preview (`extrude-proxy.js`, drawn before the exact preview arrives) draws a united profile as every one of its
parts (their prisms overlap where the letters do). A region around touching letters has overlapping holes, which no cap can be laid
over; it has no instant preview and shows the exact one when it comes.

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
