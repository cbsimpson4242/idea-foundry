// SVG export of a drawing sheet (docs/DRAWINGS.md): the paper size in millimetres, one group per layer, lines as L, conic arcs as exact
// SVG elliptical arcs (A) and Beziers as C, ISO line widths and dash patterns, the title block text and the notes. The geometry is written in the
// sheet's own y-up millimetres under one flip transform, so coordinates in the file are the sheet's.
import { conicAt } from './drawing.js';
import { fixed, principalConic } from './drawing-paths.js';
import { strokesByLayer } from './drawing-plot.js';

const escapeXml = (text) => String(text).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c])
  // eslint-disable-next-line no-control-regex
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');

// The path data of one curve (y up).
export function svgPath(curve) {
  const f = (p) => `${fixed(p[0])} ${fixed(p[1])}`;
  if (curve.kind === 'line') return `M${f(curve.a)}L${f(curve.b)}`;
  if (curve.kind === 'bezier') return `M${f(curve.p[0])}C${f(curve.p[1])} ${f(curve.p[2])} ${f(curve.p[3])}`;
  // A conic as elliptical arcs of at most 0.9 pi each, so the large-arc flag is never ambiguous.
  const form = principalConic(curve);
  const rotation = Math.atan2(form.X[1], form.X[0]) * 180 / Math.PI;
  const ccw = curve.u[0] * curve.v[1] - curve.u[1] * curve.v[0] > 0;
  const count = Math.max(1, Math.ceil(curve.sweep / (Math.PI * 0.9)));
  let d = `M${f(curve.start ?? conicAt(curve, 0))}`;
  for (let i = 1; i <= count; i++) {
    const p = i === count && curve.end ? curve.end : conicAt(curve, curve.sweep * i / count);
    d += `A${fixed(form.a)} ${fixed(form.b)} ${fixed(rotation)} 0 ${ccw ? 1 : 0} ${f(p)}`;
  }
  return d;
}

export function writeSvg(plot, { title = 'Drawing' } = {}) {
  const [w, h] = plot.size;
  const out = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" width="${fixed(w)}mm" height="${fixed(h)}mm" viewBox="0 0 ${fixed(w)} ${fixed(h)}">`,
    `<title>${escapeXml(title)}</title>`,
    `<rect x="0" y="0" width="${fixed(w)}" height="${fixed(h)}" fill="#fff"/>`,
    `<g transform="matrix(1 0 0 -1 0 ${fixed(h)})" fill="none" stroke="#000" stroke-linecap="round" stroke-linejoin="round">`,
  ];
  for (const layer of strokesByLayer(plot)) {
    if (!layer.strokes.length && !layer.fills.length) continue;
    out.push(`<g id="${layer.name}">`);
    const groups = new Map();
    for (const stroke of layer.strokes) {
      const key = `${stroke.weight}|${(stroke.dash ?? []).join(',')}`;
      (groups.get(key) ?? groups.set(key, { weight: stroke.weight, dash: stroke.dash, d: [] }).get(key)).d.push(svgPath(stroke.curve));
    }
    for (const group of groups.values()) {
      const dash = group.dash ? ` stroke-dasharray="${group.dash.map((value) => fixed(value)).join(' ')}"` : '';
      // Dashed curves are separate paths so each starts its dash pattern afresh, as in the PDF.
      if (group.dash) for (const d of group.d) out.push(`<path stroke-width="${fixed(group.weight)}"${dash} d="${d}"/>`);
      else out.push(`<path stroke-width="${fixed(group.weight)}" d="${group.d.join('')}"/>`);
    }
    // Arrowheads: closed filled triangles.
    if (layer.fills.length) out.push(`<path fill="#000" stroke="none" d="${layer.fills.map((fill) => `M${fill.points.map((p) => `${fixed(p[0])} ${fixed(p[1])}`).join('L')}Z`).join('')}"/>`);
    out.push('</g>');
  }
  out.push('</g>');
  // Title block text, then the notes (what the sheet leaves out) and the dimensions' text in groups of their own.
  const groups = [['text', plot.texts.filter((text) => text.layer !== 'note' && text.layer !== 'dimension')], ['notes', plot.texts.filter((text) => text.layer === 'note')], ['dimensions', plot.texts.filter((text) => text.layer === 'dimension')]];
  for (const [id, texts] of groups) {
    if (!texts.length) continue;
    out.push(`<g id="${id}" font-family="Helvetica, Arial, sans-serif" fill="#000">`);
    for (const text of texts) {
      const x = fixed(text.at[0]), y = fixed(h - text.at[1]);
      const turn = text.angle ? ` transform="rotate(${fixed(-text.angle)} ${x} ${y})"` : '';
      out.push(`<text x="${x}" y="${y}" font-size="${fixed(text.size)}"${text.bold ? ' font-weight="bold"' : ''}${turn}>${escapeXml(text.text)}</text>`);
    }
    out.push('</g>');
  }
  out.push('</svg>', '');
  return out.join('\n');
}
