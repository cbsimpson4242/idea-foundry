// A small PDF writer for drawing sheets (docs/DRAWINGS.md): one page per sheet at the sheet's exact paper size, every stroke a vector
// path (lines, and cubic Beziers for conic arcs and Bezier curves: drawing-paths.js), ISO line widths and dash patterns, and the title
// block text in the standard Helvetica fonts (no embedded font: every PDF reader has them). PDF 1.4, uncompressed, plain ASCII.
import { conicBeziers, fixed } from './drawing-paths.js';
import { LAYERS } from './drawing-plot.js';

export const PT_PER_MM = 72 / 25.4;

// WinAnsiEncoding (PDF 32000-1 D.2) for the PDF string: ASCII and Latin-1 as they are, a few common typographic marks at their
// Windows-1252 places, anything else '?'. Backslash and parentheses are escaped.
const WIN_ANSI = { 0x20ac: 0x80, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x2122: 0x99 };
export function pdfString(text) {
  let out = '';
  for (const char of String(text)) {
    const code = char.codePointAt(0);
    const byte = (code >= 32 && code <= 126) || (code >= 160 && code <= 255) ? code : WIN_ANSI[code] ?? 63;
    if (byte === 40 || byte === 41 || byte === 92) out += `\\${String.fromCharCode(byte)}`;
    else if (byte > 126) out += `\\${byte.toString(8).padStart(3, '0')}`;
    else out += String.fromCharCode(byte);
  }
  return `(${out})`;
}

function pathOf(curve) {
  const f = (p) => `${fixed(p[0])} ${fixed(p[1])}`;
  if (curve.kind === 'line') return `${f(curve.a)} m ${f(curve.b)} l`;
  const pieces = curve.kind === 'bezier' ? [curve.p] : conicBeziers(curve);
  return `${f(pieces[0][0])} m ${pieces.map((p) => `${f(p[1])} ${f(p[2])} ${f(p[3])} c`).join(' ')}`;
}

// The content stream of one sheet: drawn in millimetres (a cm scale of 72 / 25.4), strokes grouped by layer, weight and dash.
export function pageContent(plot) {
  const lines = [`${fixed(PT_PER_MM, 9)} 0 0 ${fixed(PT_PER_MM, 9)} 0 0 cm`, '1 J 1 j 0 G 0 g'];
  for (const layer of LAYERS) {
    const groups = new Map();
    for (const stroke of plot.strokes) {
      if (stroke.layer !== layer.name) continue;
      const key = `${stroke.weight}|${(stroke.dash ?? []).join(',')}`;
      (groups.get(key) ?? groups.set(key, { weight: stroke.weight, dash: stroke.dash, paths: [] }).get(key)).paths.push(pathOf(stroke.curve));
    }
    for (const group of groups.values()) {
      lines.push(`${fixed(group.weight)} w [${(group.dash ?? []).map((value) => fixed(value)).join(' ')}] 0 d`);
      // A dash pattern restarts at each subpath, so every curve is stroked on its own.
      for (const path of group.paths) lines.push(`${path} S`);
    }
    // Arrowheads: closed filled polygons.
    for (const fill of plot.fills ?? []) {
      if (fill.layer !== layer.name) continue;
      lines.push(`${fill.points.map((p, i) => `${fixed(p[0])} ${fixed(p[1])} ${i ? 'l' : 'm'}`).join(' ')} h f`);
    }
  }
  for (const text of plot.texts) {
    if (text.angle) {
      // Turned text: the text matrix rotates about its start point.
      const r = text.angle * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
      lines.push(`BT /${text.bold ? 'F2' : 'F1'} ${fixed(text.size)} Tf ${fixed(c, 6)} ${fixed(s, 6)} ${fixed(-s, 6)} ${fixed(c, 6)} ${fixed(text.at[0])} ${fixed(text.at[1])} Tm ${pdfString(text.text)} Tj ET`);
    } else lines.push(`BT /${text.bold ? 'F2' : 'F1'} ${fixed(text.size)} Tf ${fixed(text.at[0])} ${fixed(text.at[1])} Td ${pdfString(text.text)} Tj ET`);
  }
  return `${lines.join('\n')}\n`;
}

const date = (now) => {
  const pad = (value) => String(value).padStart(2, '0');
  return `D:${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}Z`;
};

// The PDF file of `plots` (one page each, in order) as bytes. Object numbers: 1 catalog, 2 pages, 3 and 4 the fonts, 5 the document
// information, then a page and its content stream per sheet.
export function writePdf(plots, { title = 'Drawing', now = new Date() } = {}) {
  if (!plots.length) throw new Error('There is no sheet to write.');
  const objects = [];
  const pageIds = plots.map((_, index) => 6 + index * 2);
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${plots.length} >>`;
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objects[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
  objects[5] = `<< /Title ${pdfString(title)} /Producer (Idea Foundry) /CreationDate (${date(now)}) >>`;
  plots.forEach((plot, index) => {
    const page = pageIds[index], content = page + 1;
    const [w, h] = plot.size.map((value) => value * PT_PER_MM);
    objects[page] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${fixed(w)} ${fixed(h)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${content} 0 R >>`;
    const stream = pageContent(plot);
    objects[content] = `<< /Length ${stream.length} >>\nstream\n${stream}endstream`;
  });
  let out = '%PDF-1.4\n%âãÏÓ\n';
  const offsets = [];
  for (let id = 1; id < objects.length; id++) {
    offsets[id] = out.length;
    out += `${id} 0 obj\n${objects[id]}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let id = 1; id < objects.length; id++) out += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  // Every character is one byte (the content is ASCII apart from the binary marker comment).
  const bytes = new Uint8Array(out.length);
  for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xff;
  return bytes;
}
