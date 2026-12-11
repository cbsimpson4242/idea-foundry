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
// to make holes; a glyph whose contours meet (as some accented letters are drawn), two letters that touch, or a text that crosses
// other sketch curves is refused with a message naming them, never patched up. Profiles (sketch-profiles.js): every contour
// encloses a region; regions nest like other closed geometry, so the inside of an "O" is a hole in its ring and is itself a region.
// A region is ink when it lies inside an odd number of the text's own contours. Region keys are `text:<id>:<char>.<contour>` (the
// character's position in the string and the contour's number in its glyph); the key `text:<id>` stands for all the ink regions
// of the text, so an Extrude that picked the whole text follows its string when it changes.
import { fontFace, glyphIndex, glyphOf, glyphOverlaps, kerning, contoursMeet } from './sketch-text-fonts.js';
import { isText, textKey, wholeTextId } from './sketch-text-model.js';
import { boxOf, boxesApart, pieceArea, samplePiece, toCubic } from './text-geometry.js';
import { curveSamples, pointInPolygon, widestStretch } from './sketch-geometry.js';
import { curveHits } from './sketch-curves.js';
import { ArrangementError, at } from './sketch-arrangement.js';

export * from './sketch-text-model.js';

const quote = (chars) => chars.map((c) => (c === ' ' ? 'space' : `"${c}"`)).join(', ');
const cacheSet = (map, key, value, size) => { map.set(key, value); if (map.size > size) map.delete(map.keys().next().value); return value; };

// ---- Layout (font units scaled to mm; the anchor at the origin, x along the writing direction, y up) ----------------------------
const layouts = new Map();
const layoutKey = (e) => JSON.stringify([e.text, e.font, Boolean(e.bold), Boolean(e.italic), e.height, e.halign, e.valign, Boolean(e.mirror)]);
// { scale, glyphs: [{ char, index, glyph, x, y }] (glyph origins, font units, before scale and mirror), frame: [x0, y0, x1, y1] mm,
//   face, error } -- `error` names the characters the font lacks or draws with meeting outlines.
export function layoutText(entity) {
  const key = layoutKey(entity);
  const known = layouts.get(key);
  if (known) return known;
  let face;
  try { face = fontFace(entity.font, Boolean(entity.bold), Boolean(entity.italic)); } catch (error) { return cacheSet(layouts, key, { error: error.message, glyphs: [], frame: [0, 0, 0, 0], scale: 1 }, 256); }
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
        glyphs.push({ char, index, row: r, glyph, x, y: 0 });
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
  return cacheSet(layouts, key, { scale, glyphs, frame, face, error, missing: [...missing], meeting: [...meeting] }, 256);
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

// The outlines of a text in its own frame (mm; the anchor at the origin, x along the writing direction), with what does not change
// when the text moves or turns: each contour's sample polygon (display and containment only), box, signed area and whether it is
// ink, and the first pair of glyphs that meet (null when none do; a glyph's own contours were checked in the font). Cached by value.
const outlines = new Map();
function localOutline(entity) {
  const key = layoutKey(entity);
  const known = outlines.get(key);
  if (known) return known;
  const layout = layoutText(entity);
  const flip = entity.mirror ? -1 : 1;
  const s = layout.scale;
  const sampling = Math.max(entity.height * 1e-3, 1e-9);
  const tolerance = Math.max(entity.height * 1e-6, 1e-9);
  const contours = [];
  for (const item of layout.glyphs) {
    item.glyph.contours.forEach((contour, j) => {
      const map = ([x, y]) => [flip * (item.x + x) * s, (item.y + y) * s];
      const pieces = contour.segments.map((segment) => ({ p: segment.p.map(map) }));
      const polygon = [];
      for (const piece of pieces) samplePiece(piece.p, sampling, polygon);
      const area = pieces.reduce((sum, piece) => sum + pieceArea(piece.p), 0);
      contours.push({ char: item.char, index: item.index, contour: j, key: `${item.index}.${j}`, pieces, box: boxOf(polygon.concat(pieces.flatMap((piece) => piece.p))), polygon, area, ink: true });
    });
  }
  let meeting = null;
  if (!layout.error) {
    const glyphs = groupGlyphs(contours);
    search: for (let i = 0; i < glyphs.length; i++) {
      for (let j = i + 1; j < glyphs.length && glyphs[j].box[0] <= glyphs[i].box[2] + tolerance; j++) {
        if (boxesApart(glyphs[i].box, glyphs[j].box, tolerance)) continue;
        for (const a of glyphs[i].contours) for (const b of glyphs[j].contours) {
          if (!boxesApart(a.box, b.box, tolerance) && contoursMeet(a.pieces, b.pieces, false, tolerance)) { meeting = [a, b]; break search; }
        }
      }
    }
    // Ink: inside an odd number of the text's own contours (an even number of others).
    const bySize = contours.map((contour) => ({ contour, size: Math.abs(contour.area) })).sort((a, b) => b.size - a.size);
    const children = new Map(contours.map((contour) => [contour, []]));
    for (const { contour, size } of bySize) {
      const probe = contour.polygon[0];
      let depth = 0, parent = null;
      for (const other of bySize) {
        if (other.size <= size) break;
        const b = other.contour.box;
        if (probe[0] < b[0] || probe[0] > b[2] || probe[1] < b[1] || probe[1] > b[3]) continue;
        if (pointInPolygon(probe, other.contour.polygon)) { depth++; parent = other.contour; }
      }
      contour.ink = depth % 2 === 0;
      if (parent) children.get(parent).push(contour);
    }
    // A point inside each contour's region (its own contours directly inside it are holes), for the region's centre.
    for (const contour of contours) contour.hint = widestStretch([contour.polygon, ...children.get(contour).map((c) => c.polygon)]);
  }
  return cacheSet(outlines, key, { contours, meeting, tolerance, layout }, 128);
}
// Contours grouped by glyph, each group with the box of its contours, in order along x.
function groupGlyphs(contours) {
  const glyphs = new Map();
  for (const contour of contours) {
    let g = glyphs.get(contour.index);
    if (!g) { g = { contours: [], box: [Infinity, Infinity, -Infinity, -Infinity] }; glyphs.set(contour.index, g); }
    g.contours.push(contour);
    g.box = [Math.min(g.box[0], contour.box[0]), Math.min(g.box[1], contour.box[1]), Math.max(g.box[2], contour.box[2]), Math.max(g.box[3], contour.box[3])];
  }
  return [...glyphs.values()].sort((a, b) => a.box[0] - b.box[0]);
}

const geometries = new Map();
// The placed outlines of a text entity: { contours: [{ char, index, contour, key, pieces: [{ p }], box, polygon, area (signed), ink }],
// corners: the frame's four corners on the sketch (bottom left, bottom right, top right, top left), anchor, direction, error }.
// `pieces` are exact (control points in sketch coordinates; the move from the text's frame is rigid, so every line and Bezier stays
// the font's own); `polygon` is for display and containment only. Cached by value.
export function textGeometry(sketch, entity) {
  const frame = textFrame(sketch, entity);
  if (!frame) return { contours: [], corners: null, error: `Sketch text ${entity.id} has no baseline.` };
  const key = layoutKey(entity) + JSON.stringify([frame.anchor, frame.direction]);
  const known = geometries.get(key);
  if (known) { geometries.delete(key); geometries.set(key, known); return known; }
  const local = localOutline(entity);
  const place = placer(frame);
  const contours = local.contours.map((c) => {
    const pieces = c.pieces.map((piece) => ({ p: piece.p.map(place) }));
    const polygon = c.polygon.map(place);
    return { ...c, pieces, polygon, box: boxOf(polygon.concat(pieces.flatMap((piece) => piece.p))), hint: c.hint ? place(c.hint) : null };
  });
  const [x0, y0, x1, y1] = local.layout.frame;
  const corners = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(place);
  let error = local.layout.error;
  if (!error && local.meeting) {
    const [a, b] = local.meeting;
    error = `${describe(a)} and ${describe(b)} touch or overlap near ${at(place(a.polygon[0]))}, so they cannot be separate profiles: change the text or the font.`;
  }
  return cacheSet(geometries, key, { contours, corners, anchor: frame.anchor, direction: frame.direction, error, layout: local.layout, tolerance: local.tolerance }, 512);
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

// A placed text's components (one per contour, its face keyed and marked { text, ink }) and its glyphs grouped with their boxes,
// made once per placement (kept on its cached geometry).
function ownParts(entity, geometry) {
  const known = geometry.parts?.get(entity.id);
  if (known) return known;
  const components = geometry.contours.map((contour) => ({ envelope: [loopOf(entity.id, contour, false)], faces: [{ key: `${textKey(entity.id)}:${contour.key}`, outer: loopOf(entity.id, contour, true), touching: [], text: entity.id, ink: contour.ink, hint: contour.hint }], text: entity.id }));
  const parts = { components, tolerance: geometry.tolerance, glyphs: groupGlyphs(geometry.contours) };
  geometry.parts ??= new Map();
  geometry.parts.set(entity.id, parts);
  return parts;
}

// The components (sketch-arrangement.js form) that the non-construction texts of a sketch add to its profiles, each contour one
// component whose single face is keyed and marked { text, ink }. `items` are the sketch's other profile curves ({ entity, curve }).
// Throws an ArrangementError when a text cannot give exact profiles (see the header).
export function textComponents(sketch, items) {
  const texts = sketch.entities.filter((e) => isText(e) && !e.construction);
  if (!texts.length) return [];
  const all = [];
  for (const entity of texts) {
    const geometry = textGeometry(sketch, entity);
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
    const exact = item.curve.kind === 'line';
    const box = exact ? boxOf([item.curve.a, item.curve.b]) : boxOf(curveSamples(item.curve, 64));
    const pad = (exact ? 0 : 0.01 * Math.max(box[2] - box[0], box[3] - box[1])) + 1e-6;
    for (const { entity, parts } of all) {
      for (const glyph of parts.glyphs) {
        if (boxesApart(box, glyph.box, pad)) continue;
        for (const contour of glyph.contours) {
          if (boxesApart(box, contour.box, pad)) continue;
          for (const piece of contour.pieces) {
            if (boxesApart(box, boxOf(piece.p), pad)) continue;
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

// The profiles a list of profile keys picks: a whole-text key picks every ink region of its text, in order. -> { profiles, missing }
// (`missing`: the first key that picks nothing, or null).
export function pickProfiles(available, keys) {
  const profiles = [];
  for (const key of keys) {
    const text = wholeTextId(key);
    const found = text !== null ? available.filter((p) => p.text === text && p.ink) : available.filter((p) => p.key === key);
    if (!found.length) return { profiles, missing: key };
    for (const profile of found) if (!profiles.includes(profile)) profiles.push(profile);
  }
  return { profiles, missing: null };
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
