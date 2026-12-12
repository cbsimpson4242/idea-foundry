// Sketch text (Fusion: Sketch > Create > Text): a text entity kept as text, its layout in a bundled font and the exact outlines
// that make its profiles. Pure data and maths: no DOM, no kernel.
//
// The entity (sketch-model.js):
//   { id, kind: 'text', line, text, font, height, bold?, italic?, halign, valign, mirror?, construction }
// `line` is the text's baseline: a construction line of the same sketch, owned by the text, from the anchor point (its start) along
// the writing direction (towards its end). The anchor and the angle are therefore ordinary sketch geometry: Coincident, Distance,
// Fix, Horizontal, Vertical, Parallel and Angle constrain and dimension them like any other point and line, and dragging the end
// turns the text. `text` may hold several lines ('\n'); `font` is a bundled family (sketch-text-fonts.js) and `bold` / `italic`
// pick its styles where the family has them; `height` (mm) is the height of a capital letter; `halign` (left | center | right) says
// where each line stands relative to the anchor and `valign` (bottom | middle | top) where the block does: bottom puts the last
// line's baseline on the anchor, top the first line's capital height, middle halfway between. `mirror` flips the text about the
// anchor across the writing direction (it reads backwards, as on a stamp).
//
// Geometry. Each glyph contour is placed exactly: its lines and Beziers go through the same affine map (font units -> mm, then the
// baseline frame), so a contour stays the font's own curve. Contours of a font are simple closed loops that do not meet, nested
// to make holes; a glyph whose contours meet (as some accented letters are drawn) or a text that crosses other sketch curves or
// another text is refused with a message naming them, never patched up. Profiles (sketch-profiles.js): every contour encloses a
// region; regions nest like other closed geometry, so the inside of an "O" is a hole in its ring and is itself a region. A region
// is ink when it lies inside an odd number of the text's own contours.
//
// Letters of one text that touch or overlap (italic "ff", a row of underscores) form a cluster: each letter is still a region of
// its own (picked alone it is exactly its own outline), but its ink regions carry `unite` and are united exactly by the kernel when
// more of them are built together (sketch-text-kernel.js), and a region around the cluster has the cluster's outline cut out of it
// (its hole loops carry `unite` too). A letter that reaches into the counter of another letter of its cluster is refused, naming
// both: the counter would no longer be one region.
//
// Region keys are `text:<id>:<letter>.<path>`: the letter's identity (sketch-text-model.js charIdsOf: it stays with the letter
// when the string is edited around it) and which region of the letter it is, by meaning (regionKeys: the outline or the n-th hole,
// ordered by position, with their counts), so a change of font or style keeps a picked counter a counter. A key whose letter, or
// whose region of the letter, is gone gives "The picked letter is no longer in this text". The key `text:<id>` stands for all the ink regions of the text, so an Extrude that picked the whole
// text follows its string when it changes.
import { fontFace, glyphIndex, glyphOf, glyphOverlaps, kerning, contoursMeet } from './sketch-text-fonts.js';
import { charIdsOf, fontFile, isText, textKey, TEXT_KEY, wholeTextId } from './sketch-text-model.js';
import { boxOf, boxesApart, pieceArea, samplePiece, toCubic } from './text-geometry.js';
import { curveSamples, pointInPolygon, widestStretch } from './sketch-geometry.js';
import { curveHits } from './sketch-curves.js';
import { ArrangementError, at } from './sketch-arrangement.js';

export * from './sketch-text-model.js';

const quote = (chars) => chars.map((c) => (c === ' ' ? 'space' : `"${c}"`)).join(', ');
const cacheSet = (map, key, value, size) => { map.set(key, value); if (map.size > size) map.delete(map.keys().next().value); return value; };

// ---- Layout (font units scaled to mm; the anchor at the origin, x along the writing direction, y up) ----------------------------
const layouts = new Map();
const layoutKey = (e) => JSON.stringify([e.text, e.font, Boolean(e.bold), Boolean(e.italic), e.height, e.halign, e.valign, Boolean(e.mirror), e.charIds ?? null]);
// { scale, glyphs: [{ char, index, id, row, glyph, x, y }] (glyph origins, font units, before scale and mirror; `index` is the
//   character's position, `id` its identity), frame: [x0, y0, x1, y1] mm, face, error, missing, meeting, loading } -- `error` names
//   the characters the font lacks or draws with meeting outlines; `loading`: the font file is not here yet (nothing is cached).
export function layoutText(entity) {
  const key = layoutKey(entity);
  const known = layouts.get(key);
  if (known) return known;
  let face;
  try { face = fontFace(entity.font, Boolean(entity.bold), Boolean(entity.italic)); } catch (error) {
    const result = { error: error.message, glyphs: [], frame: [0, 0, 0, 0], scale: 1, missing: [], meeting: [], loading: Boolean(error.fontLoading) };
    return result.loading ? result : cacheSet(layouts, key, result, 256);
  }
  const ids = charIdsOf(entity);
  const scale = entity.height / face.capHeight;
  const rows = String(entity.text).split('\n');
  const missing = new Set(), meeting = new Set();
  const glyphs = [], widths = [];
  let index = 0;
  rows.forEach((row, r) => {
    let x = 0, previous = null;
    const first = glyphs.length;
    for (const char of row) {
      const g = glyphIndex(face, char);
      if (!g) { missing.add(char); index++; continue; }
      if (previous !== null) x += kerning(face, previous, g);
      const glyph = glyphOf(face, g);
      if (glyph.contours.length) {
        if (glyphOverlaps(face, glyph)) meeting.add(char);
        glyphs.push({ char, index, id: ids[index] ?? index, row: r, glyph, x, y: 0 });
      }
      x += glyph.advance;
      previous = g;
      index++;
    }
    index++;
    widths.push(x);
    const shift = entity.halign === 'center' ? -x / 2 : entity.halign === 'right' ? -x : 0;
    for (let k = first; k < glyphs.length; k++) { glyphs[k].x += shift; glyphs[k].y = -r * face.linePitch; }
  });
  const top = face.capHeight, bottom = -(rows.length - 1) * face.linePitch;
  const lift = entity.valign === 'top' ? -top : entity.valign === 'middle' ? -(top + bottom) / 2 : -bottom;
  for (const item of glyphs) item.y += lift;
  const lefts = widths.map((w) => (entity.halign === 'center' ? -w / 2 : entity.halign === 'right' ? -w : 0));
  let x0 = Math.min(...lefts), x1 = Math.max(...lefts.map((l, i) => l + widths[i]));
  if (entity.mirror) [x0, x1] = [-x1, -x0];
  const frame = [x0 * scale, (bottom + lift) * scale, x1 * scale, (top + lift) * scale];
  let error = null;
  if (missing.size) error = `The font ${entity.font} has no ${quote([...missing])}: remove ${missing.size === 1 ? 'it' : 'them'} or choose another font.`;
  else if (meeting.size) error = `The font ${entity.font} draws ${quote([...meeting])} with outlines that overlap, so ${meeting.size === 1 ? 'it' : 'they'} cannot be made into exact profiles: remove ${meeting.size === 1 ? 'it' : 'them'} or choose another font.`;
  return cacheSet(layouts, key, { scale, glyphs, frame, face, error, missing: [...missing], meeting: [...meeting], loading: false }, 256);
}

// ---- Placement on the sketch ------------------------------------------------------------------------------------------------------
// The anchor and unit writing direction of a text, from its baseline; null when the baseline is missing or has no length.
export function textFrame(sketch, entity) {
  const line = sketch.entities.find((e) => e.id === entity.line && e.kind === 'line');
  const a = line && sketch.points.find((p) => p.id === line.a), b = line && sketch.points.find((p) => p.id === line.b);
  if (!a || !b) return null;
  const d = [b.u - a.u, b.v - a.v], length = Math.hypot(...d);
  if (!(length > 0)) return null;
  return { anchor: [a.u, a.v], direction: [d[0] / length, d[1] / length] };
}
// The text-local point (mm) on the sketch.
const placer = (frame) => {
  const [ax, ay] = frame.anchor, [dx, dy] = frame.direction;
  return ([x, y]) => [ax + dx * x - dy * y, ay + dy * x + dx * y];
};

const glyphsMeet = (a, b, tolerance) => a.contours.some((ca) => b.contours.some((cb) => !boxesApart(ca.box, cb.box, tolerance) && contoursMeet(ca.pieces, cb.pieces, false, tolerance)));

// The outlines of a text in its own frame (mm; the anchor at the origin, x along the writing direction), with what does not change
// when the text moves or turns: each contour's sample polygon (display and containment only), box, signed area, whether it is ink,
// its parent and children (indices into `contours`), the clusters of touching letters and the first letter that reaches into the
// counter of a letter of its cluster (null when none does). Cached by value, except while the font is loading.
const outlines = new Map();
function localOutline(entity) {
  const key = layoutKey(entity);
  const known = outlines.get(key);
  if (known) return known;
  const layout = layoutText(entity);
  const tolerance = Math.max(entity.height * 1e-6, 1e-9);
  if (layout.loading) return { contours: [], clusters: [], intrusion: null, tolerance, layout, loading: true };
  const flip = entity.mirror ? -1 : 1;
  const s = layout.scale;
  const sampling = Math.max(entity.height * 1e-3, 1e-9);
  const contours = [];
  layout.glyphs.forEach((item, g) => {
    item.glyph.contours.forEach((contour, j) => {
      const map = ([x, y]) => [flip * (item.x + x) * s, (item.y + y) * s];
      const pieces = contour.segments.map((segment) => ({ p: segment.p.map(map) }));
      const polygon = [];
      for (const piece of pieces) samplePiece(piece.p, sampling, polygon);
      const area = pieces.reduce((sum, piece) => sum + pieceArea(piece.p), 0);
      const own = boxOf(contour.segments.flatMap((segment) => segment.p));
      contours.push({ n: contours.length, char: item.char, index: item.index, id: item.id, glyph: g, contour: j, key: null, centre: [(own[0] + own[2]) / 2, (own[1] + own[3]) / 2], pieces, box: boxOf(polygon.concat(pieces.flatMap((piece) => piece.p))), polygon, area, ink: true, parent: -1, children: [], cluster: null, union: null });
    });
  });
  const clusters = [], unions = [];
  let intrusion = null;
  if (!layout.error) {
    // Clusters: connected groups of letters whose outlines meet (union-find over the pairs whose boxes overlap, swept along x).
    const glyphs = groupGlyphs(contours);
    const root = new Map(glyphs.map((g) => [g.glyph, g.glyph]));
    const find = (g) => { while (root.get(g) !== g) { root.set(g, root.get(root.get(g))); g = root.get(g); } return g; };
    for (let i = 0; i < glyphs.length; i++) {
      for (let j = i + 1; j < glyphs.length && glyphs[j].box[0] <= glyphs[i].box[2] + tolerance; j++) {
        if (boxesApart(glyphs[i].box, glyphs[j].box, tolerance) || find(glyphs[i].glyph) === find(glyphs[j].glyph)) continue;
        if (glyphsMeet(glyphs[i], glyphs[j], tolerance)) root.set(find(glyphs[j].glyph), find(glyphs[i].glyph));
      }
    }
    const groups = new Map();
    for (const g of glyphs) { const r = find(g.glyph); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(g.glyph); }
    for (const members of groups.values()) {
      if (members.length < 2) continue;
      members.sort((a, b) => a - b);
      const cluster = { n: clusters.length, glyphs: members, chars: members.map((g) => layout.glyphs[g].char) };
      clusters.push(cluster);
    }
    const clusterOf = new Map(clusters.flatMap((cluster) => cluster.glyphs.map((g) => [g, cluster])));
    for (const contour of contours) contour.cluster = clusterOf.get(contour.glyph) ?? null;
    // Ink: inside an odd number of the text's own contours, not counting the other letters of its cluster (they overlap it).
    const bySize = contours.map((contour) => ({ contour, size: Math.abs(contour.area) })).sort((a, b) => b.size - a.size);
    for (const { contour, size } of bySize) {
      const probe = contour.polygon[0];
      let depth = 0, parent = null;
      for (const other of bySize) {
        if (other.size <= size) break;
        const o = other.contour;
        if (contour.cluster && o.cluster === contour.cluster && o.glyph !== contour.glyph) continue;
        const b = o.box;
        if (probe[0] < b[0] || probe[0] > b[2] || probe[1] < b[1] || probe[1] > b[3]) continue;
        if (pointInPolygon(probe, o.polygon)) { depth++; parent = o; }
      }
      contour.ink = depth % 2 === 0;
      if (parent) { contour.parent = parent.n; parent.children.push(contour.n); }
    }
    // A letter of a cluster must not reach into the counter of another letter of it.
    search: for (const cluster of clusters) {
      const members = contours.filter((contour) => contour.cluster === cluster);
      for (const a of members) {
        if (a.ink) continue;
        for (const b of members) {
          if (b.glyph === a.glyph || boxesApart(a.box, b.box, tolerance)) continue;
          if (contoursMeet(a.pieces, b.pieces, false, tolerance) || pointInPolygon(b.polygon[0], a.polygon)) { intrusion = [b, a]; break search; }
        }
      }
    }
    // Unions: ink contours of different letters of a cluster that meet, in connected groups; each group is united by the kernel.
    if (!intrusion) {
      const link = new Map();
      const top = (n) => { while (link.has(n) && link.get(n) !== n) n = link.get(n); return n; };
      for (const cluster of clusters) {
        const members = contours.filter((contour) => contour.cluster === cluster && contour.ink);
        for (let i = 0; i < members.length; i++) for (let j = i + 1; j < members.length; j++) {
          const a = members[i], b = members[j];
          if (a.glyph === b.glyph || boxesApart(a.box, b.box, tolerance) || top(a.n) === top(b.n)) continue;
          if (!contoursMeet(a.pieces, b.pieces, false, tolerance)) continue;
          for (const n of [a.n, b.n]) if (!link.has(n)) link.set(n, n);
          link.set(top(b.n), top(a.n));
        }
      }
      const groups = new Map();
      for (const n of link.keys()) { const r = top(n); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(n); }
      for (const ns of groups.values()) {
        ns.sort((a, b) => a - b);
        const union = { n: unions.length, contours: ns, chars: [...new Map(ns.map((n) => [contours[n].glyph, contours[n].char])).values()] };
        unions.push(union);
        for (const n of ns) contours[n].union = union;
      }
    }
    regionKeys(contours, Math.abs(entity.height / s), String(fontFile(entity.font, Boolean(entity.bold), Boolean(entity.italic))).replace(/\.ttf$/, ''));
    // A point inside each contour's region (its own contours directly inside it are holes), for the region's centre.
    for (const contour of contours) contour.hint = widestStretch([contour.polygon, ...contour.children.map((c) => contours[c].polygon)]);
  }
  return cacheSet(outlines, key, { contours, clusters, unions, intrusion, tolerance, layout, loading: false }, 128);
}
// Each contour's key, `<letter>.<path>`, by what the contour is in its letter rather than by the font's contour order (another font
// or style draws the same letter with its contours in another order): the path is a step per nesting level inside the letter,
// `o<k>/<n>` for the k-th of n outlines (islands: the stem and the dot of an "i") and `h<k>/<n>` for the k-th of n holes in the
// outline above it (the lower and upper counters of a "B"). Siblings are ordered by the centres of their boxes in the glyph's own
// units (before mirroring), bottom to top, or left to right when they are side by side. The counts are part of the key, so a
// letter drawn with another structure (a "Q" whose tail is a separate island) has no region for the old key and the feature says
// so. Siblings whose order is not clear (neither clearly one above the other nor side by side: the two halves of the counter of
// an "ø", split diagonally) cannot be told apart in another font, so their steps also name the font file (`~<file>`): their keys
// hold only in that font and style, and after a change of font the feature asks for the region again instead of guessing.
// `cap` is the capital height in the same units.
function regionKeys(contours, cap, font) {
  const own = (c) => (c.parent >= 0 && contours[c.parent].glyph === c.glyph ? contours[c.parent] : null);
  const roots = new Map(), inside = new Map();
  for (const contour of contours) {
    const parent = own(contour);
    const list = parent ? inside : roots, at = parent ? parent.n : contour.glyph;
    if (!list.has(at)) list.set(at, []);
    list.get(at).push(contour);
  }
  // -1 / 1: a before / after b; 0: no clear order.
  const order = (a, b) => {
    const dx = b.centre[0] - a.centre[0], dy = b.centre[1] - a.centre[1];
    if (Math.abs(dy) >= 0.15 * cap) return dy > 0 ? -1 : 1;
    if (Math.abs(dy) <= 0.05 * cap && Math.abs(dx) >= 0.1 * cap) return dx > 0 ? -1 : 1;
    return 0;
  };
  const name = (siblings, prefix, depth) => {
    let clear = true;
    siblings.sort((a, b) => order(a, b) || a.centre[1] - b.centre[1] || a.centre[0] - b.centre[0]);
    for (let i = 0; i < siblings.length && clear; i++) for (let j = i + 1; j < siblings.length; j++) if (order(siblings[i], siblings[j]) !== -1) { clear = false; break; }
    siblings.forEach((contour, k) => {
      const path = `${prefix}${depth % 2 ? 'h' : 'o'}${k}/${siblings.length}${clear ? '' : `~${font}`}`;
      contour.key = `${contour.id}.${path}`;
      name(inside.get(contour.n) ?? [], path, depth + 1);
    });
  };
  for (const siblings of roots.values()) name(siblings, '', 0);
}
// Contours grouped by glyph, each group with the box of its contours, in order along x.
function groupGlyphs(contours) {
  const glyphs = new Map();
  for (const contour of contours) {
    let g = glyphs.get(contour.glyph);
    if (!g) { g = { glyph: contour.glyph, contours: [], box: [Infinity, Infinity, -Infinity, -Infinity] }; glyphs.set(contour.glyph, g); }
    g.contours.push(contour);
    g.box = [Math.min(g.box[0], contour.box[0]), Math.min(g.box[1], contour.box[1]), Math.max(g.box[2], contour.box[2]), Math.max(g.box[3], contour.box[3])];
  }
  return [...glyphs.values()].sort((a, b) => a.box[0] - b.box[0]);
}

const geometries = new Map();
// The placed outlines of a text entity: { contours: [{ char, index, id, glyph, contour, key, pieces: [{ p }], box, polygon, area
// (signed), ink, parent, children, cluster, hint }], clusters, corners: the frame's four corners on the sketch (bottom left, bottom
// right, top right, top left), anchor, direction, error, loading }. `pieces` are exact (control points in sketch coordinates; the
// move from the text's frame is rigid, so every line and Bezier stays the font's own); `polygon` is for display and containment
// only. Cached by value, except while the font is loading.
export function textGeometry(sketch, entity) {
  const frame = textFrame(sketch, entity);
  if (!frame) return { contours: [], clusters: [], corners: null, error: `Sketch text ${entity.id} has no baseline.` };
  const key = layoutKey(entity) + JSON.stringify([frame.anchor, frame.direction]);
  const known = geometries.get(key);
  if (known) { geometries.delete(key); geometries.set(key, known); return known; }
  const local = localOutline(entity);
  if (local.loading) return { contours: [], clusters: [], corners: null, anchor: frame.anchor, direction: frame.direction, error: local.layout.error, loading: true, layout: local.layout, tolerance: local.tolerance };
  const place = placer(frame);
  const contours = local.contours.map((c) => {
    const pieces = c.pieces.map((piece) => ({ p: piece.p.map(place) }));
    const polygon = c.polygon.map(place);
    return { ...c, pieces, polygon, box: boxOf(polygon.concat(pieces.flatMap((piece) => piece.p))), hint: c.hint ? place(c.hint) : null };
  });
  const [x0, y0, x1, y1] = local.layout.frame;
  const corners = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(place);
  let error = local.layout.error;
  if (!error && local.intrusion) {
    const [b, a] = local.intrusion;
    error = `${describe(b)} reaches into the counter of ${describe(a)} near ${at(place(b.polygon[0]))}: letters that touch are united into one profile, but not inside a counter, so change the text or the font.`;
  }
  return cacheSet(geometries, key, { contours, clusters: local.clusters, unions: local.unions, corners, anchor: frame.anchor, direction: frame.direction, error, layout: local.layout, tolerance: local.tolerance, loading: false }, 512);
}

// Closed polylines of a text's outlines on the sketch (display only).
export const textPolylines = (sketch, entity) => textGeometry(sketch, entity).contours.map((c) => c.polygon);

// The sketch's extent including its texts' frames (sketch-model.js sketchBounds covers the points and curves).
export function textBounds(sketch) {
  const points = [];
  for (const entity of sketch.entities) if (isText(entity)) { const g = textGeometry(sketch, entity); if (g.corners) points.push(...g.corners); }
  return points.length ? boxOf(points) : null;
}

// ---- Profiles -----------------------------------------------------------------------------------------------------------------------
// A loop in the form sketch-arrangement.js makes (segments: lines and exact cubic Bezier pieces), counter-clockwise when `ccw`.
function loopOf(id, contour, ccw) {
  const forward = (contour.area > 0) === ccw;
  const pieces = forward ? contour.pieces : contour.pieces.slice().reverse().map((piece) => ({ p: piece.p.slice().reverse() }));
  const segments = pieces.map(({ p }) => (p.length === 2 ? { id, kind: 'line', from: p[0], to: p[1] } : { id, kind: 'spline', from: p[0], to: p.at(-1), beziers: [toCubic(p)] }));
  const polygon = forward ? contour.polygon : contour.polygon.slice().reverse();
  const signedArea = forward ? contour.area : -contour.area;
  return { ids: [id], segments, polygon, signedArea, area: Math.abs(signedArea) };
}
// A piece as a sketch curve (sketch-curves.js), for crossings with other sketch curves: a line, or the exact Bezier as a two-point
// spline whose end tangents give it its inner control points (the form drawing.js uses).
function pieceCurve(p) {
  if (p.length === 2) return { kind: 'line', a: p[0], b: p[1] };
  const [p0, p1, p2, p3] = toCubic(p);
  const h = Math.hypot(p3[0] - p0[0], p3[1] - p0[1]);
  if (!(h > 0)) return null;
  return { kind: 'spline', points: [p0, p3], closed: false, tangents: { start: [3 * (p1[0] - p0[0]) / h, 3 * (p1[1] - p0[1]) / h], end: [3 * (p3[0] - p2[0]) / h, 3 * (p3[1] - p2[1]) / h] } };
}
const describe = (contour) => (contour.char === ' ' ? 'a space' : `"${contour.char}"`);

// A placed text's components and its glyphs grouped with their boxes, made once per placement (kept on its cached geometry). A
// contour of a letter that touches no other is one component whose single face is keyed and marked { text, ink }; a cluster of
// touching letters is one component (they overlap, so none holds another): its envelope is its letters' outer contours, marked
// `unite`, and its faces are its contours, each with the counters of its own letter as holes and, when ink, marked `unite` too.
function ownParts(entity, geometry) {
  const known = geometry.parts?.get(entity.id);
  if (known) return known;
  const prefix = textKey(entity.id);
  const { contours } = geometry;
  const components = [];
  for (const contour of contours) {
    if (contour.cluster) continue;
    components.push({ envelope: [loopOf(entity.id, contour, false)], faces: [{ key: `${prefix}:${contour.key}`, outer: loopOf(entity.id, contour, true), touching: [], text: entity.id, ink: contour.ink, hint: contour.hint }], text: entity.id });
  }
  // The contours of a union carry its id and the letters it unites (for a refusal).
  const mark = (contour) => (contour.union ? { unite: `${entity.id}#${contour.union.n}`, uniteLabel: quote(contour.union.chars) } : {});
  for (const cluster of geometry.clusters) {
    const members = contours.filter((contour) => contour.cluster === cluster);
    const ownRoot = (contour) => contour.parent < 0 || contours[contour.parent].glyph !== contour.glyph;
    const envelope = members.filter(ownRoot).map((contour) => Object.assign(loopOf(entity.id, contour, false), mark(contour)));
    const faces = members.map((contour) => ({
      key: `${prefix}:${contour.key}`, outer: loopOf(entity.id, contour, true), text: entity.id, ink: contour.ink, hint: contour.hint,
      touching: contour.children.map((n) => contours[n]).filter((child) => child.glyph === contour.glyph).map((child) => loopOf(entity.id, child, false)),
      ...mark(contour),
    }));
    components.push({ envelope, faces, text: entity.id });
  }
  const parts = { components, tolerance: geometry.tolerance, glyphs: groupGlyphs(contours) };
  geometry.parts ??= new Map();
  geometry.parts.set(entity.id, parts);
  return parts;
}

// Boxes along a sketch curve (padded chords of its samples), so a text inside a large closed curve is checked only where it comes
// near the curve, not letter by letter against all of it.
function curveChunks(curve) {
  if (curve.kind === 'line') return [boxOf([curve.a, curve.b])];
  const points = curveSamples(curve, 256);
  if (curve.kind === 'circle' || curve.kind === 'ellipse' || (curve.kind === 'spline' && curve.closed)) points.push(points[0]);
  const chunks = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i], b = points[i + 1];
    const pad = Math.hypot(b[0] - a[0], b[1] - a[1]) / 2 + 1e-6;
    const box = boxOf([a, b]);
    chunks.push([box[0] - pad, box[1] - pad, box[2] + pad, box[3] + pad]);
  }
  return chunks;
}

// The components (sketch-arrangement.js form) that the non-construction texts of a sketch add to its profiles (see ownParts).
// `items` are the sketch's other profile curves ({ entity, curve }). Throws an ArrangementError when a text cannot give exact
// profiles (see the header), with `fontLoading` set while a font is still loading.
export function textComponents(sketch, items) {
  const texts = sketch.entities.filter((e) => isText(e) && !e.construction);
  if (!texts.length) return [];
  const all = [];
  for (const entity of texts) {
    const geometry = textGeometry(sketch, entity);
    if (geometry.loading) throw Object.assign(new ArrangementError(geometry.error), { fontLoading: true });
    if (geometry.error) throw new ArrangementError(`Text ${entity.id}: ${geometry.error}`);
    const parts = ownParts(entity, geometry);
    all.push({ entity, geometry, parts });
  }
  // Texts must not meet one another,
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
    const tolerance = Math.min(all[i].parts.tolerance, all[j].parts.tolerance);
    for (const a of all[i].parts.glyphs) for (const b of all[j].parts.glyphs) {
      if (boxesApart(a.box, b.box, tolerance)) continue;
      for (const ca of a.contours) for (const cb of b.contours) {
        if (!boxesApart(ca.box, cb.box, tolerance) && contoursMeet(ca.pieces, cb.pieces, false, tolerance)) throw new ArrangementError(`Texts ${all[i].entity.id} and ${all[j].entity.id} touch or overlap near ${at(ca.polygon[0])}: move them apart.`);
      }
    }
  }
  // nor any other profile curve.
  for (const item of items) {
    const chunks = curveChunks(item.curve);
    const whole = chunks.reduce((box, c) => [Math.min(box[0], c[0]), Math.min(box[1], c[1]), Math.max(box[2], c[2]), Math.max(box[3], c[3])], [Infinity, Infinity, -Infinity, -Infinity]);
    const near = (box) => !boxesApart(box, whole) && chunks.some((chunk) => !boxesApart(chunk, box));
    for (const { entity, parts } of all) {
      for (const glyph of parts.glyphs) {
        if (!near(glyph.box)) continue;
        for (const contour of glyph.contours) {
          if (!near(contour.box)) continue;
          for (const piece of contour.pieces) {
            if (!near(boxOf(piece.p))) continue;
            const curve = pieceCurve(piece.p);
            const hits = curve ? curveHits(item.curve, curve) : [];
            if (hits.length) throw new ArrangementError(`Text ${entity.id} crosses or touches ${item.entity.id} near ${at(hits[0].point)}: text outlines take part in profiles only whole, so move the text or the other geometry apart.`);
          }
        }
      }
    }
  }
  return all.flatMap(({ parts }) => parts.components);
}

// Why a profile key picks nothing, when it is a key of text: its letter (or the text) is gone. null for other keys.
function textKeyError(available, key) {
  if (typeof key !== 'string' || !key.startsWith(TEXT_KEY)) return null;
  const rest = key.slice(TEXT_KEY.length);
  const id = rest.includes(':') ? rest.slice(0, rest.indexOf(':')) : rest;
  const present = available.some((profile) => profile.text === id);
  if (!rest.includes(':')) return `The text ${id} is no longer in the sketch (or has no profiles): select the profile again.`;
  return present ? 'The picked letter is no longer in this text: select the letter again.' : `The text ${id} is no longer in the sketch (or has no profiles): select the profile again.`;
}
// Picked ink regions of one cluster of touching letters (see the header) as one profile the kernel unites: { key (the first one's),
// parts: the regions, outer and holes of the first, unite, uniteLabel, text, ink }.
function united(profiles) {
  const groups = new Map();
  for (const profile of profiles) if (profile.unite) { if (!groups.has(profile.unite)) groups.set(profile.unite, []); groups.get(profile.unite).push(profile); }
  if (![...groups.values()].some((group) => group.length > 1)) return profiles;
  const out = [];
  for (const profile of profiles) {
    const group = profile.unite ? groups.get(profile.unite) : null;
    if (!group || group.length < 2) { out.push(profile); continue; }
    if (group[0] !== profile) continue;
    out.push({ ...profile, parts: group, area: group.reduce((sum, p) => sum + p.area, 0), entityIds: [...new Set(group.flatMap((p) => p.entityIds ?? []))], contains: (point) => group.some((p) => p.contains?.(point)) });
  }
  return out;
}

// The profiles a list of profile keys picks: a whole-text key picks every ink region of its text, in order; picked ink regions of a
// cluster of touching letters are one profile (see united). -> { profiles, missing, error } (`missing`: the first key that picks
// nothing, or null; `error`: for a key of text, why it picks nothing; callers word other keys themselves).
export function pickProfiles(available, keys) {
  const profiles = [];
  for (const key of keys) {
    const text = wholeTextId(key);
    const found = text !== null ? available.filter((p) => p.text === text && p.ink) : available.filter((p) => p.key === key);
    if (!found.length) return { profiles: united(profiles), missing: key, error: textKeyError(available, key) };
    for (const profile of found) if (!profiles.includes(profile)) profiles.push(profile);
  }
  return { profiles: united(profiles), missing: null, error: null };
}

// Whether `profile` is among those `keys` pick.
export const profilePicked = (keys, profile) => keys.includes(profile.key) || (profile.ink === true && keys.includes(textKey(profile.text)));

// The pointer targets of a sketch's profiles: each profile on its own, except a text's ink regions, which make one target keyed
// `text:<id>` (a click picks the whole text, as in Fusion; sketch-ui.js lets Alt pick one region of it). [{ key, members, text? }]
export function profileTargets(profiles) {
  const out = [], texts = new Map();
  for (const profile of profiles) {
    if (profile.ink !== true) { out.push({ key: profile.key, members: [profile] }); continue; }
    let target = texts.get(profile.text);
    if (!target) { target = { key: textKey(profile.text), text: profile.text, members: [] }; texts.set(profile.text, target); out.push(target); }
    target.members.push(profile);
  }
  return out;
}
