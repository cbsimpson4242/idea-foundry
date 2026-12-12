// The fonts of sketch text (sketch-text.js): the bundled TrueType files, parsed with the OpenType.js 2 parser that Replicad carries
// inside its own bundle (replicad loadFont / getFont: already in the page's and the engine's code, so sketch text adds no second
// copy of it; tests/sketch-text-dependency.test.js checks that contract), and their glyph outlines read back exactly.
//
// Fonts are bundled, never taken from the system or the network: src/fonts/ holds the unmodified files and their licences
// (THIRD_PARTY.md). In the browser a file's bytes are registered when they have been loaded (sketch-text-font-loader.js on the page,
// sketch-text-font-worker.js in an engine worker); asking for a face whose file is not there yet asks for the file and throws a
// FontLoading error, which layout reports without caching, so the text is laid out again once the file is in. Under Node (tests) a
// file is read from src/fonts/ on first use. Each file is parsed once, on first use, and each glyph's outline once per font.
//
// Outlines are in font units, y up, exactly as the font stores them: lines and quadratic Beziers (TrueType `glyf`; cubic Beziers
// are kept too, for CFF fonts). A segment is { kind: 'line', p: [a, b] } | { kind: 'quad', p: [a, q, b] } | { kind: 'cubic',
// p: [a, b, c, d] }; zero-length pieces are dropped and a quadratic whose control point lies on its chord, between the ends, is the
// straight line it is. A glyph is { index, advance, contours: [{ segments, box }], box, overlapping }: `overlapping` says that
// two of its contours (or one with itself) cross or touch, so its outline is not a set of nested simple loops (text-geometry.js).
import { getFont, loadFont } from 'replicad';
import { segmentsMeet } from './text-geometry.js';
import { DEFAULT_FONT, FONTS, FONT_FILES, familyOf, fontFile, hasStyle, styleKey } from './sketch-text-model.js';

// Parses a font file with Replicad's parser. Replicad's loadFont reads an ArrayBuffer before its first await, so the font is in its
// register (getFont) when the call returns; a file it cannot read is not, and its rejection is dropped here.
function parseFont(file, buffer) {
  const family = `idea-foundry/${file}`;
  loadFont(buffer, family, true).catch(() => {});
  const font = getFont(family);
  if (!font) throw new Error(`The font file ${file} could not be read.`);
  return font;
}

export { FONTS, DEFAULT_FONT, FONT_FILES, familyOf, fontFile, hasStyle, styleKey };

const registered = new Map();
const failed = new Map();
const faces = new Map();
const listeners = new Set();
let requester = null;
let serial = 0;
// Something about the fonts changed (a file arrived or failed): what was drawn while one was loading can be drawn again.
const changed = () => { serial++; for (const listener of listeners) { try { listener(); } catch (error) { setTimeout(() => { throw error; }); } } };
// A number that changes whenever a font arrives or fails (part of the keys of cached drawings of text).
export const fontSerial = () => serial;
// `listener()` after a font arrived or failed. -> unsubscribe
export function onFontsChanged(listener) { listeners.add(listener); return () => listeners.delete(listener); }

// A face whose file has not been loaded yet (see the header): not a property of the text, so never cached as its error.
export class FontLoading extends Error {
  constructor(family, file) {
    super(`The font ${family} is still loading.`);
    this.fontLoading = file;
  }
}
// The bytes of a bundled file: an ArrayBuffer, a typed array, or a base64 data URL.
export function registerFontData(file, data) {
  if (!FONT_FILES.includes(file)) throw new Error(`${file} is not a bundled font.`);
  registered.set(file, data);
  failed.delete(file);
  changed();
}
// A file that could not be loaded: layout says so (and asks again the next time, sketch-text-font-loader.js).
export const failFont = (file, message) => { failed.set(file, message); changed(); };
// `request(file)` is called when layout needs a file that is not registered (the browser's font loader).
export const setFontRequester = (request) => { requester = request; };
// Asks for a font file ahead of its first use (the Text tool opening), when it is not here yet.
export const requestFont = (file) => { if (file && !fontAvailable(file)) requester?.(file); };
// Whether the file's bytes are here (registered, or readable from src/fonts/ under Node).
export const fontAvailable = (file) => registered.has(file) || faces.has(file) || Boolean(globalThis.process?.getBuiltinModule?.('node:fs'));
function toArrayBuffer(data) {
  if (data instanceof ArrayBuffer) return data;
  if (ArrayBuffer.isView(data)) return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  if (typeof data === 'string') {
    const comma = data.indexOf(',');
    const binary = atob(data.slice(comma + 1));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes.buffer;
  }
  throw new Error('Unreadable font data.');
}
// Under Node a bundled file is read from src/fonts/ (synchronously, so text never waits for a font).
function nodeBytes(file) {
  const fs = globalThis.process?.getBuiltinModule?.('node:fs');
  if (!fs) return null;
  return fs.readFileSync(new URL('fonts/' + file, import.meta.url));
}

// The parsed face of a family and style: { file, family, font, unitsPerEm, capHeight, ascender, descender, linePitch } (font units).
// Throws a message when the family or style is not bundled or its file is not available.
export function fontFace(family, bold = false, italic = false) {
  const file = fontFile(family, bold, italic);
  if (!file) {
    if (!familyOf(family)) throw new Error(`The font "${family}" is not one of the bundled fonts.`);
    throw new Error(`The font ${family} has no ${bold && italic ? 'bold italic' : bold ? 'bold' : 'italic'} style.`);
  }
  let face = faces.get(file);
  if (face) return face;
  const data = registered.get(file) ?? nodeBytes(file);
  if (!data) {
    // A file that failed is asked for again only explicitly (requestFont: the Text tool opening), not on every redraw.
    const failure = failed.get(file);
    if (failure) { const error = new Error(failure); error.fontLoading = file; throw error; }
    requester?.(file);
    throw new FontLoading(family, file);
  }
  const font = parseFont(file, toArrayBuffer(data));
  const hhea = font.tables.hhea, os2 = font.tables.os2;
  face = { file, family, font, unitsPerEm: font.unitsPerEm, ascender: hhea.ascender, descender: hhea.descender, linePitch: hhea.ascender - hhea.descender + (hhea.lineGap ?? 0), glyphs: new Map() };
  // The height of a capital letter: what a text's Height measures.
  face.capHeight = os2?.sCapHeight > 0 ? os2.sCapHeight : (glyphOf(face, font.charToGlyphIndex('H'))?.box?.[3] ?? 0.7 * font.unitsPerEm);
  faces.set(file, face);
  return face;
}

// The glyph index for a character (a code point string), 0 when the font has none.
export const glyphIndex = (face, char) => face.font.charToGlyphIndex(char);
export function kerning(face, left, right) {
  try { return face.font.getKerningValue(face.font.glyphs.get(left), face.font.glyphs.get(right)) || 0; } catch { return 0; }
}

const boxOf = (points) => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of points) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return [x0, y0, x1, y1];
};
const same = (a, b) => a[0] === b[0] && a[1] === b[1];
// A quadratic whose control point is on its chord, between the ends, is that straight line.
function straightQuad(a, q, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const cross = dx * (q[1] - a[1]) - dy * (q[0] - a[0]);
  const along = dx * (q[0] - a[0]) + dy * (q[1] - a[1]);
  return cross === 0 && along >= 0 && along <= dx * dx + dy * dy;
}

// One glyph's exact outline (see the header), read once per font.
export function glyphOf(face, index) {
  let glyph = face.glyphs.get(index);
  if (glyph) return glyph;
  const source = face.font.glyphs.get(index);
  const contours = [];
  let segments = null, start = null, at = null;
  const close = () => {
    if (!segments) return;
    if (at && start && !same(at, start)) segments.push({ kind: 'line', p: [at, start] });
    if (segments.length) contours.push({ segments, box: boxOf(segments.flatMap((s) => s.p)) });
    segments = null;
  };
  for (const c of source?.path?.commands ?? []) {
    if (c.type === 'M') { close(); segments = []; start = [c.x, c.y]; at = start; continue; }
    if (c.type === 'Z') { close(); continue; }
    if (!segments) { segments = []; start = at ?? [0, 0]; }
    const end = [c.x, c.y];
    if (c.type === 'L') { if (!same(at, end)) segments.push({ kind: 'line', p: [at, end] }); }
    else if (c.type === 'Q') {
      const q = [c.x1, c.y1];
      if (same(at, end) && same(at, q)) { at = end; continue; }
      segments.push(straightQuad(at, q, end) ? { kind: 'line', p: [at, end] } : { kind: 'quad', p: [at, q, end] });
    } else if (c.type === 'C') {
      const p = [at, [c.x1, c.y1], [c.x2, c.y2], end];
      if (p.every((point) => same(point, at))) { at = end; continue; }
      segments.push({ kind: 'cubic', p });
    }
    at = end;
  }
  close();
  // A contour of fewer than two pieces (or whose pieces collapse) encloses nothing and is left out.
  const kept = contours.filter((contour) => contour.segments.length >= 2 || contour.segments[0]?.kind !== 'line');
  glyph = { index, advance: source?.advanceWidth ?? 0, contours: kept, box: kept.length ? boxOf(kept.map((c) => [[c.box[0], c.box[1]], [c.box[2], c.box[3]]]).flat()) : null, overlapping: null };
  face.glyphs.set(index, glyph);
  return glyph;
}

// Whether a glyph's contours cross or touch one another or themselves (computed once per glyph).
export function glyphOverlaps(face, glyph) {
  if (glyph.overlapping !== null) return glyph.overlapping;
  const tolerance = face.unitsPerEm * 1e-7;
  const { contours } = glyph;
  let found = false;
  for (let i = 0; i < contours.length && !found; i++) {
    for (let j = i; j < contours.length && !found; j++) {
      const a = contours[i], b = contours[j];
      if (i !== j && (a.box[0] > b.box[2] || b.box[0] > a.box[2] || a.box[1] > b.box[3] || b.box[1] > a.box[3])) continue;
      found = contoursMeet(a.segments, b.segments, i === j, tolerance);
    }
  }
  glyph.overlapping = found;
  return found;
}

// Two contours (lists of segments) cross or touch; `self`: the same contour, whose neighbouring pieces share their end points.
export function contoursMeet(a, b, self, tolerance) {
  const n = a.length;
  for (let i = 0; i < n; i++) {
    for (let j = self ? i + 1 : 0; j < b.length; j++) {
      if (self && (j === i + 1 || (i === 0 && j === n - 1))) {
        // Neighbours meet at their shared end; a fold back along each other from there is a touch.
        if (n > 2 && neighboursFold(a[i], b[j], j === i + 1)) return true;
        continue;
      }
      if (segmentsMeet(a[i].p, b[j].p, tolerance)) return true;
    }
  }
  return false;
}
// Two consecutive pieces of a contour that run back over each other from their shared point (a zero-width spike).
function neighboursFold(first, second, forward) {
  const [p, q] = forward ? [first, second] : [second, first];
  const end = p.p.at(-1);
  const back = p.p.at(-2), ahead = q.p[1];
  const u = [back[0] - end[0], back[1] - end[1]], v = [ahead[0] - end[0], ahead[1] - end[1]];
  const cross = u[0] * v[1] - u[1] * v[0], dot = u[0] * v[0] + u[1] * v[1];
  return cross === 0 && dot > 0;
}
